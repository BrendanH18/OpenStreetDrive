// Kitsilano city rain, seed 1, s1-5 (Rules timed out at 317.6 s): the driven car stood at its red line
// on Trafalgar Street (e553) to turn left at sig12 when a school bus, on its green, came along e246 to
// turn right into e552, the street the car was on. Its nose swung out over the car's lane (a school
// bus's front corner sweeps an 11.5 m circle), its body check found the car in the way, and it stopped
// in the junction short of it, across the far side of the car's turn. On the car's green it hid the
// oncoming lane, so the car held, waiting to see; a fire truck squeezed up beside the car and stopped
// nose to the bus; none of the three moved again. A school bus with a green light to turn now waits at
// its own line while its turn would sweep over a vehicle standing at the line of another of the
// signal's approaches, or coming up to stop there (sim/corner-sweep.js cornerWait), and
// turns once that one has gone.
// node --experimental-default-type=module scripts/test_school_bus_signal_corner.mjs
import assert from "./safe_assert.mjs";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData, headingAt, pointAt, projectPoint } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, SCHOOL_BUS } = await import("../static/js/sim/vehicle.js");
const { StopMemory, approachPhase, movementSignal } = await import("../static/js/sim/signals.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { pathLine } = await import("../static/js/sim/traffic-geometry.js");

const map = new MapData(
  JSON.parse(fs.readFileSync(new URL("../data/maps/623b012bc8b5.v6.pack.json", import.meta.url))),
);
const inter = map.intersections.get("sig12");
assert.ok(inter, "Kitsilano has sig12 (Trafalgar Street)");
const bin = map.edges.get("e246");
assert.equal(bin?.control?.id, "sig12", "the bus comes in on e246 to sig12");
assert.equal(map.edges.get("e553")?.control?.id, "sig12", "the car waits on e553 at sig12");
// (the start of a green for the bus's right turn, with the car's approach red)
const green = (t) => movementSignal(approachPhase(inter, "e246", t), "right") === "green";
let T0 = null;
for (let t = 1; t < 400 && T0 === null; t += 0.25) if (!green(t - 0.25) && green(t)) T0 = t;
assert.ok(T0 !== null, "the bus's approach turns green");
assert.equal(
  movementSignal(approachPhase(inter, "e553", T0 + 1), "left"),
  "red",
  "the car's approach is red on the bus's green",
);
const FRONT = SCHOOL_BUS.length - SCHOOL_BUS.rearOverhang;
// (where the car stood, rear axle, 1.3 m short of its line)
const AT_LINE = { x: -341.54, y: -92.22, psi: -1.58 };

// (25 m further back up e553, standing still: held there, not coming up to the line)
const SHORT = (() => {
  const cl = map.lane("e553", 0),
    s = projectPoint(cl.pts, cl.cum, [AT_LINE.x, AT_LINE.y]).s - 25;
  const [x, y] = pointAt(cl.pts, cl.cum, s);
  return { x, y, psi: headingAt(cl.pts, cl.cum, s) };
})();

function drive({ weather = "rain", ego = true, egoAt = AT_LINE, coming = false, leaveAt = Infinity, until = 40 } = {}) {
  setWeather(weather);
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  world.t = T0 - 9;
  // (the car at its line, or out of the way where the fleet still keeps the bus)
  Object.assign(world.ego, ego ? { ...egoAt, v: 0 } : { x: -341.5, y: -40, psi: Math.PI / 2, v: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  fleet.nextPull = fleet.nextPark = Infinity;
  const lane = map.lane("e246", 1),
    L = lane.cum[lane.cum.length - 1];
  const into = new NpcPath(map, () => 0).laneInto("e246", 1, "e552");
  const bus = fleet.schoolBuses.add(lane, L - 60, 6, [["e552", into]]);
  bus.school.every = Infinity;
  // (a car coming up e553 to stop at its red line, 28 m back from where the driven car stood when the
  // bus's green starts)
  let car = null;
  const addCar = () => {
    const cl = map.lane("e553", 0),
      cs = projectPoint(cl.pts, cl.cum, [AT_LINE.x, AT_LINE.y]).s - 28;
    // (straight on, so it stops for the red rather than turning right on it)
    const on = (map.out.get(map.edges.get("e553").to) || []).find(
      (id) => map.classifyTurn(map.turnAngle("e553", id)) === "straight",
    );
    assert.ok(on, "e553 goes straight on through sig12");
    const p = new NpcPath(map, () => 0);
    p.start("e553", 0, cs, [[on, p.laneInto("e553", 0, on)]]);
    const [x, y] = p.pointAt(cs);
    car = Object.assign(new Vehicle(x, y, p.headingAt(cs), 6), { id: "car_coming", v0: 12, path: p });
    Object.assign(car, { stopMem: new StopMemory(), frozen: 0, waiting: 0 });
    fleet.vehicles.push(car);
  };
  const lineS = pathLine(bus.path.edges[0], bin.length, bin.control.s_line);
  let past = -Infinity,
    touched = false,
    turned = null,
    stoodNearLine = 0,
    carAtLine = false;
  for (let k = 0; k < until * 60; k++) {
    if (coming && !car && world.t >= T0) addCar();
    if (ego && world.t >= T0 + leaveAt) Object.assign(world.ego, { x: -341.5, y: -40, psi: Math.PI / 2, v: 0 });
    fleet.step(1 / 60);
    world.t += 1 / 60;
    const s = projectPoint(bus.path.pts, bus.path.cum, [bus.x, bus.y]).s + FRONT;
    if (turned === null && bus.path.edges.some((e) => e.id === "e552" && bus.path.s > e.sStart + 10))
      turned = world.t - T0;
    if (turned !== null) break;
    past = Math.max(past, s - lineS);
    touched ||= obbOverlap(bus.obb(), world.ego.obb(), 0) || (car !== null && obbOverlap(bus.obb(), car.obb(), 0));
    if (bus.v < 0.1 && s - lineS > -6 && s - lineS < 0.5) stoodNearLine += 1 / 60;
    if (car && Math.abs(car.v) < 0.1 && Math.hypot(car.x - AT_LINE.x, car.y - AT_LINE.y) < 4) carAtLine = true;
  }
  setWeather("dry");
  return { past, touched, turned, stoodNearLine, carAtLine };
}

// No car at the line: the bus turns on its green without stopping.
for (const weather of ["dry", "rain"]) {
  const r = drive({ weather, ego: false });
  assert.ok(r.turned !== null, `${weather}: with no one at the line the bus turns into e552`);
  assert.ok(r.stoodNearLine < 0.5, `${weather}: it does not wait at its line: ${r.stoodNearLine.toFixed(1)} s`);
}
console.log("✓ with nobody standing at the line it turns, as before");

// The car standing at its red line: the bus waits at its own, clear of the junction and the car, and
// turns once the car has gone. (At a signal it never gives the turn up, however long it waits: the car
// waits for its own light, not for the bus.)
for (const weather of ["dry", "rain"]) {
  const held = drive({ weather, until: 45 });
  assert.equal(held.touched, false, `${weather}: the bus never touches the car`);
  assert.ok(held.past <= 0.5, `${weather}: its front stays short of its line: ${held.past.toFixed(2)} m past`);
  assert.ok(held.stoodNearLine > 30, `${weather}: it waits at its line: ${held.stoodNearLine.toFixed(1)} s`);
  assert.equal(held.turned, null, `${weather}: it does not turn while the car stands there`);
  const gone = drive({ weather, leaveAt: 12, until: 120 });
  assert.equal(gone.touched, false, `${weather}: nor once the car goes`);
  assert.ok(gone.turned !== null && gone.turned > 12, `${weather}: it turns once the car has gone`);
}
console.log("✓ a school bus waits at its line while its turn would sweep over the car standing at its red line");

// A car still coming up to its red line when the bus gets there: the bus waits for it too, rather than
// pull in and stop short of it in the junction once it has stopped.
{
  const r = drive({ ego: false, coming: true, until: 25 });
  assert.equal(r.carAtLine, true, "the other car stops at its red line");
  assert.equal(r.touched, false, "the bus never touches it");
  assert.ok(r.past <= 0.5, `the bus's front stays short of its line: ${r.past.toFixed(2)} m past`);
  assert.equal(r.turned, null, "it does not turn while that car stands there");
}
console.log("✓ and for a car coming up to stop at that line");

// The car standing still well short of its line (held there, say), clear of the bus's sweep: the bus
// does not wait for it as if it stood at the line, and turns on its green.
{
  const r = drive({ egoAt: SHORT, until: 25 });
  assert.equal(r.touched, false, "the bus never touches the car");
  assert.ok(r.turned !== null, "the bus turns into e552");
  assert.ok(r.stoodNearLine < 0.5, `it does not wait at its line: ${r.stoodNearLine.toFixed(1)} s`);
}
console.log("✓ and not for a car standing still well short of its line");
process.exit(0);
