// Capture the first matching challenge decision and write its Jev verification snapshot.
import { writeFileSync } from "node:fs";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { buildQuestions, toJevState } from "../static/js/brain/state.js";
import { applyLaw } from "../static/js/sim/controller.js";
import { stepWorld } from "../static/js/sim/step.js";
import assert from "./safe_assert.mjs";

const DT = 1 / 60;

export async function findSnapshot(ctx, seconds, matches, offered, { manualLaw, shouldSense } = {}) {
  const { world, autopilot } = ctx;
  for (let k = 0; k < seconds * 60; k++) {
    if (manualLaw) {
      const { ego, route } = world;
      const { s } = route.project(ego.x, ego.y);
      applyLaw(ego, manualLaw(), route, s, DT, world);
    }
    stepWorld(ctx, DT, world.t * 1000);
    if (!manualLaw && autopilot.firing) await autopilot.firing;
    if (shouldSense && !shouldSense()) continue;
    const snap = buildSnapshot(world);
    if (!matches(snap)) continue;
    const candidates = sampleCandidates(snap, world);
    const { eligible, rejected } = simulateAll(candidates, snap, world);
    if (!offered(eligible)) continue;
    const { questions, local } = buildQuestions(snap, eligible);
    const state = toJevState(snap, candidates, { rejected });
    return { snap, eligible, questions, local, state };
  }
  throw new Error(`No matching snapshot decision for ${world.challenge.id} within ${seconds} s`);
}

// A wait point 12 m away leaves 0.5 m to go. The moving car has travelled 11.5 m.
export function assertWaitTravel(snap, eligible, id) {
  const wait = eligible.find((c) => c.id === id);
  assert.equal(wait?.eligible, true, id);
  const moving = { ...wait, sim: { ...wait.sim, progress_m: 11.5, end_speed: 1 } };
  const [choice] = toJevState(snap, [moving]).candidates;
  assert.match(choice.outcome, /ends 11\.5 m ahead/);
  assert.doesNotMatch(choice.outcome, /\b(stops|stopped|waits|stationary)\b|at the line/);
}

export function writeSnapshot(
  name,
  { state, questions, local },
  vectors,
  motion = questions.motion ? { motion: "drive" } : {},
) {
  const snapshot = {
    name,
    state,
    questions,
    local,
    expect: { ...motion, vector_in: vectors },
  };
  const url = new URL(`../data/snapshots/${name}.json`, import.meta.url);
  writeFileSync(url, `${JSON.stringify(snapshot, null, 2)}\n`);
}
