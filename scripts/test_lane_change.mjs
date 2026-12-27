import assert, { assertFields } from "./safe_assert.mjs";
import { bareMap } from "./drive_lab_maps.mjs";
import { resample, right } from "./junction_fixtures.mjs";
const { MapData, pointAt, projectPoint } = await import("../static/js/map/mapdata.js");
const { Route, PREPARE_LANE_M } = await import("../static/js/map/route.js");
const { routeFromLanes, browserRoute } = await import("../static/js/demo/routing.js");
const { World } = await import("../static/js/sim/world.js");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll, pathHazard } = await import("../static/js/brain/candidates.js");
const { decide, driveStationaryTraffic } = await import("./drive_checks.mjs");
const { lateralAt } = await import("../static/js/sim/controller.js");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { RulesBrain } = await import("../static/js/brain/rules.js");
const { DriveMetrics } = await import("../static/js/bench/metrics.js");

const LENGTH = 300,
  RIGHT = -1.75,
  LEFT = 1.75; // travel is +x, so right of travel is -y
function straightLanes(edges) {
  return edges.flatMap(({ id, pts, lane_offsets }) => {
    const [rx, ry] = right(...pts);
    return lane_offsets.map((o, idx) => ({ edge: id, idx, pts: pts.map(([x, y]) => [x + rx * o, y + ry * o]) }));
  });
}

function streetMap({ extent, edges, nodes }) {
  const lanes = straightLanes(edges);
  return new MapData({ bbox: [0, 0, 1, 1], extent, edges, lanes, nodes, intersections: [], stops: [], buildings: [] });
}

const edge = {
  id: "main",
  from: "a",
  to: "b",
  pts: [
    [0, 0],
    [LENGTH, 0],
  ],
  length: LENGTH,
  lanes: 2,
  lane_width: 3.5,
  lane_offsets: [-1.75, 1.75],
  asphalt: [-3.5, 3.5],
  parking: [0, 0],
  cls: "secondary",
  limit: 13.9,
  oneway: true,
  name: "Test Street",
};
const map = streetMap({
  extent: [-20, -60, LENGTH + 20, 60],
  edges: [edge],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: LENGTH, y: 0 },
  ],
});
const routeData = {
  id: "r",
  polyline: Array.from({ length: LENGTH + 1 }, (_, i) => [i, RIGHT]),
  edges: ["main"],
  turns: [],
  start_s: 0,
  goal_s: LENGTH,
};

function car(id, x, y, v = 0) {
  const n = new Vehicle(x, y, 0, v);
  n.id = id;
  return n;
}
function setup({ x = 20, y = RIGHT, v = 10, npcs = [] } = {}) {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x, y, psi: 0, v });
  world.route = new Route(routeData, map);
  world.destination = [LENGTH, RIGHT];
  world.npcs = npcs;
  world._road = world.roadInfo();
  return world;
}

// Each crossing needs its own indicator, switched on while still in the original lane.
function driveWithMetrics(world, lanes, observe) {
  const metrics = new DriveMetrics(world.route.length);
  const onsets = [];
  let lastSignal,
    from = world.ego.y,
    leg = 0;
  driveStationaryTraffic(world, 60, (w, autopilot, road, dt) => {
    if (autopilot.snap) metrics.record(w, autopilot.snap, road, dt);
    const { x, y, signal } = w.ego;
    if (signal && signal !== lastSignal) onsets.push({ x, y, signal });
    lastSignal = signal;
    const to = lanes[leg];
    if (leg < lanes.length && Math.abs(y - to) < Math.abs(y - from)) {
      const direction = to > from ? "left" : "right";
      const start = onsets[leg++];
      assert.equal(start?.signal, direction, `signal before crossing at x=${x}`);
      assert.ok(start.x < x && Math.abs(start.y - from) < 0.3, `late ${direction} signal at y=${start.y}`);
      assert.equal(signal, direction, `signal at crossing x=${x}`);
      from = to;
    }
    observe?.();
  });
  assert.equal(leg, lanes.length, "completed each lane crossing");
  return { metrics, signalledAt: onsets[0].x };
}

const leftChange = (c) => c.change?.dir === "left";
const rightReturn = (c) => c.change?.dir === "right" && c.change.offer === "return";
const fastKeep = (c) => c.id.startsWith("keep_lane_") && c.sim.end_speed >= 7.9;
function assertRejected({ candidates, eligible }, matches, ...reasons) {
  const proposals = candidates.filter(matches);
  assert.ok(proposals.length, `no ${matches.name} proposal`);
  for (const c of proposals) assert.ok(reasons.includes(c.reject), `${c.id}: ${c.reject}`);
  assert.ok(!eligible.some(matches), `eligible ${matches.name}`);
}

{
  const route = new Route(routeData, map);
  assert.deepEqual(route.laneInfo(0), { lanes: 2, idx: 1, offsets: [-1.75, 1.75], ring: false });
  assert.deepEqual(route.laneSpan(10, -1), { offset: -3.5, until: LENGTH });
  assert.equal(route.laneSpan(10, 1), null);
}

