// Long vehicles at corners (sim/corner-sweep.js). A school bus turning right with the right of way swept
// its nose over a car waiting at a stop sign and stopped part way round, across the car's way (Mount
// Pleasant city covering row 7 s1-1), and one on its green over a car at its red line (Kitsilano city
// rain s1-5); school buses then checked their turns at signals and with no sign or signal on their
// approach, but not at a stop sign or an all-way stop, and transit buses, snow plows, garbage trucks and
// stood-down fire trucks not at all. Each now waits short of a turn that would sweep its body over a
// vehicle waiting at the line where it turns, and turns once that one has gone; at an all-way stop it
// lets that one go first. For each vehicle:
// - an all-way stop (Kitsilano n249634278: e167 right into e519), the car standing at its line on e518;
// - a corner with no sign or signal on its approach (Mount Pleasant: Main Street right into East 6th
//   Avenue), the car standing at the stop sign on East 6th 17 m short of Main;
// and a corner with no sign where the car creeps off its stop line (Mount Pleasant city s2-2: East
// Broadway right into Guelph Street, the car at Guelph's stop sign); and for a school
// bus, a two-way stop where both streets stop (Kitsilano n3458502750: e8 right into
// e175, the car at e176's line), and the car's place in the all-way stop's queue: it stopped after the
// bus, and the bus lets it go first. With nobody at the line each turns without waiting. A school bus
// whose wait outlasts CORNER_GIVE_UP_S, the car standing at its stop sign for good (one waiting for the
// bus to go first), goes another way; traffic at that stop sign goes first and the bus turns after it.
// node --experimental-default-type=module scripts/test_corner_sweep.mjs
import fs from "node:fs";
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData, headingAt, pointAt } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { BUS, CAR, COLLECTION_TRUCK, FIRE_TRUCK, SCHOOL_BUS, SNOW_PLOW, Vehicle } = await import(
  "../static/js/sim/vehicle.js"
);
const { StopMemory } = await import("../static/js/sim/signals.js");
const { rng } = await import("../static/js/common.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { pathLine } = await import("../static/js/sim/traffic-geometry.js");

const pack = (key) =>
  new MapData(JSON.parse(fs.readFileSync(new URL(`../data/maps/${key}.v6.pack.json`, import.meta.url))));
const kitsilano = pack("623b012bc8b5"),
  mountPleasant = pack("7165f1c807a8");

// Each long vehicle on `lane`, its rear axle `s` along it, at `v`, its next streets `planned`, driving on
// as traffic (and not stopping on its own errands: a school stop, a bus stop or a pick-up).
const VEHICLES = {
  school_bus(fleet, lane, s, v, planned) {
    const bus = fleet.schoolBuses.add(lane, s, v, planned);
    bus.school.every = Infinity;
    return bus;
  },
  bus(fleet, lane, s, v, planned) {
    const map = fleet.map,
      [x, y] = pointAt(lane.pts, lane.cum, s);
    const bus = new Vehicle(x, y, headingAt(lane.pts, lane.cum, s), v, BUS);
    Object.assign(bus, {
      id: "bus_1",
      kind: BUS.kind,
      ref: "1",
      v0: 15,
      driver: { aMax: 1.0, b: 1.8, T: 1.6, s0: 3.0, react: 0.9, lcRate: 0 },
      stopMem: new StopMemory(),
      frozen: 0,
      waiting: 0,
    });
    bus.path = new NpcPath(map, () => 0.5, { world: fleet.world });
    bus.path.start(lane.edge, lane.idx, s, planned);
    const e = map.edges.get(lane.edge);
    bus.transit = {
      route: "test",
      ref: "1",
      edges: [lane.edge, ...planned.map(([id]) => id)],
      k: 0,
      stops: [],
      next: 0,
      phase: "drive",
      shift: 0,
      curb: 0,
      t: 0,
      dwell: 0,
      departures: 0,
      doors: false,
      done: false,
      limit: e.limit,
      laneWidth: e.lane_width,
    };
    fleet.vehicles.push(bus);
    fleet.buses.list = fleet.vehicles.filter((n) => n.kind === BUS.kind);
    return bus;
  },
  snow_plow: (fleet, lane, s, v, planned) => fleet.plows.addPlow(lane, s, v, planned),
  collection_truck(fleet, lane, s, v, planned) {
    const truck = fleet.collection.add(lane, s, v, planned);
    truck.collect.every = Infinity;
    return truck;
  },
  // (stood down: its siren off, it drives as traffic)
  fire_truck(fleet, lane, s, v, planned) {
    const [x, y] = pointAt(lane.pts, lane.cum, s),
      e = fleet.map.edges.get(lane.edge);
    const truck = new Vehicle(x, y, headingAt(lane.pts, lane.cum, s), v, FIRE_TRUCK);
    Object.assign(truck, {
      id: "fire_truck_1",
      kind: "fire_truck",
      siren: false,
      side: 0,
      age: 30,
      relation: "behind",
      v0: e.limit,
      driver: { aMax: FIRE_TRUCK.maxAccel * 0.85, b: 3.0, s0: 3.0, T: 0.9, react: 0.3, lcRate: 0 },
      stopMem: new StopMemory(),
      frozen: 0,
      waiting: 0,
      blockedBy: null,
      blockedFor: 0,
    });
    truck.path = new NpcPath(fleet.map, () => 0.5, { world: fleet.world });
    truck.path.start(lane.edge, lane.idx, s, planned);
    fleet.vehicles.push(truck);
    return truck;
  },
};

const SPECS = {
  school_bus: SCHOOL_BUS,
  bus: BUS,
  snow_plow: SNOW_PLOW,
  collection_truck: COLLECTION_TRUCK,
  fire_truck: FIRE_TRUCK,
};

// Where a vehicle of `spec` stands with its front `short` metres short of the line on edge `edgeId`
// (its curb lane): { lane, s } (its rear axle `s` along the lane).
function atLine(map, edgeId, short, spec) {
  const e = map.edges.get(edgeId),
    lane = map.lane(edgeId, e.lanes - 1),
    L = lane.cum.at(-1);
  return { lane, s: (lineOf(map, edgeId) * L) / Math.max(1, e.length) - short - (spec.length - spec.rearOverhang) };
}

// The line on edge `edgeId`, metres along its centreline: its sign's or signal's, or, with neither, where
// a stop line would be (as sim/corner-sweep.js takes it).
function lineOf(map, edgeId) {
  const e = map.edges.get(edgeId);
  return e.control?.s_line ?? map.priorityOf(edgeId)?.s_line ?? e.length - map.crossingHalfWidth(edgeId) - 1;
}

// The places: where the car stands, where the long vehicle sets off and the streets it takes, and the
// line it would wait at (metres along its first street's centreline).
const PLACES = {
  allWay: {
    map: kitsilano,
    from: "e167",
    into: "e519",
    car: "e518",
  },
  twoWay: {
    map: kitsilano,
    from: "e8",
    into: "e175",
    car: "e176",
  },
  // (Mount Pleasant city s2-2: no sign on East Broadway, e131, turning right into Guelph Street, e191; the
  // car at the stop sign on Guelph, e192)
  freeStop: {
    map: mountPleasant,
    from: "e131",
    into: "e191",
    car: "e192",
  },
  // (no sign or signal on Main: it waits where a stop line would be, on e149)
  free: {
    map: mountPleasant,
    turnFrom: "e149",
    lane: () => mountPleasant.lane("e707", 2),
    s: 10,
    v: 10,
    planned: [
      ["e149", 2],
      ["e711", 0],
      ["e30", 0],
    ],
    into: "e711",
    car: { x: 133.7, y: 332.1, psi: -0.03 },
  },
};

// `kind`: the vehicle; `place`: where; `standing`: whether the car is there; `leaveAt`: when it drives
// off (moved out of the way); `queue`: whether the car is in the all-way stop's queue, from 2 s after
// the vehicle joined it (it stopped after it, by more than a tie); `npc`: a traffic car stands there
// instead of the driven car, and drives as traffic. Returns what happened (`otherWay`: when the vehicle
// gave up the turn and went another way).
function drive(
  kind,
  placeName,
  { standing = true, leaveAt = Infinity, queue = false, creep = 0, until = 60, npc = false } = {},
) {
  const place = PLACES[placeName],
    map = place.map;
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  fleet.nextPull = fleet.nextPark = Infinity;
  let carAt;
  if (place.car && typeof place.car === "string") {
    const c = atLine(map, place.car, 1.3, CAR),
      [x, y] = pointAt(c.lane.pts, c.lane.cum, c.s);
    carAt = { x, y, psi: headingAt(c.lane.pts, c.lane.cum, c.s) };
  } else carAt = place.car;
  // (out of the way, 120 m back along its street, out of the vehicle's reach but near enough that the
  // fleet keeps it)
  const away = { x: carAt.x - Math.cos(carAt.psi) * 120, y: carAt.y - Math.sin(carAt.psi) * 120, psi: carAt.psi };
  // (`creep`: the car's speed at its line, creeping off it)
  Object.assign(world.ego, { ...(standing && !npc ? carAt : away), v: standing && !npc ? creep : 0 });
  let other = null;
  if (npc) {
    const at = map.nearestLane(carAt.x, carAt.y, carAt.psi, 3);
    other = new Vehicle(carAt.x, carAt.y, carAt.psi, 0, CAR);
    Object.assign(other, {
      id: "npc_1",
      kind: "car",
      v0: 11,
      driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.8, lcRate: 0 },
      stopMem: new StopMemory(),
      frozen: 0,
      waiting: 0,
    });
    other.path = new NpcPath(map, rng(9), { world });
    other.path.start(at.lane.edge, at.lane.idx, at.s);
    fleet.vehicles.push(other);
  }
  let n, lineS;
  if (place.lane) {
    n = VEHICLES[kind](fleet, place.lane(), place.s, place.v, place.planned);
    const pe = n.path.edges.find((e) => e.id === place.turnFrom),
      e = map.edges.get(place.turnFrom);
    lineS = pathLine(pe, e.length, map.priorityOf(e.id)?.s_line ?? e.length - map.crossingHalfWidth(e.id) - 1);
  } else {
    const start = atLine(map, place.from, 40, SPECS[kind]),
      into = new NpcPath(map, () => 0).laneInto(place.from, start.lane.idx, place.into);
    n = VEHICLES[kind](fleet, start.lane, start.s, 6, [[place.into, into]]);
    lineS = pathLine(n.path.edges[0], map.edges.get(place.from).length, lineOf(map, place.from));
  }
  const FRONT = n.spec.length - n.spec.rearOverhang,
    control = place.from && map.edges.get(place.from).control;
  let touched = false,
    turned = null,
    past = -Infinity,
    stood = 0,
    carGo = null,
    joined = null,
    left = false,
    otherWay = null,
    cleared = false;
  for (let k = 0; k < until * 60; k++) {
    if (world.t >= leaveAt && !left) {
      Object.assign(world.ego, { ...away, v: 0 });
      left = true;
    }
    // (the car, at its line, in the queue once the vehicle is: it stopped after it)
    const inQueue = queue && world.allWay.status(n, world);
    if (inQueue && joined === null) joined = world.t;
    if (inQueue && !left && world.t >= joined + 2) {
      const out = map.out
        .get(map.edges.get(place.car).to)
        .find((id) => map.classifyTurn(map.turnAngle(place.car, id)) === "straight");
      world.allWay.note(
        world.ego,
        map.edges.get(place.car).control,
        place.car,
        out ? "straight" : "right",
        1.3,
        0,
        world,
      );
      const st = world.allWay.status(world.ego, world);
      if (st?.go && carGo === null) carGo = world.t;
      // (it goes once it may)
      if (carGo !== null && world.t >= carGo + 1) {
        Object.assign(world.ego, { ...away, v: 0 });
        left = true;
      }
    }
    fleet.step(1 / 60);
    world.t += 1 / 60;
    world.tick++;
    touched ||= obbOverlap(n.obb(), world.ego.obb(), 0) || (other !== null && obbOverlap(n.obb(), other.obb(), 0));
    if (Math.abs(n.v) < 0.1) stood += 1 / 60;
    // (gone another way: its path, planned again, no longer takes the turn)
    if (otherWay === null && !n.path.edges.some((e) => e.id === place.into)) otherWay = world.t;
    if (otherWay !== null && Math.hypot(n.x - carAt.x, n.y - carAt.y) > 60) {
      cleared = true;
      break;
    }
    // (how far past its line its front gets while the car is there)
    if (lineS !== undefined && !left && otherWay === null) past = Math.max(past, n.path.s + FRONT - lineS);
    if (n.path.edges.some((e) => e.id === place.into && n.path.s > e.sStart + 10)) {
      turned = world.t;
      break;
    }
  }
  const npcMoved = other && Math.hypot(other.x - carAt.x, other.y - carAt.y);
  return {
    touched,
    turned,
    past,
    stood,
    carGo,
    otherWay,
    cleared,
    npcMoved,
    control: control?.all_way ?? null,
    id: n.id,
  };
}

