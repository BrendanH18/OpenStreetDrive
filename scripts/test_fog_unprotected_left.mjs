// With only 28 m of sight, a gap in traffic moving at 11 m/s is too short to assess from the usual
// left-turn waiting point.
import assert, { assertFields } from "./safe_assert.mjs";
import { resample, uncontrolledPack } from "./junction_fixtures.mjs";
import { MapData, joinLanes } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { World } from "../static/js/sim/world.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { stepWorld } from "../static/js/sim/step.js";
import { Visibility } from "../static/js/sim/visibility.js";
import { Autopilot } from "../static/js/brain/brain.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { decisionWhy } from "../static/js/ui/decision-why.js";
import { decide, startDelayedCruise } from "./drive_checks.mjs";

// A four-way junction without a sign or signal at (0, 0); the car comes from the west on the major
// road and turns left to the north. One lane each way, 50 km/h.
const ARM = 150,
  LINE = ARM - 8,
  HALF = 1.6;
function junction() {
  const map = new MapData(uncontrolledPack(ARM, LINE));
  const polyline = resample(joinLanes(map.lane("w_in", 0).pts, map.lane("n_out", 0).pts));
  return { map, route: { id: "left", polyline, edges: ["w_in", "n_out"], turns: [], start_s: 0, goal_s: 160 } };
}

const { map, route } = junction();
const round = (x) => Math.round(x * 100) / 100;

// The car's front bumper `back` metres west of the junction centre at `v` m/s; oncoming cars (x
// metres east of the junction, speed) come west in the far lane. One that `brakes` slows hard for
// the car's body in its lane once it is within the fog's 28 m, as a driver who sees it would; one
// that does not shows whether the car kept clear of its path by itself.
function setup(weather, { back = 60, v = 10, oncoming = [], brakes = false } = {}) {
  const world = new World(map, { parked: 0, pedestrians: 0, weather });
  const front = world.ego.spec.length - world.ego.spec.rearOverhang;
  Object.assign(world.ego, { x: -back - front, y: -HALF, psi: 0, v });
  world.route = new Route(route, map, world.ego.spec);
  world.destination = world.route.endPoint();
  world.npcs = oncoming.map(([x, speed], k) =>
    Object.assign(new Vehicle(x, HALF, Math.PI, speed), { id: `oncoming_${k}` }),
  );
  world._road = world.roadInfo();
  world.resetContactHistory();
  const autopilot = new Autopilot(world);
  const fleet = {
    step(dt) {
      for (const n of world.npcs) {
        if (brakes) {
          const ego = world.ego.obb(),
            ahead = n.x - (ego.center[0] + ego.halfLength);
          if (Math.abs(ego.center[1] - n.y) < 2.6 && ahead > 0 && ahead < 28) n.v = Math.max(0, n.v - 6 * dt);
        }
        n.x -= n.v * dt;
      }
    },
  };
  return { world, fleet, autopilot, front };
}