{
  const world = setup({ npcs: [car("stalled", 70, RIGHT)] });
  const { snap, candidates, eligible } = decide(world);
  assert.equal(snap.lane.delta, 0);
  assert.equal(snap.lane.sides.left.offer, "pass");
  assert.ok(snap.lane.sides.left.gap_ok);
  assert.equal(snap.lane.sides.right, undefined);
  const change = eligible.filter((c) => c.id.startsWith("change_left_"));
  assert.ok(change.length, candidates.map((c) => `${c.id}:${c.reject}`).join(" "));
  assertFields(change[0].law, { lane: -1, offset: -3.5 });
  assert.ok(Math.abs(change[0].law.shift.from) < 0.01);
  const choice = new RulesBrain().decideSync(snap, eligible);
  assert.match(choice.candidateId, /^change_left_/);
  const state = toJevState(snap, candidates, {}, "test");
  assert.deepEqual(
    { ...state.lanes, left: undefined },
    { count: 2, car_lane: "right", route_lane: "right", left: undefined },
  );
  assert.equal(state.lanes.left.gap_ok, true);
  assert.ok(situationClauses(snap).some((c) => c.includes("change_left_*")));
  assert.ok(
    buildQuestions(snap, eligible).questions.vector.criteria[change[0].id].includes("change to the left lane to pass"),
  );
}

{
  // a car coming up fast in the left lane closes the gap
  const world = setup({ npcs: [car("stalled", 70, RIGHT), car("overtaker", 8, LEFT, 15)] });
  const blocked = decide(world);
  const { snap, rejected } = blocked;
  assert.equal(snap.lane.sides.left.gap_ok, false);
  assertRejected(blocked, leftChange, "lane_change_gap", "collision");
  assert.ok(rejected.lane_change_gap || rejected.collision);
  assert.ok(!situationClauses(snap).some((c) => c.includes("change_left_*")));
}

{
  // a car ahead moving at about the speed this car would drive anyway
  const world = setup({ npcs: [car("cruiser", 60, RIGHT, 13)] });
  const { snap } = decide(world);
  assert.equal(snap.lane.sides.left.offer, null);
}

{
  // in the left lane near the destination: staying there is rejected, returning is offered
  const world = setup({ x: 240, y: LEFT, v: 8 });
  const executing = { law: { kind: "lane", offset: -3.5, center: -3.5, lane: -1, vTarget: 8 } };
  const nearEnd = decide(world, executing);
  const { snap, candidates, eligible } = nearEnd;
  assert.equal(snap.lane.delta, -1);
  assert.equal(snap.lane.sides.right.offer, "return");
  assertRejected(nearEnd, fastKeep, "must_return_to_route_lane");
  assert.ok(eligible.some((c) => c.id.startsWith("change_right_")));
  assert.equal(new RulesBrain().decideSync(snap, eligible).candidateId.startsWith("change_right_"), true);
  const state = toJevState(snap, candidates, {}, "test");
  assert.equal(state.lanes.car_lane, "left");
  assert.ok(state.lanes.return_within_m > 0);
  assert.ok(situationClauses(snap).some((c) => c.includes("change_right_*")));
}

{
  // a return close to where the left lane ends is made sharper to finish in time, and is not
  // offered once even the sharpest change would carry past that point
  const executing = { law: { kind: "lane", offset: -3.5, center: -3.5, lane: -1, vTarget: 8 } };
  const late = decide(setup({ x: 270, y: LEFT, v: 8 }), executing);
  const back = late.eligible.find((c) => c.id.startsWith("change_right_"));
  assert.ok(back && back.law.shift.start + back.law.shift.len + late.snap.ego.front_m <= LENGTH + 0.01);
  const tooLate = decide(setup({ x: 287, y: LEFT, v: 4 }), executing);
  assertRejected(tooLate, rightReturn, "lane_change_too_late");
}

{
  // where two lanes narrow to the route's one at a junction, a late return is offered only if the
  // predicted car is actually across before the left lane ends
  const edges = [
    { ...edge, id: "wide", name: "wide" },
    {
      ...edge,
      id: "narrow",
      name: "narrow",
      from: "b",
      to: "c",
      pts: [
        [300, RIGHT],
        [500, RIGHT],
      ],
      length: 200,
      lanes: 1,
      lane_offsets: [0],
      asphalt: [-1.75, 1.75],
    },
  ];
  const dropMap = streetMap({
    extent: [-20, -60, 520, 60],
    edges,
    nodes: [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 300, y: 0 },
      { id: "c", x: 500, y: 0 },
    ],
  });
  const drop = (x, v) => {
    const world = new World(dropMap, { parked: 0, pedestrians: 0 });
    Object.assign(world.ego, { x, y: LEFT, psi: 0, v });
    world.route = new Route(
      {
        id: "d",
        polyline: Array.from({ length: 501 }, (_, i) => [i, RIGHT]),
        edges: ["wide", "narrow"],
        turns: [],
        start_s: 0,
        goal_s: 200,
      },
      dropMap,
    );
    world._road = world.roadInfo();
    return decide(world, { law: { kind: "lane", offset: -3.5, center: -3.5, lane: -1, vTarget: v } });
  };
  assert.equal(drop(200, 10).snap.lane.until_s, 300);
  assertRejected(drop(284, 13.9), rightReturn, "lane_change_too_late");
  assert.ok(drop(230, 10).eligible.some((c) => c.id.startsWith("change_right_")));
}