for (const kind of Object.keys(VEHICLES)) {
  for (const place of ["allWay", "free"]) {
    const held = drive(kind, place, { until: 40 });
    assert.equal(held.touched, false, `${kind} at ${place}: it never touches the car standing at the line`);
    assert.equal(held.turned, null, `${kind} at ${place}: it does not turn while the car stands there`);
    assert.ok(held.stood > 10, `${kind} at ${place}: it waits: ${held.stood.toFixed(1)} s`);
    assert.ok(held.past <= 0.5, `${kind} at ${place}: short of its line: ${held.past.toFixed(2)} m past`);
    // (only a school bus gives the turn up, and only after CORNER_GIVE_UP_S standing)
    if (kind === "school_bus")
      assert.ok(
        held.otherWay !== null && held.otherWay > 20,
        `${kind} at ${place}: went another way at ${held.otherWay}`,
      );
    else assert.equal(held.otherWay, null, `${kind} at ${place}: it keeps to its way`);
    const gone = drive(kind, place, { leaveAt: kind === "school_bus" ? 15 : 25, until: 70 });
    assert.equal(gone.touched, false, `${kind} at ${place}: nor once the car goes`);
    assert.ok(
      gone.turned !== null && gone.turned > (kind === "school_bus" ? 15 : 25),
      `${kind} at ${place}: it turns once the car has gone`,
    );
    const clear = drive(kind, place, { standing: false, until: 40 });
    assert.ok(clear.turned !== null, `${kind} at ${place}: with nobody there it turns`);
    if (place === "free")
      assert.ok(clear.stood < 0.5, `${kind} at ${place}: without stopping: ${clear.stood.toFixed(1)} s`);
  }
  console.log(`✓ ${kind}: waits short of a turn that would sweep over the car at the line, and turns once it has gone`);
}