// Closed loop with Rules until the car is 30 m up North Street, or 60 s.
async function drive(weather, options) {
  const ctx = setup(weather, options);
  const { world, autopilot, front } = ctx;
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const dt = 1 / 30;
  let slowest = Infinity;
  for (let i = 0; i < 60 / dt && world.ego.y < 30; i++) {
    stepWorld(ctx, dt, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    const frontX = world.ego.x + Math.cos(world.ego.psi) * front;
    if (frontX > -12 && frontX < -2) slowest = Math.min(slowest, world.ego.v);
  }
  return {
    t: world.t,
    through: world.ego.y >= 30,
    slowest,
    collisions: world.violations.collisions,
    failed: world.violations.failed_to_yield,
    crawling: world.sightCrawl !== null,
  };
}

let waitS = null;
{
  // Nobody about. 30 m short of the junction at 10 m/s in fog the car must be slowing by now to stop
  // at the wait point, and the oncoming lane beyond 28 m is out of sight.
  const { world } = setup("fog", { back: 30 });
  const { snap, candidates } = decide(world);
  const o = snap.intersection.oncoming;
  assertFields(snap.intersection, { control: "uncontrolled", turn: "left" });
  assert.equal(o !== null, true, "an oncoming lane it cannot see along is not an empty one");
  assert.equal(o.id, null);
  assert.equal(o.view.hidden_by, null, "nothing hides it but the fog");
  // (from 34 m back it sees none of it yet)
  assert.ok(o.view.sight_m >= 0 && o.view.sight_m < 1, `it sees ${round(o.view.sight_m)} m along it`);
  assert.ok(o.bumper_to_yield_m > 20 && o.bumper_to_yield_m < 30, `wait point ${round(o.bumper_to_yield_m)} m ahead`);
  waitS = o.yield_s_route;
  assert.ok(snap.target.v < 9, `slowing as for a stop there: ${round(snap.target.v)} m/s`);
  assert.ok(candidates.some((c) => c.id === "stop_for_oncoming" && !c.reject));
  assert.equal(snap.intersection.blind_approach, undefined, "the walking-pace ceiling starts 24 m out");
  // Nearer, the ceiling brings it down to walking pace where the stop zone starts.
  const nearer = setup("fog", { back: 18, v: 7 }).world;
  const n = decide(nearer);
  const ceiling = n.snap.intersection.blind_approach?.speed_mps;
  assert.ok(ceiling > 1.5 && ceiling < 7, `the walking-pace ceiling is on its way down: ${round(ceiling)} m/s`);
  assert.equal(n.snap.intersection.blind_approach.for, "oncoming");
  assert.equal(
    n.candidates.filter((c) => c.law.kind === "lane").every((c) => c.law.vTarget <= ceiling),
    true,
    "no lane law goes faster",
  );
}

{
  // Further back there is no need yet; inside the stop zone the hold gives way to a walking pace.
  const far = setup("fog", { back: 70 }).world;
  assert.equal(buildSnapshot(far).intersection?.oncoming ?? null, null, "not yet within stopping distance");
  const near = setup("fog", { back: 5, v: 1.5 });
  const i = buildSnapshot(near.world).intersection;
  assert.equal(i.oncoming, null, "in the stop zone it goes by what it sees");
  assert.equal(i.blind_approach.speed_mps, 1.5, "at walking pace");
  assert.equal(near.world.sightCrawl, null, "reading a snapshot does not latch the approach");
  near.autopilot.setBrain("rules");
  near.autopilot.setEnabled(true);
  stepWorld(near, 1 / 60, 0);
  const decision = near.autopilot.lastDecision;
  assert.equal(decision.motion, "drive");
  assert.equal(near.autopilot.executing.law.vTarget, 1.5);
  assert.equal(decisionWhy(decision), "", "the walking-pace cap is not a clear road at the limit");
  // In clear daylight nothing changes: no hold, no ceiling.
  for (const back of [70, 40, 30, 20, 10, 5]) {
    const { world } = setup("dry", { back, v: back > 10 ? 10 : 4 });
    const s = buildSnapshot(world).intersection;
    assert.equal(s?.oncoming ?? null, null, `dry, ${back} m`);
    assert.equal(s?.blind_approach, undefined, `dry, ${back} m`);
  }
}

{
  // A building between the car and the oncoming lane in clear daylight holds it the same way.
  const { world } = setup("dry", { back: 30 });
  const pts = [
    [10, -1.5],
    [12, -1.5],
    [12, 0.2],
    [10, 0.2],
  ];
  world.visibility = new Visibility({ pack: { buildings: [{ h: 6, pts }] } });
  const o = buildSnapshot(world).intersection.oncoming;
  assert.equal(o !== null && o.id === null && o.view.hidden_by === null, true, "a building hides the oncoming lane");
}

// Closed loop: an oncoming car at 11.1 m/s, from x metres east, through the moment the car turns.
let alone = 0;
{
  const fog = await drive("fog", {});
  const dry = await drive("dry", {});
  for (const result of [fog, dry]) {
    assert.equal(result.through, true);
    assert.ok(Number.isFinite(result.slowest), "sampled the approach to the turn");
    assert.equal(result.collisions + result.failed, 0);
  }
  assert.ok(fog.slowest < 1.6, `in fog it comes up to the wait point at walking pace: ${round(fog.slowest)} m/s`);
  assert.equal(fog.crawling, false, "past the wait point the crawl is over");
  assert.ok(dry.slowest > 6, `in daylight it turns at ${round(dry.slowest)} m/s, as before`);
  alone = fog.t;
  console.log(
    `✓ with nothing coming it takes the fog left in ${round(fog.t)} s, ${round(fog.t - dry.t)} s longer than by day`,
  );
}
{
  // Without the fix the car collided with or cut off this car for 8 of these 24 starts.
  let waited = 0;
  for (let x = 60; x <= 129; x += 3) {
    const r = await drive("fog", { oncoming: [[x, 11.1]] });
    assert.equal(r.collisions, 0, `from ${x} m: collision`);
    assert.equal(r.failed, 0, `from ${x} m: cut off the oncoming car`);
    assert.equal(r.through, true, `from ${x} m: turned`);
    if (r.t > alone + 0.5) waited++;
  }
  assert.ok(waited >= 8, `it waited for the car it saw coming out of the fog (${waited} of 24)`);
}
{
  // What 28 m of sight leaves: a car just beyond it when the car turns from its creep. A driver who
  // sees the car in its path brakes, and no one collides.
  const r = await drive("fog", { oncoming: [[156, 11.1]], brakes: true });
  assertFields(r, { collisions: 0, through: true });
}

{
  // A decision still pending cannot carry speed up to the wait point: the ceiling applies to the law
  // the car is executing, physics step by physics step.
  const ctx = setup("fog", { back: 45, v: 9 });
  const { world, front } = ctx;
  const release = await startDelayedCruise(ctx, (law) => law.stopAtRoute === undefined);
  let atWait = null;
  for (let k = 0; k < 30 * 60 && atWait === null; k++) {
    stepWorld(ctx, 1 / 60, world.t * 1000);
    const s = world.route.project(world.ego.x, world.ego.y, world.route.hint).s + front;
    if (s >= waitS) atWait = world.ego.v;
  }
  await release();
  assert.ok(atWait !== null && atWait < 1.6, `walking pace at the wait point: ${round(atWait)} m/s`);
}
process.exit(0);