{
  // a route that starts late on an edge still finds its lane from the part it drives (Winnipeg)
  const city = bareMap("19bb885c9cae.v7.pack.json");
  const a = city.lane("e0", 1),
    b = city.lane("e209", 1),
    start = 83.5357;
  const polyline = a.pts.filter((_, i) => a.cum[i] > start).concat(b.pts.slice(1));
  polyline.unshift(pointAt(a.pts, a.cum, start));
  const route = new Route(
    { id: "w", polyline, edges: ["e0", "e209"], turns: [], start_s: start, goal_s: b.length },
    city,
  );
  assert.deepEqual([route.laneInfo(0).idx, route.laneInfo(1).idx], [1, 1]);
  assert.ok(route.laneSpan(1, -1) && !route.laneSpan(1, 1));
}

{
  // the router's own lane choice wins: a Québec City route blends from the right lane of a three-lane
  // street toward the left lane of the next, which the polyline alone misreads
  const city = bareMap("8e99888cb743.v7.pack.json");
  const a = city.lane("e668", 2),
    b = city.lane("e142", 0),
    start = 63.14;
  const polyline = [pointAt(a.pts, a.cum, start), ...a.pts.filter((_, i) => a.cum[i] > start), ...b.pts.slice(1)];
  const data = { id: "o", polyline, edges: ["e668", "e142"], turns: [], start_s: start, goal_s: b.length };
  const route = new Route({ ...data, lanes: [2, 0] }, city);
  assert.deepEqual([route.laneInfo(0).idx, route.laneInfo(1).idx], [2, 0]);
  // the route moves from the right lane to the left one on the next block, so the left lane is
  // already the route's lane and the right lane runs beside it
  assert.deepEqual([route.laneAt(1).idx, route.laneAt(1).ahead], [0, true]);
  assert.equal(route.laneSpan(1, -1), null);
  assert.ok(Math.abs(route.laneSpan(1, 2).offset) < 0.01 && route.laneSpan(1, 2).until === route.length);
  assert.equal(new Route(data, city).edgeLanes, null); // an older route without lanes infers them
}

{
  // a route that comes back through a junction places the later edges at the second visit
  const points = { o: [0, 0], j: [100, 0], p: [100, 100], q: [200, 100], r: [200, 0], s: [100, -100] };
  const one = { lanes: 1, lane_offsets: [0], asphalt: [-1.75, 1.75] };
  const edges = [
    ["a", "o", "j", one],
    ["b", "j", "p", { ...one, control: { id: "stop-b", type: "stop", s_line: 80 } }],
    ["c", "p", "q", one],
    ["d", "q", "r", one],
    ["e", "r", "j", {}],
    ["f", "j", "s", { ...one, limit: 8.3 }],
  ].map(([id, from, to, options]) => ({
    ...edge,
    ...options,
    id,
    from,
    to,
    pts: [points[from], points[to]],
    length: 100,
    name: id,
  }));
  const loopMap = streetMap({
    extent: [-20, -120, 220, 120],
    edges,
    nodes: Object.entries(points).map(([id, [x, y]]) => ({ id, x, y })),
  });
  const polyline = resample([points.o, ...edges.map((e) => points[e.to])]);
  const route = new Route(
    { id: "loop", polyline, edges: edges.map((e) => e.id), turns: [], start_s: 0, goal_s: 100 },
    loopMap,
  );
  const starts = route.laneEdgeStarts();
  assert.ok(Math.abs(starts[5] - 500) < 1, starts.join(","));
  assert.equal(route.laneEdgeAt(450), 4);
  assert.ok(route.laneSpan(450, -1) !== null || route.laneSpan(450, 1) !== null);
  assert.deepEqual(
    route.limitMarks.map((m) => m.at),
    [100, 200, 300, 400, 500],
  );
  assert.deepEqual(route.limitsAhead(450), [{ at: 500, limit: 8.3 }]);
  const world = new World(loopMap, { parked: 0, pedestrians: 0 });
  world.placeOnLane(loopMap.lane("e", 0), 50);
  world.route = route;
  route.hint = 450;
  const { target } = buildSnapshot(world);
  assert.ok(target.v < 13.9 && target.reasons.includes("lower limit ahead"), target.reasons.join(", "));

  // Revisit the very same approach and exit, this time with rounded corners.
  const chain = ["b", "c", "d", "e", "b", "c"].map((id) => loopMap.lane(id, 0));
  world.placeOnLane(chain[4], 60);
  const loop = new Route(routeFromLanes(loopMap, chain), loopMap);
  world.route = loop;
  loop.hint = loop.pts.findLastIndex(([x, y]) => x === 100 && y <= 60);
  const stops = loop.controls.filter((c) => c.control.id === "stop-b");
  assert.deepEqual(
    stops.map((c) => c.edgeIndex),
    [0, 4],
  );
  const snap = buildSnapshot(world);
  assert.ok(snap.routeProj.s > 400, "on the second approach");
  for (const [stop, at] of [
    [stops[0], 80],
    [stops[1], snap.routeProj.s + 20],
  ]) {
    assert.ok(Math.abs(stop.sRoute - at) < 0.01, `stop at ${stop.sRoute} instead of ${at}`);
    const hint = loop.cum.findIndex((s) => s >= at);
    const centre = loop.project(100, 100, hint).s;
    assert.ok(
      centre > at && Math.abs(stop.sJunction - centre) < 0.01,
      `junction at ${stop.sJunction} instead of ${centre}`,
    );
  }
  assert.equal(snap.intersection?.s_line_route, stops[1].sRoute);
  assert.ok(snap.target.reasons.includes("stop sign"), snap.target.reasons.join(", "));
}

