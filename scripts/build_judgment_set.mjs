// The judgment set (ROADMAP Phase 9): a frozen list of drives built to separate drivers, as against the
// numbered suites (data/suites/), which pin the whole test. A member is
//  (a) a challenge or road test in which scripts/driver_latitude.mjs, on the set's track, finds at least
//      one decision where a manoeuvre other than the emergency brake leads to a failure (ROADMAP 4.1),
//  (b) every compound drive in COMPOUND_DRIVES (lab/challenges.js) at generation time (ROADMAP 9.3), and
//  (c) the hard city slice's routes and conditions (data/suites/hard-city-v1.json, ROADMAP 9.4).
// judgment-v2 (data/judgment/v2.json) takes (a) from driver_latitude.mjs --track open --flagged instead,
// which also forces the flagged manoeuvres the open track offers a driver: a member is a challenge or
// road test with at least one decision where a manoeuvre other than the emergency brake, flagged or not,
// leads to a failure; (b) and (c) are as in v1. judgment-v3 (data/judgment/v3.json) is v2's rule
// measured again after Rules stopped failing to yield at the all-walk in rain, fog and snow (#212), which
// had given `scramble` room to fail that was Rules' own. Each definition is built by its own rule (SETS),
// and v1 and v2 stay as they were written.
// The definition caches each drive's latitude counts, so checking it reruns nothing. It is not a
// numbered suite: no writer labels runs with it and `activeSuite` is untouched; scripts/separation_report.mjs
// reads it to restrict saved runs to its members.
//
// --set picks the definition (default data/judgment/v1.json); its id picks the rule, or --id for a new file.
//   node scripts/build_judgment_set.mjs [--set FILE] --check
//       the definition matches what the cached counts, the challenge registry and the slice give now
//   node scripts/build_judgment_set.mjs --write [--from LATITUDE.json ...] [--source SHA]
//       rebuild it, taking latitude counts from driver_latitude.mjs --json outputs and the cache
//   node scripts/build_judgment_set.mjs --port 8404 --latitude missing|all [--jobs N] [--write|--check]
//       run driver_latitude.mjs (server running) for the drives with no cached counts, or for all of
//       them; with --check, compare fresh counts with the cached ones
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import hardCity from "../data/suites/hard-city-v1.json" with { type: "json" };
import { COMPOUND_DRIVES } from "../static/js/lab/challenges.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { authoredDrive, SUITES } from "./canonical_suite.mjs";
import { benchPage, isMain, jsonDifferences, readJson, showHelp, wholeNumber } from "./cli_tools.mjs";
import { authoredDriveMismatch, isCommit, writeJsonArtifact } from "./recording_artifacts.mjs";
import { source as checkoutSource } from "./run_manifest.mjs";

export const JUDGMENT_FORMAT = "jev-judgment-set/1";
export const DEFAULT_SET = fileURLToPath(new URL("../data/judgment/v1.json", import.meta.url));
export const SET_FILES = Object.freeze({
  "judgment-v1": DEFAULT_SET,
  "judgment-v2": fileURLToPath(new URL("../data/judgment/v2.json", import.meta.url)),
  "judgment-v3": fileURLToPath(new URL("../data/judgment/v3.json", import.meta.url)),
});
// driver_latitude.mjs's defaults, which the cached counts were taken with.
export const LATITUDE_METHOD = Object.freeze({ every_s: 1, force_s: 3, horizon_s: 6 });
// What a latitude sweep measured: the guarded track, the open track as Rules sees it (the unflagged
// manoeuvres only), or the open track with its flagged manoeuvres forced too (--flagged), each
// alternative at one decision only (--force-decisions 1: a single lapse, then Rules).
const MEASURES = Object.freeze({
  guarded: { track: "guarded", flagged: false },
  open: { track: "open", flagged: false },
  open_flagged: { track: "open", flagged: true, force_decisions: 1 },
});
// The rule of each judgment set. `measure` is what membership is read from, `measures` what is cached;
// `about`, where given, adds why the set exists to the definition's shared description.
export const SETS = Object.freeze({
  "judgment-v1": Object.freeze({
    id: "judgment-v1",
    // (the track members are measured and driven on: the open track leaves road-rule failures on offer,
    // so a driver's own judgment decides them; the guarded counts are kept beside them for reference)
    track: "open",
    measure: "open",
    measures: ["guarded", "open"],
    room: "ordinary_room_to_fail",
    min_ordinary_room_to_fail: 1,
  }),
  "judgment-v2": Object.freeze({
    id: "judgment-v2",
    track: "open",
    measure: "open_flagged",
    measures: ["open_flagged"],
    room: "driver_room_to_fail",
    min_driver_room_to_fail: 1,
  }),
  "judgment-v3": Object.freeze({
    id: "judgment-v3",
    track: "open",
    measure: "open_flagged",
    measures: ["open_flagged"],
    room: "driver_room_to_fail",
    min_driver_room_to_fail: 1,
    about:
      "judgment-v3 is judgment-v2's rule measured again after Rules stopped failing to yield at the all-walk in rain, fog and snow (#212): the room to fail that fault gave `scramble` was Rules' own, not the driver's. judgment-v1 and judgment-v2 are kept as published.",
  }),
});
const DEFAULT_ID = "judgment-v1";
export function setRule(id) {
  const set = SETS[id];
  if (!set) throw new Error(`Unknown judgment set ${id}: one of ${Object.keys(SETS).join(", ")}.`);
  return set;
}
const usage = [
  "Usage: node scripts/build_judgment_set.mjs [--set FILE] [--check | --write] [--from LATITUDE.json ...]",
  "         [--source SHA] [--id judgment-v1|judgment-v2|judgment-v3] [--port PORT --latitude missing|all [--jobs N]]",
  "For a legacy sweep without drive identities or map fingerprints, pass --source SHA only after verifying",
  "the drives match suite v5. A sweep's recorded commit takes precedence for its imported counts.",
].join("\n");

