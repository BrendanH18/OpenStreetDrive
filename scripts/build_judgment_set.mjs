// The judgment set (ROADMAP Phase 9): a frozen list of drives built to separate drivers, as against the
// numbered suites (data/suites/), which pin the whole test. A member is
//  (a) a challenge or road test in which scripts/driver_latitude.mjs, on the set's track, finds at least
//      one decision where a manoeuvre other than the emergency brake leads to a failure (ROADMAP 4.1),
//  (b) every compound drive in COMPOUND_DRIVES (lab/challenges.js) at generation time (ROADMAP 9.3), and
//  (c) the hard city slice's routes and conditions (data/suites/hard-city-v1.json, ROADMAP 9.4).
// The definition caches each drive's latitude counts, so checking it reruns nothing. It is not a
// numbered suite: no writer labels runs with it and `activeSuite` is untouched; scripts/separation_report.mjs
// reads it to restrict saved runs to its members.
//
//   node scripts/build_judgment_set.mjs [--set FILE] --check
//       the definition matches what the cached counts, the challenge registry and the slice give now
//   node scripts/build_judgment_set.mjs --write [--from LATITUDE.json ...] [--source SHA]
//       rebuild it, taking latitude counts from driver_latitude.mjs --json outputs and the cache
//   node scripts/build_judgment_set.mjs --port 8404 --latitude missing|all [--jobs N] [--write|--check]
//       run driver_latitude.mjs (server running) for the drives with no cached counts, or for all of
//       them; with --check, compare fresh counts with the cached ones
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import hardCity from "../data/suites/hard-city-v1.json" with { type: "json" };
import { CHALLENGES, COMPOUND_DRIVES } from "../static/js/lab/challenges.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { activeSuite, authoredDrive } from "./canonical_suite.mjs";
import { benchPage, isMain, jsonDifferences, readJson, wholeNumber, writeArtifact } from "./cli_tools.mjs";
import { isCommit } from "./recording_artifacts.mjs";

export const JUDGMENT_FORMAT = "jev-judgment-set/1";
export const DEFAULT_SET = new URL("../data/judgment/v1.json", import.meta.url).pathname;
// driver_latitude.mjs's defaults, which the cached counts were taken with.
export const LATITUDE_METHOD = Object.freeze({ every_s: 1, force_s: 3, horizon_s: 6 });
const TRACKS = ["guarded", "open"];
const SET = Object.freeze({
  id: "judgment-v1",
  // (the track members are measured and driven on: the open track leaves road-rule failures on offer,
  // so a driver's own judgment decides them; the guarded counts are kept beside them for reference)
  track: "open",
  min_ordinary_room_to_fail: 1,
});
const usage = [
  "Usage: node scripts/build_judgment_set.mjs [--set FILE] [--check | --write] [--from LATITUDE.json ...]",
  "         [--source SHA] [--port PORT --latitude missing|all [--jobs N]]",
].join("\n");

// Every authored drive the latitude script can measure, in lab order: the challenges, the road tests,
// then the compound drives (read from COMPOUND_DRIVES, so a new one joins the set when it is regenerated).
export function authoredDrives() {
  const kinds = [
    [CHALLENGES, "challenge"],
    [ROAD_TESTS, "road-test"],
    [COMPOUND_DRIVES, "compound"],
  ];
  return kinds.flatMap(([drives, kind]) => drives.map((drive) => ({ id: drive.id, kind, ...authoredDrive(drive) })));
}

// One driver_latitude.mjs result, kept as counts: what the membership rule and a reader need.
export function latitudeCounts(result) {
  const ordinary = (result.room ?? []).flatMap((point) => point.failing.filter((f) => f.id !== "hard_brake"));
  const kinds = (failing) =>
    [...new Set(failing.flatMap((f) => (f.failures?.length ? f.failures : ["simulation error"])))].sort();
  return {
    pass: result.pass,
    decisions: result.decisions,
    points: result.points,
    room_to_fail: result.room_to_fail,
    ordinary_room_to_fail: result.ordinary_room_to_fail,
    failure_kinds: [...result.failure_kinds].sort(),
    ordinary_failure_kinds: kinds(ordinary),
    ordinary_candidates: [...new Set(ordinary.map((f) => f.id))].sort(),
    ...(result.rules_failures ? { rules_failures: result.rules_failures, avoidable: result.avoidable } : {}),
    exact_replay: result.exact_replay,
  };
}