{
  // lane geometry follows the route's own polyline, which rounds a left turn off the edge lengths
  const edges = [
    {
      id: "west",
      from: "w",
      to: "j",
      pts: [
        [0, 0],
        [100, 0],
      ],
      length: 100,
    },
    {
      id: "north",
      from: "j",
      to: "n",
      pts: [
        [100, 0],
        [100, 200],
      ],
      length: 200,
    },
  ].map((e) => ({ ...edge, ...e, name: e.id }));
  const turnMap = streetMap({
    extent: [-20, -20, 140, 220],
    edges,
    nodes: [
      { id: "w", x: 0, y: 0 },
      { id: "j", x: 100, y: 0 },
      { id: "n", x: 100, y: 200 },
    ],
  });
  // left lane up to a 12 m fillet, then the left lane of the new street
  const polyline = [];
  for (let x = 0; x <= 86; x++) polyline.push([x, 1.75]);
  for (let k = 1; k <= 18; k++) {
    const a = ((k / 18) * Math.PI) / 2;
    polyline.push([86 + 12 * Math.sin(a), 1.75 + 12 * (1 - Math.cos(a))]);
  }
  for (let y = 15; y <= 200; y++) polyline.push([98.25, y]);
  const route = new Route(
    {
      id: "t",
      polyline,
      edges: ["west", "north"],
      turns: [{ at_m: 100, dir: "left", street: "north" }],
      start_s: 0,
      goal_s: 200,
    },
    turnMap,
  );
  assert.deepEqual([route.laneInfo(0).idx, route.laneInfo(1).idx], [0, 0]);
  const corner = route.project(100, 0, 0).s;
  assert.ok(
    Math.abs(route.laneEdgeStarts()[1] - corner) < 0.5 && route.edgeStarts[1] - corner > 3,
    `${route.laneEdgeStarts()[1]} vs ${corner}`,
  );
  assert.ok(Math.abs(route.laneSpan(20, 1).until - corner) < 0.5);
}

{
  // halfway into a pass, a continuing manoeuvre keeps the lane the change began in, so going back
  // stays on offer when a fast car closes in the target lane
  const world = setup({ x: 40, y: 0, v: 10, npcs: [car("stalled", 90, RIGHT)] });
  const first = decide(world).candidates.find((c) => c.id.startsWith("change_left_"));
  const start = { law: { ...first.law, shift: { ...first.law.shift, start: 30 } } };
  const mid = decide(world, start);
  assert.equal(mid.snap.lane.from_delta, 0);
  const cont = mid.candidates.find((c) => c.id === "keep_lane_target" || c.id === "keep_lane_hold");
  assertFields(cont.law, { fromLane: 0, shift: start.law.shift });
  world.npcs.push(car("overtaker", 22, LEFT, 18));
  const later = decide(world, { law: cont.law });
  assert.equal(later.snap.lane.from_delta, 0);
  assert.equal(later.snap.lane.sides.right.offer, "abort");
  assert.ok(later.candidates.some((c) => c.id.startsWith("change_right_")));
}

{
  // Rules finishes a pass it has started while the target lane stays clear, rather than flipping
  // back and forth (a slow car close ahead in the old lane once made it abandon and restart)
  const world = setup({ x: 40, y: RIGHT + 0.05, v: 8, npcs: [car("slow", 55, RIGHT, 7)] });
  const first = decide(world).candidates.find((c) => c.id.startsWith("change_left_"));
  const mid = decide(world, { law: { ...first.law, shift: { ...first.law.shift, start: 39 } } });
  assert.equal(mid.snap.lane.sides.right.offer, "abort");
  assert.ok(mid.eligible.some((c) => c.id.startsWith("change_right_")));
  assert.match(new RulesBrain().decideSync(mid.snap, mid.eligible).candidateId, /^keep_lane_/);
}

{
  // projecting traffic in the next lane leaves the route's own tracking hint alone
  const world = setup({ npcs: [car("stalled", 70, RIGHT), car("far", 250, LEFT, 5)] });
  const before = world.route.project(world.ego.x, world.ego.y).index;
  buildSnapshot(world);
  assert.equal(world.route.hint, before);
}

{
  // closed loop: Rules passes the stalled car, signals, returns to the right lane and arrives
  const world = setup({ x: 10, v: 8, npcs: [car("stalled", 90, RIGHT)] });
  let passedAt = null;
  const { metrics } = driveWithMetrics(world, [LEFT, RIGHT], () => {
    if (passedAt === null && world.ego.x > 100) passedAt = world.ego.y;
  });
  assertFields(world.violations, { collisions: 0, safety_brakes: 0 });
  assert.ok(passedAt > 0.5, `passed the stalled car in the left lane (y=${passedAt})`);
  assert.ok(Math.abs(world.ego.y - RIGHT) < 0.6, `back in the right lane at the end (y=${world.ego.y.toFixed(2)})`);
  assert.ok(world.route === null, "arrived");
  assert.ok(metrics.laneChanges >= 2, `${metrics.laneChanges} lane changes`);
  assert.ok(metrics.maxLat < 1.5, `lane tracking error stays small (${metrics.maxLat.toFixed(2)} m)`);
  assert.ok(metrics.maxLatAccel < 2.5, `lateral acceleration ${metrics.maxLatAccel.toFixed(2)} m/s^2`);
  console.log(
    `✓ Rules passes a stalled car, returns to its lane and arrives (${metrics.laneChanges} changes, max lateral accel ${metrics.maxLatAccel.toFixed(2)} m/s^2)`,
  );
}

