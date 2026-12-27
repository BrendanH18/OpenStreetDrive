import assert, { near } from "./safe_assert.mjs";
import { test } from "node:test";
import { cumulative } from "../static/js/map/mapdata.js";
import * as bus from "../static/js/sim/bus.js";
import * as school from "../static/js/sim/school-bus.js";
import * as tram from "../static/js/sim/streetcar.js";
import { BUS, CAR, SCHOOL_BUS, STREETCAR, Vehicle } from "../static/js/sim/vehicle.js";

const street = {
  id: "road",
  from: "a",
  to: "b",
  lanes: 1,
  asphalt: [-4, 6],
  lane_offsets: [0],
  lane_width: 3.5,
  length: 200,
  limit: 12,
  pts: [
    [0, 0],
    [200, 0],
  ],
  cum: [0, 200],
};

function mapOf(edge = street) {
  return {
    edges: new Map([
      [edge.id, edge],
      ["reverse", { ...edge, id: "reverse", from: "b", to: "a" }],
    ]),
    inn: new Map([
      ["a", ["reverse"]],
      ["b", ["road"]],
    ]),
    out: new Map([
      ["a", ["road"]],
      ["b", ["reverse"]],
    ]),
  };
}

function busAt(transit = {}) {
  const coach = new Vehicle(50, 0, 0, 0, BUS);
  coach.kind = "bus";
  coach.transit = { phase: "leaving", t: 2, limit: 12, shift: 0, ...transit };
  return coach;
}

const actor = (x, y = 0, heading = 0, speed = 0) => new Vehicle(x, y, heading, speed, CAR);
const route = (y = 0) => [
  [0, y],
  [200, y],
];

test("bus stops need a usable position and length and must clear the stop line", () => {
  const road = mapOf();
  for (const s of [-5, 201, NaN]) assert.equal(bus.busStopFront(road, "road", s), null);
  for (const length of [-1, Infinity]) assert.equal(bus.busStopFront(road, "road", 40, length), null);
  for (const edge of [{ cum: [] }, { control: { type: "yield" } }])
    assert.equal(bus.busStopFront(mapOf({ ...street, ...edge }), "road", 40), 41);
  const controlled = mapOf({ ...street, control: { s_line: 70 } });
  assert.equal(bus.busStopFront(controlled, "road", 68.5), 69.5);
  assert.equal(bus.busStopFront(controlled, "road", 68.51), null);
});

test("cache parking exclusions for stops that can fit the whole coach", () => {
  const map = mapOf();
  const stops = [null, { edge: "road", s: 199 }, { edge: "road", s: 40 }];
  map.transit = { routes: [null, { mode: "tram" }, { mode: "bus", runs: [null, {}, { stops }] }] };
  const zones = bus.busZones(map);
  assert.deepEqual(zones.get("road"), [[41 - BUS.length - 10, 44]]);
  assert.ok(bus.busZones(map) === zones);
});

test("only a curb lane with valid geometry and bus width allows a shift", () => {
  for (const edge of [
    { lanes: 1 },
    { ...street, lane_offsets: [NaN] },
    { ...street, ring: true },
    { ...street, lanes: 2 },
  ])
    assert.equal(bus.curbShift(edge, 0), 0);
  for (const width of [-1, Infinity]) assert.equal(bus.curbShift(street, 0, width), 0);
});

test("whole turns preserve the bus gap and yield decision, even for large headings", () => {
  const coach = busAt();
  assert.equal(bus.busRelation(actor(20, 0, Infinity), coach), null);
  for (const turns of [0, 1, 2 ** 55]) {
    const driver = actor(45, 0, turns * (2 * Math.PI));
    const relation = bus.busRelation(driver, coach);
    assert.equal(relation.inLane, true);
    near(relation.behind_m, 5 - BUS.rearOverhang - (CAR.length - CAR.rearOverhang));
    assert.equal(relation.beside, true);
    assert.equal(bus.busYield(driver, coach), null);
  }
});

test("default the transit width and unstarted curb shift for an authored relation", () => {
  const coach = busAt({ laneWidth: -1, shift: null });
  assert.equal(bus.busRelation(actor(20, 1.9), coach).inLane, true);
  assert.equal(bus.busRelation(actor(20, 2.1), coach).inLane, false);
});

