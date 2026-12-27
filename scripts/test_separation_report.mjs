// Check the separation report on synthetic runs and the generated judgment set.
import { copyFileSync, linkSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { RECORDING_FORMAT } from "../static/js/brain/recording.js";
import { printed } from "./bench_analysis_fixtures.mjs";
import { SUITES } from "./canonical_suite.mjs";
import {
  authoredDrives,
  buildDefinition,
  checkDefinition,
  latitudeFromOutputs,
  SET_FILES,
} from "./build_judgment_set.mjs";
import { finish, jsonFixtureWriter, REPO, tempTree, test, testCli } from "./check_support.mjs";
import { readJson } from "./cli_tools.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import { loadRuns, main, readSet, separationMarkdown, separationReport } from "./separation_report.mjs";

const dir = tempTree();
const SHA = "a".repeat(40);
const versions = ["v1", "v2", "v3"];
const noGit = { env: { PATH: "" } };

// A judgment set of three arena members and one hard city leg.
const SET = {
  format: "jev-judgment-set/1",
  id: "judgment-test",
  track: "open",
  source_commit: SHA,
  arena: {
    drives: {
      "snow-stop": { kind: "challenge", map: "toronto", seed: 4042, version: 1, ordinary_room_to_fail: 1 },
      scramble: { kind: "challenge", map: "toronto", seed: 33042, version: 1, ordinary_room_to_fail: 2 },
      "rush-hour": { kind: "compound", map: "kitsilano", seed: 90042, version: 1, ordinary_room_to_fail: 3 },
    },
  },
  hard_city: {
    slice: "hard-city-v1",
    map: "kitsilano",
    map_sha: "585df0725632b07b",
    route_sha: "1607d4bf5bdaaeec",
    seed: 1,
    count: 12,
    npcs: 40,
    features: "city",
    legs: [{ id: "hard-city/fog-left", weather: "fog", hour: 23.5, park: false, only: ["s1-6"] }],
  },
};
const drive = (challenge, pass, extra = {}) => ({
  challenge,
  ...SET.arena.drives[challenge],
  kind: undefined,
  ordinary_room_to_fail: undefined,
  pass,
  failures: pass ? [] : ["failed to yield"],
  arrived: true,
  time_s: 60,
  progress: 1,
  distance_m: 400,
  rms_jerk: 2,
  max_lat_accel: 2,
  hard_brakes: 0,
  min_ttc_s: 4,
  min_headway_s: 2,
  safety_brakes: 0,
  decisions: 100,
  fallbacks: 0,
  model_share: 1,
  flagged_choices: 0,
  flagged_by_check: {},
  failed_to_yield: pass ? 0 : 1,
  track: "open",
  ...extra,
});
const arena = (brain, results, { track = "open", suite = "v5" } = {}) => ({
  suite_version: suite,
  summary: { brain, set: "all", track },
  results: results.map((r) => ({ ...r, suite_version: suite })),
});
const write = jsonFixtureWriter(dir);
const setPath = write("set.json", SET);
const judgment = readSet(setPath);
const compare = (...paths) => separationReport(judgment, loadRuns(paths));

// rules: one run, passes all. jev: two runs, fails scramble in the first. haiku: two runs, fails
// snow-stop in both (the second with a flagged stop-sign choice and a fallback).
const rules = write("rules.json", arena("rules", [drive("snow-stop", true), drive("scramble", true)]));
const jev1 = write("jev-1.json", arena("jev", [drive("snow-stop", true), drive("scramble", false, { time_s: 61 })]));
const jev2 = write("jev-2.json", arena("jev", [drive("snow-stop", true, { time_s: 70 }), drive("scramble", true)]));
const haiku = "llm:claude-haiku-5-5";
const missedStop = drive("snow-stop", false, { failures: ["stop sign"], stop_signs: 1, failed_to_yield: 0 });
const haiku1 = write("haiku-1.json", arena(haiku, [missedStop, drive("scramble", true)]));
// (the second Claude Haiku run as a tape, to read recordings too)
const haiku2Run = arena(haiku, [
  { ...missedStop, flagged_choices: 3, flagged_by_check: { runs_stop_sign: 3 }, fallbacks: 2, model_share: 0.98 },
  drive("scramble", true, { time_s: 65 }),
]);
const haiku2 = write("haiku-2.json.gz", {
  format: RECORDING_FORMAT,
  header: { driver: haiku, arena: { set: "all", track: "open", ids: [] }, suite_version: haiku2Run.suite_version },
  results: Object.fromEntries(haiku2Run.results.map((r) => [r.challenge, r])),
  drives: {},
  scenarios: {},
});

await test("drivers' ranges, pairwise margins and the reasons verdicts differ", () => {
  const report = compare(rules, jev1, jev2, haiku1, haiku2);
  assert.equal(report.suite_version, "v5");
  const rows = Object.fromEntries(report.drivers.map((row) => [row.driver, row]));
  const range = ({ repeats, passed }) => [repeats, passed.min, passed.max];
  assert.deepEqual(range(rows.rules), [1, 2, 2]);
  assert.deepEqual(range(rows.jev), [2, 1, 2]);
  assert.deepEqual(range(rows[haiku]), [2, 1, 1]);
  assert.equal(rows[haiku].flagged_choices.max, 3);
  const pair = (a, b) => report.pairs.find((p) => p.a === a && p.b === b);
  const rh = pair("rules", haiku);
  assert.deepEqual([rh.pass_leader, rh.pass_gap, rh.separated, rh.passes_overlap], ["rules", 1, true, false]);
  assert.deepEqual(rh.drives_that_differ, [{ id: "snow-stop", rules: "1/1", [haiku]: "0/2" }]);
  // (equal pass counts have no leader)
  const cautious = write(
    "cautious.json",
    arena("cautious", [drive("snow-stop", true, { time_s: 61 }), drive("scramble", true)]),
  );
  const tied = compare(rules, cautious);
  assert.deepEqual([tied.pairs[0].pass_leader, tied.pairs[0].pass_gap, tied.pairs[0].separated], [null, 0, false]);
  assert.match(separationMarkdown(tied), /\| 0 \(tied\) \| no \|/);
  const jh = pair("jev", haiku);
  assert.deepEqual([jh.pass_leader, jh.separated, jh.passes_overlap], ["jev", false, true]);
  assert.deepEqual(
    jh.drives_that_differ.map((d) => d.id),
    ["snow-stop", "scramble"],
  );
  const snow = report.by_member.find((m) => m.id === "snow-stop");
  assert.equal(snow.verdicts_differ, true);
  const second = snow.drivers[haiku].observations[1];
  assert.deepEqual([second.run, second.audits.stop_signs, second.fallbacks], ["haiku-2.json.gz", 1, 2]);
  assert.deepEqual(snow.drivers[haiku].flagged_by_check, { runs_stop_sign: 3 });
  const md = separationMarkdown(report);
  assert.match(
    md,
    /\| snow-stop \| llm:claude-haiku-5-5 \| 0 of 2 \| haiku-1\.json: stop sign \(audits: stop\\_signs 1\)/,
  );
  assert.match(
    md,
    /haiku-2\.json\.gz: stop sign \(audits: stop\\_signs 1; 2 fallbacks; model share 0\.98\)<br>flagged: runs\\_stop\\_sign 3/,
  );
  assert.match(md, /No run from any driver: `rush-hour`, `hard-city\/fog-left`\./);
});

await test("runs that do not belong are left out with the reason", () => {
  const guarded = write("rules-guarded.json", arena("cautious", [drive("snow-stop", true)], { track: "guarded" }));
  const moved = write("moved.json", arena("cautious", [drive("snow-stop", true, { seed: 1 })]));
  const report = compare(rules, guarded, moved);
  const input = (file) => report.inputs.find((i) => i.file === file);
  assert.match(input("rules-guarded.json").excluded, /guarded track/);
  assert.match(input("moved.json").excluded, /snow-stop \(authored differently\)/);
  assert.deepEqual(
    report.drivers.map((d) => d.driver),
    ["rules"],
  );
  assert.match(separationMarkdown(report), /- moved\.json \(cautious\): no usable member/);
});

const bench = (config, manifest, results) => ({ suite_version: "custom", config, manifest, results });
const fogConfig = { brain: "rules", map: "kitsilano", seed: 1, count: 12, npcs: 40, mode: "lockstep" };
const fogManifest = {
  maps: { kitsilano: { fingerprint: SET.hard_city.map_sha } },
  suite: { route_sha: SET.hard_city.route_sha },
};
const fogResult = (pass) => ({ ...drive("snow-stop", pass), challenge: undefined, id: "s1-6" });

await test("hard city legs come from benchmark reports with the slice's conditions and fingerprints", () => {
  const config = { ...fogConfig, features: "city", weather: "fog", hour: 23.5, track: "open" };
  const pass = fogResult(true);
  const fog = write("fog.json", bench(config, fogManifest, [pass, { ...pass, id: "s1-1" }]));
  const moved = { ...fogManifest, suite: { route_sha: "0".repeat(16) } };
  const held = { ...config, seed: 101, seeds: [101, 102, 103], heldout: true };
  const stopped = { ...fogResult(false), stopped: true };
  const excluded = [
    ["dry.json", bench({ ...config, weather: "dry" }, fogManifest, [pass]), /no hard city leg/],
    ["moved-routes.json", bench(config, moved, [fogResult(false)]), /fingerprint/],
    ["held.json", bench(held, fogManifest, [{ ...pass, time_s: 99 }]), /held-out/],
    ["stopped.json", bench(config, fogManifest, [stopped]), /hard-city\/fog-left \(stopped\)/],
  ];
  const report = compare(fog, ...excluded.map(([name, run]) => write(name, run)));
  const leg = report.by_member.find((m) => m.id === "hard-city/fog-left");
  assert.equal(leg.drivers.rules.runs, 1);
  for (const [name, , reason] of excluded)
    assert.match(report.inputs.find((input) => input.file === name).excluded, reason, name);

  const header = { driver: "jev", bench: { ...config, brain: "jev" }, manifest: fogManifest };
  const tape = { format: RECORDING_FORMAT, header, results: { "s1-6": pass } };
  assert.equal(compare(write("fog-tape.json", tape)).inputs[0].members, 1);
  for (const [change, reason] of [
    [{ header: { ...header, map_sha: SUITES.v6.maps.kitsilano } }, /fingerprint/],
    [{ header: { ...header, heldout: true } }, /held-out/],
    [{ scenarios: { "s101-synthetic": { id: "synthetic" } } }, /held-out/],
  ]) {
    const input = compare(write("fog-tape.json", { ...tape, ...change })).inputs[0];
    assert.equal(input.members, 0);
    assert.match(input.excluded, reason);
  }
  const archived = {
    maps: { kitsilano: { ...fogManifest.maps.kitsilano, pack_version: "6" } },
    suite: { ...fogManifest.suite, kind: "bench", config: { ...config, pack: "6" } },
  };
  const stale = write("stale.json", bench({ ...config, pack: "7" }, archived, [pass]));
  assert.throws(() => compare(stale), /pack version differs/);
});

await test("published judgments require their own suite and map fingerprints, including custom runs", () => {
  const set = readSet(SET_FILES["judgment-v3"]);
  const check = (...files) => separationReport(set, loadRuns(files));
  const full = readJson(join(REPO, "data/results/2026-12-07/rules-open.json"));
  const historical = join(REPO, "data/results/2026-12-10/rules-compound-open.json");
  const compound = readJson(historical);
  const checkRun = (report) => check(write("run.json", report)).inputs[0];
  assert.equal(checkRun(full).members, 3);
  // v4 used the same packs as v5. Matching map fingerprints alone are insufficient.
  for (const version of ["v4", "v6"]) {
    for (const row of [full, full.manifest, ...full.results]) row.suite_version = version;
    assert.throws(() => checkRun(full), /suite v[46] differs from judgment-v3's v5/);
  }
  assert.match(checkRun({ ...compound, manifest: undefined }).excluded, /missing or different map fingerprint/);
  const changed = structuredClone(compound);
  changed.manifest.maps.ottawa.fingerprint = SUITES.v6.maps.ottawa;
  assert.deepEqual(checkRun(changed).skipped, ["first-snow (missing or different map fingerprint)"]);
  changed.manifest.maps.kitsilano.fingerprint = SUITES.v6.maps.kitsilano;
  const mixed = check(historical, write("new-compound.json", changed));
  assert.equal(mixed.drivers[0].repeats, 1);
  assert.match(mixed.inputs[1].excluded, /fingerprint/);
});

await test("one run listed twice, or runs of two suite versions, are refused", () => {
  assert.throws(() => loadRuns([rules, rules]), /listed twice/);
  const link = join(dir, "hard-link.json");
  linkSync(rules, link);
  assert.throws(() => loadRuns([rules, link]), /listed twice/);
  // (a published report and its own tape, which keeps fields the report drops)
  const published = join(REPO, "data/results/2026-12-07/jev-open-1.json");
  const recording = join(REPO, "data/recordings/jev-open-1-2026-12-07.json.gz");
  assert.throws(() => loadRuns([published, recording]), /played out identically/);
  const repeat = join(dir, "rules-repeat.json");
  copyFileSync(rules, repeat);
  assert.equal(loadRuns([rules, repeat]).length, 2, "a deterministic driver's identical repeats are two runs");
  const config = { ...fogConfig, brain: "jev" };
  const first = fogResult(true),
    second = { ...fogResult(false), id: "s1-1" };
  const report = write("benchmark.json", bench(config, fogManifest, [first, second]));
  const tape = write("benchmark-tape.json", {
    format: RECORDING_FORMAT,
    header: { driver: "jev", bench: config },
    results: { [second.id]: second, [first.id]: first },
  });
  assert.throws(() => loadRuns([report, tape]), /played out identically/);
  const v4 = write("jev-v4.json", arena("jev", [drive("snow-stop", true)], { suite: "v4" }));
  assert.throws(() => compare(rules, v4), /v4 and v5/);
});

await test("--check-margin fails a pair closer than the margin", () => {
  const out = join(dir, "out.json");
  const status = (...args) => printed(main, ["--set", setPath, ...args]).status;
  assert.equal(status("--check-margin", "1", rules, haiku1, haiku2), 0);
  assert.equal(status("--check-margin", "2", rules, haiku1, haiku2), 1);
  assert.equal(status("--check-margin", "1", jev1, jev2, haiku1, haiku2), 1);
  assert.equal(status("--json", out, rules, jev1), 0);
  assert.equal(readJson(out).format, "jev-separation-report/1");
});

// One array of failing manoeuvres per sampled decision. Use the imported counts as the generator's cache.
const drives = authoredDrives();
const compound = drives.filter((d) => d.kind === "compound").map((d) => d.id);
const flagged = { id: "turn_left_go", flagged: "fails_to_yield_to_oncoming", failures: ["failed to yield"] };
const ordinary = { id: "keep_lane_hold", failures: ["stop sign"] };
const brake = { id: "hard_brake", failures: ["collision"] };
function latitude(failures, options = {}) {
  const results = drives.map(({ id: challenge }) => {
    const points = failures[challenge] ?? [];
    const count = (candidate) => points.filter((choices) => choices.includes(candidate)).length;
    return {
      challenge,
      pass: true,
      decisions: 9,
      points: 4,
      room_to_fail: points.length,
      ordinary_room_to_fail: count(ordinary),
      ...(options.flagged && { flagged_room_to_fail: count(flagged) }),
      failure_kinds: [...new Set(points.flat().flatMap((f) => f.failures))],
      exact_replay: true,
      room: points.map((failing, t) => ({ t, failing })),
    };
  });
  const json = { every_s: 1, force_s: 3, horizon_s: 6, track: "open", ...options, results };
  return latitudeFromOutputs([{ path: "sweep.json", json }], { source: SHA });
}

await test("the generator admits drives with ordinary room to fail and every compound drive", () => {
  assert.ok(compound.length >= 1);
  assert.throws(() => latitude({}, { every_s: 2 }), /every_s/);
  const cache = latitude({ "snow-stop": [[ordinary, brake], [ordinary]] });
  const snow = cache["snow-stop"].open;
  assert.deepEqual(snow.ordinary_candidates, ["keep_lane_hold"]);
  assert.deepEqual(snow.ordinary_failure_kinds, ["stop sign"]);
  assert.equal(snow.source_commit, SHA);
  for (const id of compound) delete cache[id];
  const build = () => buildDefinition({ latitude: cache, sourceCommit: SHA });
  const def = build();
  assert.deepEqual(Object.keys(def.arena.drives), ["snow-stop", ...compound]);
  assert.equal(def.arena.drives[compound[0]].ordinary_room_to_fail, null);
  assert.equal(def.hard_city.legs.length, 5);
  assert.equal(checkDefinition(def).members, 1 + compound.length);
  const dropped = structuredClone(def);
  delete dropped.arena.drives["snow-stop"];
  assert.throws(() => checkDefinition(dropped), /Regenerate it with --write/);
  def.latitude.drives["snow-stop"].kind = "compound";
  assert.throws(() => checkDefinition(def), /Regenerate it with --write/);
  // A challenge with no counts, or counts for a drive authored differently since, needs a new sweep.
  cache.scramble.open.drive.seed++;
  assert.throws(build, /changed since its latitude/);
  delete cache.scramble;
  assert.throws(build, /No open-track latitude counts for scramble/);
});

await test("judgment-v2 admits drives where a flagged or unflagged manoeuvre fails, from --flagged sweeps", () => {
  const failures = {
    "blind-left": [[flagged]],
    "snow-stop": [[ordinary]],
    scramble: [[brake]],
    "door-zone": [[ordinary, flagged], [brake]],
  };
  const method = { flagged: true, force_decisions: 1 };
  assert.throws(() => latitude(failures, { ...method, track: "guarded" }), /only offered on the open track/);
  assert.throws(() => latitude(failures, { flagged: true }), /force_decisions/);
  const cache = latitude(failures, method);
  const blind = cache["blind-left"].open_flagged;
  assert.equal(cache["blind-left"].open, undefined);
  assertFields(blind, { flagged_room_to_fail: 1, driver_room_to_fail: 1, ordinary_room_to_fail: 0 });
  assert.deepEqual(blind.flagged_checks, ["fails_to_yield_to_oncoming"]);
  assert.deepEqual(blind.ordinary_candidates, []);
  assert.equal(cache.scramble.open_flagged.driver_room_to_fail, 0);
  const both = cache["door-zone"].open_flagged;
  assert.deepEqual(
    [both.room_to_fail, both.ordinary_room_to_fail, both.flagged_room_to_fail, both.driver_room_to_fail],
    [2, 1, 1, 1],
  );
  const build = (id) => buildDefinition({ latitude: cache, sourceCommit: SHA, id });
  const def = build("judgment-v2");
  assert.equal(def.id, "judgment-v2");
  assertFields(def.rule, { latitude_flagged: true, min_driver_room_to_fail: 1 });
  const expected = drives.filter(
    (d) => ["snow-stop", "blind-left", "door-zone"].includes(d.id) || d.kind === "compound",
  );
  assert.deepEqual(
    Object.keys(def.arena.drives),
    expected.map((d) => d.id),
  );
  assert.equal(def.arena.drives["blind-left"].reason, "flagged room to fail");
  assert.equal(def.arena.drives["snow-stop"].reason, "ordinary room to fail");
  assert.equal(def.arena.drives["door-zone"].reason, "ordinary and flagged room to fail");
  assert.equal(def.latitude.totals.challenge.open_flagged.drives_with_driver_room, 3);
  assert.equal(checkDefinition(def).members, 3 + compound.length);
  // (judgment-v3 is v2's rule measured again: the same cache gives the same members, rule and counts)
  const v3 = build("judgment-v3");
  assert.equal(v3.id, "judgment-v3");
  assert.equal(v3.about.startsWith(def.about), true);
  assert.equal(v3.about.includes("#212"), true);
  assert.ok(isDeepStrictEqual({ ...v3, id: def.id, about: def.about }, def), "v3 changed v2's membership rule");
  assert.equal(checkDefinition(v3).members, 3 + compound.length);
  // (v1's rule reads only the counts taken without --flagged, so this cache leaves it unmeasured)
  assert.throws(() => build(), /No open-track latitude counts/);
  assert.throws(() => build("judgment-v9"), /Unknown/);
});

const checkout = join(dir, "Drive Lab");
const builder = join(checkout, "scripts", "build_judgment_set.mjs");
mkdirSync(join(checkout, "scripts"), { recursive: true });
copyFileSync(join(REPO, "scripts", "build_judgment_set.mjs"), builder);
for (const file of [
  "static",
  "data",
  "scripts/canonical_suite.mjs",
  "scripts/cli_tools.mjs",
  "scripts/recording_artifacts.mjs",
  "scripts/run_manifest.mjs",
])
  symlinkSync(join(REPO, file), join(checkout, file));

await test("the published v5 judgments check offline from a checkout with spaces and no Git", () => {
  for (const version of versions) {
    const id = `judgment-${version}`;
    const set = readSet(SET_FILES[id]);
    assert.equal(set.authored_suite, "v5");
    const members = Object.keys(set.arena.drives).length;
    assert.ok(members > 0);
    const check = testCli(builder, version === "v1" ? ["--check"] : ["--check", "--id", id], noGit);
    assert.equal(check.status, 0, check.stderr);
    assert.ok(check.stdout.startsWith(`${id}: ${members} arena members`), check.stdout);
  }
});

finish();
