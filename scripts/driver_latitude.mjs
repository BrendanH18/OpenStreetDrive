// How much is left to the driver (ROADMAP 4.1): for each challenge, count the decisions at which the
// safety filter leaves the driver a manoeuvre that leads to a failure. A failure the filter leaves no way
// to reach is tested by the filter, not by the driver.
//
// Method (Rules drives; nothing in the simulation changes):
//  1. Drive the challenge with Rules, keeping a checkpoint (lab/recorder.js, the replay branches' own
//     checkpoints) every --every seconds and logging every decision's surviving (eligible) candidates.
//  2. From each checkpoint, for each candidate that survived the next decision but that Rules did not
//     choose, restore the checkpoint into a second world and drive on with a driver that picks that
//     candidate at every decision for --force seconds whenever it survives (Rules otherwise), then
//     Rules alone up to --horizon seconds after the checkpoint.
//  3. The decision "leaves room to fail" when one of those branches adds a failure (bench/metrics.js
//     `failures`, on the audit counters; arrival and parking are not judged in so short a branch).
// A branch from the first checkpoint with no forced choice must repeat the original drive exactly; the
// report says whether it did.
// `ordinary_room_to_fail` counts the points where a manoeuvre other than the emergency brake fails.
// Where the Rules drive itself fails, a branch that hands back to Rules can meet that same failure
// whatever was forced, so each point also branches with no forced choice: `rules_fails` counts the
// points where that adds a failure, and such a point lists what it adds (`rules`) and the alternatives
// that add none (`passing`), the evidence that the failure was avoidable.
//
// The sixty challenges are measured unless --only names drives; it may also name a road test or a
// compound drive (ROADMAP 9.3). --track open measures the open track, where the filter flags road-rule
// failures instead of removing them (brain/tracks.js).
// Rules chooses only among the unflagged manoeuvres, so on the open track the method above forces only
// what the guarded track would leave. --flagged (open track only) also forces the flagged manoeuvres the
// open track offers a driver: the decisions are logged and forced where the autopilot applies them
// (`Autopilot.apply`), with every eligible manoeuvre, so the decisions where only flagged manoeuvres are
// left, at which Rules brakes, are sampled too. A failing branch then names the check that flagged it,
// and `flagged_room_to_fail` counts the points where a flagged manoeuvre fails; `ordinary_room_to_fail`
// keeps to the unflagged ones. Sampling those extra decisions can move which decision a checkpoint
// samples, so the unflagged counts need not equal those of a run without --flagged.
// --force-decisions N forces the alternative at no more than its first N decisions within --force
// seconds (those at which it is on offer), then hands back to Rules: N = 1 asks whether one lapse, a
// single choice held until the next decision, is enough to fail. Without it every decision in the
// window is forced.
//
// PORT=8404 uv run server.py, then:
// node --experimental-default-type=module scripts/driver_latitude.mjs --port 8404 [--only door-zone,four-way-stop]
//   [--track guarded|open] [--every 1] [--force 3] [--horizon 6] [--json out.json]
import { isDeepStrictEqual } from "node:util";
import { benchPage, checkFiles, commaList, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { writeJsonArtifact } from "./recording_artifacts.mjs";

const usage =
  "Usage: driver_latitude.mjs [--only ID,ID] [--track guarded|open] [--flagged] [--force-decisions N] [--every SECONDS] [--force SECONDS] [--horizon SECONDS] [--port PORT] [--limit N] [--json FILE.json[.gz]] [--quiet] [--check]";
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const options = ["port", "only", "track", "every", "force", "horizon", "json", "limit", "force-decisions"];
let parsed, only, limit, forceDecisions;
try {
  parsed = parseOptions(process.argv.slice(2), options, ["quiet", "check", "flagged"]);
  if (parsed.help) {
    console.log(usage);
    process.exit(0);
  }
  only = commaList("only", parsed.args.only);
  if (parsed.args.limit !== undefined) limit = wholeNumber("limit", parsed.args.limit, undefined, { min: 1 });
  if (parsed.args["force-decisions"] !== undefined)
    forceDecisions = wholeNumber("force-decisions", parsed.args["force-decisions"], undefined, { min: 1 });
  if (parsed.args.json) {
    if (!/\.json(?:\.gz)?$/.test(parsed.args.json)) throw new Error("--json must end in .json or .json.gz.");
    checkFiles({}, { json: parsed.args.json });
  }
} catch (error) {
  fail(error.message);
}
const { args } = parsed;
const seconds = (name, fallback) => {
  const value = args[name] === undefined ? fallback : Number(args[name]);
  if (!Number.isFinite(value) || value <= 0) fail(`--${name} must be a finite positive number of seconds.`);
  return value;
};
const EVERY = seconds("every", 1);
const FORCE = seconds("force", 3);
const HORIZON = seconds("horizon", 6);
if (FORCE > HORIZON) fail("--force must not exceed --horizon.");
const TRACK = args.track ?? "guarded";
if (!["guarded", "open"].includes(TRACK)) fail("--track must be guarded or open.");
const FLAGGED = !!args.flagged;
if (FLAGGED && TRACK !== "open") fail("--flagged needs --track open: only the open track offers flagged manoeuvres.");

const { base, token } = await benchPage(args.port ?? process.env.PORT ?? "8331").catch((error) => fail(error.message));
globalThis.document = { querySelector: (sel) => (sel.includes("jev-csrf") ? { content: token } : null) };
const nativeFetch = globalThis.fetch;
globalThis.fetch = (path, opts) =>
  nativeFetch(String(path).startsWith("/") ? base + path : path, { ...opts, redirect: "error" });

const { api } = await import("../static/js/common.js");
const { MapData } = await import("../static/js/map/mapdata.js");
const { mapFingerprint } = await import("../static/js/brain/recording.js");
const { CHALLENGES, COMPOUND_DRIVES } = await import("../static/js/lab/challenges.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { setupChallenge } = await import("../static/js/lab/evaluation.js");
const { DriveRecorder } = await import("../static/js/lab/recorder.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { failures } = await import("../static/js/bench/metrics.js");
const { authoredDrive } = await import("./canonical_suite.mjs");
const { source } = await import("./run_manifest.mjs");

const AUTHORED = [...CHALLENGES, ...ROAD_TESTS, ...COMPOUND_DRIVES];
const selected = only ? AUTHORED.filter((c) => only.includes(c.id)) : CHALLENGES;
if (only && selected.length !== only.length)
  fail(`Unknown drive in --only: ${only.filter((id) => !AUTHORED.some((c) => c.id === id)).join(", ")}.`);
const drives = selected.slice(0, limit);
const maps = {};
const fingerprints = {};
for (const id of new Set(drives.map((c) => c.map))) {
  try {
    maps[id] = new MapData(await api(`/api/map?bbox=${encodeURIComponent(id)}`));
    fingerprints[id] = mapFingerprint(maps[id]);
  } catch (error) {
    fail(`Cannot load latitude map ${id}: ${error.message}`);
  }
}

const DT = 1 / 60;
const horizonEnd = (start) => start + HORIZON - 1e-9;
// The audit counters as a drive result names them, judged as failures() judges a finished drive.
function auditFailures(v) {
  const { red_lights_run, stop_signs_run, ...rest } = v;
  return failures({ ...rest, arrived: true, red_lights: red_lights_run, stop_signs: stop_signs_run }).filter(
    (f) => f !== "not parked",
  );
}
const chosenId = (result) => (result.motion === "stop" ? "hard_brake" : result.candidateId);
// The Rules brain of an autopilot, wrapped to log or force choices. `choose(eligibleIds, chosenId, flags)`
// returns the id to drive, or null for Rules' own choice.
function wrapRules(autopilot, choose) {
  const rules = autopilot.brains.rules,
    original = rules.decideSync.bind(rules);
  rules.decideSync = (snap, eligible) => {
    const r = original(snap, eligible);
    const id = choose(
      eligible.map((c) => c.id),
      chosenId(r),
      {},
    );
    if (id) Object.assign(r, { motion: id === "hard_brake" ? "stop" : "drive", candidateId: id });
    return r;
  };
}
// With --flagged: the autopilot's apply, wrapped the same way. `choose(eligible, chosenId)` sees every
// eligible manoeuvre (flagged ones carry `flagged` and the check in `reject`) and the id about to be
// applied ("hard_brake" for a stop), and returns the id to drive or null. A decision made outside
// `fire` (none in these drives) is left alone. The wrapper is an own field of the autopilot, which a
// checkpoint copies (lab/recorder.js restores the pilot's own fields), so the returned function puts
// it back after each restore.
function wrapApply(autopilot, choose) {
  const original = Object.getPrototypeOf(autopilot).apply;
  const wrapped = (result, snap, candidates, request, by) => {
    if (request?.epoch !== undefined) {
      const id = choose(request.eligible ?? [], chosenId(result));
      if (id) Object.assign(result, { motion: id === "hard_brake" ? "stop" : "drive", candidateId: id });
    }
    return original.call(autopilot, result, snap, candidates, request, by);
  };
  const install = () => {
    autopilot.apply = wrapped;
  };
  install();
  return install;
}
// (the emergency brake is never a flagged choice: a stop applies it, as brain/brain.js counts flagged choices)
const flagsOf = (eligible) =>
  Object.fromEntries(eligible.filter((c) => c.flagged && c.id !== "hard_brake").map((c) => [c.id, c.reject]));
// Log or force the decisions of `autopilot`: Rules' own (the unflagged manoeuvres), or with --flagged
// every one the autopilot applies. Returns what to call after a checkpoint is restored into it.
function wrapDecisions(autopilot, choose) {
  if (!FLAGGED) {
    wrapRules(autopilot, choose);
    return () => {};
  }
  return wrapApply(autopilot, (eligible, chosen) => {
    // (a lone flagged manoeuvre with nothing unflagged is offered to no driver: the autopilot brakes,
    // brain/brain.js fire)
    if (eligible.length < 2 && !eligible.some((c) => !c.flagged)) return choose(["hard_brake"], chosen, {});
    const ids = eligible.map((c) => c.id);
    // (a stop with nothing eligible offers the brake alone, as Rules' own log has it)
    if (chosen === "hard_brake" && !ids.includes("hard_brake")) ids.push("hard_brake");
    return choose(ids, chosen, flagsOf(eligible));
  });
}
async function stepOnce(ctx) {
  stepWorld(ctx, DT, ctx.world.t * 1000);
  if (ctx.autopilot.firing) await ctx.autopilot.firing;
  if (ctx.autopilot.detourRouting) await ctx.autopilot.detourRouting;
}

async function latitude(challenge) {
  const map = maps[challenge.map],
    limit = challenge.limit_s || 180,
    started = performance.now();
  // 1. the Rules drive, with checkpoints and the decisions' surviving candidates
  const ctx = setupChallenge(map, challenge, { brain: "rules", track: TRACK });
  const decisions = [],
    recorder = new DriveRecorder({ seconds: limit + 10, interval: EVERY });
  wrapDecisions(ctx.autopilot, (ids, chosen, flags) => {
    decisions.push({ t: ctx.world.t, ids, chosen, flags });
    return null;
  });
  const positions = new Map();
  const firstEnd = horizonEnd(ctx.world.t);
  let replayPoint = null;
  let arrived = false;
  ctx.autopilot.onEvent = (e) => {
    if (e.type === "arrived") arrived = true;
  };
  const context = { world: ctx.world, fleet: ctx.fleet, autopilot: ctx.autopilot, drive: null, clock: {} };
  while (ctx.world.t < limit && ctx.autopilot.enabled) {
    recorder.record(context);
    await stepOnce(ctx);
    const { tick, t, ego, violations } = ctx.world;
    const position = { t, x: ego.x, y: ego.y };
    positions.set(tick, position);
    // A later failure on the full drive says nothing about the first branch's replay.
    if (!replayPoint && (t >= firstEnd || !ctx.autopilot.enabled))
      replayPoint = { tick, ...position, failures: auditFailures(violations) };
  }
  const baseFailures = auditFailures(ctx.world.violations);
  // 2. branches into a second world of the same challenge
  const branchCtx = setupChallenge(map, challenge, { brain: "rules", track: TRACK });
  let forced = null,
    forcedFlagged = false,
    forcedAt = 0,
    applied = false,
    forceFrom = -Infinity,
    forceUntil = -Infinity;
  // (an unflagged choice is forced only while it stays unflagged, as Rules would have it, so an ordinary
  // branch never becomes a flagged one; a flagged choice is forced while it is on offer)
  const reinstall = wrapDecisions(branchCtx.autopilot, (ids, chosen, flags) => {
    if (!forced || branchCtx.world.t >= forceUntil || !ids.includes(forced)) return null;
    // (a decision counted against --force-decisions starts at the sampled one, not at the checkpoint
    // before it)
    if (branchCtx.world.t < forceFrom) return null;
    if (!forcedFlagged && flags[forced]) return null;
    if (forceDecisions !== undefined && forcedAt >= forceDecisions) return null;
    forcedAt++;
    if (forced === chosen) return null;
    applied = true;
    return forced;
  });
  const target = {
    world: branchCtx.world,
    fleet: branchCtx.fleet,
    autopilot: branchCtx.autopilot,
    setDrive() {},
    clock: {},
  };
  async function branch(index, candidate, flagged = false, from = -Infinity) {
    const frame = recorder.restore(index, target);
    reinstall();
    branchCtx.world.paused = false;
    forced = candidate;
    forcedFlagged = flagged;
    forcedAt = 0;
    applied = false;
    forceFrom = forceDecisions === undefined ? -Infinity : from - 1e-9;
    forceUntil = frame.t + FORCE;
    const before = auditFailures(branchCtx.world.violations);
    let error = null;
    try {
      const end = horizonEnd(frame.t);
      while (branchCtx.world.t < end && branchCtx.autopilot.enabled) await stepOnce(branchCtx);
    } catch (e) {
      if (candidate && !applied) throw e;
      error = String(e?.message || e).slice(0, 160);
    }
    const after = auditFailures(branchCtx.world.violations);
    return {
      applied,
      t: branchCtx.world.t,
      tick: branchCtx.world.tick,
      x: branchCtx.world.ego.x,
      y: branchCtx.world.ego.y,
      failures: after,
      added: after.filter((f) => !before.includes(f)),
      error,
    };
  }
  // the null branch repeats the drive
  let exact = null;
  if (recorder.frames.length > 1) {
    const b = await branch(0, null);
    const p = replayPoint;
    exact =
      !!p &&
      p.tick === b.tick &&
      !b.error &&
      Math.abs(p.t - b.t) < DT / 2 &&
      Math.hypot(p.x - b.x, p.y - b.y) < 1e-6 &&
      isDeepStrictEqual(p.failures, b.failures);
  }
  const points = [];
  let decisionIndex = 0;
  for (let i = 0; i < recorder.frames.length; i++) {
    const t = recorder.frames[i].t;
    while (decisionIndex < decisions.length && decisions[decisionIndex].t <= t + 1e-9) decisionIndex++;
    const next = decisions[decisionIndex];
    if (!next || next.t > t + EVERY) continue;
    const alternatives = [];
    const failing = [];
    let diverged = 0;
    // (Rules' own choice from here, judged only where its drive fails at all)
    const own = baseFailures.length ? await branch(i, null) : null;
    const rules = own && (own.added.length || own.error) ? (own.added.length ? own.added : ["simulation error"]) : null;
    const inWindow = next.t < t + FORCE && next.t < horizonEnd(t);
    for (const id of inWindow ? next.ids : []) {
      if (id === next.chosen) continue;
      const b = await branch(i, id, !!next.flags[id], next.t);
      if (!b.applied) continue;
      alternatives.push(id);
      if (b.added.length || b.error)
        failing.push({
          id,
          ...(next.flags[id] ? { flagged: next.flags[id] } : {}),
          failures: b.added,
          ...(b.error ? { error: b.error } : {}),
        });
      // (a forced choice that left the car more than half a metre from where Rules had it: the branch drove differently)
      const p = positions.get(b.tick);
      if (!p || Math.abs(p.t - b.t) >= DT / 2 || Math.hypot(p.x - b.x, p.y - b.y) > 0.5) diverged++;
    }
    points.push({
      t: Math.round(t * 10) / 10,
      alternatives: alternatives.length,
      flagged: alternatives.filter((id) => next.flags[id]).length,
      flags: next.flags,
      diverged,
      failing,
      ...(rules
        ? { chosen: next.chosen, rules, passing: alternatives.filter((id) => !failing.some((f) => f.id === id)) }
        : {}),
    });
  }
  return {
    challenge: challenge.id,
    drive: authoredDrive(challenge),
    map_sha: fingerprints[challenge.map],
    arrived,
    pass: arrived && !baseFailures.length,
    decisions: decisions.length,
    points: points.length,
    with_alternatives: points.filter((p) => p.alternatives > 0).length,
    room_to_fail: points.filter((p) => p.failing.length).length,
    ordinary_room_to_fail: points.filter((p) => p.failing.some((f) => f.id !== "hard_brake" && !f.flagged)).length,
    ...(FLAGGED
      ? {
          flagged_room_to_fail: points.filter((p) => p.failing.some((f) => f.flagged)).length,
          flagged_branches: points.reduce((a, p) => a + p.flagged, 0),
          flagged_failing_checks: [
            ...new Set(points.flatMap((p) => p.failing.filter((f) => f.flagged).map((f) => f.flagged))),
          ].sort(),
        }
      : {}),
    ...(baseFailures.length
      ? {
          rules_failures: baseFailures,
          rules_fails: points.filter((p) => p.rules).length,
          // (points where Rules' choice fails and a manoeuvre other than the emergency brake, and not
          // flagged, does not)
          avoidable: points.filter((p) => p.rules && p.passing.some((id) => id !== "hard_brake" && !p.flags[id]))
            .length,
        }
      : {}),
    branches: points.reduce((a, p) => a + p.alternatives, 0),
    failing_branches: points.reduce((a, p) => a + p.failing.length, 0),
    diverged_branches: points.reduce((a, p) => a + p.diverged, 0),
    failure_kinds: [
      ...new Set(
        points.flatMap((p) => p.failing.flatMap((f) => (f.failures.length ? f.failures : ["simulation error"]))),
      ),
    ],
    exact_replay: exact,
    wall_s: Math.round((performance.now() - started) / 100) / 10,
    // (every decision point that left room to fail, with the candidates that failed)
    room: points
      .filter((p) => p.failing.length || p.rules)
      .map((p) => ({
        t: p.t,
        failing: p.failing,
        ...(p.rules ? { chosen: p.chosen, rules: p.rules, passing: p.passing } : {}),
      })),
  };
}

const { source_commit } = source();
const out = [];
for (const challenge of drives) {
  const r = await latitude(challenge);
  out.push(r);
  if (!args.quiet)
    console.log(
      `${r.challenge} pass=${r.pass} points=${r.points} with_alternatives=${r.with_alternatives} room_to_fail=${r.room_to_fail} ordinary=${r.ordinary_room_to_fail}${FLAGGED ? ` flagged=${r.flagged_room_to_fail} (${r.flagged_failing_checks.join("|") || "-"})` : ""}${r.rules_fails === undefined ? "" : ` rules_fails=${r.rules_fails} avoidable=${r.avoidable}`} branches=${r.branches} diverged=${r.diverged_branches} failing=${r.failing_branches} kinds=${r.failure_kinds.join("|") || "-"} exact=${r.exact_replay} wall=${r.wall_s}s`,
    );
  if (args.json) {
    try {
      writeJsonArtifact(
        args.json,
        JSON.stringify(
          {
            every_s: EVERY,
            force_s: FORCE,
            ...(forceDecisions !== undefined ? { force_decisions: forceDecisions } : {}),
            horizon_s: HORIZON,
            ...(TRACK === "open" ? { track: TRACK } : {}),
            ...(FLAGGED ? { flagged: true } : {}),
            engine: `node ${process.version}`,
            source_commit,
            results: out,
          },
          null,
          1,
        ),
      );
    } catch (error) {
      fail(error.message);
    }
  }
}
const total = (k) => out.reduce((a, r) => a + r[k], 0);
const replayFailures = out.filter((r) => r.exact_replay !== true).map((r) => r.challenge);
if (args.check && replayFailures.length)
  console.error(`Latitude baseline replay could not be verified for ${replayFailures.join(", ")}.`);
process.stdout.write(
  `${JSON.stringify({ challenges: out.length, points: total("points"), room_to_fail: total("room_to_fail"), ordinary_room_to_fail: total("ordinary_room_to_fail"), ...(FLAGGED ? { flagged_room_to_fail: total("flagged_room_to_fail") } : {}), none_left_to_driver: out.filter((r) => !r.room_to_fail).map((r) => r.challenge) })}\n`,
  () => process.exit(args.check && replayFailures.length ? 1 : 0),
);