test("skip a bus relation with an invalid driver position", () => {
  assert.equal(bus.busRelation(actor(NaN), busAt()), null);
});

test("stop describing a driver more than 90 m behind the bus axle", () => {
  const coach = busAt();
  assert.equal(bus.busRelation(actor(-40), coach)?.inLane, true);
  assert.equal(bus.busRelation(actor(-40.01), coach), null);
});

test("use the observer's vehicle length to measure the front-to-rear gap", () => {
  const coach = busAt();
  const driver = { ...actor(20), spec: { length: 7, rearOverhang: 2 } };
  assert.ok(Math.abs(bus.busRelation(driver, coach).behind_m - (25 - BUS.rearOverhang)) < 1e-9);
});

test("a bus has right of way up to the inclusive speed limit", () => {
  for (const limit of [null, -5, bus.BUS_YIELD_LIMIT_MPS + 0.001])
    assert.equal(bus.busHasRightOfWay(busAt({ limit })), false);
  assert.equal(bus.busHasRightOfWay(busAt({ limit: bus.BUS_YIELD_LIMIT_MPS })), true);
});

test("missing signal time, road limit or driver speed blocks a pullout", () => {
  assert.equal(bus.busMayPullOut(busAt({ t: NaN }), []), false);
  assert.equal(bus.busMayPullOut(busAt({ limit: Infinity }), []), false);
  assert.equal(bus.busMayPullOut(busAt(), [null, actor(20, 0, 0, NaN)]), false);
});

test("keep the fast-road time gap even if the driver behind yields", () => {
  const coach = busAt({ limit: 20 });
  const driver = actor(20, 0, 0, 5);
  assert.equal(
    bus.busMayPullOut(coach, [driver], () => true),
    false,
  );
  driver.x = 0;
  assert.equal(bus.busMayPullOut(coach, [driver]), true);
});

test("slowing and already yielding both clear a close bus pullout", () => {
  const coach = busAt();
  const driver = actor(30, 0, 0, 3);
  assert.equal(bus.busMayPullOut(coach, [driver]), false);
  assert.equal(
    bus.busMayPullOut(coach, [driver], () => true),
    true,
  );
  driver.a = -0.31;
  assert.equal(bus.busMayPullOut(coach, [driver]), true);
});

test("keep watching a beside vehicle even when it is stationary", () => {
  assert.equal(bus.busMayPullOut(busAt(), [actor(50)]), false);
});

test("measure a yielding driver's stop against the rear bumper with room for the gap", () => {
  const coach = busAt();
  const driver = actor(20);
  const relation = bus.busYield(driver, coach);
  assert.equal(relation.stop_m, relation.behind_m - bus.BUS_YIELD_GAP_M);
  coach.transit.phase = "dwell";
  assert.equal(bus.busYield(driver, coach), null);
});

test("ignore reserved bus lanes outside the edge's lane range", () => {
  const map = { buslanes: [null, { edge: "road", lane: -1 }, { edge: "road", lane: 2 }] };
  assert.equal(bus.busTravelLane(map, { ...street, lanes: 2 }, { hour: 9, weekday: 0 }), 1);
});

const coach = { x: 60, y: 0, psi: 0, spec: SCHOOL_BUS };
const streetcar = new Vehicle(60, 0, 0, 0, STREETCAR);

test("project the school-bus rear end for following drivers and front end for oncoming drivers", () => {
  const east = school.schoolBusHold(route(), [0, 200], 12, coach);
  const west = school.schoolBusHold(route().reverse(), [0, 200], 100, coach);
  assert.equal(east.relation, "behind");
  near(east.gap_m, coach.x - SCHOOL_BUS.rearOverhang - 12);
  near(east.gap_m - east.stop_m, 5);
  assert.equal(west.relation, "oncoming");
  const front = coach.x + SCHOOL_BUS.length - SCHOOL_BUS.rearOverhang;
  near(west.gap_m, 200 - front - 100);
  near(west.gap_m - west.stop_m, 10);
});

