import { performance } from "node:perf_hooks";
import assert from "./safe_assert.mjs";
const start = performance.now();
const { map, drive: makeDrive, state } = await import("./k2_sim_brain_fixture.mjs");
const { routeIssues } = await import("../static/js/map/route.js");
const { worldDigest } = await import("../static/js/sim/determinism.js");
const { Vehicle, ROAD } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { reserveSlot } = await import("../static/js/sim/parking.js");
const { inspectParking, PARKING_ISSUES } = await import("../static/js/sim/parking-inspection.js");
const { inspectWorld, WORLD_ISSUES } = await import("../static/js/sim/world-inspection.js");
const { inspectDrive } = await import("../static/js/sim/drive-inspection.js");
const { stepWorld } = await import("../static/js/sim/step.js");

const drive = (seed) => makeDrive({ seed });
const codes = (report) => report.issues.map((i) => i.code);

// 1. A live city drive inspects clean, and inspecting it changes nothing.
const inspected = drive();
const plain = drive();
const DT = 1 / 60;
let checks = 0;
for (let k = 1; k <= 60 * 25; k++) {
  stepWorld(inspected, DT, inspected.world.t * 1000);
  if (inspected.autopilot.firing) await inspected.autopilot.firing;
  stepWorld(plain, DT, plain.world.t * 1000);
  if (plain.autopilot.firing) await plain.autopilot.firing;
  if (k % 60 === 0) {
    const { world } = inspected;
    const { parked } = world;
    const before = worldDigest(world).parts;
    const random = parked.random.getState();
    const revision = parked.revision;
    const links = parked.list.map(({ slot, door }) => ({ slot, door }));
    const report = world.inspect();
    assert.equal(parked.random.getState(), random, "inspection drew a parking random number");
    assert.equal(parked.revision, revision, "inspection invalidated parking caches");
    assert.deepEqual(worldDigest(world).parts, before, `inspection changed the world at tick ${k}`);
    assert.ok(parked.list.every((car, i) => car.slot === links[i].slot && car.door === links[i].door));
    assert.deepEqual(codes(report.world), [], `world issues at ${world.t.toFixed(1)} s`);
    assert.deepEqual(codes(report.parking), [], `parking issues at ${world.t.toFixed(1)} s`);
    const { cars, slots, occupied } = report.parking;
    assert.ok(cars > 20 && slots >= cars && occupied > 0, JSON.stringify(report.parking));
    assert.deepEqual(routeIssues(world.route), []);
    checks++;
  }
}
assert.equal(state(inspected), state(plain), "an inspected drive matches an uninspected one");
console.log(`✓ ${checks} inspections of a city drive found nothing and changed nothing`);

