// A van or collection truck has to distinguish a driver stuck behind it from one already passing.
import assert from "./safe_assert.mjs";
import { names, v1Map } from "./drive_lab_maps.mjs";
import { test } from "./named_checks.mjs";
import { brunswickStreet } from "./drive_setup.mjs";
import { projectPoint } from "../static/js/map/mapdata.js";
import { stepWorld } from "../static/js/sim/step.js";

const TOR = v1Map(names.toronto, -4);
const { idle, BRUNSWICK, npc: car, setup: street } = brunswickStreet(TOR);
const setup = () => street({ at: 60, held: false });

test("a car standing 0.6 m behind the van in its lane does not keep it there, and the van leaves", () => {
  const { world, van, fleet } = setup();
  car(world, fleet, { back: 0.6, id: "queued" });
  assert.equal(world.doubleParked.busy(van), false, "the car behind it counts as beside it");
  // its time up: it leaves, in sight of the driven car, as traffic
  van.left = 0;
  let gone = false;
  for (let i = 0; i < 2 * 60 && !gone; i++) {
    stepWorld({ world, fleet, autopilot: idle }, 1 / 60, world.t * 1000);
    gone = !world.doubleParked.vans.includes(van);
  }
  assert.equal(gone, true, "the van is still there 2 s after its time was up");
  assert.equal(
    fleet.vehicles.some((n) => n.id === `${van.van.id}_away`),
    true,
  );
});

test("one going round it, or beside it either way, keeps it there", () => {
  // (going round: its front 0.5 m short of the van's rear, moved 2.5 m across toward the oncoming lane)
  let { world, van, fleet } = setup();
  car(world, fleet, { back: 0.5, left: 2.5, id: "round" });
  assert.equal(world.doubleParked.busy(van), true, "going round");
  ({ world, van, fleet } = setup());
  // (going round, level with the van's middle)
  car(world, fleet, { back: -4, left: 3.2, id: "beside" });
  assert.equal(world.doubleParked.busy(van), true, "beside it in the oncoming lane");
  // Opposing bumpers overlap by 2 m, then fall just inside and outside the 2 m departure clearance.
  const front = (v) => projectPoint(BRUNSWICK.pts, BRUNSWICK.cum, v.front).s;
  for (const [gap, busy] of [
    [-2, true],
    [1.9, true],
    [2.1, false],
  ]) {
    ({ world, van, fleet } = setup());
    const oncoming = car(world, fleet, { past: gap, id: "oncoming" });
    const actual = front(oncoming) - front(van.van);
    assert.ok(Math.abs(actual - gap) < 0.01, `oncoming bumper gap ${actual} m, expected ${gap} m`);
    assert.equal(world.doubleParked.busy(van), busy, `oncoming car at ${gap} m`);
  }
  ({ world, van, fleet } = setup());
  // (still behind it, but 3 m back: neither queued close nor beside it)
  car(world, fleet, { back: 3, id: "back" });
  assert.equal(world.doubleParked.busy(van), false, "3 m behind it");
});

process.exit(0);