// A one-way two-lane street, a 60 m block (`e2`) and a left turn. The router takes the right lane,
// then the left lane on the block before the turn, so its polyline slides across the lanes over a
// few metres at the junction at x = 250.
const TURN_X = 310;
// `xs`: where the street's junctions are before the turn (the route moves across at the last one)
function buildTurnMap(xs = [0, 250]) {
  const stops = [...xs, TURN_X];
  const edges = [
    ...stops.slice(0, -1).map((x, k) => ({
      id: `e${k + 1}`,
      from: `n${k}`,
      to: `n${k + 1}`,
      pts: [
        [x, 0],
        [stops[k + 1], 0],
      ],
      length: stops[k + 1] - x,
      name: "Main Street",
    })),
    {
      id: "north",
      from: `n${stops.length - 1}`,
      to: "d",
      pts: [
        [TURN_X, 0],
        [TURN_X, 150],
      ],
      length: 150,
      name: "North Street",
    },
  ].map((e) => ({ ...edge, ...e }));
  return streetMap({
    extent: [-20, -60, TURN_X + 40, 170],
    edges,
    nodes: [...stops.map((x, k) => ({ id: `n${k}`, x, y: 0 })), { id: "d", x: TURN_X, y: 150 }],
  });
}
const turnMap = buildTurnMap();
const routeOn = (m) => {
  const ids = [...m.edges.keys()];
  return new Route(
    routeFromLanes(
      m,
      ids.map((id, k) => m.lane(id, k < ids.length - 2 ? 1 : 0)),
      0,
      100,
    ),
    m,
  );
};
function turnSetup({ x, y = RIGHT, v = 10, npcs = [], m = turnMap }) {
  const world = new World(m, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x, y, psi: 0, v });
  world.route = routeOn(m);
  world.destination = world.route.endPoint();
  world.npcs = npcs;
  world._road = world.roadInfo();
  return world;
}

{
  const route = routeOn(turnMap);
  const [shift] = route.laneShifts();
  assert.equal(route.laneShifts().length, 1);
  assert.deepEqual([shift.from, shift.to, shift.by], [1, 0, -3.5]);
  assert.ok(Math.abs(shift.at - 250) < 5, `${shift.at}`);
  // the route's lane is the right one until PREPARE_LANE_M before the move, then the left one
  assert.deepEqual(
    [route.laneAt(shift.at - PREPARE_LANE_M - 5).idx, route.laneAt(shift.at - PREPARE_LANE_M - 5).ahead],
    [1, false],
  );
  assert.deepEqual(
    [route.laneAt(shift.at - PREPARE_LANE_M + 5).idx, route.laneAt(shift.at - PREPARE_LANE_M + 5).ahead],
    [0, true],
  );
  assert.deepEqual([route.laneAt(shift.at + 20).idx, route.laneAt(shift.at + 20).ahead], [0, false]);
  // the right lane runs beside the route's lane until the turn
  assert.ok(Math.abs(route.laneSpan(shift.at - 50, 1).until - route.laneEdgeStarts()[2]) < 0.01);
  // each lane's centre stays on its lane line while the polyline slides across
  for (let s = shift.at - 20; s <= shift.at + 20; s += 0.5) {
    const p = route.pointAt(s);
    for (const k of [0, 1]) {
      const lane = turnMap.lane(s < route.laneEdgeStarts()[1] ? "e1" : "e2", k);
      const off = -projectPoint(lane.pts, lane.cum, p).lateral;
      assert.ok(
        Math.abs(route.laneOffsetAt(s, k) - off) < 0.1,
        `lane ${k} at ${(s - shift.at).toFixed(1)}: ${route.laneOffsetAt(s, k).toFixed(2)} vs ${off.toFixed(2)}`,
      );
    }
  }
  assert.ok(Math.abs(route.frameShift(shift.at + 20) - -3.5) < 1e-9 && route.frameShift(shift.at - 20) === 0);
}

{
  // before that, the car keeps to the route's right lane; inside it, the left lane is the route's
  const early = decide(turnSetup({ x: 60 }));
  assert.equal(early.snap.lane.delta, 0);
  assert.equal(early.snap.lane.sides.left.offer, null);
  const world = turnSetup({ x: 130, v: 13.9 });
  const { snap, candidates, eligible } = decide(world);
  assert.deepEqual([snap.lane.delta, snap.lane.route_ahead, snap.lane.sides.left.offer], [1, true, "return"]);
  const change = eligible.find((c) => c.id.startsWith("change_left_"));
  assert.ok(change?.change.prepare, candidates.map((c) => `${c.id}:${c.reject}`).join(" "));
  assert.equal(change.steer, "change to the left lane for the turn ahead");
  assert.match(new RulesBrain().decideSync(snap, eligible).candidateId, /^change_left_/);
  const state = toJevState(snap, candidates, {}, "test");
  assert.deepEqual([state.lanes.car_lane, state.lanes.route_lane], ["right", "left"]);
  assert.ok(
    situationClauses(snap).some(
      (c) =>
        c.includes("moves to the left lane ahead for the left turn onto North Street") && c.includes("change_left_*"),
    ),
    situationClauses(snap).join("\n"),
  );
}