// Mount Pleasant city s2-2: a car at its stop sign creeps off the line, to go, as a bus comes along the
// street with no sign. Creeping, it is not standing still, but it is still in the way: the bus waits.
for (const kind of ["bus", "school_bus"]) {
  const still = drive(kind, "freeStop", { until: 40 });
  assert.equal(still.turned, null, `${kind}: it does not turn while the car stands at its line`);
  const r = drive(kind, "freeStop", { creep: 0.7, until: 40 });
  assert.equal(r.turned, null, `${kind}: it does not turn while the car creeps at its line`);
  assert.ok(r.past <= 0.5, `${kind}: it waits short of the corner: ${r.past.toFixed(2)} m past`);
}
console.log("✓ a car creeping off its stop line still holds a bus short of the corner");

// The car at the stop sign waits for the school bus to go first, for good (a model that will not go;
// Rules' sensing has it go first once the bus stands). The bus waits CORNER_GIVE_UP_S, then goes
// another way, and never touches the car. Traffic at that stop sign does not wait for a bus standing
// short of the corner: it goes first, and the bus turns after it.
for (const place of ["free", "freeStop"]) {
  const r = drive("school_bus", place, { until: 80 });
  assert.equal(r.touched, false, `${place}: it never touches the car that will not go`);
  assert.ok(r.otherWay !== null && r.otherWay > 20, `${place}: it went another way at ${r.otherWay}`);
  assert.equal(r.turned, null, `${place}: it does not turn over the car`);
  assert.equal(r.cleared, true, `${place}: it drove on clear of the junction`);
  const t = drive("school_bus", place, { npc: true, until: 80 });
  assert.equal(t.touched, false, `${place}: it never touches the traffic car`);
  assert.ok(t.npcMoved > 10, `${place}: the traffic car went first: ${t.npcMoved.toFixed(1)} m`);
  assert.ok(t.turned !== null && t.otherWay === null, `${place}: the bus turns after it: ${t.turned} ${t.otherWay}`);
}
console.log("✓ school_bus: neither it nor the one at the stop sign it would sweep over stands for good");

