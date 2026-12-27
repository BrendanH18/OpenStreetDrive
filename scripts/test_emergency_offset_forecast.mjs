// City dry s1-8 at 150 s. A fire truck's forecast must cover its held line and the opening it is
// steering toward.
import assert from "node:assert/strict";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { parkingStreet } from "../static/tests/straight-roads.js";
import { projectPoint, cumulative } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, FIRE_TRUCK } from "../static/js/sim/vehicle.js";
import { EV_SQUEEZE_M } from "../static/js/sim/emergency.js";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { freeDriveOptions } from "../static/js/sim/free-drive.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const map = fixtureMap(names.kitsilano),
  opts = freeDriveOptions(new URLSearchParams({ park: "0" }));
const w = new World(map, { seed: 754945, ...opts.world, pedestrians: 0 });
Object.assign(w.ego, { x: -341.54937258449326, y: -92.46876863583265, psi: -1.5907947512244291, v: 0 });
const f = new NpcFleet(w, { count: 0, bikes: 0 });
f.nextPull = f.nextPark = Infinity;
const n = Object.assign(
  new Vehicle(-338.8532757110691, -66.02121313000883, -1.476982132975999, 8.501921907426286, FIRE_TRUCK),
  {
    id: "fire",
    kind: "fire_truck",
    siren: true,
    side: -3.0333333333333283,
    age: 43.3,
    v0: 11.205,
    delta: 0.024200825019478556,
    a: 0.3223271326305107,
    vy: 0.10038717935379193,
    r: 0.0483994014509405,
    ax: 0.32447676597895664,
    latAccel: 0.15126041062518758,
    frozen: 0,
    waiting: 0,
    blockedFor: 0,
    stopMem: new StopMemory(),
    driver: { aMax: 1.53, b: 3, s0: 3, T: 0.9, react: 0.3, lcRate: 0 },
    path: new NpcPath(map, () => 0.5),
  },
);
const lane = map.lane("e553", 0);
n.path.start(lane.edge, 0, projectPoint(lane.pts, lane.cum, [n.x, n.y]).s, [["e350", 0]]);
// Retain the short entry blend and edge distances from the observed path.
n.path.pts = [
  [-340.26623700716885, -17.33020923666664],
  [-340.1262908217751, -18.75096355126132],
  [-340.0996633744311, -20.224347876854743],
  [-341.86, -108.13],
  [-344.4620551013662, -204.51999736812644],
  [-344.4214995202409, -205.97698221326146],
  [-344.21887704741476, -207.3490292526159],
  [-343.85418768288787, -208.63613848618968],
  [-343.3274314266602, -209.8383099139828],
  [-342.63860827873185, -210.95554353599533],
  [-341.78771823910273, -211.9878393522272],
  [-340.77476130777285, -212.93519736267845],
  [-339.5997374847422, -213.79761756734905],
  [-336.9, -215.56],
  [-333.4, -216.88],
  [-178.14, -220.59],
];
n.path.cum = cumulative(n.path.pts);
n.path.length = n.path.cum.at(-1);
n.path.s = 48.52321395722591;
n.path.edges = [
  {
    id: "e553",
    lane: 0,
    sStart: -0.95676291207229,
    sEnd: 90.82453102147726,
    control: { type: "signal", id: "sig12", s_line: 83.9, group: "B" },
    to: "n11186338645",
    limit: 8.3,
  },
  {
    id: "e350",
    lane: 0,
    sStart: 90.82453102147726,
    sEnd: 192.36150753742447,
    control: null,
    to: "n249634282",
    limit: 8.3,
  },
  {
    id: "e445",
    lane: 0,
    sStart: 192.36150753742447,
    sEnd: 360.50819983038156,
    control: null,
    to: "n250887920",
    limit: 8.3,
  },
];
f.vehicles.push(n);
// Replay the observed short creep while the truck selects a gap. Signal phase uses sim time.
w.t = 150;
const observed = [
  [-341.54937258449326, -92.46876863583265, -1.5907947512244291, 0],
  [-341.54937258449326, -92.46876863583265, -1.5907947512244291, 0],
  [-341.5496102218982, -92.48053202008812, -1.5912318199338196, 0.09700572956807987],
  [-341.5538112144959, -92.65859684686636, -1.5975508900425943, 0.1217471924990848],
  [-341.5551425840211, -92.70691732764008, -1.599167160744717, 0],
];
let touched = false,
  passed = false;