// 2. Each parking issue on a corrupted copy of the live state.
{
  const { world } = drive(2);
  const parked = world.parked;
  const [a, b, c, lone, twin, bad, broken, moving] = parked.list.filter((car) => car.slot);
  assert.deepEqual(codes(inspectParking({ ...parked, grid: null })), ["grid_missing"]);
  // Both cars still have their correct entries. Only one is repeated within its own cell.
  const [[home, cars], [, neighbours]] = parked.grid;
  const grid = new Map(parked.grid).set(home, [...cars, cars[0], neighbours[0]]);
  const extra = inspectParking({ ...parked, grid }).issues;
  assert.ok(extra.some((i) => i.code === "car_duplicate" && i.cell === home && i.car === cars[0].id));
  assert.ok(extra.some((i) => i.code === "grid_cell" && i.cell === home && i.car === neighbours[0].id));
  // Two different cars share an id before any car is listed twice.
  twin.id = b.id;
  assert.deepEqual(
    inspectParking(parked).issues.map((i) => [i.code, i.car]),
    [["car_duplicate_id", b.id]],
  );
  const free = parked.slots.find((slot) => !slot.occupant && !slot.reserved);
  // reservations of the wrong shape, and one both reserved and occupied
  free.reserved = { owner: null, sFrom: 1, sTo: 2 };
  a.slot.reserved = reserveSlot(map, { ...a.slot }, {});
  // an occupant that does not point back, and one car in two bays
  const other = parked.slots.find((slot) => slot !== free && !slot.occupant && !slot.reserved);
  other.occupant = b;
  // a car moved without its grid cell, a car missing from the grid, a stray in it
  c.x += 400;
  for (const cell of parked.grid.values()) {
    const i = cell.indexOf(lone);
    if (i >= 0) cell.splice(i, 1);
  }
  cars.push(new Vehicle(1, 1, 0, 0));
  parked.grid.set("broken-cell", null); // a cell that is not a list is reported, not thrown on
  // A failed body projection must not hide issues on the cars that follow.
  parked.list.push(a);
  b.parked = false;
  bad.psi = Number.NaN;
  broken.spec = { ...broken.spec, length: 0 };
  moving.v = 2;
  // a door whose car lost it, and an overgrown change log
  const door = parked.openDoor(lone);
  assert.ok(door !== null);
  lone.door = null;
  door.t = Number.NaN;
  parked.removed.push(...Array.from({ length: 300 }, () => a));
  // and a bay on an edge the map does not have, with no position
  parked.slots.push({ edge: "no_such_edge", x: Number.NaN, y: 0, psi: 0, occupant: null, reserved: null });
  const report = inspectParking(parked, map);
  assert.deepEqual(
    report.issues.filter((i) => i.code === "car_pose").map((i) => i.car),
    [bad.id, broken.id],
  );
  assert.equal(report.issues.find((i) => i.code === "car_moving")?.car, moving.id);
  const found = new Set(codes(report));
  for (const code of Object.keys(PARKING_ISSUES)) if (code !== "parked_list") assert.equal(found.has(code), true, code);
  assert.equal(
    report.issues.every((i) => i.message === PARKING_ISSUES[i.code]),
    true,
  );
  assert.equal(codes(inspectParking(null)).join(), "parked_list");
  assert.equal(codes(inspectParking({ list: [], slots: {} })).join(), "parked_list");
  const malformed = Object.freeze({});
  parked.list = malformed;
  assert.deepEqual(codes(world.inspect().parking), ["parked_list"]);
  assert.deepEqual(codes(inspectDrive({ world }).parking), ["parked_list"]);
  assert.equal(parked.list === malformed, true);
  console.log(`✓ ${found.size} parking issue codes found on a corrupted copy`);
}

// 3. Each world issue on a corrupted world.
{
  const { world } = drive(3);
  assert.deepEqual(codes(inspectWorld(world)), []);
  setWeather("snow");
  assert.equal(codes(inspectWorld(world)).join(), "weather_grip", "another World's weather");
  setWeather(world.weather);
  assert.equal(ROAD.mu > 0.5, true);
  world.parked.list[0].id = world.npcs[0].id;
  assert.deepEqual(
    inspectWorld(world).issues.map((i) => [i.code, i.id]),
    [["vehicle_duplicate_id", world.npcs[0].id]],
  );
  world.t = -1;
  world.ego.id = "ego";
  world.npcs.push(world.ego, world.npcs[1]);
  world.route.hint = 1e9;
  world.violations.collisions = Number.NaN;
  world.events = null;
  world.weather = "hail";
  const first = Object.keys(world).find(
    (key) => world[key] instanceof Map && key.endsWith("Calls") && key !== "crosswalkCalls",
  );
  const seenKey = Object.keys(world).find((key) => key.endsWith("Seen") && typeof world[key] === "boolean");
  if (first) world[first] = {};
  if (seenKey) world[seenKey] = 1;
  const found = new Set(codes(inspectWorld(world)));
  for (const code of [
    "world_clock",
    "world_weather",
    "ego_id",
    "ego_in_traffic",
    "traffic_duplicate",
    "vehicle_duplicate_id",
    "route_hint",
    "violation_counter",
    "events",
    ...(first ? ["feature_calls"] : []),
    ...(seenKey ? ["feature_seen"] : []),
  ])
    assert.equal(found.has(code), true, code);
  world.ego.x = Infinity;
  assert.equal(codes(inspectWorld(world)).includes("ego_pose"), true);
  assert.equal(
    inspectWorld(world).issues.every((i) => i.message === WORLD_ISSUES[i.code]),
    true,
  );
  console.log(`✓ ${found.size + 1} world issue codes found on a corrupted world`);
}
const seconds = (performance.now() - start) / 1000;
console.log(`(${seconds.toFixed(1)} s)`);
process.exit(0);
