// Candidate simulations, model requests and synchronous Rules drives for the driving checks.
import { Autopilot } from "../static/js/brain/brain.js";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";
import { RulesBrain } from "../static/js/brain/rules.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { buildQuestions, toJevState } from "../static/js/brain/state.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { stepWorld } from "../static/js/sim/step.js";
import { step } from "./drive_steps.mjs";
import assert from "./safe_assert.mjs";

export function decide(world, executing = null) {
  const snap = buildSnapshot(world, executing);
  const candidates = sampleCandidates(snap, world);
  return { snap, candidates, ...simulateAll(candidates, snap, world) };
}

export function contextCandidates({ world }) {
  const { snap, candidates: cands } = decide(world);
  return {
    snap,
    cands,
    by: (id) => cands.find((c) => c.id === id),
    drives: cands.filter((c) => c.id === "keep_lane_limit" || c.id === "keep_lane_hold"),
  };
}

export function decideWithDriver(world, brain = new RulesBrain()) {
  const result = decide(world);
  return { ...result, choice: brain.decideSync(result.snap, result.eligible) };
}

export function decisionRequest({ world }) {
  const { snap, candidates, eligible, rejected } = decide(world);
  const state = toJevState(snap, candidates, { rejected }, "test style");
  const { questions, local } = buildQuestions(snap, eligible, {});
  return { snap, eligible, request: { epoch: 0, state, questions, local, candidates, eligible, flags: [] } };
}

export function endpointHarness(setup) {
  const calls = [];
  function serve(reply) {
    globalThis.fetch = async (path, { body, signal } = {}) => {
      const parsed = JSON.parse(body);
      calls.push({ path, body: parsed });
      const out = await reply(parsed, signal);
      const status = out.status || 200;
      return { ok: status < 400, status, json: async () => (status < 400 ? out : { error: out.error }) };
    };
  }
  async function firstDecision(reply, { challenge, configure } = {}) {
    serve(reply);
    const ctx = setup(challenge);
    configure?.(ctx.autopilot);
    ctx.autopilot.step(1 / 60, 0);
    await ctx.autopilot.firing;
    return ctx;
  }
  return { calls, serve, firstDecision };
}

// Start at cruising speed, then keep the next decision pending while the test drives the approach.
export async function startDelayedCruise(ctx, matches) {
  const { world, autopilot } = ctx;
  let calls = 0,
    cruiseId,
    release;
  autopilot.brains.delayed = {
    decide(_snap, eligible) {
      if (++calls === 1) {
        cruiseId = eligible.find(({ law }) => law.kind === "lane" && law.vTarget > 6 && matches(law))?.id;
        return { motion: "drive", candidateId: cruiseId };
      }
      return new Promise((resolve) => {
        release = () => resolve({ motion: "drive", candidateId: eligible[0].id });
      });
    },
  };
  autopilot.setBrain("delayed");
  autopilot.setEnabled(true);
  step(ctx);
  await autopilot.firing;
  assert.ok(cruiseId, "the first request offers a cruising law");
  assert.equal(world.violations.fallbacks, 0);
  assert.equal(autopilot.executing.candidate.id, cruiseId);
  assert.ok(autopilot.executing.law.vTarget > 6, "the prior law is a cruise choice");
  return function releaseSecondReply() {
    assert.equal(calls, 2);
    assert.ok(autopilot.inFlight, "the second reply is still pending");
    release();
    return autopilot.firing;
  };
}

export function withFleet(world) {
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  fleet.nextPull = fleet.nextPark = 1e9;
  return fleet;
}

export function drive(world, fleet, { seconds = 40, watch } = {}) {
  const autopilot = new Autopilot(world);
  autopilot.brainName = "rules";
  autopilot.setEnabled(true);
  const dt = 1 / 30;
  for (let i = 0; i < seconds / dt && world.route; i++) {
    const road = stepWorld({ world, fleet, autopilot }, dt, world.t * 1000);
    watch?.(world, autopilot, road, dt);
  }
  return autopilot;
}

export function driveConstantTraffic(world, options) {
  const fleet = {
    step(dt) {
      for (const n of world.npcs) {
        n.x += Math.cos(n.psi) * n.v * dt;
        n.y += Math.sin(n.psi) * n.v * dt;
      }
    },
  };
  return drive(world, fleet, options);
}

export function driveStationaryTraffic(world, seconds, watch) {
  return drive(world, { step() {} }, { seconds, watch });
}

// The bus and siren checks count the final tick's events even when the pilot switches off.
export function driveForYields(world, fleet, seconds, out, each, input) {
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  for (let k = 0; k < seconds * 60; k++) {
    step({ world, fleet, autopilot, input });
    for (const event of world.events) if (event.type === "failed_to_yield") out.failed++;
    each?.(world, out);
    if (!autopilot.enabled) break;
  }
  out.collisions = world.violations.collisions;
  return !autopilot.enabled;
}