{
  // a car alongside in the left lane blocks the change; staying in the right lane is fine for now
  // but not so close to the turn that the car could no longer get across
  const blocked = decide(turnSetup({ x: 130, npcs: [car("beside", 131, LEFT, 10)] }));
  assert.equal(blocked.snap.lane.sides.left.gap_ok, false);
  assertRejected(blocked, leftChange, "lane_change_gap", "collision");
  assert.ok(blocked.eligible.some((c) => c.id === "keep_lane_target"));
  const lateWorld = turnSetup({ x: 262, v: 8 });
  // still in the right lane on a law chosen before the junction, when that was the route's lane
  const late = decide(lateWorld, {
    law: {
      kind: "lane",
      offset: 0,
      center: 0,
      lane: 0,
      laneIdx: 1,
      chain: 0,
      vTarget: 8,
      s0: lateWorld.route.project(200, RIGHT, 0).s,
    },
  });
  assert.equal(late.snap.lane.delta, 1);
  assertRejected(late, fastKeep, "must_return_to_route_lane");
}

{
  // a lane law chosen before the route's move keeps the car in its lane through the junction
  const world = turnSetup({ x: 235, y: LEFT, v: 10 });
  const snap = buildSnapshot(world, {
    law: {
      kind: "lane",
      offset: -3.5,
      center: -3.5,
      lane: 0,
      laneIdx: 0,
      chain: 0,
      vTarget: 10,
      s0: world.route.project(world.ego.x, LEFT).s,
    },
  });
  assert.equal(snap.lane.delta, 0);
  const keep = sampleCandidates(snap, world).find((c) => c.id === "keep_lane_target");
  simulateAll([keep], snap, world);
  assert.ok(keep.trace[0][0] < 246 && keep.trace.at(-1)[0] > 254, "one prediction spans the whole join");
  for (const [x, y] of keep.trace) assert.ok(Math.abs(y - LEFT) < 0.2, `drift at x=${x}, y=${y}`);
  assert.ok(keep.sim.stays_in_lane && Math.abs(keep.sim.lane_err_end) < 0.2);
}

{
  // closed loop: Rules signals and changes into the left lane well before the junction where the
  // route moves across, holds it, turns left and arrives
  const world = turnSetup({ x: 2, v: 8 });
  let acrossAt = null,
    drift = 0;
  const { metrics, signalledAt } = driveWithMetrics(world, [LEFT], () => {
    const { x, y } = world.ego;
    if (acrossAt === null && Math.abs(y - LEFT) < 0.3) acrossAt = x;
    if (acrossAt !== null && x < TURN_X - 15) drift = Math.max(drift, Math.abs(y - LEFT));
  });
  assertFields(world.violations, { collisions: 0, safety_brakes: 0 });
  assert.ok(world.route === null, "arrived");
  assert.ok(signalledAt < 150 && signalledAt < acrossAt, `signalled left at x=${signalledAt}`);
  assert.ok(acrossAt !== null && acrossAt < 250 - 80, `in the left lane by x=${acrossAt?.toFixed(1)}`);
  assert.ok(drift < 0.3, `holds the left lane through the junction (drift ${drift.toFixed(2)} m)`);
  assert.equal(metrics.laneChanges, 1);
  console.log(
    `✓ Rules changes into the turn lane ${Math.round(250 - acrossAt)} m before the route moves across, then turns and arrives`,
  );
}

{
  // closed loop: cars queued in the left lane before the turn; the car changes in behind them
  const queue = [200, 207, 214].map((x, k) => car(`queued${k}`, x, LEFT, 0));
  const world = turnSetup({ x: 2, v: 8, npcs: queue });
  driveStationaryTraffic(world, 40);
  assertFields(world.violations, { collisions: 0, safety_brakes: 0 });
  assert.ok(
    Math.abs(world.ego.y - LEFT) < 0.4 && world.ego.x < 200 - 4 && world.ego.x > 180 && world.ego.v < 0.3,
    `waits behind the queue in the left lane (${world.ego.x.toFixed(1)}, ${world.ego.y.toFixed(2)})`,
  );
}

{
  // with the right lane kept over two blocks before the move, the right lane still runs on to the turn
  const split = buildTurnMap([0, 150, 250]);
  const world = turnSetup({ x: 140, v: 5, m: split });
  const s0 = world.route.project(100, RIGHT, 0).s;
  const { snap, eligible } = decide(world, {
    law: { kind: "lane", offset: 0, center: 0, lane: 0, laneIdx: 1, chain: 0, vTarget: 5, s0 },
  });
  assert.equal(snap.lane.delta, 1);
  assert.ok(Math.abs(snap.lane.until_s - world.route.laneEdgeStarts()[3]) < 0.01, `${snap.lane.until_s}`);
  assert.ok(
    eligible.some((c) => c.id.startsWith("keep_lane_")) && eligible.some((c) => c.id.startsWith("change_left_")),
  );
  // a law from before lane indexes counts lanes from the lane the route line is in
  const legacy = decide(turnSetup({ x: 130 }), {
    law: { kind: "lane", offset: 0, center: 0, lane: 0, vTarget: 10, s0: 60 },
  });
  assert.deepEqual([legacy.snap.lane.index, legacy.snap.lane.delta], [1, 1]);
}