// A school bus at a stop sign where the street it turns into stops too.
{
  const held = drive("school_bus", "twoWay", { until: 40 });
  assert.equal(held.control, false, "e8 is a two-way stop");
  assert.equal(held.touched, false, "at the two-way stop it never touches the car");
  assert.equal(held.turned, null, "and does not turn while the car stands there");
  assert.ok(held.past <= 0.5, `it waits at its line: ${held.past.toFixed(2)} m past`);
  const gone = drive("school_bus", "twoWay", { leaveAt: 25, until: 70 });
  assert.ok(gone.turned !== null && !gone.touched, "it turns once the car has gone");
}
console.log("✓ school_bus: waits at a two-way stop for the car at the line it turns across");

// At the all-way stop, the car stopped after the bus: the bus lets it go first, then turns.
{
  const r = drive("school_bus", "allWay", { queue: true, until: 60 });
  assert.equal(r.control, true, "e167 is an all-way stop");
  assert.ok(r.carGo !== null, "the car, though it stopped after the bus, gets its turn");
  assert.equal(r.touched, false, "the bus never touches it");
  assert.ok(r.past <= 0.5, `the bus waits at its line meanwhile: ${r.past.toFixed(2)} m past`);
  assert.ok(r.turned !== null && r.turned > r.carGo, "and turns once the car has gone");
}
console.log("✓ at an all-way stop the bus lets the car it would sweep over go first");

