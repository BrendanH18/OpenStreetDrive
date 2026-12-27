// Kitsilano s1-3 on West 8th Avenue (Haiku 5.5, Dec 3). A pedestrian cuts the planned stop short,
// leaving little steering room between the ambulance and the parked cars.
import assert from "./safe_assert.mjs";
const { throughWorld } = await import("./drive_setup.mjs");
const { drawLevel, drivePullOver, lateralOf, oncomingAmbulance, pullOver } = await import("./emergency_fixtures.mjs");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { PED } = await import("../static/js/sim/pedestrians.js");
const { parkedRoom, PULL_INTO_PARKING_M } = await import("../static/js/sim/emergency.js");
const { auditEmergency } = await import("../static/js/sim/emergency-audit.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { Autopilot } = await import("../static/js/brain/brain.js");

const FRONT = 3.6;
// The car `lateral` m right of its lane's centre at `v` m/s, its pull-over stop `room` m ahead of its front
// (planned at the call, `tight` when short), the ambulance 80 m ahead in the other lane coming toward it, and
// cars parked at the kerb `gap` m from the car's right side (centre to centre 1.9 m more) beside it and ahead,
// as on West 8th Avenue (gap 0.73 m), or none.
function setup({
  room = 3.76,
  v = 0,
  lateral = -0.05,
  gap = 0.73,
  tight = room < 8,
  since = -3,
  weather = "dry",
} = {}) {
  const world = throughWorld(undefined, { weather });
  world.placeOnLane(world.map.lane("in", 0), 100);
  Object.assign(world.ego, { y: -1.6 - lateral, v });
  const ex = world.ego.x,
    parked = [];
  if (gap !== null)
    for (const [id, dx] of [
      ["kerb_1306", -6],
      ["kerb_1307", 0.88],
      ["kerb_1308", 7.78],
      ["kerb_1309", 20.5],
    ]) {
      const car = new Vehicle(ex + dx, -1.6 - lateral - 1.9 - gap, 0, 0);
      Object.assign(car, { id, edge: "in", curb: "right" });
      world.parked.add(car);
      parked.push(car);
    }
  const ev = oncomingAmbulance(world);
  world.evYield = {
    id: ev.id,
    route: world.route,
    stop: world.route.project(world.ego.x, world.ego.y, 0).s + FRONT + room,
    speed: Math.max(v, 2.76),
    since,
    tight,
    clearing: false,
    reach: 0,
  };
  return { world, ev, parked };
}

function standingChild(id, x) {
  const child = new Vehicle(x, -1.6, -Math.PI / 2, 0, PED);
  return Object.assign(child, { id, kind: "pedestrian", crossing: { from: [x, -6], to: [x, 6] } });
}

{
  // The car stopped 3.76 m short of its stop beside the parked cars, as on West 8th Avenue: the pull-over is
  // offered, aimed short of the parked cars' margin, and still to the right.
  const { world } = setup();
  const room = parkedRoom(world, world.ego.x + 1.35, -1.6, 0, world.ego.spec, 3.76);
  assert.equal(room > 0.3 && room < 0.38, true, `the parked cars leave about 0.3 m (${room.toFixed(2)})`);
  const { snap, c, reject } = pullOver(world);
  assert.equal(snap.emergency.offset_m < 0.15, true, `aimed within reach (${snap.emergency.offset_m.toFixed(2)} m)`);
  assert.equal(snap.emergency.offset_m > lateralOf(world), true, "and to the right of where the car is");
  assert.equal(snap.emergency.steer_at_stop, true, "finishing its move as it stops");
  assert.equal(reject, null, `pull_over is offered (${reject})`);
  assert.equal(c.sim.collision === null, true);
}

// From the call on West 8th Avenue (7.9 m out at 2.78 m/s), from where the car stopped short (3.76 m), and from
// rest or moving with shorter and longer runs, beside cars leaving it 0.3 m to 0.6 m, the pull-over is offered.
for (const gap of [0.73, 0.83, 0.93, 1.03])
  for (const [room, v] of [
    [7.9, 2.78],
    [7.9, 0],
    [10, 0],
    [12, 6],
    [6, 4],
    [5, 0],
    [3.76, 0],
    [2.5, 0],
    [1.2, 0],
  ]) {
    const { world } = setup({ room, v, gap });
    const { snap, reject } = pullOver(world);
    const what = `gap ${gap} m, ${room} m to go at ${v} m/s (${snap.emergency.offset_m.toFixed(2)} m right)`;
    assert.equal(reject, null, `pull_over is offered: ${what}`);
  }

{
  // Where nothing is parked the pull-over is as before: into the empty parking lane.
  const { world } = setup({ gap: null, room: 10, tight: false });
  const { snap, reject } = pullOver(world);
  assert.equal(Math.abs(snap.emergency.offset_m - PULL_INTO_PARKING_M) < 1e-9, true, "into the parking lane");
  assert.equal(reject, null);
}

for (const [room, v, why] of [
  [3.76, 0, "stopped short of its stop, as on West 8th Avenue"],
  [7.9, 2.78, "from the call on West 8th Avenue"],
]) {
  // closed loop: the car pulls over clear of the parked cars, stops, and the ambulance goes by
  const { world, ev, parked } = setup({ room, v });
  const before = lateralOf(world);
  const { touched } = await drivePullOver(world, 8, { obstacles: parked });
  assert.equal(touched, false, `${why}: clear of the parked cars`);
  assert.equal(Math.abs(world.ego.v) < 0.05, true, `${why}: stopped`);
  assert.equal(world.violations.collisions, 0, `${why}: no collision`);
  const after = lateralOf(world);
  assert.equal(after > before + 0.08, true, `${why}: pulled right (${before.toFixed(2)} -> ${after.toFixed(2)} m)`);
  // (from the call, the audit took the call where the car started, as it stepped: stopped short later, the car
  // is judged by the room it had when the call came)
  if (v > 0)
    assert.equal(drawLevel(world, ev), 0, `${why}: yields as the ambulance draws level (${after.toFixed(2)} m right)`);
}

// In the longer run tight steering swings into the parked cars' margin on later decisions.
// With 4.5 m to stop, ordinary pursuit alone leaves the axle 0.189 m right of centre.
// Beside close parking, turn tight first and ease off once moving. With more clearance
// tight steering alone gets there, including when the coarse prediction favours easing off.
for (const [room, gap, heading, startTight, finishTight] of [
  [6.4, 0.69, 0.02, false, false],
  [5, 0.8, 0, true, true],
  [4.5, 0.69, 0, true, false],
  [4.5, 0.8, 0, true, true],
]) {
  const { world, ev, parked } = setup({ room, gap, lateral: 0, v: 3.17, since: 0, weather: "rain" });
  world.ego.psi = heading;
  const stop = world.evYield.stop;
  const { snap, reject } = pullOver(world);
  assert.equal(reject, null);
  assert.equal(snap.emergency.steer_at_stop, startTight, `initial steering in ${room} m beside a ${gap} m gap`);
  const { touched, autopilot } = await drivePullOver(world, 8, { obstacles: parked, margin: 0.3 });
  assert.equal(autopilot.executing.candidate.id, "pull_over");
  assert.equal(!!autopilot.executing.law.steerAtStop, finishTight, "keeps tight steering when it reaches farther");
  assert.equal(touched, false, "keeps the full parked-car margin throughout");
  assert.equal(world.evYield.stop, stop, "the steering choice does not move the stop");
  assert.ok(Math.abs(world.ego.v) < 0.05);
  assert.ok(lateralOf(world) >= 0.2, "the rear axle reaches the side of the lane");
  assert.equal(drawLevel(world, ev), 0, "yields as the ambulance passes");
}

{
  // The audit asks no more than the car could get clear of the parked cars from where the call found it: here
  // held short by a child standing in the road 7.5 m ahead, a run of about 5 m, in which it can get less than the
  // lane's edge, 0.3 m, which less the usual 0.1 m settling it asked for before.
  const { world, ev } = setup({ room: 9, v: 0, tight: false });
  world.crowd.list = [standingChild("kid_ball_3", world.ego.x + FRONT + 7.5)];
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  const reach = world.evCalls.get(ev.id).reach;
  assert.equal(reach < 0.3 - 1e-9 && reach > 0.1, true, `the audit's reach beside the parked cars (${reach})`);
  world.ego.y = -1.6 - (reach - 0.08);
  world.t = 15;
  assert.equal(drawLevel(world, ev), 0, `${(reach - 0.08).toFixed(2)} m over beside the parked cars is pulled over`);
}
{
  // Not moving over at all still fails to yield, beside the same parked cars.
  const { world, ev } = setup({ room: 7.9, v: 0 });
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  world.t = 15;
  assert.equal(drawLevel(world, ev), 1, "standing in the lane, unmoved, is a failure to yield");
}

{
  // The call comes with nothing in the road, then a child steps in 5.5 m ahead and the ambulance draws level while
  // they still hold the car: the audit asks no more than the car can get clear of the parked cars in the run the
  // child leaves it, as the pull-over is then planned to.
  const { world, ev } = setup({ room: 9, v: 0, tight: false });
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  const called = world.evCalls.get(ev.id).reach;
  world.crowd.list = [standingChild("kid_ball_6", world.ego.x + FRONT + 5.5)];
  world.t = 11;
  auditEmergency(world, world.roadInfo());
  const reach = world.evCalls.get(ev.id).reach;
  assert.equal(reach < called - 0.05, true, `the reach drops for the shorter run (${called} -> ${reach})`);
  world.ego.y = -1.6 - (reach - 0.08);
  world.t = 15;
  assert.equal(drawLevel(world, ev), 0, `${(reach - 0.08).toFixed(2)} m over, held by the child, is pulled over`);
}

{
  // Held short of its stop by a child standing in the road 6 m ahead (no cars parked): the pull-over stops short
  // of them, finishing its move as it stops, and moves the car right, not on toward the child.
  const { world, ev } = setup({ gap: null, room: 9, tight: false });
  const child = standingChild("kid_ball_1", world.ego.x + FRONT + 6);
  world.crowd.list = [child];
  const { snap, c, reject } = pullOver(world);
  assert.equal(snap.emergency.held, true, "held short of its stop");
  assert.equal(snap.emergency.steer_at_stop, true, "finishing its move within the room it has");
  assert.equal(
    snap.emergency.bumper_to_stop_m < 4.5,
    true,
    `stops short of the child (${snap.emergency.bumper_to_stop_m.toFixed(1)} m)`,
  );
  assert.equal(reject, null, `pull_over is offered (${reject})`);
  assert.equal(c.law.steerAtStop, true);
  const frontEnd = c.trace.at(-1)[0] + FRONT;
  assert.equal(frontEnd < child.x - 1, true, "its forward simulation stays short of the child");
  // closed loop: stays short of the child, pulls right
  const { touched } = await drivePullOver(world, 6, { obstacles: [child] });
  assert.equal(touched, false, "clear of the child throughout the pull-over");
  assert.equal(world.violations.collisions, 0, "no collision while held short");
  assert.equal(world.ego.x + FRONT < child.x - 1, true, "the car stays short of the child");
  assert.equal(lateralOf(world) >= 0.2, true, `pulled over (${lateralOf(world).toFixed(2)} m right)`);
  assert.equal(drawLevel(world, ev), 0, "yields as the ambulance draws level");
}

{
  // Let go by the child while still rolling (Kitsilano city s1-3, Rules), the car aims as far over as a plan
  // for its own stop gives, not as little as the short run to the child allowed.
  const moved = (child) => {
    const { world } = setup({ room: 9, v: 1.5, tight: false });
    world.crowd.list = child ? [standingChild("kid_ball_4", world.ego.x + FRONT + 5.5)] : [];
    const first = pullOver(world).snap.emergency;
    world.crowd.list = [];
    world.ego.x += 0.3;
    return { first, then: pullOver(world).snap.emergency };
  };
  const held = moved(true),
    free = moved(false);
  assert.equal(held.first.held, true, "held short of the child at first");
  assert.equal(held.first.offset_m < free.then.offset_m - 0.05, true, "aimed less far over while held");
  assert.equal(held.then.held === undefined, true, "then let go");
  assert.equal(
    Math.abs(held.then.offset_m - free.then.offset_m) < 1e-9,
    true,
    `as far over as with no child (${held.then.offset_m.toFixed(2)} m, ${free.then.offset_m.toFixed(2)} m)`,
  );
}

function childApproach() {
  const { world, ev, parked } = setup({ room: 8, v: 1.5, tight: false });
  return { world, ev, parked, child: standingChild("kid_ball_5", world.ego.x + FRONT + 7) };
}

{
  // Rolling another metre straight ahead while held, the original offset would clip kerb_1308's margin.
  const { world, child } = childApproach();
  world.crowd.list = [child];
  const first = pullOver(world);
  assert.equal(first.snap.emergency.held, true, "the child shortens the run to the stop");
  assert.equal(first.reject, null, "a pull-over is available when the child steps out");
  world.ego.x += 1;
  const { snap, reject } = pullOver(world);
  assert.equal(snap.emergency.held, true, "still held by the same child");
  assert.equal(reject, null, "a pull-over is still available beside the parked cars");
  assert.equal(
    snap.emergency.offset_m > 0 && snap.emergency.offset_m < first.snap.emergency.offset_m,
    true,
    "the shorter run still lets the car steer right, but less far",
  );
}

// Held short by a child standing in the road beside the parked cars, then let go by them (they have crossed) with
// 3.5 m left to the stop the call gave (Kitsilano city s1-3, Rules: let go with 4.5 m left, the car stopped
// 0.197 m over and the audit, which had taken the 8 m run the car had when the call came, asked 0.2 m). The car
// pulls over clear of the parked cars in the run it has left, and the audit asks no more than the reach the
// pull-over is planned to for that run. Standing unmoved once let go still fails to yield.
async function letGo(move) {
  const { world, ev, parked, child } = childApproach();
  const stop = world.evYield.stop;
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(move);
  const fleet = { vehicles: world.npcs, step() {} };
  let touched = false,
    held = false,
    left = null,
    planned = null,
    tight = null,
    called = null;
  for (let k = 0; k < 14 * 60; k++) {
    if (!move && world.ego.v > 0) world.ego.v = Math.max(0, world.ego.v - 3 / 60);
    // (the child runs into the road just after the call)
    if (k === 1) world.crowd.list = [child];
    stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    called ??= world.evCalls.get(ev.id)?.reach ?? null;
    held ||= autopilot.snap?.emergency?.held === true;
    touched ||= parked.some((car) => obbOverlap(world.ego.obb(), car.obb(), 0));
    // stopped short of the child: they cross out of the road
    if (left === null && world.t > 1 && Math.abs(world.ego.v) < 0.05) {
      left = stop - (world.route.project(world.ego.x, world.ego.y, world.route.hint).s + FRONT);
      world.crowd.list = [];
    }
    if (left !== null && planned === null && autopilot.snap?.emergency && !autopilot.snap.emergency.held) {
      planned = autopilot.snap.emergency.offset_m;
      tight = autopilot.snap.emergency.steer_at_stop;
    }
  }
  const reach = world.evCalls.get(ev.id)?.reach ?? null;
  return { world, ev, touched, held, left, planned, tight, called, reach };
}
{
  const run = await letGo(true);
  assert.equal(run.held, true, "held short of the child first");
  assert.equal(run.left > 2.5 && run.left < 4.5, true, `let go with a short run left (${run.left?.toFixed(2)} m)`);
  assert.equal(
    run.reach < run.called - 1e-9,
    true,
    `the audit asks for less than the call's reach (${run.called.toFixed(2)} -> ${run.reach.toFixed(2)} m)`,
  );
  assert.equal(run.tight, true, "finishing its move as it stops");
  assert.equal(
    Math.abs(run.planned - run.reach) < 0.03,
    true,
    `the reach the pull-over is planned to, for the run left (${run.planned.toFixed(2)}, ${run.reach.toFixed(2)} m)`,
  );
  assert.equal(run.touched, false, "clear of the parked cars");
  assert.equal(Math.abs(run.world.ego.v) < 0.05, true, "stopped");
  const lateral = lateralOf(run.world);
  assert.equal(lateral >= run.reach - 0.1, true, `pulled over as far as it can (${lateral.toFixed(2)} m)`);
  assert.equal(drawLevel(run.world, run.ev), 0, `yields as the ambulance draws level (${lateral.toFixed(2)} m)`);
  const still = await letGo(false);
  assert.equal(still.left !== null, true);
  assert.equal(drawLevel(still.world, still.ev), 1, "standing unmoved in its lane once let go is a failure to yield");
}

function childQueue(gap) {
  const { world, ev } = setup({ gap, room: 9, tight: false });
  const child = standingChild("kid_ball_2", world.ego.x + FRONT + 1.5 + 0.3);
  world.crowd.list = [child];
  const { snap, reject } = pullOver(world);
  assert.equal(snap.emergency.held, true);
  assert.equal(reject, null, `holding still is offered (${reject})`);
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  assert.equal(world.evCalls.get(ev.id)?.stoppedInQueue?.id, child.id, "the child holds the car at the call");
  return { world, ev };
}

{
  // With no room beside the parked cars, the car can neither pull over nor drive on.
  const { world, ev } = childQueue(0.45);
  world.t = 15;
  assert.equal(drawLevel(world, ev), 0, "holding still with the child in front is yielding");
}

// With room to steer, the same call allows four seconds to pull over once the child has crossed.
for (const [release, expected, why] of [
  [null, 0, "still held by the child"],
  [15.3, 0, "3.9 s after the child left"],
  [15.1, 1, "4.1 s after the child left"],
]) {
  const { world, ev } = childQueue(0.73);
  if (release !== null) {
    world.t = release;
    world.crowd.list = [];
    auditEmergency(world, world.roadInfo());
    assert.equal(world.evCalls.get(ev.id)?.since, 10, "the ambulance is still on the original call");
  }
  world.t = 19; // drawLevel passes the car at 19.2 s
  assert.equal(drawLevel(world, ev), expected, `standing unmoved, ${why}`);
}
process.exit(0);