{
  // re-checking the executing law for hazards uses the frame it was chosen in: a car holding the
  // left lane through the route's move is not predicted to swerve further left
  const world = turnSetup({ x: 200, y: LEFT, v: 10 });
  const s200 = world.route.project(200, LEFT, 0).s;
  const law = { kind: "lane", offset: -3.5, center: -3.5, lane: 0, laneIdx: 0, chain: 0, vTarget: 10 };
  Object.assign(world.ego, { x: 260, y: LEFT });
  world.route.hint = 0;
  world.npcs = [car("beyond", 272, 5.6)];
  world._road = world.roadInfo();
  const executing = { candidate: { id: "keep_lane_target", law }, law: { ...law, s0: s200 } };
  const snap = buildSnapshot(world, executing);
  assert.equal(pathHazard(executing, snap, world), null);
}

{
  // carrying a lane change on across the route's move keeps the same path
  const world = turnSetup({ x: 230, v: 10 });
  const first = decide(world).candidates.find((c) => c.id.startsWith("change_left_"));
  const s230 = world.route.project(230, RIGHT, 0).s;
  const executing = { law: { ...first.law, s0: s230 } };
  Object.assign(world.ego, { x: 249.5, y: RIGHT + 1.2 });
  world.route.hint = 0;
  world._road = world.roadInfo();
  const mid = decide(world, executing);
  const cont = mid.candidates.find((c) => c.id === "keep_lane_target" || c.id === "keep_lane_hold");
  assert.ok(cont?.law.shift, mid.candidates.map((c) => c.id).join(" "));
  const sNow = mid.snap.routeProj.s;
  for (const ds of [0, 4, 8, 12]) {
    const a = lateralAt(executing.law, sNow + ds, world.route),
      b = lateralAt({ ...cont.law, s0: sNow }, sNow + ds, world.route);
    assert.ok(Math.abs(a - b) < 0.05, `${ds} m ahead: ${a.toFixed(2)} vs ${b.toFixed(2)}`);
  }
}

{
  // the public demo's browser router picks lanes as the server does: the left lane on the block
  // before a left turn, so its routes get the same early change into the turn lane
  const data = browserRoute(turnMap, { x: 5, y: RIGHT, heading: 0 }, { x: TURN_X + 1.75, y: 100 });
  assert.deepEqual(data.lanes, [1, 0, 1]);
  const route = new Route(data, turnMap);
  assert.deepEqual(
    route.laneShifts().map((sh) => [sh.from, sh.to]),
    [[1, 0]],
  );
  assert.deepEqual([route.laneAt(150).idx, route.laneAt(150).ahead], [0, true]);
  // the start is measured along the lane the route takes: on this curved Ottawa street the lane the
  // car snaps to is longer, and its distance once collapsed the route's first segment
  const city = bareMap("d25b07def0d2.v7.pack.json");
  const from = { x: 692.19, y: -456.92, heading: -0.0427 };
  const curved = browserRoute(city, from, { x: 779.29, y: -398.87 });
  const lane = city.lane(curved.edges[0], curved.lanes[0]);
  const { s, point, heading } = projectPoint(lane.pts, lane.cum, [from.x, from.y]);
  const [p0, p1, , p3] = curved.polyline;
  assert.ok(Math.abs(curved.start_s - s) < 1e-6, "starts at the chosen lane's station");
  assert.ok(Math.hypot(p0[0] - point[0], p0[1] - point[1]) < 1e-6, "starts at the projected point");
  const forward = ([x, y]) => (x - p0[0]) * Math.cos(heading) + (y - p0[1]) * Math.sin(heading);
  assert.ok(forward(p1) > 0.9 && forward(p3) > 2.7, "first and third samples advance along the lane");
  assert.ok(Math.abs(Math.atan2(p3[1] - p0[1], p3[0] - p0[0])) < 0.15, `starts along the street (${curved.start_s})`);
}

{
  // A traffic car that changes lanes re-plans its lane on the streets ahead from the new one:
  // carrying on straight in the lane planned before would swing it back across, in the junction.
  const { NpcPath } = await import("../static/js/sim/npc.js");
  const { rng } = await import("../static/js/common.js");
  const leg = (id, from, to, x0, x1) => ({
    ...edge,
    id,
    from,
    to,
    pts: [
      [x0, 0],
      [x1, 0],
    ],
    length: x1 - x0,
  });
  const legs = [leg("ab", "a", "b", 0, 200), leg("bc", "b", "c", 200, 400)];
  const two = streetMap({
    extent: [-20, -60, 420, 60],
    edges: legs,
    nodes: [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 200, y: 0 },
      { id: "c", x: 400, y: 0 },
    ],
  });
  const path = new NpcPath(two, rng(1));
  path.start("ab", 0, 20, [["bc", 0]]);
  path.switchLane(1, 120);
  assert.deepEqual(
    path.edges.map((e) => [e.id, e.lane]),
    [
      ["ab", 1],
      ["bc", 1],
    ],
  );
  for (let s = 150; s < 250; s += 5)
    assert.ok(Math.abs(path.pointAt(s)[1] - RIGHT) < 1e-6, `stays in the right lane at ${s}`);
}