test("return the same school-bus approach on a straight path and in the audit frame", () => {
  const driver = actor(12);
  const front = driver.x + CAR.length - CAR.rearOverhang;
  const hold = school.schoolBusHold(route(), [0, 200], front, coach);
  const relation = school.schoolBusRelation(driver, coach);
  assert.equal(hold.relation, relation.relation);
  assert.ok(Math.abs(hold.gap_m - relation.ahead_m) < 1e-9);
});

test("hold only for an aligned school bus still ahead within the sideways cutoff", () => {
  const hold = (offset, front = 0, bus = coach) => school.schoolBusHold(route(offset), [0, 200], front, bus);
  assert.equal(hold(0, 0, { ...coach, psi: Math.PI / 2 }), null);
  assert.equal(hold(school.SIDE_M)?.relation, "behind");
  assert.equal(hold(school.SIDE_M + 0.01), null);
  assert.equal(hold(0, 60), null);
});

test("do not accept a route that revisits the school bus after already passing it", () => {
  const pts = [
    [0, 0],
    [70, 0],
    [70, 5],
    [0, 5],
  ];
  assert.equal(school.schoolBusHold(pts, cumulative(pts), 61, coach), null);
});

test("skip a repeated vertex while locating a school-bus hold", () => {
  const pts = [
    [0, 0],
    [0, 0],
    [200, 0],
  ];
  assert.equal(school.schoolBusHold(pts, cumulative(pts), 0, coach)?.relation, "behind");
});

test("ignore invalid school-bus hold inputs", () => {
  assert.equal(school.schoolBusHold(route(), [0], 0, coach), null);
  assert.equal(school.schoolBusHold(route(), [0, 200], NaN, coach), null);
  assert.equal(school.schoolBusHold(route(), [0, 200], 0, { ...coach, x: NaN }), null);
  assert.equal(school.schoolBusHold(route(), [0, 200], 0, coach, -1), null);
});

test("ignore invalid audit geometry in a school-bus relation", () => {
  assert.equal(school.schoolBusRelation(null, coach), null);
  assert.equal(school.schoolBusRelation(actor(0), { ...coach, y: Infinity }), null);
});

test("do not choose a stop on a street with an unknown speed limit", () => {
  const edge = { ...street, limit: NaN };
  assert.equal(school.stopRange(mapOf(edge), edge), null);
});

test("derive school-bus crosswalk exclusions from valid crossings only", () => {
  const range = school.stopRange(mapOf(), street, [null, { x: NaN, y: 0 }, { x: 50, y: 0 }, { x: 70, y: -13 }]);
  assert.equal(range.blocked.length, 1);
  assert.equal(range.blocked[0][0], 50 - school.CLEAR_CROSSWALK_M);
  assert.equal(range.blocked[0][1], 50 + school.CLEAR_CROSSWALK_M + SCHOOL_BUS.length);
});

test("find the end of overlapping crosswalk exclusions regardless of order", () => {
  const range = {
    lo: 30,
    hi: 100,
    blocked: [
      [45, 70],
      [60, 80],
      [35, 50],
    ],
  };
  assert.equal(school.firstStop(range, 35), 80);
});

test("resume school-bus stopping at the exact exclusion endpoint", () => {
  assert.equal(school.firstStop({ lo: 20, hi: 60, blocked: [[25, 60]] }, 25), 60);
});

test("reject school-bus ranges with non-finite limits and accept an omitted exclusion list", () => {
  assert.equal(school.firstStop({ lo: 30, hi: Infinity }, 31), null);
  assert.equal(school.firstStop({ lo: 30, hi: 80 }, 31), 31);
});

test("stop behind the streetcar's doors in the curb lane and its rear in its own lane", () => {
  const same = tram.streetcarHold(route(), [0, 200], 12, streetcar);
  const curb = tram.streetcarHold(route(-3.2), [0, 200], 12, streetcar);
  assert.equal(same.beside, false);
  assert.equal(curb.beside, true);
  assert.ok(Math.abs(curb.stop_m - same.stop_m - tram.DOOR_M) < 1e-9);
});