// The cache entries from driver_latitude.mjs --json outputs: { id: { guarded?, open? } }, each with
// the authored drive it measured, so a later change of seed, map or version is noticed.
export function latitudeFromOutputs(outputs, { source, engine } = {}) {
  const drives = {};
  const byId = new Map(authoredDrives().map((drive) => [drive.id, drive]));
  for (const { path, json, imported } of outputs) {
    for (const [key, value] of Object.entries(LATITUDE_METHOD))
      if (json[key] !== value) throw new Error(`${path}: latitude ${key} ${json[key]} differs from ${value}.`);
    const track = json.track ?? "guarded";
    if (!TRACKS.includes(track)) throw new Error(`${path}: unknown track ${track}.`);
    for (const result of json.results ?? []) {
      const drive = byId.get(result.challenge);
      if (!drive) throw new Error(`${path}: ${result.challenge} is not an authored drive.`);
      drives[drive.id] ??= {};
      if (drives[drive.id][track]) throw new Error(`${path}: ${drive.id} is measured twice on the ${track} track.`);
      drives[drive.id][track] = {
        ...latitudeCounts(result),
        // An imported sweep keeps the commit it was measured on; a fresh one takes this invocation's.
        source_commit: (imported ? json.source_commit : null) ?? source ?? null,
        engine: json.engine ?? engine ?? null,
      };
    }
  }
  return drives;
}

// The definition the cache, the registry, the active suite and the hard city slice give. Pure: the
// same inputs give the same file, which is what --check compares.
export function buildDefinition({ latitude, sourceCommit }) {
  if (!isCommit(sourceCommit)) throw new Error("The definition needs a 40-character source commit.");
  const drives = authoredDrives();
  const cache = {};
  const missing = [];
  const stale = [];
  for (const drive of drives) {
    const entry = latitude[drive.id];
    const measured = {};
    for (const track of TRACKS) {
      const counts = entry?.[track];
      if (!counts) continue;
      const { map, seed, version } = counts.drive ?? {};
      if (map !== drive.map || seed !== drive.seed || version !== drive.version) stale.push(`${drive.id} (${track})`);
      measured[track] = counts;
    }
    if (!measured[SET.track]) missing.push(drive.id);
    if (Object.keys(measured).length) cache[drive.id] = { kind: drive.kind, ...measured };
  }
  const required = missing.filter((id) => drives.find((d) => d.id === id).kind !== "compound");
  if (required.length)
    throw new Error(
      `No ${SET.track}-track latitude counts for ${required.join(", ")}: run with --port PORT --latitude missing.`,
    );
  if (stale.length)
    throw new Error(
      `The authored drive changed since its latitude was measured: ${stale.join(", ")}. Rerun --latitude for them.`,
    );
  const room = (id) => cache[id]?.[SET.track]?.ordinary_room_to_fail ?? null;
  const members = {};
  for (const drive of drives) {
    const isCompound = drive.kind === "compound";
    if (!isCompound && !(room(drive.id) >= SET.min_ordinary_room_to_fail)) continue;
    members[drive.id] = {
      kind: drive.kind,
      map: drive.map,
      seed: drive.seed,
      version: drive.version,
      ordinary_room_to_fail: room(drive.id),
      ...(isCompound ? { reason: "compound drive" } : { reason: "ordinary room to fail" }),
    };
  }
  const sum = (kind, track, field) =>
    drives
      .filter((d) => d.kind === kind && cache[d.id]?.[track])
      .reduce((total, d) => total + cache[d.id][track][field], 0);
  const totals = {};
  for (const kind of ["challenge", "road-test", "compound"])
    totals[kind] = Object.fromEntries(
      TRACKS.map((track) => [
        track,
        {
          drives: drives.filter((d) => d.kind === kind && cache[d.id]?.[track]).length,
          points: sum(kind, track, "points"),
          room_to_fail: sum(kind, track, "room_to_fail"),
          ordinary_room_to_fail: sum(kind, track, "ordinary_room_to_fail"),
          drives_with_ordinary_room: drives.filter(
            (d) => d.kind === kind && cache[d.id]?.[track]?.ordinary_room_to_fail > 0,
          ).length,
        },
      ]),
    );
  const { id: slice, legs, ...route } = hardCity;
  return {
    format: JUDGMENT_FORMAT,
    id: SET.id,
    about:
      "The judgment set (ROADMAP Phase 9): drives built to separate drivers. Generated by scripts/build_judgment_set.mjs; read by scripts/separation_report.mjs. Not a numbered suite.",
    track: SET.track,
    rule: {
      latitude_track: SET.track,
      min_ordinary_room_to_fail: SET.min_ordinary_room_to_fail,
      ...LATITUDE_METHOD,
      latitude_note:
        "driver_latitude.mjs forces only the manoeuvres Rules chooses among, the unflagged ones, so its open-track counts equal the guarded ones; flagged manoeuvres are not measured.",
      compound: "every compound drive in COMPOUND_DRIVES",
      hard_city: slice,
    },
    source_commit: sourceCommit,
    authored_suite: activeSuite.version,
    maps: Object.fromEntries(
      [...new Set(Object.values(members).map((m) => m.map))].sort().map((map) => [map, activeSuite.maps[map] ?? null]),
    ),
    arena: { drives: members },
    hard_city: {
      slice,
      ...route,
      features: "city",
      legs: legs.map((leg) => ({ ...leg, only: [...leg.only] })),
    },
    latitude: { totals, drives: cache },
  };
}

