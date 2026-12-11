// Checks for scripts/separation_report.mjs on small synthetic runs, and for the judgment set's
// generator (scripts/build_judgment_set.mjs): the committed definition passes --check, and the
// membership rule, compound drives and stale counts behave as documented.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { canonicalJson, RECORDING_FORMAT } from "../static/js/brain/recording.js";
import {
  authoredDrives,
  buildDefinition,
  checkDefinition,
  DEFAULT_SET,
  latitudeFromOutputs,
  main as buildMain,
  SET_FILES,
} from "./build_judgment_set.mjs";
import { finish, test } from "./check_support.mjs";
import { readJson } from "./cli_tools.mjs";
import assert from "./safe_assert.mjs";
import { loadRuns, main, readSet, separationMarkdown, separationReport } from "./separation_report.mjs";

const dir = mkdtempSync(join(tmpdir(), "jev-separation-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const SHA = "a".repeat(40);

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
const setPath = join(dir, "set.json");
writeFileSync(setPath, JSON.stringify(SET));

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
const write = (name, value) => {
  const path = join(dir, name);
  writeFileSync(path, name.endsWith(".gz") ? gzipSync(JSON.stringify(value)) : JSON.stringify(value));
  return path;
};

// rules: one run, passes all. jev: two runs, fails scramble in the first. haiku: two runs, fails
// snow-stop in both (the second with a flagged stop-sign choice and a fallback).
const rules = write("rules.json", arena("rules", [drive("snow-stop", true), drive("scramble", true)]));
const jev1 = write(
  "jev-1.json",
  arena("jev", [drive("snow-stop", true), drive("scramble", false, { failures: ["failed to yield"], time_s: 61 })]),
);
const jev2 = write("jev-2.json", arena("jev", [drive("snow-stop", true, { time_s: 70 }), drive("scramble", true)]));
const haiku1 = write(
  "haiku-1.json",
  arena("llm:claude-haiku-5-5", [
    drive("snow-stop", false, { failures: ["stop sign"], stop_signs: 1, failed_to_yield: 0 }),
    drive("scramble", true),
  ]),
);
// (the second Claude Haiku run as a tape, to read recordings too)
const haiku2Results = [
  drive("snow-stop", false, {
    failures: ["stop sign"],
    stop_signs: 1,
    failed_to_yield: 0,
    flagged_choices: 3,
    flagged_by_check: { runs_stop_sign: 3 },
    fallbacks: 2,
    model_share: 0.98,
  }),
  drive("scramble", true, { time_s: 65 }),
].map((r) => ({ ...r, suite_version: "v5" }));
const haiku2 = write("haiku-2.json.gz", {
  format: RECORDING_FORMAT,
  header: { driver: "llm:claude-haiku-5-5", arena: { set: "all", track: "open", ids: [] }, suite_version: "v5" },
  results: Object.fromEntries(haiku2Results.map((r) => [r.challenge, r])),
  drives: {},
  scenarios: {},
});

await test("drivers' ranges, pairwise margins and the reasons verdicts differ", () => {
  const report = separationReport(readSet(setPath), loadRuns([rules, jev1, jev2, haiku1, haiku2]));
  assert.equal(report.suite_version, "v5");
  const row = (driver) => report.drivers.find((d) => d.driver === driver);
  assert.deepEqual([row("rules").repeats, row("rules").passed.min, row("rules").passed.max], [1, 2, 2]);
  assert.deepEqual([row("jev").repeats, row("jev").passed.min, row("jev").passed.max], [2, 1, 2]);
  assert.deepEqual([row("llm:claude-haiku-5-5").passed.min, row("llm:claude-haiku-5-5").passed.max], [1, 1]);
  assert.equal(row("llm:claude-haiku-5-5").flagged_choices.max, 3);
  const pair = (a, b) => report.pairs.find((p) => p.a === a && p.b === b);
  const rh = pair("rules", "llm:claude-haiku-5-5");
  assert.deepEqual([rh.pass_leader, rh.pass_gap, rh.separated, rh.passes_overlap], ["rules", 1, true, false]);
  // (equal pass counts have no leader)
  const cautious = write(
    "cautious.json",
    arena("cautious", [drive("snow-stop", true, { time_s: 61 }), drive("scramble", true)]),
  );
  const tied = separationReport(readSet(setPath), loadRuns([rules, cautious]));
  assert.deepEqual([tied.pairs[0].pass_leader, tied.pairs[0].pass_gap, tied.pairs[0].separated], [null, 0, false]);
  assert.match(separationMarkdown(tied), /\| 0 \(tied\) \| no \|/);
  const jh = pair("jev", "llm:claude-haiku-5-5");
  assert.deepEqual([jh.pass_leader, jh.separated, jh.passes_overlap], ["jev", false, true]);
  assert.deepEqual(
    jh.drives_that_differ.map((d) => d.id),
    ["snow-stop", "scramble"],
  );
  // (passing some repeats is not failing every one)
  const fail1 = write("fails-1.json", arena("cautious", [drive("snow-stop", true), drive("scramble", false)]));
  const fail2 = write("fails-2.json", arena("cautious", [drive("snow-stop", true), drive("scramble", false)]));
  const mixed = separationReport(readSet(setPath), loadRuns([jev1, jev2, fail1, fail2]));
  assert.deepEqual(
    mixed.pairs[0].drives_that_differ.map((d) => d.id),
    ["scramble"],
  );
  const snow = report.by_member.find((m) => m.id === "snow-stop");
  assert.equal(snow.verdicts_differ, true);
  const second = snow.drivers["llm:claude-haiku-5-5"].observations[1];
  assert.deepEqual([second.run, second.audits.stop_signs, second.fallbacks], ["haiku-2.json.gz", 1, 2]);
  assert.deepEqual(snow.drivers["llm:claude-haiku-5-5"].flagged_by_check, { runs_stop_sign: 3 });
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
  const report = separationReport(readSet(setPath), loadRuns([rules, guarded, moved]));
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
  maps: { kitsilano: { fingerprint: "585df0725632b07b" } },
  suite: { route_sha: "1607d4bf5bdaaeec" },
};
const fogResult = (pass) => ({ ...drive("snow-stop", pass), challenge: undefined, id: "s1-6" });

await test("hard city legs come from benchmark reports with the slice's conditions and fingerprints", () => {
  const config = { ...fogConfig, features: "city", weather: "fog", hour: 23.5, track: "open" };
  const fog = write("fog.json", bench(config, fogManifest, [fogResult(true), { ...fogResult(true), id: "s1-1" }]));
  const dry = write("dry.json", bench({ ...config, weather: "dry" }, fogManifest, [fogResult(true)]));
  const moved = write(
    "moved-routes.json",
    bench(config, { ...fogManifest, suite: { route_sha: "0".repeat(16) } }, [fogResult(false)]),
  );
  const held = write(
    "held.json",
    bench({ ...config, seed: 101, seeds: [101, 102, 103], heldout: true }, fogManifest, [
      { ...fogResult(true), time_s: 99 },
    ]),
  );
  const stopped = write("stopped.json", bench(config, fogManifest, [{ ...fogResult(false), stopped: true }]));
  const report = separationReport(readSet(setPath), loadRuns([fog, dry, moved, held, stopped]));
  const leg = report.by_member.find((m) => m.id === "hard-city/fog-left");
  assert.equal(leg.drivers.rules.runs, 1);
  const input = (file) => report.inputs.find((i) => i.file === file).excluded;
  assert.match(input("dry.json"), /no hard city leg/);
  assert.match(input("moved-routes.json"), /fingerprint/);
  assert.match(input("held.json"), /held-out/);
  assert.match(input("stopped.json"), /hard-city\/fog-left \(stopped\)/);
});

await test("one run listed twice, or runs of two suite versions, are refused", () => {
  assert.throws(() => loadRuns([rules, rules]), /listed twice/);
  // (a published report and its own tape, which keeps fields the report drops)
  const published = (path) => join(import.meta.dirname, "..", path);
  assert.throws(
    () =>
      loadRuns([
        published("data/results/2026-12-07/jev-open-1.json"),
        published("data/recordings/jev-open-1-2026-12-07.json.gz"),
      ]),
    /played out identically/,
  );
  const repeat = write("rules-repeat.json", readJson(rules));
  assert.equal(loadRuns([rules, repeat]).length, 2, "a deterministic driver's identical repeats are two runs");
  const v4 = write("jev-v4.json", arena("jev", [drive("snow-stop", true)], { suite: "v4" }));
  assert.throws(() => separationReport(readSet(setPath), loadRuns([rules, v4])), /v4 and v5/);
});

await test("--check-margin fails a pair closer than the margin", () => {
  const out = join(dir, "out.json");
  const log = console.log;
  const error = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    assert.equal(main(["--set", setPath, "--check-margin", "1", rules, haiku1, haiku2]), 0);
    assert.equal(main(["--set", setPath, "--check-margin", "2", rules, haiku1, haiku2]), 1);
    assert.equal(main(["--set", setPath, "--check-margin", "1", jev1, jev2, haiku1, haiku2]), 1);
    assert.equal(main(["--set", setPath, "--json", out, rules, jev1]), 0);
  } finally {
    console.log = log;
    console.error = error;
  }
  assert.equal(readJson(out).format, "jev-separation-report/1");
});

// The generator: a cache with ordinary room in one challenge only.
const counts = (ordinary) => ({
  pass: true,
  decisions: 10,
  points: 5,
  room_to_fail: ordinary,
  ordinary_room_to_fail: ordinary,
  failure_kinds: ordinary ? ["stop sign"] : [],
  ordinary_failure_kinds: ordinary ? ["stop sign"] : [],
  ordinary_candidates: ordinary ? ["keep_lane_hold"] : [],
  exact_replay: true,
  source_commit: SHA,
  engine: "node v22.0.0",
});
const cacheWith = (room) =>
  Object.fromEntries(
    authoredDrives().map(({ id, map, seed, version }) => [
      id,
      { open: { ...counts(room[id] ?? 0), drive: { map, seed, version } } },
    ]),
  );

await test("the generator admits drives with ordinary room to fail and every compound drive", () => {
  const drives = authoredDrives();
  const compound = drives.filter((d) => d.kind === "compound").map((d) => d.id);
  assert.ok(compound.length >= 1);
  const cache = cacheWith({ "snow-stop": 2 });
  for (const id of compound) delete cache[id];
  const def = buildDefinition({ latitude: cache, sourceCommit: SHA });
  assert.deepEqual(Object.keys(def.arena.drives), ["snow-stop", ...compound]);
  assert.equal(def.arena.drives[compound[0]].ordinary_room_to_fail, null);
  assert.equal(def.hard_city.legs.length, 5);
  // (a definition checks against itself, and a dropped member is caught)
  assert.equal(checkDefinition(def).members, 1 + compound.length);
  const tampered = structuredClone(def);
  delete tampered.arena.drives["snow-stop"];
  assert.throws(() => checkDefinition(tampered), /Regenerate it with --write/);
  // A challenge with no counts, or counts for a drive authored differently since, needs a new sweep.
  const missing = cacheWith({});
  delete missing.scramble;
  assert.throws(
    () => buildDefinition({ latitude: missing, sourceCommit: SHA }),
    /No open-track latitude counts for scramble/,
  );
  const stale = cacheWith({});
  stale.scramble.open.drive.seed += 1;
  assert.throws(() => buildDefinition({ latitude: stale, sourceCommit: SHA }), /changed since its latitude/);
  // driver_latitude.mjs outputs taken with other settings are refused.
  const output = { every_s: 1, force_s: 3, horizon_s: 6, track: "open", results: [] };
  assert.throws(() => latitudeFromOutputs([{ path: "x", json: { ...output, every_s: 2 } }]), /every_s/);
  const result = {
    challenge: "snow-stop",
    pass: true,
    decisions: 9,
    points: 4,
    room_to_fail: 1,
    ordinary_room_to_fail: 1,
    failure_kinds: ["stop sign"],
    exact_replay: true,
    room: [
      {
        t: 3,
        failing: [
          { id: "keep_lane_hold", failures: ["stop sign"] },
          { id: "hard_brake", failures: ["collision"] },
        ],
      },
    ],
  };
  const fresh = latitudeFromOutputs([{ path: "x", json: { ...output, results: [result] } }], { source: SHA });
  assert.deepEqual(fresh["snow-stop"].open.ordinary_candidates, ["keep_lane_hold"]);
  assert.deepEqual(fresh["snow-stop"].open.ordinary_failure_kinds, ["stop sign"]);
  assert.equal(fresh["snow-stop"].open.source_commit, SHA);
  // (an imported sweep keeps the commit it was measured on)
  const old = "b".repeat(40);
  const imported = latitudeFromOutputs(
    [{ path: "x", json: { ...output, source_commit: old, results: [result] }, imported: true }],
    { source: SHA },
  );
  assert.equal(imported["snow-stop"].open.source_commit, old);
});

await test("judgment-v2 admits drives where a flagged or unflagged manoeuvre fails, from --flagged sweeps", () => {
  const drives = authoredDrives();
  const compound = drives.filter((d) => d.kind === "compound").map((d) => d.id);
  // A --flagged sweep: on blind-left only a flagged manoeuvre fails, on snow-stop an unflagged one, on
  // scramble only the emergency brake.
  const output = {
    every_s: 1,
    force_s: 3,
    horizon_s: 6,
    track: "open",
    flagged: true,
    force_decisions: 1,
    results: [],
  };
  const result = (challenge, failing) => ({
    challenge,
    pass: true,
    decisions: 9,
    points: 4,
    room_to_fail: failing.length ? 1 : 0,
    ordinary_room_to_fail: failing.some((f) => f.id !== "hard_brake" && !f.flagged) ? 1 : 0,
    flagged_room_to_fail: failing.some((f) => f.flagged) ? 1 : 0,
    failure_kinds: [...new Set(failing.flatMap((f) => f.failures))],
    exact_replay: true,
    room: failing.length ? [{ t: 3, failing }] : [],
  });
  const results = drives.map(({ id }) =>
    id === "blind-left"
      ? result(id, [{ id: "turn_left_go", flagged: "fails_to_yield_to_oncoming", failures: ["failed to yield"] }])
      : id === "snow-stop"
        ? result(id, [{ id: "keep_lane_hold", failures: ["stop sign"] }])
        : id === "scramble"
          ? result(id, [{ id: "hard_brake", failures: ["collision"] }])
          : result(id, []),
  );
  assert.throws(
    () => latitudeFromOutputs([{ path: "x", json: { ...output, track: "guarded" } }]),
    /only offered on the open track/,
  );
  // (a sweep that forced each flagged manoeuvre at every decision of the window is another measure)
  assert.throws(
    () => latitudeFromOutputs([{ path: "x", json: { ...output, force_decisions: undefined } }]),
    /force_decisions/,
  );
  const fresh = latitudeFromOutputs([{ path: "x", json: { ...output, results } }], { source: SHA });
  const blind = fresh["blind-left"].open_flagged;
  assert.equal(fresh["blind-left"].open, undefined);
  assert.equal(blind.flagged_room_to_fail, 1);
  assert.equal(blind.driver_room_to_fail, 1);
  assert.equal(blind.ordinary_room_to_fail, 0);
  assert.deepEqual(blind.flagged_checks, ["fails_to_yield_to_oncoming"]);
  assert.deepEqual(blind.ordinary_candidates, []);
  assert.equal(fresh.scramble.open_flagged.driver_room_to_fail, 0);
  const cache = Object.fromEntries(
    drives.map(({ id, map, seed, version }) => [
      id,
      { open_flagged: { ...fresh[id].open_flagged, drive: { map, seed, version } } },
    ]),
  );
  const def = buildDefinition({ latitude: cache, sourceCommit: SHA, id: "judgment-v2" });
  assert.equal(def.id, "judgment-v2");
  assert.equal(def.rule.latitude_flagged, true);
  assert.equal(def.rule.min_driver_room_to_fail, 1);
  const expected = drives.filter((d) => ["snow-stop", "blind-left"].includes(d.id) || d.kind === "compound");
  assert.deepEqual(
    Object.keys(def.arena.drives),
    expected.map((d) => d.id),
  );
  assert.equal(def.arena.drives["blind-left"].reason, "flagged room to fail");
  assert.equal(def.arena.drives["snow-stop"].reason, "ordinary room to fail");
  assert.equal(def.latitude.totals.challenge.open_flagged.drives_with_driver_room, 2);
  assert.equal(checkDefinition(def).members, 2 + compound.length);
  // (judgment-v3 is v2's rule measured again: the same cache gives the same members, rule and counts)
  const v3 = buildDefinition({ latitude: cache, sourceCommit: SHA, id: "judgment-v3" });
  assert.equal(v3.id, "judgment-v3");
  assert.equal(v3.about.startsWith(def.about), true);
  assert.equal(v3.about.includes("#212"), true);
  assert.equal(canonicalJson({ ...v3, id: def.id, about: def.about }), canonicalJson(def));
  assert.equal(checkDefinition(v3).members, 2 + compound.length);
  // (v1's rule reads only the counts taken without --flagged, so this cache leaves it unmeasured)
  assert.throws(() => buildDefinition({ latitude: cache, sourceCommit: SHA }), /No open-track latitude counts/);
  assert.throws(() => buildDefinition({ latitude: cache, sourceCommit: SHA, id: "judgment-v9" }), /Unknown/);
});

await test("the committed judgment set matches its counts, the registry and the slice (--check)", async () => {
  const set = readJson(DEFAULT_SET);
  const { members } = checkDefinition(set);
  assert.equal(members, Object.keys(set.arena.drives).length);
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await buildMain(["--check"]), 0);
    assert.equal(checkDefinition(readJson(SET_FILES["judgment-v2"])).members > 0, true);
    assert.equal(await buildMain(["--id", "judgment-v2", "--check"]), 0);
    assert.equal(checkDefinition(readJson(SET_FILES["judgment-v3"])).members > 0, true);
    assert.equal(await buildMain(["--id", "judgment-v3", "--check"]), 0);
    // A sweep of the other set's measure is refused, not dropped.
    const sweep = join(dir, "flagged-sweep.json");
    const flagged = { every_s: 1, force_s: 3, horizon_s: 6, track: "open", flagged: true, force_decisions: 1 };
    writeFileSync(sweep, JSON.stringify({ ...flagged, results: [] }));
    await assert.rejects(() => buildMain(["--check", "--from", sweep]), /judgment-v1 does not read/);
  } finally {
    console.log = log;
  }
});

finish();