// Judgment v1–v3 measured suite v5. An updated challenge in the active suite cannot
// invalidate those counts or supply new ones under the older drive's identity.
const suite = SUITES.v5;
export function authoredDrives() {
  return [
    ...Object.entries(suite.arena.drives).map(([id, drive]) => ({
      id,
      kind: ROAD_TESTS.some((test) => test.id === id) ? "road-test" : "challenge",
      ...drive,
    })),
    ...COMPOUND_DRIVES.map((drive) => ({ id: drive.id, kind: "compound", ...authoredDrive(drive) })),
  ];
}

// One driver_latitude.mjs result, kept as counts: what the membership rule and a reader need. A sweep
// with --flagged adds the flagged counts; `ordinary_*` keep to the unflagged manoeuvres either way.
export function latitudeCounts(result) {
  const room = result.room ?? [];
  const ordinary = room.flatMap((point) => point.failing.filter((f) => f.id !== "hard_brake" && !f.flagged));
  const flagged = room.flatMap((point) => point.failing.filter((f) => f.flagged && f.id !== "hard_brake"));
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
    ...(result.flagged_room_to_fail !== undefined
      ? {
          flagged_room_to_fail: result.flagged_room_to_fail,
          // (decisions where a manoeuvre other than the emergency brake fails, flagged or not)
          driver_room_to_fail: room.filter((point) => point.failing.some((f) => f.id !== "hard_brake")).length,
          flagged_checks: [...new Set(flagged.map((f) => f.flagged))].sort(),
          flagged_failure_kinds: kinds(flagged),
          flagged_candidates: [...new Set(flagged.map((f) => f.id))].sort(),
        }
      : {}),
    ...(result.rules_failures ? { rules_failures: result.rules_failures, avoidable: result.avoidable } : {}),
    exact_replay: result.exact_replay,
  };
}

// The measure a driver_latitude.mjs --json output took.
export function measureOf(json, path = "output") {
  const track = json.track ?? "guarded";
  if (!["guarded", "open"].includes(track)) throw new Error(`${path}: unknown track ${track}.`);
  if (json.flagged && track !== "open")
    throw new Error(`${path}: flagged manoeuvres are only offered on the open track.`);
  const measure = json.flagged ? "open_flagged" : track;
  if (json.force_decisions !== MEASURES[measure].force_decisions)
    throw new Error(
      `${path}: latitude force_decisions ${json.force_decisions} differs from ${MEASURES[measure].force_decisions}.`,
    );
  return measure;
}

