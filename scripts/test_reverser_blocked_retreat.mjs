// Ottawa s2-2 on Nepean Street. A 1.2 m gap behind a reversing car forced it to retreat.
import { fixtureMap } from "./drive_lab_maps.mjs";
import { offstageFleet } from "./drive_setup.mjs";
import { runUntil } from "./drive_steps.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import { buildSnapshot, desiredSpeed } from "../static/js/brain/sensors.js";
import { sampleCandidates } from "../static/js/brain/candidates.js";
import { buildQuestions, toJevState } from "../static/js/brain/state.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { Route } from "../static/js/map/route.js";
import { CAR, Vehicle } from "../static/js/sim/vehicle.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import * as RV from "../static/js/sim/driveway-reversers.js";
import driveways from "../static/js/sim/features/driveways.js";

const map = fixtureMap("a53c5bcf6438");
const D = map.driveways.find((d) => d.side === "right" && RV.drivewayGeometry(map, d, CAR));
const geo = RV.drivewayGeometry(map, D, CAR);

function freshDrive() {
  const { world, fleet } = offstageFleet(map, 5, { seed: 3, driveways: true, hazards: false });
  world.parked.nextDoor = Infinity;
  world.driveways.target = 0;
  const ctx = { world, fleet, autopilot: { enabled: false, step() {} } };
  const stand = (s) => {
    world.placeOnLane(geo.lane, s);
    world.ego.v = 0;
  };
  stand(Math.max(1, geo.laneS - 60));
  return { world, stand, run: (cond, seconds) => runUntil(ctx, cond, seconds) };
}

function parkBlocker(world, s, across = false) {
  const [x, y] = geo.path.pointAt(s);
  const psi = geo.path.headingAt(s) + (across ? Math.PI / 2 : Math.PI);
  // Across the driveway, centre the body on the path. Along it, put the rear axle there.
  const d = across ? CAR.length / 2 - CAR.rearOverhang : 0;
  const car = new Vehicle(x - Math.cos(psi) * d, y - Math.sin(psi) * d, psi);
  world.parked.add(Object.assign(car, { id: "blocker", stay: true }));
  return car;
}

// Observe the same retreat from farther up the lane without moving the car that blocked it.
function checkRetreat(r) {
  const { world, stand } = freshDrive();
  stand(Math.max(1, geo.laneS - 24));
  world.route = new Route(routeFromLanes(map, [geo.lane]), map);
  world.driveways.cars.push(r);
  const snap = buildSnapshot(world);
  assert.equal(snap.reversing_vehicle?.phase, "returning_to_driveway");
  assert.equal(snap.reversing_vehicle.wait, true);
  for (const view of [snap, null]) assert.match(RV.reverserNotice(view, world).text, /RETURNING TO DRIVEWAY/);
  assert.match(driveways.perceptionLine(snap).text, /returning to driveway/);
  const state = toJevState(snap, []);
  assertFields(state.reversing_vehicle, { reverse_lights: false, returning_to: "a driveway on the right" });
  assert.equal("backing_out_of" in state.reversing_vehicle, false);
  assert.match(state.reversing_vehicle.now, /driving forward/);
  // The ordinary following cap can already be lower than the driveway's stop speed.
  assert.ok(desiredSpeed({ ...snap, following: null }).reasons.includes("car returning to a driveway"));
  const { motion } = buildQuestions(snap, []).questions;
  assert.match(motion.instructions, /driving forward.*wait until the lane is clear/);
  assert.match(motion.criteria.stop, /clear the lane as it returns/);
  const yielding = sampleCandidates(snap, world).find((c) => c.id === "yield_to_reversing");
  assert.match(yielding.speed, /stop until the car clears the lane/);

  // The veto needs a metre. The audit allows another 10 cm of slack.
  const sim = driveways.sim.run(world, snap);
  for (const gap of [1.2, 0.95, 0.5]) {
    const offset = CAR.width + gap;
    Object.assign(world.ego, {
      x: r.x + Math.sin(r.psi) * offset,
      y: r.y - Math.cos(r.psi) * offset,
      psi: r.psi,
      v: 2,
    });
    sim.start();
    sim.near(world.ego, world.ego.obb(), r, r.obb());
    assert.equal(sim.reject({ law: { kind: "lane" } }), gap < 1 ? "passes_reversing_vehicle_too_close" : null);
    RV.auditReversers(world);
    const pass = world.events.find((e) => e.reason === "close_pass" && e.with === r.id);
    assert.equal(pass?.clearance_m, gap < 0.9 ? gap : undefined);
  }
}

// The driven car stands well back, as a car waiting short of it does, until the car is backing out.
const { world, run, stand: standAt } = freshDrive();
const r = world.driveways.place(D);
assert.equal(
  run(() => r.phase === "out", 30),
  true,
);

