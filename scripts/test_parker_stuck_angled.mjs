// Edmonton s1-2, 81 Avenue NW. A parker stranded at an angle held up traffic for 350 s because it could
// never finish the current leg.
import { mock } from "node:test";
import assert from "./safe_assert.mjs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { applyLaw } = await import("../static/js/sim/controller.js");
const P = await import("../static/js/sim/parkers.js");
const { frameOf } = await import("../static/js/sim/parallel-park.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { setupChallenge } = await import("../static/js/lab/evaluation.js");

const KITS = fixtureMap(names.kitsilano);
const DT = 1 / 60;
const ctx = setupChallenge(
  KITS,
  CHALLENGES.find((c) => c.id === "room-to-park"),
);
ctx.autopilot.setEnabled(false);
const w = ctx.world,
  n = w.npcs.find((v) => v.id === "challenge_parker"),
  pk = n.parker;
const step = () => {
  const p = w.route.project(w.ego.x, w.ego.y);
  applyLaw(w.ego, { kind: "hard_brake" }, w.route, p.s, DT, w);
  stepWorld(ctx, DT, w.t * 1000);
};
// (into its reverse, until it is well off parallel)
const degrees = () => (Math.abs(frameOf(n, pk.plan).phi) * 180) / Math.PI;
for (let k = 0; k < 60 * 60 && n.parker && !(pk.phase === "reverse" && degrees() > 15); k++) step();
assert.equal(n.parker?.phase, "reverse");
const angle = degrees();
assert.ok(angle > 15, `only ${angle} degrees off parallel`);
// Boxed in where it stands, angled: a car standing just off its front bumper and one just off its rear,
// so no leg the manoeuvre has is open.
const box = n.obb(),
  c = Math.cos(n.psi),
  s = Math.sin(n.psi),
  off = box.halfLength + CAR.length / 2 + 0.2;
const blockers = [1, -1].map((dir, i) =>
  Object.assign(
    new Vehicle(
      box.center[0] + dir * off * c - (CAR.length / 2 - CAR.rearOverhang) * c,
      box.center[1] + dir * off * s - (CAR.length / 2 - CAR.rearOverhang) * s,
      n.psi,
      0,
    ),
    { id: `box_${i}`, stay: true },
  ),
);
for (const b of blockers) w.parked.add(b);
const motion = mock.method(n, "step").mock;
let stuckAt,
  stuckTicks = 0,
  retries = 0;
for (let k = 0; k < 60 * 60 && n.parker; k++) {
  const law = pk.law;
  if (law.phase === "stuck") {
    stuckAt ??= w.t;
    stuckTicks++;
  }
  motion.resetCalls();
  step();
  if (pk.law !== law) {
    assert.equal(law.phase, "stuck");
    assert.equal(pk.law.phase, "start");
    retries++;
  }
}
assert.ok(!n.parker, "gave up in the end");
assert.equal(motion.callCount(), 1, "one vehicle step on release");
motion.restore();
assert.ok(retries > 0, "retried with a fresh parking law");
const waited = w.t - stuckAt,
  stuck = stuckTicks * DT;
assert.ok(stuck >= 30 && stuck <= 30 + DT, `${stuck} s stuck across retries`);
assert.ok(waited < P.STUCK_MAX_S + 2 * P.RETRY_S, `then gave up (${waited.toFixed(1)} s)`);
assert.equal(n.parkerTried, true);
assert.equal(w.parkers.gaveUp, 1);
assert.equal(w.npcs.includes(n), true, "traffic again");
// (with the way ahead clear again, it drives on)
for (const b of blockers) w.parked.remove(b);
const x0 = n.x,
  y0 = n.y;
for (let k = 0; k < 15 * 60; k++) step();
assert.ok(Math.hypot(n.x - x0, n.y - y0) > 10, "drives on");
assert.equal(w.violations.collisions, 0);
console.log(`A parker stuck at ${angle.toFixed(0)} degrees gives up after ${waited.toFixed(1)} s and drives on`);
process.exit(0);