for (let k = 0; k < 12 * 60; k++) {
  const t = Math.min(4, k / 60),
    i = Math.min(3, Math.floor(t)),
    u = t - i;
  ["x", "y", "psi", "v"].forEach((key, j) => {
    w.ego[key] = observed[i][j] + (observed[i + 1][j] - observed[i][j]) * u;
  });
  f.step(1 / 60);
  w.t += 1 / 60;
  touched ||= obbOverlap(n.obb(), w.ego.obb());
  // (its rear past the car's front, its siren still on)
  passed ||= n.siren && w.ego.toLocal(n.x, n.y).ahead - FIRE_TRUCK.rearOverhang > w.ego.spec.length;
}
assert.equal(touched, false, "the coming lateral move is forecast before steering into the stopped car");
assert.equal(passed, true, "it gets past the standing car on the line just clear of it, siren on");
Object.assign(w.ego, { x: -300, y: -200 });
for (let k = 0; k < 6 * 60; k++) {
  f.step(1 / 60);
  w.t += 1 / 60;
}
assert.equal(n.v > 1, true, "does not remain held after the car clears");
console.log("Emergency traffic forecasts the selected opening as well as its present lateral line");

// Two cars have stopped for a siren, the second farther over. Once the truck's
// tail clears the first car, the road centre fits but steering back to it swings
// the nose over the second car (Victoria city snow s1-12).
function passStoppedCars(weather, egoFirst) {
  const { MAP } = parkingStreet({ end: 400 });
  const world = new World(MAP, { parked: 0, pedestrians: 0, weather });
  const other = new Vehicle();
  const [first, second] = egoFirst ? [world.ego, other] : [other, world.ego];
  Object.assign(first, { x: 178, y: 1.45, v: 0, psi: Math.PI });
  Object.assign(second, { x: 200, y: 2.4, v: 0, psi: Math.PI });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const truck = fleet.emergency.dispatch({ kind: "fire_truck", relation: "ahead", distance: world.ego.x - 120 });
  for (let k = 0; k < 25 * 60 && truck.x < 235; k++) {
    fleet.emergency.step(truck, 1 / 60, [world.ego, truck, other]);
    world.t += 1 / 60;
    for (const car of [first, second])
      assert.equal(obbOverlap(truck.obb(), car.obb(), 0.1), false, `${weather}: clears both stopped cars`);
  }
  assert.ok(truck.siren && truck.x >= 235, `${weather}: passes both cars on the call`);
  assert.ok(Math.abs(truck.y) < 0.1, `${weather}: returns to the road centre once clear`);
}
for (const weather of ["snow", "rain", "dry"]) {
  passStoppedCars(weather, false);
  passStoppedCars(weather, true);
}

// Kitsilano city snow s1-4. The siren found the car already stopped at the
// signal on Larch Street. The nearest opening fits on the far side of the bend,
// but the ambulance's nose would hit the car before its rear axle gets there.
function passBend({ blocked = false, rolling = false } = {}) {
  const world = new World(map, { parked: 0, pedestrians: 0, weather: "snow" });
  const ego = world.ego;
  Object.assign(ego, { x: -177.494627, y: -96.784727, psi: -1.733099, v: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const ev = fleet.emergency.dispatch({ kind: "ambulance", relation: "ahead", distance: 60 });
  assert.equal(ev?.kind, "ambulance");
  ev.side = -0.957868;
  if (rolling) Object.assign(ev, { x: -175.4175, y: -111.8925, psi: 1.6082, delta: 0.0014, v: 2.883, a: -2.1582 });
  else Object.assign(ev, { x: -175.5822, y: -107.592026, psi: 1.609912, delta: 0.0012, v: 0 });
  ev.path.s = projectPoint(ev.path.pts, ev.path.cum, [ev.x, ev.y]).s;
  const waiting = new Vehicle(-176.771274, -88.849271, -1.790493, 0);
  const parked = new Vehicle(-172.0588, -99.221, 1.3912, 0);
  const adjacent = new Vehicle(-172.59064, -102.717537, 1.560568, 0);
  world.parked.add(blocked ? adjacent : parked);
  auditEmergency(world, world.roadInfo());
  assert.equal(!!world.evCalls.get(ev.id)?.stoppedAtLine, true);
  const dt = 1 / 60;
  for (let k = 0; k < 12 * 60 && ev.y < -84; k++) {
    if (blocked && k === 120) {
      world.parked.remove(adjacent);
      world.parked.add(parked);
    }
    const side = ev.side;
    fleet.emergency.step(ev, dt, [ego, ev, waiting]);
    world.t += dt;
    auditEmergency(world, world.roadInfo());
    assert.ok(Math.abs(ev.side - side) <= dt + 1e-9, "ease over at no more than 1 m/s");
    if (rolling) assert.ok(ev.v > 1, "use a clear alternative before stopping");
    if (blocked && k < 120) assert.equal(ev.v, 0, "wait while neither sweep is clear");
    for (const car of [ego, waiting, ...world.parked.list])
      assert.equal(obbOverlap(ev.obb(), car.obb(), EV_SQUEEZE_M), false, "keep clear throughout the pass");
    for (const [x, y] of ev.corners()) assert.equal(map.roadDistance(x, y).distance, 0, "stay on the road");
  }
  assert.ok(ev.siren && ev.y >= -84, "clear both cars while still answering the call");
  assert.equal(world.violations.failed_to_yield, 0);
}
passBend();
passBend({ rolling: true });
passBend({ blocked: true });

process.exit(0);