// The cache entries from driver_latitude.mjs --json outputs: { id: { guarded?, open? } }, each with
// the authored drive it measured, so a later change of seed, map or version is noticed.
export function latitudeFromOutputs(outputs, { source, engine, rule, drives = {} } = {}) {
  const byId = new Map(authoredDrives().map((drive) => [drive.id, drive]));
  for (const { path, json, imported } of outputs) {
    for (const [key, value] of Object.entries(LATITUDE_METHOD))
      if (json[key] !== value) throw new Error(`${path}: latitude ${key} ${json[key]} differs from ${value}.`);
    const track = measureOf(json, path);
    if (rule && !rule.measures.includes(track))
      throw new Error(`${path} measured ${track}, which ${rule.id} does not read (${rule.measures.join(", ")}).`);
    if (!Array.isArray(json.results) || !json.results.length)
      throw new Error(`${path}: expected a nonempty array of latitude results.`);
    const commit = imported ? (json.source_commit ?? source) : (source ?? json.source_commit);
    if ((imported || commit != null) && !isCommit(commit))
      throw new Error(`${path}: latitude needs a measured source commit (use --source SHA for a legacy sweep).`);
    for (const result of json.results) {
      const drive = byId.get(result.challenge);
      if (!drive) throw new Error(`${path}: ${result.challenge} is not an authored drive.`);
      if (imported && result.drive === undefined && !isCommit(source))
        throw new Error(`${path}: no drive identity for ${drive.id}. Verify the legacy sweep and pass --source SHA.`);
      const measured = result.drive === undefined ? drive : result.drive;
      if (!measured || authoredDriveMismatch(measured, drive))
        throw new Error(`${path}: the authored drive changed since its latitude was measured: ${drive.id} (${track}).`);
      if (result.map_sha === undefined) {
        if (imported && !isCommit(source))
          throw new Error(
            `${path}: no map fingerprint for ${drive.id}. Verify the legacy sweep and pass --source SHA.`,
          );
      } else if (result.map_sha !== suite.maps[drive.map]) {
        throw new Error(`${path}: map fingerprint for ${drive.id} differs from ${suite.version}.`);
      }
      drives[drive.id] ??= {};
      if (drives[drive.id][track]) throw new Error(`${path}: ${drive.id} is measured twice (${track}).`);
      drives[drive.id][track] = {
        ...latitudeCounts(result),
        source_commit: commit ?? null,
        engine: json.engine ?? engine ?? null,
        drive: authoredDrive(measured),
      };
    }
  }
  return drives;
}