// Run driver_latitude.mjs for `tasks` ([{ id, track }]) against a server on `port`, `jobs` at a time.
async function runLatitude(tasks, { port, jobs }) {
  const dir = mkdtempSync(join(tmpdir(), "jev-judgment-"));
  const script = new URL("./driver_latitude.mjs", import.meta.url).pathname;
  const outputs = [];
  try {
    let next = 0;
    const worker = async () => {
      while (next < tasks.length) {
        const { id, track } = tasks[next++];
        const json = join(dir, `${track}-${id}.json`);
        const args = ["--experimental-default-type=module", script, "--port", port, "--only", id, "--track", track];
        const status = await new Promise((resolve) => {
          const child = spawn(process.execPath, [...args, "--json", json, "--quiet"], { stdio: "ignore" });
          child.on("exit", resolve);
        });
        if (status !== 0) throw new Error(`driver_latitude.mjs failed for ${id} on the ${track} track.`);
        console.error(`latitude ${track} ${id} done (${outputs.length + 1} of ${tasks.length})`);
        outputs.push({ path: json, json: readJson(json) });
      }
    };
    await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, worker));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return outputs;
}

async function waitForServer(port) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await benchPage(port);
    } catch (error) {
      if (attempt >= 60) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

function gitHead() {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim();
  if (dirty) console.error("build_judgment_set: the working tree has uncommitted changes; pass --source SHA.");
  return head;
}

// Fold the drive's authored identity into each fresh cache entry, and keep earlier entries for the
// drives and tracks that were not measured again.
function mergeLatitude(previous, fresh) {
  const byId = new Map(authoredDrives().map((drive) => [drive.id, drive]));
  const merged = structuredClone(previous ?? {});
  for (const [id, tracks] of Object.entries(fresh)) {
    const { map, seed, version } = byId.get(id);
    merged[id] ??= {};
    delete merged[id].kind;
    for (const [track, counts] of Object.entries(tracks))
      merged[id][track] = { ...counts, drive: { map, seed, version } };
  }
  return merged;
}

// The cache as a definition stores it, without the per-drive kind (the registry gives that).
const cacheOf = (definition) =>
  Object.fromEntries(
    Object.entries(definition?.latitude?.drives ?? {}).map(([id, { kind: _kind, ...tracks }]) => [id, tracks]),
  );

export function checkDefinition(definition) {
  if (definition?.format !== JUDGMENT_FORMAT) throw new Error(`Not a judgment set (format ${definition?.format}).`);
  const expected = buildDefinition({ latitude: cacheOf(definition), sourceCommit: definition.source_commit });
  const diffs = jsonDifferences(expected, definition, canonicalJson);
  if (diffs.length)
    throw new Error(
      `The judgment set differs from what its counts, the registry and the slice give:\n  ${diffs.join("\n  ")}\nRegenerate it with --write.`,
    );
  const unmeasured = Object.entries(definition.arena.drives)
    .filter(([, member]) => member.ordinary_room_to_fail === null)
    .map(([id]) => id);
  return { members: Object.keys(definition.arena.drives).length, unmeasured };
}

export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      set: { type: "string" },
      check: { type: "boolean" },
      write: { type: "boolean" },
      from: { type: "string", multiple: true },
      source: { type: "string" },
      port: { type: "string" },
      latitude: { type: "string" },
      jobs: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  if (values.check && values.write) throw new Error("Choose --check or --write.");
  if (values.latitude !== undefined && !["missing", "all"].includes(values.latitude))
    throw new Error("--latitude must be missing or all.");
  if ((values.latitude === undefined) !== (values.port === undefined))
    throw new Error("--latitude and --port go together.");
  if (values.source !== undefined && !isCommit(values.source)) throw new Error("--source needs a 40-character commit.");
  const path = values.set ?? DEFAULT_SET;
  let current = null;
  try {
    current = readJson(path);
  } catch (error) {
    if (!values.write) throw error;
  }
  const outputs = (values.from ?? []).map((file) => ({ path: file, json: readJson(file), imported: true }));
  if (values.latitude) {
    const cached = cacheOf(current);
    const tasks = authoredDrives().flatMap(({ id }) =>
      TRACKS.filter((track) => values.latitude === "all" || !cached[id]?.[track]).map((track) => ({ id, track })),
    );
    await waitForServer(values.port);
    const jobs = wholeNumber("jobs", values.jobs, 1, { min: 1, max: 64 });
    outputs.push(...(await runLatitude(tasks, { port: values.port, jobs })));
  }
  const source = values.source ?? (values.write || outputs.length ? gitHead() : null);
  const fresh = latitudeFromOutputs(outputs, { source });
  if (!values.write) {
    const { members, unmeasured } = checkDefinition(current);
    // (fresh counts on --check: compare them with the cached ones, provenance aside)
    const cached = cacheOf(current);
    const drift = [];
    for (const [id, tracks] of Object.entries(fresh))
      for (const [track, { source_commit: _s, engine: _e, ...counts }] of Object.entries(tracks)) {
        const { source_commit: _cs, engine: _ce, drive: _d, ...was } = cached[id]?.[track] ?? {};
        if (canonicalJson(counts) !== canonicalJson(was)) drift.push(`${id} (${track})`);
      }
    if (drift.length) throw new Error(`Fresh latitude counts differ from the cached ones: ${drift.join(", ")}.`);
    console.log(
      `${current.id}: ${members} arena members and ${current.hard_city.legs.length} hard city legs match.${unmeasured.length ? ` No latitude counts yet for ${unmeasured.join(", ")}.` : ""}`,
    );
    return 0;
  }
  const definition = buildDefinition({
    latitude: mergeLatitude(cacheOf(current), fresh),
    sourceCommit: source,
  });
  mkdirSync(dirname(path), { recursive: true });
  writeArtifact(path, `${JSON.stringify(definition, null, 2)}\n`);
  const members = Object.values(definition.arena.drives);
  console.log(
    `Wrote ${path}: ${members.filter((m) => m.kind !== "compound").length} drives with ordinary room to fail, ${members.filter((m) => m.kind === "compound").length} compound, ${definition.hard_city.legs.length} hard city legs.`,
  );
  return 0;
}

if (isMain(import.meta.url))
  main().then(
    (status) => {
      process.exitCode = status;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
