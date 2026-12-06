// The driven car waiting for a contraflow cyclist coming out of the street it turns into, far along a
// long route (sim/features/contraflow.js). Avenue Duluth Est, Montréal (e10, one-way) meets Avenue Laval
// (e84, one-way away from it, a painted contraflow lane on the driver's left) at n31777085, and goes on
// as e11. A rider coming down Laval stops at its sign and turns left onto Duluth, joining Duluth's lane
// just short of the junction. The car turning left into Laval waits for it short of the junction
// (entryHold). It located the junction by summed edge lengths, which drift from the route's polyline at
// every rounded corner: 15 streets into the route the wait was metres too far on, in the rider's way out.
// The rider waited for the car to clear its crossing, the car for the rider, until the drive timed out
// with an ambulance stuck behind (Montréal city, seed 2, s2-1). Checks:
// - the route drifts, and the wait the summed lengths give is in the rider's way out: it never gets by;
// - the car's wait is located on the polyline, short of the junction, and the rider gets by it there;
// - closed loop, the car waits for the rider, lets it out and turns into Laval, with no failure.
// node --experimental-default-type=module scripts/test_contraflow_exit.mjs
import assert from "./safe_assert.mjs";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData, pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { CAR } = await import("../static/js/sim/vehicle.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { entryHold } = await import("../static/js/sim/contraflow.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { Route } = await import("../static/js/map/route.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");

let checks = 0;
async function test(name, fn) {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
}
const root = new URL("../data/maps/", import.meta.url);
function loadMap(key) {
  const pack = JSON.parse(fs.readFileSync(new URL(`${key}.v6.pack.json`, root)));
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
    "bridges",
  ]) {
    const url = [2, 1].map((v) => new URL(`${key}.${name}.v${v}.json`, root)).find((u) => fs.existsSync(u));
    if (url) pack[name] = JSON.parse(fs.readFileSync(url));
  }
  return new MapData(pack);
}
const MTL = loadMap("bb9df59633e0");
const DULUTH = "e10",
  LAVAL = "e84",
  BEYOND = "e11";
// The drive's route as the server planned it, from Rue Marie-Anne Est to Laval.
const EDGES = [
  "e397",
  "e241",
  "e289",
  "e288",
  "e286",
  "e285",
  "e372",
  "e374",
  "e130",
  "e258",
  "e377",
  "e254",
  "e256",
  "e28",
  DULUTH,
  LAVAL,
];
const FRONT = CAR.length - CAR.rearOverhang;
const DT = 1 / 60;

function world() {
  setWeather("dry");
  const w = new World(MTL, { seed: 3, parked: 0, pedestrians: 0, contraflow: true });
  w.contraflow.target = 0;
  w.route = new Route(
    routeFromLanes(
      MTL,
      EDGES.map((id) => MTL.lane(id, MTL.edges.get(id).lanes - 1)),
      0,
      40,
    ),
    MTL,
    w.ego.spec,
  );
  w.destination = w.route.polyline?.at(-1) ?? null;
  return w;
}
const LAVAL_AT = EDGES.indexOf(LAVAL);
// The driven car standing (or at `v`) with its front at route arc length `s`.
function egoAt(w, s, v = 0) {
  const r = w.route,
    rear = s - FRONT,
    [x, y] = pointAt(r.pts, r.cum, rear);
  Object.assign(w.ego, { x, y, psi: headingAt(r.pts, r.cum, rear), v });
  // (tracking it from there: the long route passes other streets nearby)
  r.hint = Math.max(0, r.cum.findIndex((c) => c > rear) - 1);
  r.project(w.ego.x, w.ego.y);
}
// A rider coming down Laval `away` metres short of the junction, turning onto Duluth beyond it.
function rider(w, away = 40, v = 4.5) {
  const n = w.contraflow.place({ edge: LAVAL, at: MTL.edges.get(LAVAL).length - away, v, v0: 4.5 });
  assert.ok(n, "a rider on Laval");
  assert.equal(n.path.segs[1]?.id, BEYOND, "it turns onto Duluth beyond the junction");
  return n;
}
// Ride the rider alone for up to `seconds`: whether it got onto Duluth, and whether it touched the car.
function rideOut(w, n, seconds = 30) {
  const beyond = n.path.segs[1].sStart + 3;
  let touched = false;
  for (let t = 0; t < seconds && n.path.s < beyond && !n.gone; t += DT) {
    w.contraflow.ride(n, DT);
    w.t += DT;
    if (obbOverlap(n.obb(), w.ego.obb(), 0)) touched = true;
  }
  return { out: n.path.s >= beyond, touched };
}
const snapOf = (w) => {
  w._road = w.roadInfo();
  return buildSnapshot(w);
};

