// Kitsilano rain s1-5, Trafalgar at sig12. A school bus turning from e246 into e552 swung over the car
// waiting on e553 and stalled the drive at 317.6 s.
import assert from "./safe_assert.mjs";
import { bareMap } from "./drive_lab_maps.mjs";
import { headingAt, pointAt, projectPoint } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, SCHOOL_BUS } from "../static/js/sim/vehicle.js";
import { StopMemory, approachPhase, movementSignal } from "../static/js/sim/signals.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { pathLine } from "../static/js/sim/traffic-geometry.js";

const map = bareMap("623b012bc8b5.v7.pack.json");
const inter = map.intersections.get("sig12");
assert.ok(inter, "Kitsilano has sig12 (Trafalgar Street)");
const bin = map.edges.get("e246");
assert.equal(bin?.control?.id, "sig12", "the bus comes in on e246 to sig12");
assert.equal(map.edges.get("e553")?.control?.id, "sig12", "the car waits on e553 at sig12");
// (the start of a green for the bus's right turn, with the car's approach red)
const light = (t) => movementSignal(approachPhase(inter, "e246", t), "right");
let T0 = null;
for (let t = 1; t < 400 && T0 === null; t += 0.25) if (light(t - 0.25) !== "green" && light(t) === "green") T0 = t;
assert.ok(T0 !== null, "the bus's approach turns green");
assert.equal(
  movementSignal(approachPhase(inter, "e553", T0 + 1), "left"),
  "red",
  "the car's approach is red on the bus's green",
);
const FRONT = SCHOOL_BUS.length - SCHOOL_BUS.rearOverhang;
// (where the car stood, rear axle, 1.3 m short of its line)
const AT_LINE = { x: -341.54, y: -92.22, psi: -1.58 };
const AWAY = { x: -341.5, y: -40, psi: Math.PI / 2, v: 0 };
const carLane = map.lane("e553", 0);
const carS = projectPoint(carLane.pts, carLane.cum, [AT_LINE.x, AT_LINE.y]).s;

function drive({ weather = "rain", egoAt = AT_LINE, coming = false, leaveAt = Infinity, until = 40, greenIn = 9 }) {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0, weather });
  world.t = T0 - greenIn;
  assert.equal(light(world.t), "red", "the bus approaches during red");
  Object.assign(world.ego, egoAt);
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
    const cs = carS - 28;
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
    entry = null,
    turned = null,
    stoodNearLine = 0,
    carAtLine = false;
  for (let k = 0; k < until * 60; k++) {
    if (coming && !car && world.t >= T0) addCar();
    if (world.t >= T0 + leaveAt) Object.assign(world.ego, AWAY);
    fleet.step(1 / 60);
    world.t += 1 / 60;
    const over = projectPoint(bus.path.pts, bus.path.cum, [bus.x, bus.y]).s + FRONT - lineS;
    if (entry === null && over > 0) {
      entry = light(world.t);
      if (entry === "red")
        assert.ok(bus.stopMem.controlId === bin.control.id && bus.stopMem.completed, "full stop before right on red");
    }
    if (bus.path.edges.some((e) => e.id === "e552" && bus.path.s > e.sStart + 10)) {
      turned = world.t - T0;
      break;
    }
    past = Math.max(past, over);
    touched ||= obbOverlap(bus.obb(), world.ego.obb(), 0) || (car !== null && obbOverlap(bus.obb(), car.obb(), 0));
    if (Math.abs(bus.v) < 0.1 && over > -6 && over < 0.5) stoodNearLine += 1 / 60;
    if (car && Math.abs(car.v) < 0.1 && Math.hypot(car.x - AT_LINE.x, car.y - AT_LINE.y) < 4) carAtLine = true;
  }
  return { past, touched, entry, turned, stoodNearLine, carAtLine };
}

// With nobody at the line, or a car held 25 m short of it, the bus turns on green without stopping.
const [x, y] = pointAt(carLane.pts, carLane.cum, carS - 25);
const SHORT = { x, y, psi: headingAt(carLane.pts, carLane.cum, carS - 25) };
for (const [weather, egoAt, until] of [
  ["dry", AWAY],
  ["rain", AWAY],
  ["rain", SHORT, 25],
]) {
  const r = drive({ weather, egoAt, until });
  assert.equal(r.entry, "green", `${weather}: the front crosses the line on green`);
  assert.equal(r.touched, false, "the bus never touches the car");
  assert.ok(r.turned !== null, `${weather}: the bus turns into e552`);
  assert.ok(r.stoodNearLine < 0.5, `${weather}: it does not wait at its line: ${r.stoodNearLine.toFixed(1)} s`);
}
// Arriving earlier gives it time to stop and make a legal right on red instead.
const early = drive({ egoAt: AWAY, greenIn: 20 });
assert.equal(early.entry, "red");
assert.ok(early.turned !== null);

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

// A car still coming up to its red line when the bus gets there: the bus waits for it too, rather than
// pull in and stop short of it in the junction once it has stopped.
{
  const r = drive({ egoAt: AWAY, coming: true, until: 25 });
  assert.equal(r.carAtLine, true, "the other car stops at its red line");
  assert.equal(r.touched, false, "the bus never touches it");
  assert.ok(r.past <= 0.5, `the bus's front stays short of its line: ${r.past.toFixed(2)} m past`);
  assert.equal(r.turned, null, "it does not turn while that car stands there");
}

process.exit(0);
