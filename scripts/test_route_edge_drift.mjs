// Feature records that locate a street's marks along the driven car's route (where it waits, the way
// round, a merge point) far along a long route. Summed edge lengths (Route.edgeStarts) drift from the
// route's own polyline at every rounded corner, by tens of metres a kilometre in; a mark projected onto
// the polyline more than 15 m from that estimate was refused as another visit of the route, and the
// drifted estimate used instead. The records now place marks from the polyline (Route.edgeArc,
// edgePointArc, edgeEndingAfter; laneEdgeAt for the street the car is on), as the contraflow record
// does (test_contraflow_exit). Each route below is one the router plans into the record's test street
// from a kilometre or so away. Checks, on each:
// - the route drifts more than 15 m by that street, and edgeArc puts the street's points on the polyline;
// - a double-parked van: where the car waits (on the polyline, not 36 m past it) and the time the way
//   round needs, from where the car's front is along the street;
// - a work zone with a flagger: the stop line on the polyline;
// - a lane closure: the merge point on the polyline;
// - a cyclist to pass: seen just after the car turns into its street, and the way round on the polyline.
// node --experimental-default-type=module scripts/test_route_edge_drift.mjs
import assert from "./safe_assert.mjs";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData, pointAt, headingAt, projectPoint, onStreet } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR, BIKE } = await import("../static/js/sim/vehicle.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { oppositeOf, passTime } = await import("../static/js/sim/double-parked.js");
const { marksOn } = await import("../static/js/sim/work-zone.js");
const { curbOffset } = await import("../static/js/sim/roadside.js");
const { planPass, ridingIn } = await import("../static/js/sim/cyclist-pass.js");
const { Route } = await import("../static/js/map/route.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");

let checks = 0;
async function test(name, fn) {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
}
const root = new URL("../data/maps/", import.meta.url);
const load = (key) => {
  const pack = JSON.parse(fs.readFileSync(new URL(`${key}.v6.pack.json`, root)));
  for (const name of ["transit", "crossings", "zones", "rail"]) {
    const url = new URL(`${key}.${name}.v1.json`, root);
    if (fs.existsSync(url)) pack[name] = JSON.parse(fs.readFileSync(url));
  }
  return new MapData(pack);
};
const FRONT = CAR.length - CAR.rearOverhang;

// A route as the router plans it: these edges, in these lanes, from `start` along the first.
function route(map, edges, lanes, start, spec) {
  const chain = edges.map((id, i) => map.lane(id, lanes[i]));
  return new Route(routeFromLanes(map, chain, start, chain.at(-1).length - 5), map, spec);
}
// The driven car with its rear axle `s` along `lane` (on route edge `i`), tracked along its route from there.
function place(world, lane, s, v = 0) {
  world.placeOnLane(lane, s);
  world.ego.v = v;
  world.resetContactHistory();
  const r = world.route,
    at = r.edgeArc(r.edges.indexOf(lane.edge), s);
  r.hint = Math.max(0, r.cum.findIndex((c) => c > at - 5) - 1);
  const p = r.project(world.ego.x, world.ego.y);
  assert.ok(p && p.distance < 0.5 && Math.abs(p.s - at) < 3, "the car is on its route");
  return p.s + FRONT;
}
// Where a point beside the route lies along it.
const along = (r, q) => {
  const p = projectPoint(r.pts, r.cum, q);
  assert.ok(p && p.distance < 3.5, "the point is beside the route");
  return p.s;
};
// The route drifts by more than 15 m by route edge i, and edgeArc puts its points on the polyline (to
// within the few metres a rounded corner into the street makes; marks beside the route are projected).
function drifts(r, i, lane) {
  const drift = r.edgeStarts[i] - r.laneEdgeStarts()[i];
  assert.ok(drift > 15, `${drift.toFixed(1)} m of drift`);
  for (const f of [0.3, 0.5, 0.7]) {
    const x = r.map.edges.get(r.edges[i]).length * f,
      s = along(r, pointAt(lane.pts, lane.cum, (x * lane.length) / r.map.edges.get(r.edges[i]).length));
    assert.ok(Math.abs(r.edgeArc(i, x) - s) < 3, `${r.edgeArc(i, x).toFixed(1)} vs ${s.toFixed(1)}`);
  }
  return drift;
}

// Toronto, into Brunswick Avenue (e137, two-way, one lane each way) from 1 km away; 36 m of drift by then.
const TOR = load("4a96d42cb3f2");
const TOR_EDGES = ["e90", "e101", "e99", "e281", "e227", "e125", "e126", "e130", "e132", "e96", "e137", "e114"],
  TOR_LANES = [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0],
  BRUNSWICK = "e137",
  BRUNSWICK_AT = TOR_EDGES.indexOf(BRUNSWICK);
function toronto() {
  setWeather("dry");
  const world = new World(TOR, { seed: 3, parked: 0, pedestrians: 0 });
  world.route = route(TOR, TOR_EDGES, TOR_LANES, 80.6, world.ego.spec);
  return world;
}

await test("the route into Brunswick Avenue drifts 36 m from its polyline, and edgeArc follows the polyline", () => {
  const w = toronto(),
    drift = drifts(w.route, BRUNSWICK_AT, TOR.lane(BRUNSWICK, 0));
  assert.ok(drift > 30, `${drift.toFixed(1)} m`);
});

await test("a double-parked van far along the route: the car waits where its wait point is on the polyline, and the way round takes the time from where its front is", () => {
  const w = toronto(),
    e = TOR.edges.get(BRUNSWICK),
    lane = TOR.lane(BRUNSWICK, 0),
    REAR = 120;
  const d = w.doubleParked.place({ edge: BRUNSWICK, rear: REAR });
  d.held = true;
  const frontS = place(w, lane, ((REAR - 40 - FRONT) * lane.length) / e.length);
  const dp = buildSnapshot(w).double_parked;
  assert.ok(dp, "the van is ahead");
  const wait = along(w.route, pointAt(lane.pts, lane.cum, (d.wait * lane.length) / e.length));
  assert.ok(
    Math.abs(dp.stop_s_route - wait) < 0.5,
    `waits at ${dp.stop_s_route.toFixed(1)}, ${wait.toFixed(1)} on the line`,
  );
  assert.ok(Math.abs(dp.gap_m - 40) < 1.5, `${dp.gap_m.toFixed(1)} m to its rear`);
  // (how long going round takes, from the car's front along the street)
  const front = onStreet(e, w.ego).s + FRONT,
    need = passTime(d.detour.to - front, 0);
  assert.ok(Math.abs(frontS - front - w.route.edgeArc(BRUNSWICK_AT, 0)) < 1.5, "the front along the street");
  assert.ok(Math.abs(dp.way.need_s - need) < 0.25, `${dp.way.need_s.toFixed(2)} s vs ${need.toFixed(2)} s`);
});

await test("a work zone far along the route: the stop line on the polyline", () => {
  const w = toronto(),
    e = TOR.edges.get(BRUNSWICK),
    lane = TOR.lane(BRUNSWICK, 0);
  const zone = w.workZones.place({ closed: BRUNSWICK, open: oppositeOf(TOR, e).id, a: 90, phase: "open" });
  const line = marksOn(zone, "closed").line;
  place(w, lane, ((line - 40 - FRONT) * lane.length) / e.length);
  const wz = buildSnapshot(w).work_zone;
  assert.ok(wz && wz.side === "closed", "the zone is ahead, its lane closed");
  const at = along(w.route, pointAt(lane.pts, lane.cum, (line * lane.length) / e.length));
  assert.ok(
    Math.abs(wz.stop_s_route - at) < 0.5,
    `stop line at ${wz.stop_s_route.toFixed(1)}, ${at.toFixed(1)} on the line`,
  );
  assert.ok(Math.abs(wz.bumper_to_stop_m - 40) < 1.5, `${wz.bumper_to_stop_m.toFixed(1)} m to it`);
});

// Calgary, into 14 Avenue SW (e592, one-way, two lanes) in its right lane; 22 m of drift by then.
const CAL = load("a53c5bcf6438");
const CAL_EDGES = ["e384", "e544", "e141", "e239", "e237", "e592", "e594"],
  CAL_LANES = [1, 2, 2, 0, 0, 1, 1],
  AVE14 = "e592",
  AVE14_AT = CAL_EDGES.indexOf(AVE14);

await test("a lane closure far along the route: the merge point on the polyline", () => {
  setWeather("dry");
  const w = new World(CAL, { seed: 3, parked: 0, pedestrians: 0 });
  w.route = route(CAL, CAL_EDGES, CAL_LANES, 48, w.ego.spec);
  const e = CAL.edges.get(AVE14),
    lane = CAL.lane(AVE14, 1),
    M = 70;
  drifts(w.route, AVE14_AT, lane);
  const z = w.laneClosures.place({ edge: AVE14, m: M });
  assert.equal(z.closed, 1, "the right lane closed");
  place(w, lane, 45 - FRONT);
  const lz = buildSnapshot(w).lane_closure;
  assert.ok(lz && lz.side === "closed", "the car is in the lane closed");
  const h = headingAt(e.pts, e.cum, M),
    q = pointAt(e.pts, e.cum, M),
    off = e.lane_offsets[1],
    at = along(w.route, [q[0] + Math.sin(h) * off, q[1] - Math.cos(h) * off]);
  assert.ok(
    Math.abs(lz.merge_s_route - at) < 0.5,
    `merge at ${lz.merge_s_route.toFixed(1)}, ${at.toFixed(1)} on the line`,
  );
  assert.ok(Math.abs(lz.bumper_to_merge_m - (M - 45)) < 1.5, `${lz.bumper_to_merge_m.toFixed(1)} m to it`);
});

// Kitsilano, into West 10th Avenue (e127, the bikeway: two-way, one lane each way) from 1.3 km away;
// 22 m of drift by then.
const KITS = load("623b012bc8b5");
const KITS_EDGES = [
    "e462",
    "e613",
    "e621",
    "e115",
    "e567",
    "e403",
    "e396",
    "e276",
    "e469",
    "e352",
    "e467",
    "e406",
    "e126",
    "e124",
    "e122",
    "e127",
    "e129",
  ],
  KITS_LANES = [1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  W10 = "e127",
  W10_AT = KITS_EDGES.indexOf(W10);

await test("a cyclist to pass just after the car turns into its street far along the route: seen, and the way round on the polyline", () => {
  setWeather("dry");
  const w = new World(KITS, { seed: 3, parked: 0, pedestrians: 0, passCyclists: true });
  const fleet = new NpcFleet(w, { count: 0, bikes: 0, seed: 5 });
  w.npcs = fleet.vehicles;
  w.route = route(KITS, KITS_EDGES, KITS_LANES, 75, w.ego.spec);
  const e = KITS.edges.get(W10),
    lane = KITS.lane(W10, 0);
  drifts(w.route, W10_AT, lane);
  // (both kerbs lined with parked cars, so the cyclist rides out in the lane)
  const opp = oppositeOf(KITS, e);
  for (const id of [W10, opp.id]) {
    const s = KITS.edges.get(id),
      lat = curbOffset(s, CAR);
    for (let rear = 8, i = 0; rear + CAR.length < s.length - 10; rear += CAR.length + 1.6, i++) {
      const at = rear + CAR.rearOverhang,
        p = pointAt(s.pts, s.cum, at),
        h = headingAt(s.pts, s.cum, at);
      const car = new Vehicle(p[0] + Math.sin(h) * lat, p[1] - Math.cos(h) * lat, h, 0);
      Object.assign(car, { id: `parked_${id}_${i}`, curb: "right", edge: id, stay: true });
      w.parked.add(car);
    }
  }
  w.parked.nextDoor = 1e9;
  fleet.nextPark = 1e9;
  fleet.nextPull = 1e9;
  // (the cyclist out in the lane, its rear wheel 32 m along the street)
  const side = e.lane_width / 2 - 0.75,
    bs = ((32 + BIKE.rearOverhang) * lane.length) / e.length,
    bp = pointAt(lane.pts, lane.cum, bs),
    bh = headingAt(lane.pts, lane.cum, bs);
  const b = new Vehicle(bp[0] + Math.sin(bh) * side, bp[1] - Math.cos(bh) * side, bh, 4.5, BIKE);
  Object.assign(b, {
    id: "bike",
    kind: "bike",
    v0: 4.5,
    side,
    strip: false,
    driver: { aMax: 0.9, b: 2, s0: 2, T: 1.5, react: 0.6, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(KITS, fleet.random, { bike: true }),
    frozen: 0,
    waiting: 0,
  });
  b.path.start(W10, 0, bs, [["e129", 0]]);
  fleet.vehicles.push(b);
  // (the car's rear axle 6 m into the street: within the drift of its start)
  place(w, lane, 6, 4.5);
  const cp = buildSnapshot(w).cyclist_pass;
  assert.ok(cp && cp.cyclist_id === "bike", "the cyclist to pass is seen");
  assert.ok(cp.go && cp.detour, `going round: ${cp.why}`);
  // (the way round as the car plans it along the street, each mark where it is on the polyline, rear axle)
  const plan = planPass(w, e, { front: onStreet(e, w.ego).s + FRONT, v: 4.5, spec: CAR, bike: b, on: ridingIn(e, b) });
  const mark = (x) => along(w.route, pointAt(lane.pts, lane.cum, (x * lane.length) / e.length)) - FRONT;
  for (const k of ["from", "full", "back"])
    assert.ok(
      Math.abs(cp.detour[k] - mark(plan[k])) < 1,
      `${k} ${cp.detour[k].toFixed(1)} vs ${mark(plan[k]).toFixed(1)}`,
    );
});

// The emergency pull-over (the street whose lanes it pulls over in) and the snowbank corner (the
// junction the car comes to next) found the car's street from summed edge lengths too; nothing outside
// Route itself does now.
await test("no module finds the car's street from summed edge lengths (Route.edgeIndexAt)", () => {
  const dir = new URL("../static/js/", import.meta.url);
  const users = fs
    .readdirSync(dir, { recursive: true })
    .filter((f) => f.endsWith(".js") && f !== "map/route.js")
    .filter((f) => /\.edgeIndexAt\(/.test(fs.readFileSync(new URL(f, dir), "utf8")));
  assert.equal(users.join(", "), "");
});

console.log(`${checks} checks passed`);