await test("the place: Laval is one-way away from Duluth, with a contraflow lane on the driver's left", () => {
  const laval = MTL.edges.get(LAVAL);
  assert.equal(laval.oneway, true);
  assert.equal(MTL.contraflow.get(LAVAL)?.side, "left");
  assert.equal(MTL.edges.get(DULUTH).to, laval.from);
  assert.equal(MTL.edges.get(BEYOND).from, laval.from);
});

await test("15 streets on, summed edge lengths put Laval metres past where the route's polyline reaches it", () => {
  const w = world(),
    summed = w.route.edgeStarts[LAVAL_AT],
    onLine = w.route.laneEdgeStarts()[LAVAL_AT];
  assert.ok(summed - onLine > 2, `${(summed - onLine).toFixed(2)} m of drift`);
  const node = MTL.nodes.get(MTL.edges.get(LAVAL).from),
    [x, y] = pointAt(w.route.pts, w.route.cum, onLine);
  assert.ok(Math.hypot(x - node.x, y - node.y) < 3, "the polyline's start of Laval is at the junction");
});

await test("a car waiting where the summed lengths put the wait is in the rider's way out: it never gets by", () => {
  const w = world();
  egoAt(w, entryHold(MTL, LAVAL, w.route.edgeStarts[LAVAL_AT]));
  const { out, touched } = rideOut(w, rider(w, 12, 3));
  assert.equal(touched, false, "never touches the car");
  assert.equal(out, false, "still waiting for the car to clear its way");
});

await test("the car waits short of the junction on the route's polyline, and the rider gets by it there", () => {
  const w = world();
  const onLine = w.route.laneEdgeStarts()[LAVAL_AT];
  egoAt(w, onLine - 6, 1);
  const n = rider(w, 30);
  const cf = snapOf(w).contraflow_cyclist;
  assert.ok(cf?.wait && cf.relation === "turning_in", JSON.stringify(cf && { relation: cf.relation, wait: cf.wait }));
  assert.ok(
    Math.abs(cf.stop_s_route - entryHold(MTL, LAVAL, onLine)) < 1e-6,
    `waits at ${cf.stop_s_route.toFixed(2)}, ${(onLine - cf.stop_s_route).toFixed(2)} m short of Laval`,
  );
  egoAt(w, cf.stop_s_route);
  const { out, touched } = rideOut(w, n);
  assert.equal(touched, false, "never touches the car");
  assert.equal(out, true, "turns onto Duluth");
});

await test("closed loop: the car stopped at its wait lets the rider out, then turns into Laval", async () => {
  const w = world();
  const onLine = w.route.laneEdgeStarts()[LAVAL_AT];
  // (stopped at its wait, as for an earlier rider, with the next coming down Laval; on Duluth's straight)
  const lane = MTL.lane(DULUTH, 0);
  w.placeOnLane(lane, lane.length - (onLine - entryHold(MTL, LAVAL, onLine)) - FRONT);
  w.route.hint = Math.max(0, w.route.cum.findIndex((c) => c > onLine - 30) - 1);
  w.route.project(w.ego.x, w.ego.y);
  const n = rider(w, 30);
  const fleet = new NpcFleet(w, { count: 0, bikes: 0, seed: 5 });
  w.parked.nextDoor = 1e9;
  fleet.nextPark = 1e9;
  fleet.nextPull = 1e9;
  const ap = new Autopilot(w, { onDecision() {}, onEvent() {} });
  ap.setBrain("rules");
  ap.setEnabled(true);
  const ctx = { world: w, fleet, autopilot: ap };
  let riderOut = false,
    turnedIn = false,
    waited = 0;
  for (let k = 0; k < 60 * 60 && ap.enabled && !turnedIn; k++) {
    stepWorld(ctx, DT, w.t * 1000);
    if (ap.firing) await ap.firing;
    if (w.ego.v < 0.3) waited += DT;
    if (n.path.s >= n.path.segs[1].sStart) riderOut = true;
    if (ap.snap?.routeProj?.s + FRONT > onLine + 6) turnedIn = true;
  }
  const v = w.violations;
  assert.ok(waited > 1, `waited ${waited.toFixed(1)} s`);
  assert.equal(riderOut, true, "the rider got out onto Duluth");
  assert.equal(turnedIn, true, "the car turned into Laval");
  assert.equal(v.collisions + v.failed_to_yield + (v.contraflow_conflicts || 0), 0, JSON.stringify(v));
});

console.log(`${checks} checks passed`);
process.exit(0);
