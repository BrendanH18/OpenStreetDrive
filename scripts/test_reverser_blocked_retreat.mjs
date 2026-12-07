// A car backing out of a driveway that a stopped car blocks gives up and drives back in: Ottawa
// route s2-2 (seed 2, city, Nepean Street) stalled for good when the driven car, which only saw the
// car backing out as it came out, stopped 1.2 m short of its tail, in the room it needed to finish.
// The car backing out could not go on and the driven car could not pass, so neither moved.
// node --experimental-default-type=module scripts/test_reverser_blocked_retreat.mjs
import fs from "node:fs";
import assert from "./safe_assert.mjs";

globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { CAR } = await import("../static/js/sim/vehicle.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const RV = await import("../static/js/sim/driveway-reversers.js");

const root = new URL("../data/maps/", import.meta.url);
const pack = JSON.parse(fs.readFileSync(new URL("a53c5bcf6438.v6.pack.json", root)));
for (const name of [
  "transit",
  "crossings",
  "zones",
  "rail",
  "calming",
  "scrambles",
  "buslanes",
  "restrictions",
  "contraflow",
  "driveways",
  "parks",
]) {
  const url = [2, 1].map((v) => new URL(`a53c5bcf6438.${name}.v${v}.json`, root)).find((u) => fs.existsSync(u));
  if (url) pack[name] = JSON.parse(fs.readFileSync(url));
}
const map = new MapData(pack);
const D = map.driveways.find((d) => d.side === "right" && RV.drivewayGeometry(map, d, CAR));
const geo = RV.drivewayGeometry(map, D, CAR);

setWeather("dry");
const world = new World(map, { seed: 3, parked: 0, pedestrians: 0, driveways: true, hazards: false });
const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
world.parked.nextDoor = 1e9;
fleet.nextPark = 1e9;
fleet.nextPull = 1e9;
world.driveways.target = 0;
const ctx = { world, fleet, autopilot: { enabled: false, step() {} } };
const step = () => stepWorld(ctx, 1 / 60, world.t * 1000);
const run = (cond, seconds) => {
  for (let k = 0; k < seconds * 60; k++) {
    step();
    if (cond()) return true;
  }
  return false;
};

// The driven car stands well back, as a car waiting short of it does, until the car is backing out.
const lane = geo.lane;
const standAt = (s) => {
  world.placeOnLane(lane, s);
  world.ego.v = 0;
};
standAt(Math.max(1, geo.laneS - 60));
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
  looked = false,
  maxBack = 0;
const retreated = run(() => {
  sawRetreat ||= r.retreat;
  if (r.retreat) maxBack = Math.max(maxBack, r.ps);
  looked = r.phase === "look";
  return looked;
}, 40);
assert.equal(
  sawRetreat,
  true,
  `it never gave up: ${r.phase} ps ${r.ps.toFixed(2)} of ${geo.sEnd.toFixed(2)} v ${r.v.toFixed(2)} blockedS ${r.blockedS?.toFixed(1)} t ${world.t.toFixed(1)}`,
);
assert.equal(retreated, true, `it was ${r.phase} at ps ${r.ps.toFixed(2)}`);
assert.equal(r.ps < geo.sCheck + 0.5, true, `back at ps ${r.ps.toFixed(2)}, looks from ${geo.sCheck.toFixed(2)}`);
assert.equal(r.retreat, false);
assert.equal(r.reverseLamps, true);
assert.equal(world.violations.collisions || 0, 0);
assert.equal(Math.hypot(world.ego.x - egoX, world.ego.y - egoY) < 0.01, true);
// (it went forward, not backward, on the way: its speed never went below zero in the retreat)
assert.equal(r.v >= 0, true);

// Standing in its way for good, it stays in the driveway and does not keep coming out at the car.
let outAgain = false;
run(() => {
  outAgain ||= r.phase === "out" && r.ps > geo.sCheck + 1;
  return false;
}, 6);
assert.equal(outAgain, false, "it backed out toward the car again");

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
  const w = new World(map, { seed: 3, parked: 0, pedestrians: 0, driveways: true, hazards: false });
  const f = new NpcFleet(w, { count: 0, bikes: 0, seed: 5 });
  w.parked.nextDoor = 1e9;
  f.nextPark = 1e9;
  f.nextPull = 1e9;
  w.driveways.target = 0;
  w.placeOnLane(lane, Math.max(1, geo.laneS - 60));
  const q = w.driveways.place(D);
  let gaveUp = false;
  for (let k = 0; k < 40 * 60 && q.phase !== "gone"; k++) {
    stepWorld({ world: w, fleet: f, autopilot: ctx.autopilot }, 1 / 60, w.t * 1000);
    gaveUp ||= q.retreat;
  }
  assert.equal(q.phase, "gone");
  assert.equal(gaveUp, false);
}
// A retreat stops for anything in the way it is going, forward toward where it looked from: with a
// body standing where it would drive back to, it holds short of it instead of driving into it.
{
  const w = new World(map, { seed: 3, parked: 0, pedestrians: 0, driveways: true, hazards: false });
  const f = new NpcFleet(w, { count: 0, bikes: 0, seed: 5 });
  w.parked.nextDoor = 1e9;
  f.nextPark = 1e9;
  f.nextPull = 1e9;
  w.driveways.target = 0;
  const stepW = () => stepWorld({ world: w, fleet: f, autopilot: ctx.autopilot }, 1 / 60, w.t * 1000);
  const stand = (s) => {
    w.placeOnLane(lane, s);
    w.ego.v = 0;
  };
  stand(Math.max(1, geo.laneS - 60));
  const q = w.driveways.place(D);
  let k = 0;
  for (; k < 30 * 60 && q.phase !== "out"; k++) stepW();
  stand(at + 0.2);
  for (k = 0; k < 20 * 60 && !q.retreat; k++) stepW();
  assert.equal(q.retreat, true, "it never began to retreat");
  const box = RV.poseBox(geo.path, geo.sCheck, CAR);
  const body = { x: box.center[0], y: box.center[1], v: 0, kind: "car", obb: () => box };
  const near = w.parked.near.bind(w.parked);
  w.parked.near = (x, y, radius) => [...near(x, y, radius), body];
  let hit = false;
  for (k = 0; k < 8 * 60; k++) {
    stepW();
    hit ||= obbOverlap(q.obb(), box, 0);
  }
  w.parked.near = near;
  assert.equal(hit, false, `the retreat drove into a body in its way (ps ${q.ps.toFixed(2)})`);
  assert.equal(q.retreat && Math.abs(q.v) < 0.05, true, `it did not hold short: ${q.phase} v ${q.v.toFixed(2)}`);
}
// A body in its way that the lane check passes over (a car stopped across the driveway's mouth, not
// on or along the lane) holds it on its way out but never while it looks: it used to back out, wait,
// retreat and look over and over. It retreats once, waits where it looked from while that body stays,
// and backs out once it has gone.
{
  const w = new World(map, { seed: 3, parked: 0, pedestrians: 0, driveways: true, hazards: false });
  const f = new NpcFleet(w, { count: 0, bikes: 0, seed: 5 });
  w.parked.nextDoor = 1e9;
  f.nextPark = 1e9;
  f.nextPull = 1e9;
  w.driveways.target = 0;
  const stepW = () => stepWorld({ world: w, fleet: f, autopilot: ctx.autopilot }, 1 / 60, w.t * 1000);
  w.placeOnLane(lane, Math.max(1, geo.laneS - 60));
  w.ego.v = 0;
  // (across its way, 2.5 m clear of its rear bumper where it looks from)
  const sB = geo.sCheck + CAR.rearOverhang + CAR.width / 2 + 2.5;
  assert.equal(sB < geo.sEnd, true, `the way out is too short: ${geo.sEnd.toFixed(2)}`);
  const [bx, by] = geo.path.pointAt(sB);
  const box = {
    center: [bx, by],
    heading: geo.path.headingAt(sB) + Math.PI / 2,
    halfLength: CAR.length / 2,
    halfWidth: CAR.width / 2,
  };
  const body = { x: bx, y: by, v: 0, kind: "car", obb: () => box };
  const near = w.parked.near.bind(w.parked);
  w.parked.near = (x, y, radius) => [...near(x, y, radius), body];
  const q = w.driveways.place(D);
  let retreats = 0,
    was = false,
    hit = false;
  for (let k = 0; k < 40 * 60; k++) {
    stepW();
    if (q.retreat && !was) retreats++;
    was = q.retreat;
    hit ||= obbOverlap(q.obb(), box, 0);
  }
  assert.equal(hit, false, "it drove into the body across its way");
  assert.equal(retreats, 1, `it retreated ${retreats} times while the body stayed`);
  assert.equal(q.phase, "look", `it was ${q.phase}`);
  assert.equal(q.ps < geo.sCheck + 0.5, true, `it waits where it looked from: ps ${q.ps.toFixed(2)}`);
  // (gone: it backs out and drives off)
  w.parked.near = near;
  let gone = false;
  for (let k = 0; k < 40 * 60 && !gone; k++) {
    stepW();
    gone = q.phase === "gone";
  }
  assert.equal(gone, true, `once the body has gone it backs out: ${q.phase}`);
  assert.equal(w.violations.collisions || 0, 0);
}
console.log("reverser blocked retreat checks passed");
process.exit(0);
