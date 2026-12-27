// A child 5–7 m ahead cuts a two-lane pull-over short. Still aiming 4.7 m across the road left the car
// stopped across both lanes.
import assert from "./safe_assert.mjs";
const { throughWorld } = await import("./drive_setup.mjs");
const { drawLevel, drivePullOver, lateralOf, oncomingAmbulance, pullOver } = await import("./emergency_fixtures.mjs");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { PED } = await import("../static/js/sim/pedestrians.js");

const FRONT = 3.6;
// The car stopped in the inner lane, its pull-over stop `room` m ahead of its front with room to change into the curb
// lane (reach 1), the ambulance 80 m ahead in the inner westbound lane coming toward it, and a child standing in the
// road `child` m ahead of the car's front (or none).
function setup({ room = 30, child = 5 } = {}) {
  const world = throughWorld({
    both: { cls: "secondary", lane_offsets: [1.6, 4.8], asphalt: [-8.5, 8.5] },
  });
  world.placeOnLane(world.map.lane("in", 0), 100);
  const ex = world.ego.x;
  const ev = oncomingAmbulance(world);
  world.evYield = {
    id: ev.id,
    route: world.route,
    stop: world.route.project(world.ego.x, world.ego.y, 0).s + FRONT + room,
    speed: 2.76,
    since: -3,
    tight: false,
    clearing: false,
    reach: 1,
  };
  let kid = null;
  if (child !== null) {
    kid = new Vehicle(ex + FRONT + child, -1.6, -Math.PI / 2, 0, PED);
    Object.assign(kid, { id: "kid_ball_1", kind: "pedestrian", crossing: { from: [kid.x, -9], to: [kid.x, 9] } });
    world.crowd.list = [kid];
  }
  return { world, ev, kid };
}

{
  // With nothing in the road the pull-over goes across into the curb lane, as before.
  const { world } = setup({ child: null });
  const { snap, reject } = pullOver(world);
  assert.equal(
    snap.emergency.offset_m > 3,
    true,
    `across into the curb lane (${snap.emergency.offset_m.toFixed(2)} m)`,
  );
  assert.equal(reject, null, `pull_over is offered (${reject})`);
}

for (const child of [2, 3.5, 5, 7]) {
  // Held short by the child, too close to change lanes: it pulls over within its own lane, short of them.
  const { world, kid } = setup({ child });
  const { snap, c, reject } = pullOver(world);
  const what = `child ${child} m ahead (${snap.emergency.offset_m.toFixed(2)} m right)`;
  assert.equal(snap.emergency.held, true, `held short: ${what}`);
  assert.equal(reject, null, `pull_over is offered: ${what}, ${reject}`);
  assert.equal(snap.emergency.offset_m > 0.15 && snap.emergency.offset_m < 1.6, true, `within its lane: ${what}`);
  assert.equal(c.trace.at(-1)[0] + FRONT < kid.x - 1, true, `its forward simulation stays short of the child: ${what}`);
}

{
  // Held with just room enough to change lanes (a run of 20.5 m to the stop short of the child, 8 m to steer and
  // 12 m a lane), the car aims across into the curb lane and keeps to that as it moves up toward the child: the run
  // shrinking below the threshold must not take back a crossing already begun.
  const { world } = setup({ child: 22.5 });
  const first = pullOver(world).snap.emergency;
  assert.equal(first.held, true, "held short of the child");
  assert.equal(first.offset_m > 3, true, `across into the curb lane (${first.offset_m.toFixed(2)} m)`);
  world.ego.x += 1;
  const then = pullOver(world).snap.emergency;
  assert.equal(then.held, true);
  assert.equal(
    Math.abs(then.offset_m - first.offset_m) < 1e-9,
    true,
    `still across into the curb lane 1 m on (${then.offset_m.toFixed(2)} m)`,
  );
}

for (const child of [5, 7]) {
  // Closed loop: the car pulls right in its lane short of the child, square to it rather than across the lane line,
  // and yields as the ambulance draws level. (Before, it steered for the curb lane in a run too short for that and
  // stopped turned toward the kerb, astride the lane line: 33 degrees and 0.8 m over with the child 5 m ahead,
  // 59 degrees and 3.2 m over, across both lanes, with them 7 m ahead.)
  const { world, ev, kid } = setup({ child });
  let widest = 0;
  let closest = Infinity;
  const fleet = {
    vehicles: world.npcs,
    step() {
      for (const [x, y] of world.ego.corners()) {
        widest = Math.max(widest, Math.abs(y + 1.6));
        closest = Math.min(closest, kid.x - x);
      }
    },
  };
  await drivePullOver(world, 6, { fleet });
  const lateral = lateralOf(world),
    what = `child ${child} m ahead (${lateral.toFixed(2)} m right)`;
  assert.equal(world.violations.collisions, 0, `no collision: ${what}`);
  assert.ok(Number.isFinite(closest) && closest > 1, `the car stays short of the child: ${what}`);
  assert.equal(lateral >= 0.2, true, `pulled over: ${what}`);
  assert.ok(widest < 1.6 + 0.1, `furthest corner ${widest.toFixed(2)} m from lane centre: ${what}`);
  assert.equal(Math.abs(world.ego.psi) < 0.15, true, `square to its lane (${world.ego.psi.toFixed(2)} rad): ${what}`);
  assert.equal(world.ego.v, 0, `stopped before the ambulance draws level: ${what}`);
  assert.equal(drawLevel(world, ev), 0, `yields as the ambulance draws level: ${what}`);
}

{
  // Let go by the child (they have crossed), the car plans from its own stop again: across into the curb lane.
  const { world } = setup({ child: 5 });
  assert.equal(pullOver(world).snap.emergency.held, true);
  world.crowd.list = [];
  const { snap, reject } = pullOver(world);
  assert.equal(snap.emergency.held === undefined, true, "let go");
  assert.equal(
    snap.emergency.offset_m > 3,
    true,
    `across into the curb lane (${snap.emergency.offset_m.toFixed(2)} m)`,
  );
  assert.equal(reject, null, `pull_over is offered (${reject})`);
}
process.exit(0);