{
  // A traffic car in the right lane gets into the left lane for a left turn that comes just after a
  // short link going straight on inside the junction (a 10 m street here), not only for one at the
  // end of the street it is on.
  const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
  const { StopMemory } = await import("../static/js/sim/signals.js");
  const m = buildTurnMap([0, 300]);
  assert.ok(m.edges.get("e2").length < 20 && m.classifyTurn(m.turnAngle("e2", "north")) === "left");
  const world = new World(m, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: 10, y: LEFT, psi: 0, v: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  const lane = m.lane("e1", 1),
    p = pointAt(lane.pts, lane.cum, 150);
  const n = new Vehicle(p[0], p[1], 0, 10);
  Object.assign(n, {
    id: "turner",
    v0: 10,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
  });
  n.path = new NpcPath(m, fleet.random);
  n.path.start("e1", 1, 150, [
    ["e2", 1],
    ["north", 0],
  ]);
  fleet.vehicles.push(n);
  fleet.maybeChangeLane(n, n.path.currentEdge(), 150 + 3.6);
  assert.ok(n.lc && n.lc.dir === -1 && n.lc.to === 0, "it moves into the left lane");
}

{
  // A lane change that has stopped just short of its end, across in all but a few centimetres, is
  // over: the lane beyond is on offer again (here the route's lane, as a return rather than going
  // back), instead of the car waiting for a change that never ends because it is standing still.
  const world = setup({ npcs: [car("stalled", 70, RIGHT)] });
  const change = decide(world).eligible.find((c) => c.id.startsWith("change_left_"));
  const law = { ...change.law, s0: 20, shift: { ...change.law.shift, start: 20, len: 20 } };
  const u = 0.93;
  Object.assign(world.ego, { x: 20 + u * 20, y: RIGHT + (LEFT - RIGHT) * u * u * (3 - 2 * u), v: 0 });
  const { snap } = decide(world, { law });
  assert.equal(snap.lane.delta, -1);
  assert.ok(snap.lane.shift === null, "the change is over");
  assert.equal(snap.lane.sides.right.offer, "return");
}

// A one-way street with three lanes: the route keeps to the right one and ends 90 m on, and the
// car starts two lanes left of it, as Ottawa's suite route `s1-1` starts on Wellington Street.
const WIDE = 90,
  LANES3 = [3.5, 0, -3.5];
const map3 = streetMap({
  extent: [-20, -60, WIDE + 20, 60],
  edges: [
    {
      ...edge,
      id: "three",
      pts: [
        [0, 0],
        [WIDE, 0],
      ],
      length: WIDE,
      lanes: 3,
      lane_offsets: [-3.5, 0, 3.5],
      asphalt: [-5.25, 5.25],
      name: "Three Lanes",
    },
  ],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: WIDE, y: 0 },
  ],
});
const route3 = {
  id: "r3",
  polyline: Array.from({ length: WIDE + 1 }, (_, i) => [i, LANES3[2]]),
  edges: ["three"],
  turns: [],
  start_s: 0,
  goal_s: WIDE,
};
function setup3({ x, y = LANES3[0], v }) {
  const world = new World(map3, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x, y, psi: 0, v });
  world.route = new Route(route3, map3);
  world.destination = [WIDE, LANES3[2]];
  world.npcs = [];
  world._road = world.roadInfo();
  return world;
}

{
  // two lanes from the route's: staying needs room for two lane changes before the lane ends, and a
  // change toward the route's lane is always allowed
  const world = setup3({ x: 30, v: 6 });
  const executing = { law: { kind: "lane", offset: -7, center: -7, lane: -2, vTarget: 6 } };
  const { snap, candidates, eligible } = decide(world, executing);
  assert.equal(snap.lane.delta, -2);
  const hold = candidates.find((c) => c.id === "keep_lane_hold");
  assert.ok(hold && hold.reject === "must_return_to_route_lane", `${hold?.id}: ${hold?.reject}`);
  const room =
    30 + hold.sim.progress_m + world.ego.spec.length - world.ego.spec.rearOverhang + 3.5 * hold.sim.end_speed + 8;
  assert.ok(room < WIDE, "one lane change would still fit, two do not");
  assert.ok(eligible.some((c) => c.id.startsWith("change_right_") && c.change.offer === "return"));
}

{
  // closed loop: from a standstill two lanes over, Rules crosses both lanes and arrives, with no
  // deadlock override (before, it moved one lane over, ran out of room for the second change,
  // went back and stood still until the override crept it across)
  const world = setup3({ x: 5, v: 0 });
  const { metrics } = driveWithMetrics(world, LANES3.slice(1));
  assert.ok(world.route === null, `arrived (car at ${world.ego.x.toFixed(1)}, ${world.ego.y.toFixed(2)})`);
  assertFields(world.violations, { deadlock_overrides: 0, collisions: 0 });
  assert.ok(Math.abs(world.ego.y - LANES3[2]) < 0.6, `in the route's lane at the end (y=${world.ego.y.toFixed(2)})`);
  assert.ok(metrics.laneChanges >= 2, `${metrics.laneChanges} lane changes`);
  console.log(`✓ from two lanes over, Rules crosses both and arrives in ${world.t.toFixed(1)} s`);
}

// The Autopilot is done with: end here, as every check that builds one does (AGENTS.md).
process.exit(0);
