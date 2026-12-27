// Leave room for an opposing left-turner's nose while waiting for the lane it hides.
import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { setupChallenge } from "../static/js/lab/evaluation.js";
import { CHALLENGES } from "../static/js/lab/challenges.js";
import { stepWorld } from "../static/js/sim/step.js";

const map = fixtureMap(names.kitsilano),
  lesson = CHALLENGES.find((c) => c.id === "blind-left");
const ctx = setupChallenge(map, lesson, { brain: "rules" }),
  { world, autopilot } = ctx;
const control = world.route.controls.find((c) => c.control.type === "signal");
const edge = control.sJunction - map.crossingHalfWidth(control.edge);
const front = world.ego.spec.length - world.ego.spec.rearOverhang;
let deepest = -Infinity;
for (let k = 0; k < 80 * 60 && autopilot.enabled; k++) {
  stepWorld(ctx, 1 / 60, world.t * 1000);
  if (autopilot.firing) await autopilot.firing;
  const oncoming = autopilot.snap?.intersection?.oncoming;
  if (oncoming?.id === null && oncoming.view?.hidden_by === "challenge_van" && Math.abs(world.ego.v) < 0.05) {
    deepest = Math.max(deepest, world.route.project(world.ego.x, world.ego.y).s + front - edge);
  }
}
assert.ok(Number.isFinite(deepest), "stopped while the van hid the oncoming lane");
assert.equal(deepest < -1.5, true, `left body clearance before the crossing street: ${deepest}`);
assertFields(world.violations, { collisions: 0, failed_to_yield: 0 });
assert.equal(autopilot.enabled, false, "resumed and arrived after the view cleared");
console.log("A hidden-lane wait leaves room for an opposing left turn, then resumes safely");
process.exit(0);