// Then it stops where its tail would hit it: the nearest place whose body is within the car's blocking
// margin of the room at the end of the way out.
const end = RV.poseBox(geo.path, geo.sEnd, CAR);
let at = null;
for (let s = geo.laneS - 25; s < geo.laneS; s += 0.05) {
  standAt(s);
  if (obbOverlap(end, world.ego.obb(), 0.4)) {
    at = s;
    break;
  }
}
assert.notEqual(at, null);
standAt(at + 0.2);
const egoX = world.ego.x,
  egoY = world.ego.y;

let sawRetreat = false,
  movedForward = false;
const retreated = run(() => {
  if (r.retreat) {
    assert.ok(r.v >= 0, `negative retreat speed at ${world.t}: ${r.v}`);
    assert.equal(r.reverseLamps, false);
    movedForward ||= r.v > 0;
    if (!sawRetreat) checkRetreat(r);
    sawRetreat = true;
  }
  return r.phase === "look";
}, 40);
assert.equal(
  sawRetreat,
  true,
  `it never gave up: ${r.phase} ps ${r.ps.toFixed(2)} of ${geo.sEnd.toFixed(2)} v ${r.v.toFixed(2)} blockedS ${r.blockedS?.toFixed(1)} t ${world.t.toFixed(1)}`,
);
assert.equal(retreated, true, `it was ${r.phase} at ps ${r.ps.toFixed(2)}`);
assert.equal(r.ps < geo.sCheck + 0.5, true, `back at ps ${r.ps.toFixed(2)}, looks from ${geo.sCheck.toFixed(2)}`);
assertFields(r, { retreat: false, reverseLamps: true });
assert.equal(world.violations.collisions || 0, 0);
assert.equal(Math.hypot(world.ego.x - egoX, world.ego.y - egoY) < 0.01, true);
assert.equal(movedForward, true, "the car drove forward to the driveway");

// Standing in its way for good, it stays in the driveway and does not keep coming out at the car.
assert.equal(
  run(() => r.phase === "out" && r.ps > geo.sCheck + 1, 6),
  false,
  "it backed out toward the car again",
);

// Once the car has gone on, it backs out and drives off as traffic.
standAt(geo.laneS + 25);
assert.equal(
  run(() => r.phase === "gone", 40),
  true,
  `it was ${r.phase}`,
);
assert.equal(world.violations.collisions || 0, 0);

// A car that is not in its way never makes it retreat.
{
  const { world: w, run } = freshDrive();
  const q = w.driveways.place(D);
  run(() => q.retreat || q.phase === "gone", 40);
  assertFields(q, { phase: "gone", retreat: false });
}
// A retreat stops for anything in the way it is going, forward toward where it looked from: with a
// body standing where it would drive back to, it holds short of it instead of driving into it.
{
  const { world: w, run, stand } = freshDrive();
  const q = w.driveways.place(D);
  assert.ok(run(() => q.phase === "out", 30));
  stand(at + 0.2);
  assert.ok(
    run(() => q.retreat, 20),
    "it never began to retreat",
  );
  const box = parkBlocker(w, geo.sCheck).obb();
  const hit = run(() => obbOverlap(q.obb(), box, 0), 8);
  assert.equal(hit, false, `the retreat drove into a body in its way (ps ${q.ps.toFixed(2)})`);
  assert.equal(q.retreat && Math.abs(q.v) < 0.05, true, `it did not hold short: ${q.phase} v ${q.v.toFixed(2)}`);
}
// A body in its way that the lane check passes over (a car stopped across the driveway's mouth, not
// on or along the lane) holds it on its way out but never while it looks: it used to back out, wait,
// retreat and look over and over. It retreats once, waits where it looked from while that body stays,
// and backs out once it has gone.
{
  const { world: w, run } = freshDrive();
  // (across its way, 2.5 m clear of its rear bumper where it looks from)
  const sB = geo.sCheck + CAR.rearOverhang + CAR.width / 2 + 2.5;
  assert.equal(sB < geo.sEnd, true, `the way out is too short: ${geo.sEnd.toFixed(2)}`);
  const body = parkBlocker(w, sB, true);
  const box = body.obb();
  const q = w.driveways.place(D);
  let retreats = 0,
    was = false;
  const hit = run(() => {
    if (q.retreat && !was) retreats++;
    was = q.retreat;
    return obbOverlap(q.obb(), box, 0);
  }, 40);
  assert.equal(hit, false, "it drove into the body across its way");
  assert.equal(retreats, 1, `it retreated ${retreats} times while the body stayed`);
  assert.equal(q.phase, "look", `it was ${q.phase}`);
  assert.equal(q.ps < geo.sCheck + 0.5, true, `it waits where it looked from: ps ${q.ps.toFixed(2)}`);
  // (gone: it backs out and drives off)
  assert.ok(w.parked.remove(body));
  const gone = run(() => q.phase === "gone", 40);
  assert.equal(gone, true, `once the body has gone it backs out: ${q.phase}`);
  assert.equal(w.violations.collisions || 0, 0);
}
process.exit(0);
