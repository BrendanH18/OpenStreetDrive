// Set up a challenge for a driving check and track arrival through its last step.
import { evaluateChallenge, setupChallenge } from "../static/js/lab/evaluation.js";
import { DriveRecorder } from "../static/js/lab/recorder.js";
import { DriveMetrics } from "../static/js/bench/metrics.js";
import { CHALLENGES } from "../static/js/lab/challenges.js";
import { applyLaw } from "../static/js/sim/controller.js";
import { step } from "./drive_steps.mjs";
import assert from "./safe_assert.mjs";

export function challengeDrive(map, challenge, brain) {
  let arrived = false;
  const ctx = setupChallenge(map, challenge, {
    brain,
    onEvent: (e) => {
      if (e.type === "arrived") arrived = true;
    },
  });
  async function run({ limit, metrics, score }, observe) {
    const { world, autopilot } = ctx;
    while (world.t < limit && autopilot.enabled && !arrived) {
      const road = step(ctx);
      metrics?.record(world, autopilot.snap, road, 1 / 60);
      score?.record(world, road, 1 / 60);
      if (autopilot.firing) await autopilot.firing;
      observe();
    }
    return arrived;
  }
  return { ctx, run };
}

export async function recordChallenge(map, challenge, brain) {
  const recorder = new DriveRecorder();
  const drive = { startedAt: "2026-12-01T10:00:00Z" };
  let origin;
  const result = await evaluateChallenge(map, challenge, {
    brain,
    onStep(ctx) {
      drive.elapsed = ctx.world.t - (origin ??= ctx.world.t);
      recorder.record({ ...ctx, drive });
    },
  });
  const report = { ...result.report, started_at: drive.startedAt, recording_id: recorder.recordingId };
  return { result, recorder, report };
}

// Keep aiming for the lane centre at the same target speed, ignoring hazards.
export function stepInLane(ctx, vTarget) {
  const { ego, route } = ctx.world;
  const { s } = route.project(ego.x, ego.y);
  applyLaw(ego, { kind: "lane", offset: 0, vTarget, s0: s }, route, s, 1 / 60, ctx.world);
  return step(ctx);
}

export function driveIgnoringHazard(map, challenge, { seconds, vTarget, onEvent }) {
  const ctx = setupChallenge(map, challenge, { brain: "rules" });
  const { world, autopilot } = ctx;
  autopilot.setEnabled(false);
  const blind = { ...ctx, autopilot: { enabled: false, step() {} } };
  const metrics = new DriveMetrics(world.route.length);
  for (let k = 0; k < seconds * 60; k++) {
    metrics.record(world, null, stepInLane(blind, vTarget), 1 / 60);
    if (onEvent) for (const event of world.events) onEvent(event);
  }
  // Treat the drive as complete so a timeout can't account for the failure.
  return { world, summary: metrics.summary(world, autopilot, true) };
}

export function assertNoDriveMetric(world, snap, metric, routeLength = world.route.length) {
  const metrics = new DriveMetrics(routeLength);
  metrics.record(world, snap, world.roadInfo(), 1 / 60);
  assert.equal(metric in metrics.summary(world, { totals: {} }, false), false, metric);
}

export function assertChallengeRoster(option, expected) {
  assert.deepEqual(
    CHALLENGES.filter((c) => c[option]).map((c) => c.id),
    expected,
    option,
  );
}

// Serialize before rewinding because restore mutates the live simulation objects.
export async function assertCheckpointReplay(ctx, { run, signature, checkFirst, checkRestored }) {
  const recorder = new DriveRecorder(),
    clock = {};
  recorder.record({ ...ctx, drive: null, clock }, true);
  await run();
  const first = JSON.stringify(signature());
  checkFirst?.(first);
  recorder.restore(0, { ...ctx, clock, setDrive: () => {} });
  ctx.world.paused = false;
  checkRestored?.();
  await run();
  assert.equal(JSON.stringify(signature()), first);
}