test("the adjacent lane stays held from the streetcar's tail to its rear doors", () => {
  const tail = streetcar.x - STREETCAR.rearOverhang;
  const hold = (front) => tram.streetcarHold(route(-3.2), [0, 200], front, streetcar);
  assert.equal(tram.streetcarHold(route(3.2), [0, 200], 12, streetcar), null);
  assert.ok(hold(tail).stop_m < 0);
  assert.equal(hold(tail + 0.1)?.beside, true);
  assert.equal(hold(tail + tram.DOOR_M + 0.1), null);
});

test("streetcar holds need a valid path within the lookahead", () => {
  assert.equal(tram.streetcarHold(route(), [0, 200], 12, streetcar, 10), null);
  assert.equal(tram.streetcarHold(route(), [0], 12, streetcar), null);
  assert.equal(tram.streetcarHold(route(), [0, Infinity], 12, streetcar), null);
});

test("ignore invalid streetcar audit geometry", () => {
  assert.equal(tram.streetcarRelation(actor(20, 0, Infinity), streetcar), null);
  assert.equal(tram.streetcarRelation(actor(20, Infinity), streetcar), null);
});

test("enumerate streetcar doors front to rear on the curb side", () => {
  const doors = tram.doorPoints(streetcar);
  assert.equal(doors.length, 4);
  assert.equal(
    doors.every(([x, y], i) => y < 0 && (i === 0 || x < doors[i - 1][0])),
    true,
  );
});

test("apply the door offset in the rotating streetcar frame", () => {
  const west = new Vehicle(60, 0, Math.PI, 0, STREETCAR);
  assert.ok(tram.doorPoints(west, 1).every(([, y]) => Math.abs(y - STREETCAR.width / 2 - 1) < 1e-9));
});

test("reject infinite braking speed even on an infinitely long approach", () => {
  for (const feature of [bus, school, tram]) assert.equal(feature.canStopFor(Infinity, Infinity), false);
});

test("distinguish the transit stopping distances for the same braking speed", () => {
  assert.equal(bus.canStopFor(7, 7), false);
  assert.equal(school.canStopFor(7, 7), true);
  assert.equal(tram.canStopFor(7, 7), true);
});

test("keep missing adjoining road entries from poisoning bus-stop clearance", () => {
  const map = mapOf();
  const cross = { ...street, id: "cross", from: "c", to: "a", asphalt: [-5, 6] };
  const link = { ...street, id: "link", from: "a", to: "d", asphalt: [NaN, Infinity] };
  map.edges.set(cross.id, cross);
  map.edges.set(link.id, link);
  map.inn.get("a").push("missing", cross.id);
  map.out.get("a").push(link.id);
  assert.equal(bus.busStopFront(map, "road", 1), 6 + BUS.length + 1);
});

test("use the bus's default dimensions when an authored coach omits them", () => {
  const coach = busAt();
  delete coach.spec;
  assert.ok(
    Math.abs(bus.busRelation(actor(20), coach).behind_m - (30 - BUS.rearOverhang - (CAR.length - CAR.rearOverhang))) <
      1e-9,
  );
});

test("release a school stop window only if the bus fits between its junction margins", () => {
  const edge = { ...street, cum: [0, SCHOOL_BUS.length + school.CLEAR_BEHIND_M + school.CLEAR_AHEAD_M] };
  assert.equal(school.stopRange(mapOf(edge), edge), null);
});

test("end a school-bus stop range early when a signal or stop line limits it", () => {
  const edge = { ...street, control: { s_line: 111 } };
  assert.equal(school.stopRange(mapOf(edge), edge).hi, 111 - school.CLEAR_AHEAD_M);
});

test("share the same curb-lane hold in streetcar sensing and auditing", () => {
  const driver = actor(20, -3.2);
  const front = driver.x + CAR.length - CAR.rearOverhang;
  const hold = tram.streetcarHold(route(-3.2), [0, 200], front, streetcar);
  const relation = tram.streetcarRelation(driver, streetcar);
  assert.equal(relation.beside, hold.beside);
  assert.ok(Math.abs(relation.ahead_m - hold.stop_m) < 1e-9);
});

test("ignore a streetcar when driving the opposite way", () => {
  assert.equal(tram.streetcarHold(route().reverse(), [0, 200], 12, streetcar), null);
  assert.equal(tram.streetcarRelation(actor(80, 0, Math.PI), streetcar), null);
});