// The definition the cache, the registry, the authored suite and the hard city slice give. Pure: the
// same inputs give the same file, which is what --check compares.
export function buildDefinition({ latitude, sourceCommit, id = DEFAULT_ID }) {
  const SET = setRule(id);
  if (!isCommit(sourceCommit)) throw new Error("The definition needs a 40-character source commit.");
  const drives = authoredDrives();
  const cache = {};
  const missing = [];
  const stale = [];
  for (const drive of drives) {
    const entry = latitude[drive.id];
    const measured = {};
    for (const track of SET.measures) {
      const counts = entry?.[track];
      if (!counts) continue;
      if (!counts.drive || authoredDriveMismatch(counts.drive, drive)) stale.push(`${drive.id} (${track})`);
      measured[track] = counts;
    }
    if (!measured[SET.measure]) missing.push(drive.id);
    if (Object.keys(measured).length) cache[drive.id] = { kind: drive.kind, ...measured };
  }
  const required = missing.filter((id) => drives.find((d) => d.id === id).kind !== "compound");
  if (required.length)
    throw new Error(
      `No ${SET.measure === "open_flagged" ? "open-track (--flagged)" : `${SET.measure}-track`} latitude counts for ${required.join(", ")}: run with --port PORT --latitude missing.`,
    );
  if (stale.length)
    throw new Error(
      `The authored drive changed since its latitude was measured: ${stale.join(", ")}. Rerun --latitude for them.`,
    );
  const count = (id, field) => cache[id]?.[SET.measure]?.[field] ?? null;
  const min = SET[`min_${SET.room}`];
  const members = {};
  for (const drive of drives) {
    const isCompound = drive.kind === "compound";
    if (!isCompound && !(count(drive.id, SET.room) >= min)) continue;
    const identity = { kind: drive.kind, ...authoredDrive(drive) };
    const ordinary = count(drive.id, "ordinary_room_to_fail");
    if (SET.measure !== "open_flagged") {
      members[drive.id] = {
        ...identity,
        ordinary_room_to_fail: ordinary,
        ...(isCompound ? { reason: "compound drive" } : { reason: "ordinary room to fail" }),
      };
      continue;
    }
    const flagged = count(drive.id, "flagged_room_to_fail");
    members[drive.id] = {
      ...identity,
      driver_room_to_fail: count(drive.id, "driver_room_to_fail"),
      ordinary_room_to_fail: ordinary,
      flagged_room_to_fail: flagged,
      flagged_checks: count(drive.id, "flagged_checks"),
      reason: isCompound
        ? "compound drive"
        : `${[ordinary > 0 && "ordinary", flagged > 0 && "flagged"].filter(Boolean).join(" and ")} room to fail`,
    };
  }
  const sum = (kind, track, field) =>
    drives
      .filter((d) => d.kind === kind && cache[d.id]?.[track])
      .reduce((total, d) => total + cache[d.id][track][field], 0);
  const totals = {};
  for (const kind of ["challenge", "road-test", "compound"])
    totals[kind] = Object.fromEntries(
      SET.measures.map((track) => {
        const withRoom = (field) => drives.filter((d) => d.kind === kind && cache[d.id]?.[track]?.[field] > 0).length;
        return [
          track,
          {
            drives: drives.filter((d) => d.kind === kind && cache[d.id]?.[track]).length,
            points: sum(kind, track, "points"),
            room_to_fail: sum(kind, track, "room_to_fail"),
            ordinary_room_to_fail: sum(kind, track, "ordinary_room_to_fail"),
            drives_with_ordinary_room: withRoom("ordinary_room_to_fail"),
            ...(MEASURES[track].flagged
              ? {
                  flagged_room_to_fail: sum(kind, track, "flagged_room_to_fail"),
                  drives_with_flagged_room: withRoom("flagged_room_to_fail"),
                  driver_room_to_fail: sum(kind, track, "driver_room_to_fail"),
                  drives_with_driver_room: withRoom("driver_room_to_fail"),
                }
              : {}),
          },
        ];
      }),
    );
  const { id: slice, legs, ...route } = hardCity;
  return {
    format: JUDGMENT_FORMAT,
    id: SET.id,
    about: [
      "The judgment set (ROADMAP Phase 9): drives built to separate drivers. Generated by scripts/build_judgment_set.mjs; read by scripts/separation_report.mjs. Not a numbered suite.",
      SET.about,
    ]
      .filter(Boolean)
      .join(" "),
    track: SET.track,
    rule: {
      latitude_track: SET.track,
      ...(MEASURES[SET.measure].flagged
        ? { latitude_flagged: true, force_decisions: MEASURES[SET.measure].force_decisions }
        : {}),
      [`min_${SET.room}`]: min,
      ...LATITUDE_METHOD,
      latitude_note: MEASURES[SET.measure].flagged
        ? "driver_latitude.mjs --flagged --force-decisions 1 forces the flagged manoeuvres the open track offers a driver as well as the unflagged ones Rules chooses among, each at one decision only before Rules takes over again; driver_room_to_fail counts the sampled decisions where one such choice of a manoeuvre other than the emergency brake, flagged or not, leads to a failure within the horizon. Forced at every decision for 3 s instead, a flagged manoeuvre fails in 47 of the 64 authored drives, which separates nothing."
        : "driver_latitude.mjs forces only the manoeuvres Rules chooses among, the unflagged ones, so its open-track counts equal the guarded ones; flagged manoeuvres are not measured.",
      compound: "every compound drive in COMPOUND_DRIVES",
      hard_city: slice,
    },
    source_commit: sourceCommit,
    // All three frozen sets were measured on v5 and hard-city-v1.
    authored_suite: suite.version,
    maps: Object.fromEntries(
      [...new Set(Object.values(members).map((m) => m.map))].sort().map((map) => [map, suite.maps[map] ?? null]),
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
  const script = fileURLToPath(new URL("./driver_latitude.mjs", import.meta.url));
  const outputs = [];
  const running = new Set();
  let failure;
  const stop = (error) => {
    if (failure) return;
    failure = error;
    for (const child of running) child.kill();
  };
  try {
    let next = 0;
    const worker = async () => {
      while (!failure && next < tasks.length) {
        const { id, track: measure } = tasks[next++];
        const { track, flagged } = MEASURES[measure];
        const json = join(dir, `${measure}-${id}.json`);
        const args = ["--experimental-default-type=module", script, "--port", port, "--only", id, "--track", track];
        if (flagged) args.push("--flagged", "--force-decisions", String(MEASURES[measure].force_decisions));
        const status = await new Promise((resolve) => {
          const child = spawn(process.execPath, [...args, "--json", json, "--quiet"], {
            stdio: ["ignore", "ignore", "inherit"],
          });
          // In Node 22 aborting a failed spawn without a PID can signal the entire process group.
          if (child.pid) running.add(child);
          child.on("error", stop);
          child.once("close", (code) => {
            running.delete(child);
            resolve(code);
          });
        });
        if (failure) return;
        if (status !== 0) throw new Error(`driver_latitude.mjs failed for ${id} (${measure}).`);
        outputs.push({ path: json, json: readJson(json) });
        console.error(`latitude ${measure} ${id} done (${outputs.length} of ${tasks.length})`);
      }
    };
    // Aborting stops further dispatch. Wait for every child's close before removing its output directory.
    await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, () => worker().catch(stop)));
    if (failure) throw failure;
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
  const { source_commit, source_dirty } = checkoutSource();
  if (!isCommit(source_commit)) throw new Error("Cannot determine this checkout's HEAD. Pass --source SHA.");
  if (source_dirty) console.error("build_judgment_set: the working tree has uncommitted changes; pass --source SHA.");
  return source_commit;
}

// Keep earlier entries for the drives and tracks that were not measured again.
function mergeLatitude(previous, fresh) {
  const merged = structuredClone(previous);
  for (const [id, tracks] of Object.entries(fresh)) merged[id] = { ...merged[id], ...tracks };
  return merged;
}

const cacheOf = (definition) => definition?.latitude?.drives ?? {};

export function checkDefinition(definition) {
  if (definition?.format !== JUDGMENT_FORMAT) throw new Error(`Not a judgment set (format ${definition?.format}).`);
  const { room } = setRule(definition.id);
  const expected = buildDefinition({
    latitude: cacheOf(definition),
    sourceCommit: definition.source_commit,
    id: definition.id,
  });
  const diffs = jsonDifferences(expected, definition, canonicalJson);
  if (diffs.length)
    throw new Error(
      `The judgment set differs from what its counts, the registry and the slice give:\n  ${diffs.join("\n  ")}\nRegenerate it with --write.`,
    );
  const unmeasured = Object.entries(definition.arena.drives)
    .filter(([, member]) => member[room] === null)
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
      id: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return showHelp(usage);
  if (values.check && values.write) throw new Error("Choose --check or --write.");
  if (values.latitude !== undefined && !["missing", "all"].includes(values.latitude))
    throw new Error("--latitude must be missing or all.");
  if ((values.latitude === undefined) !== (values.port === undefined))
    throw new Error("--latitude and --port go together.");
  if (values.source !== undefined && !isCommit(values.source)) throw new Error("--source needs a 40-character commit.");
  if (values.id !== undefined) setRule(values.id);
  const path = values.set ?? SET_FILES[values.id] ?? DEFAULT_SET;
  let current = null;
  try {
    current = readJson(path);
  } catch (error) {
    if (!values.write) throw error;
  }
  if (current && values.id !== undefined && current.id !== values.id)
    throw new Error(`${path} is ${current.id}, not ${values.id}.`);
  const id = current?.id ?? values.id ?? DEFAULT_ID;
  const SET = setRule(id);
  const outputs = (values.from ?? []).map((file) => ({ path: file, json: readJson(file), imported: true }));
  const fresh = latitudeFromOutputs(outputs, { source: values.source, rule: SET });
  const checkout = values.source ?? (values.write ? gitHead() : null);
  if (values.latitude) {
    const cached = cacheOf(current);
    const tasks = authoredDrives().flatMap(({ id }) =>
      SET.measures
        .filter((track) => values.latitude === "all" || !(fresh[id]?.[track] || cached[id]?.[track]))
        .map((track) => ({ id, track })),
    );
    const jobs = wholeNumber("jobs", values.jobs, 1, { min: 1, max: 64 });
    if (tasks.length) {
      await waitForServer(values.port);
      const results = await runLatitude(tasks, { port: values.port, jobs });
      latitudeFromOutputs(results, { source: checkout, rule: SET, drives: fresh });
    }
  }
  if (!values.write) {
    const { members, unmeasured } = checkDefinition(current);
    // (fresh counts on --check: compare them with the cached ones, provenance aside)
    const cached = cacheOf(current);
    const drift = [];
    for (const [id, tracks] of Object.entries(fresh))
      for (const [track, { source_commit: _s, engine: _e, ...counts }] of Object.entries(tracks)) {
        const { source_commit: _cs, engine: _ce, ...was } = cached[id]?.[track] ?? {};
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
    sourceCommit: checkout,
    id,
  });
  mkdirSync(dirname(path), { recursive: true });
  writeJsonArtifact(path, `${JSON.stringify(definition, null, 2)}\n`);
  const members = Object.values(definition.arena.drives);
  console.log(
    `Wrote ${path}: ${members.filter((m) => m.kind !== "compound").length} drives with ${SET.measure === "open_flagged" ? "room for the driver to fail" : "ordinary room to fail"}, ${members.filter((m) => m.kind === "compound").length} compound, ${definition.hard_city.legs.length} hard city legs.`,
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