// Three in a ring at an all-way stop: the bus B stopped first, turning right; D, opposite, turning left,
// after it; C, on a side street, last, and B lets C go first. B goes before D, D before C and C before
// B: everyone waits for someone, and the first to stop would go, but B, held at its line for C, does
// not. One not letting anyone go first takes the turn instead (D, the first of them to stop).
{
  const { AllWayStops } = await import("../static/js/sim/all-way.js");
  const q = new AllWayStops({});
  const world = { t: 10, tick: 100 };
  const entry = (id, heading, arrived, turn) => {
    const e = { vehicle: { id }, junction: "j", edge: id, heading, arrived, going: false, turn, tick: world.tick };
    q.entries.set(e.vehicle, e);
    return e;
  };
  const B = entry("B", 0, 0, "right"),
    D = entry("D", Math.PI, 2, "left"),
    C = entry("C", Math.PI / 2, 4, "straight");
  q.defer(B.vehicle, C.vehicle);
  assert.equal([q.precedes(B, D), q.precedes(D, C), q.precedes(C, B)].join(), "true,true,true", "a ring");
  assert.equal(q.turnOf(B, world).go, false, "the bus, letting the car go first, does not take the turn");
  assert.equal(q.turnOf(D, world).go, true, "the first of the others to stop does");
  assert.equal(q.turnOf(C, world).go, false);
  q.defer(B.vehicle, null);
  assert.equal(q.turnOf(B, world).go, true, "with nobody let go first, the first to stop goes as before");
}
console.log("✓ a long vehicle letting another go first never takes the turn that breaks a ring");
process.exit(0);
