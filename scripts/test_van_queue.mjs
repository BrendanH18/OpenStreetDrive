// A double-parked van, or a garbage truck at a stop (sim/collection-truck.js keeps its record in
// `world.doubleParked`), and a car standing right behind it in its lane. A driver closer to the van than
// just past where it would wait is too close to pull out round it and waits for the van to leave
// (sim/double-parked-traffic.js). The van's own check before it leaves (`DoubleParked.busy`) took anyone
// within 1 m of its rear as beside it, so the two waited for each other for good: on Mount Pleasant
// (city covering row 6, seed 1, `s1-1`) a car pulling in to park stopped 0.6 m behind a garbage truck,
// the truck never drove on, and the car being driven waited behind both until the drive timed out.
// Checks:
// - a car standing behind the van in its lane does not keep it there; the van leaves over it;
// - one going round it, or beside it either way, still does.
// node --experimental-default-type=module scripts/test_van_queue.mjs
import assert from "./safe_assert.mjs";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData, pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { setWeather } = await import("../static/js/sim/weather.js");

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log(`✓ ${name}`);
}
const root = new URL("../data/maps/", import.meta.url);
const KEY = "4a96d42cb3f2";
const pack = JSON.parse(fs.readFileSync(new URL(`${KEY}.v6.pack.json`, root)));
for (const name of ["transit", "crossings", "zones", "rail"]) {
  const url = new URL(`${KEY}.${name}.v1.json`, root);
  if (fs.existsSync(url)) pack[name] = JSON.parse(fs.readFileSync(url));
}
pack.utc_offset = -4;
const TOR = new MapData(pack);
const idle = { enabled: false, step() {} };
const FRONT = CAR.length - CAR.rearOverhang;
// Brunswick Avenue, The Annex (as in scripts/test_van_standoff.mjs): two-way, one lane each way. The
// van stands in the lane of its northbound edge, its rear 120 m along it.
const EDGE = "e137",
  REAR = 120;
const BRUNSWICK = TOR.edges.get(EDGE);

function setup() {
  setWeather("dry");
  const world = new World(TOR, { seed: 3, parked: 0.6, pedestrians: 0 });
  const van = world.doubleParked.place({ edge: EDGE, rear: REAR });
  // (the driven car on the van's street behind everyone, where it can see the van)
  world.placeOnLane(TOR.lane(EDGE, 0), 60);
  world.resetContactHistory();
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
  return { world, van, fleet };
}
// A standing car of the traffic: its front `back` metres short of the van's rear, `left` metres left of
// its lane's line; or, `oncoming`, in the other lane coming the other way, its front `back` metres short
// of the van's front.
function car(world, fleet, { back, left = 0, oncoming = false, id }) {
  const d = world.doubleParked.vans[0],
    edge = oncoming ? TOR.edges.get(d.opposite) : BRUNSWICK,
    lane = TOR.lane(edge.id, 0);
  const sE = oncoming ? edge.length - d.front + back + FRONT : REAR - back - FRONT;
  const s = (sE * lane.length) / edge.length,
    p = pointAt(lane.pts, lane.cum, s),
    h = headingAt(lane.pts, lane.cum, s);
  const n = new Vehicle(p[0] - Math.sin(h) * left, p[1] + Math.cos(h) * left, h, 0);
  Object.assign(n, {
    id,
    color: 0x8d9299,
    v0: 8.3,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(TOR, fleet.random),
    frozen: 0,
    waiting: 0,
  });
  n.path.start(edge.id, 0, s);
  fleet.vehicles.push(n);
  return n;
}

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
  ({ world, van, fleet } = setup());
  car(world, fleet, { back: 2, oncoming: true, id: "oncoming" });
  assert.equal(world.doubleParked.busy(van), true, "coming the other way beside it");
  ({ world, van, fleet } = setup());
  // (still behind it, but 3 m back: neither queued close nor beside it)
  car(world, fleet, { back: 3, id: "back" });
  assert.equal(world.doubleParked.busy(van), false, "3 m behind it");
});

console.log(`${checks} checks passed`);
process.exit(0);
