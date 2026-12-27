import assert, { assertFields } from "./safe_assert.mjs";
import { bareMap, fixtureMap, names } from "./drive_lab_maps.mjs";
import { resample, right, signalPack, signalRoutes } from "./junction_fixtures.mjs";
import { approachingCar, driveThrough, redTurn } from "./junction_drives.mjs";
import { pedestrian, trackEntry } from "./red_turn_fixtures.mjs";
const { MapData, joinLanes, cumulative, pointAt, rightOnRedAllowed } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { BUS, CAR, Vehicle } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { phaseOf } = await import("../static/js/sim/signals.js");
const { decide, driveConstantTraffic } = await import("./drive_checks.mjs");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { buildLlmPrompt } = await import("../static/js/brain/llm-prompt.js");
const { RulesBrain } = await import("../static/js/brain/rules.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { rng } = await import("../static/js/common.js");

// Two-way streets crossing at the origin, one lane each way 3.2 m wide; stop lines 8 m before the
// centre. The car comes from the west (travel +x, its lane at y = -1.6) and turns right to go south
// (x = -1.6). Traffic from its left comes from the north, southbound in the same lane line.
const ARM = 150,
  LINE = ARM - 8,
  HALF = 1.6;
const FRONT = CAR.length - CAR.rearOverhang;
function junction({ arms, buildings = [] } = {}) {
  const pack = signalPack(ARM, LINE, { arms, headings: true });
  // A building at the curb hides a street on purpose.
  const map = new MapData({ ...pack, buildings }, { clearBuildings: false });
  return { map, routeData: signalRoutes(map, ARM) };
}
const { map, routeData } = junction();
const RIGHT = routeData("s_out", "right"),
  STRAIGHT = routeData("e_out", null),
  LEFT = routeData("n_out", "left");
const AT_LINE = -8 - 0.8 - FRONT; // rear axle with the front bumper 0.8 m short of the line
const { car, setup, passesLine, LATE_RED } = redTurn(map, RIGHT, AT_LINE, HALF);
// from the left: southbound on North Street, `y` m north of the centre
const fromLeft = (y, v = 11, extra = {}) => car("cross", -HALF, y, -Math.PI / 2, v, extra);

{
  assert.equal(rightOnRedAllowed([-73.59, 45.516, -73.574, 45.528]), false, "Le Plateau, on the island of Montréal");
  for (const bbox of [
    [-71.235, 46.805, -71.218, 46.815],
    [-73.52, 45.52, -73.5, 45.54],
    [-73.75, 45.56, -73.7, 45.58],
    [-123.17, 49.26, -123.15, 49.27],
  ])
    assert.equal(rightOnRedAllowed(bbox), true, String(bbox));
  const banned = Object.values(names).filter((key) => !bareMap(key).rightOnRed);
  assert.deepEqual(banned, [names.montreal], "of the bundled maps, only Montréal bans it");
}

{
  const route = new Route(RIGHT, map);
  assert.equal(route.controls[0].turn, "right");
  // approaching the red: stop at the line first
  const coming = decide(setup({ x: -40, v: 8 }));
  const r = coming.snap.intersection.right_on_red;
  assert.ok(r, "a right turn at a red light");
  assertFields(r, { stop_completed: false, go: false });
  assert.ok(coming.snap.target.reasons.includes("red light"));
  assert.ok(!passesLine(coming), "no manoeuvre crosses the line before the stop");
  // stopped at the line, nothing coming: it may turn
  const ready = decide(setup({ stopped: true }));
  const g = ready.snap.intersection.right_on_red;
  assert.equal(g.stop_completed, true);
  assert.equal(g.clear, true, JSON.stringify(g.wait_for));
  assert.equal(g.go, true);
  assert.ok(!ready.snap.target.reasons.includes("red light"), ready.snap.target.reasons.join());
  assert.ok(ready.snap.target.v > 2);
  assert.ok(!ready.rejected.runs_red, JSON.stringify(ready.rejected));
  assert.ok(passesLine(ready), "it can pull away into the turn");
  const choice = new RulesBrain().decideSync(ready.snap, ready.eligible);
  assert.equal(choice.motion, "drive");
  assert.notEqual(choice.candidateId, "stop_at_line");
}

{
  // what does not get a right turn on red
  assert.equal(
    decide(setup({ stopped: true, route: STRAIGHT })).snap.intersection.right_on_red,
    null,
    "going straight on",
  );
  assert.equal(decide(setup({ stopped: true, route: LEFT })).snap.intersection.right_on_red, null, "turning left");
  assert.equal(decide(setup({ stopped: true, t: 1 })).snap.intersection.right_on_red, null, "a green light");
  const montreal = junction();
  montreal.map.rightOnRed = false;
  const held = decide(setup({ stopped: true, on: montreal.map, route: montreal.routeData("s_out", "right") }));
  assert.equal(held.snap.intersection.right_on_red, null, "where it is not allowed");
  assert.ok(!passesLine(held));
  assert.equal(new RulesBrain().decideSync(held.snap, held.eligible).motion, "stop");
}

{
  // things to wait for, at the line after the stop
  const wait = (opts) => decide(setup({ stopped: true, ...opts }));
  const near = wait({ npcs: [fromLeft(50)] });
  assert.equal(near.snap.intersection.right_on_red.wait_for?.id, "cross", "a car from the left 50 m out (4 s)");
  assert.equal(near.snap.intersection.right_on_red.go, false);
  assert.ok(!passesLine(near), JSON.stringify(near.eligible.map((c) => c.id)));
  assert.equal(new RulesBrain().decideSync(near.snap, near.eligible).motion, "stop");
  assert.equal(
    wait({ npcs: [fromLeft(78)] }).snap.intersection.right_on_red.go,
    true,
    "one 78 m out leaves time (6.5 s)",
  );
  // beyond the 60 m traffic radius but within sight: 70 m out at 13.9 m/s is 4.6 s away
  assert.equal(
    wait({ npcs: [fromLeft(70, 13.9)] }).snap.intersection.right_on_red.wait_for?.id,
    "cross",
    "one 70 m out at 50 km/h is too close",
  );
  assert.equal(
    wait({ npcs: [car("across", 3, HALF, Math.PI, 8)] }).snap.intersection.right_on_red.wait_for?.kind,
    "junction",
    "a car crossing the junction",
  );
  assert.equal(
    wait({ npcs: [car("across", 3, HALF, Math.PI, 0.3, { a: 1.5 })] }).snap.intersection.right_on_red.wait_for?.kind,
    "junction",
    "a car pulling away across the junction",
  );
  assert.equal(
    wait({ npcs: [fromLeft(40, 9, { a: -4 })] }).snap.intersection.right_on_red.go,
    true,
    "a car from the left braking to stop",
  );
  assert.equal(
    wait({ npcs: [car("away", HALF, 40, Math.PI / 2, 11)] }).snap.intersection.right_on_red.go,
    true,
    "a car going the other way",
  );
  assert.equal(
    wait({ npcs: [fromLeft(-20)] }).snap.intersection.right_on_red.go,
    true,
    "a car from the left already through",
  );
  // pulling away from its own line on the green counts too
  assert.equal(wait({ npcs: [fromLeft(12, 0.3, { a: 1.5 })] }).snap.intersection.right_on_red.wait_for?.id, "cross");
  // a building beside North Street hiding it from about 63 m out, short of the 79 m the car could see
  const hidden = junction({
    buildings: [
      {
        pts: [
          [-2.8, 62],
          [-2.1, 62],
          [-2.1, 70],
          [-2.8, 70],
        ],
        h: 10,
      },
    ],
  });
  const blind = decide(setup({ stopped: true, on: hidden.map, route: hidden.routeData("s_out", "right") })).snap
    .intersection.right_on_red;
  assert.equal(blind.wait_for?.kind, "view", "a building hiding the street to its left from about 63 m out");
  const fog = wait({ weather: "fog" }).snap.intersection.right_on_red;
  assert.equal(fog.wait_for?.kind, "view", "in fog it cannot see far enough to its left");
  for (const w of ["rain", "snow"])
    assert.equal(wait({ weather: w }).snap.intersection.right_on_red.wait_for?.kind, "view", w);
  setWeather("dry");
  const night = setup({ stopped: true });
  night.visibility.setNight(1);
  assert.equal(decide(night).snap.intersection.right_on_red.wait_for?.kind, "view", "nor in the dark");
}

{
  const kerb = setup({ stopped: true });
  pedestrian(kerb);
  const k = decide(kerb).snap.intersection.right_on_red;
  assert.equal(k.wait_for?.kind, "pedestrian", "someone at the curb with the walk signal on");
  const late = setup({ stopped: true, t: LATE_RED });
  pedestrian(late);
  assert.equal(
    decide(late).snap.intersection.right_on_red.go,
    true,
    "after the walk signal, someone waiting at the curb does not step off",
  );
  const on = setup({ stopped: true, t: LATE_RED });
  pedestrian(on, { crossing: true });
  const o = decide(on).snap;
  assert.equal(o.intersection.right_on_red.wait_for?.kind, "pedestrian", "someone already on the crosswalk");
  assert.ok(o.pedestrian, "and the car stops for them as for any crossing");
}

{
  // what decision models and LLMs see
  const ready = decide(setup({ stopped: true }));
  const state = toJevState(ready.snap, ready.candidates, {}, "test");
  assert.equal(state.intersection.turn, "right");
  assert.deepEqual(state.intersection.right_on_red, { allowed: true, stop_completed: true, clear: true });
  assert.ok(
    situationClauses(ready.snap).some(
      (c) => c.includes("a right turn on red is allowed") && c.includes("it may turn now"),
    ),
  );
  const { questions } = buildQuestions(ready.snap, ready.eligible);
  assert.ok(questions.motion.criteria.stop.includes("the car may turn right on red"));
  const { messages } = buildLlmPrompt(ready.snap, { state, questions });
  assert.ok(messages[0].content.includes("turn right on red"));
  const blocked = decide(setup({ stopped: true, npcs: [fromLeft(50)] }));
  assert.equal(toJevState(blocked.snap, blocked.candidates, {}, "test").intersection.right_on_red.wait_for, "cross");
  assert.ok(
    situationClauses(blocked.snap).some(
      (c) => c.includes("`cross` is coming from the left") && c.includes("Hold still"),
    ),
  );
  assert.ok(!buildQuestions(blocked.snap, blocked.eligible).questions.motion.criteria.stop.includes("right on red"));
  const before = decide(setup({ x: -40, v: 8 }));
  assert.ok(situationClauses(before.snap).some((c) => c.includes("only after a full stop")));
  // a red going straight on reads exactly as before
  const plain = decide(setup({ x: -40, v: 8, route: STRAIGHT }));
  assert.equal(toJevState(plain.snap, plain.candidates, {}, "test").intersection.right_on_red, undefined);
  assert.equal(toJevState(plain.snap, plain.candidates, {}, "test").intersection.turn, undefined);
  assert.ok(
    situationClauses(plain.snap).includes(
      "The signal 28 m ahead is red: keep rolling toward the line and stop just before it.",
    ),
    situationClauses(plain.snap).join(" | "),
  );
}

const types = (events) => events.map((e) => e.type + (e.to ? `:${e.to}` : ""));

{
  const run = ({ free = false, legal = false, seconds = 5, ...options } = {}) => {
    const world = setup({ stopped: true, ...options }),
      path = world.route;
    if (free) world.route = world.destination = null;
    const events = driveThrough(world, path, { seconds: legal ? 1.5 : seconds });
    if (legal) {
      const pending = world.lastSignal?.rightOnRed;
      assert.equal(pending?.turned, false, "crossed the line on red after the stop");
      assert.ok(world.ego.front[0] > LINE - ARM);
      assert.equal(world.light("sig", "w_in"), "red");
      events.push(...driveThrough(world, path, { seconds: 10.5 }));
      assert.ok(world.lastSignal === null, "out of the junction");
      assert.equal(pending.turned, true, "judged a right turn on the exit street");
      assert.equal(world.violations.red_lights_run, 0);
    }
    return types(events);
  };
  assert.deepEqual(run({ legal: true }), [], "stopped, then turned right");
  assert.deepEqual(run({ legal: true, free: true }), [], "the same on a free drive");
  assert.deepEqual(run({ stopped: false }), ["red_light"], "a rolling right on red");
  assert.deepEqual(run({ route: STRAIGHT }), ["red_light"], "stopped, then straight on");
  assert.deepEqual(run({ route: LEFT }), ["red_light"], "stopped, then left");
  assert.deepEqual(run({ route: STRAIGHT, free: true }), ["red_light"], "straight on, free drive");
  // a shallow right turn (35 deg) at a skewed junction is still a right turn
  const skew = junction({ arms: { w: 180, e: 0, n: 90, s: -35 } });
  const skewRoute = skew.routeData("s_out", "right");
  const south = skew.map.intersections.get("sig").approaches.find((a) => a.edge === "s_in");
  assert.equal(south?.heading_deg, 145, "inbound traffic heads opposite the 35 degree exit");
  assert.equal(new Route(skewRoute, skew.map).controls[0].turn, "right");
  assert.equal(
    decide(setup({ stopped: true, on: skew.map, route: skewRoute })).snap.intersection.right_on_red?.go,
    true,
  );
  // there, a car coming down North Street heads 55 deg off the street the car turns into, but it
  // still comes from the left: wait for it
  const skewWait = decide(setup({ stopped: true, on: skew.map, route: skewRoute, npcs: [fromLeft(30)] })).snap
    .intersection.right_on_red;
  assert.equal(skewWait.go, false);
  assert.equal(skewWait.wait_for?.kind, "vehicle", JSON.stringify(skewWait.wait_for));
  assert.deepEqual(
    run({ on: skew.map, route: skewRoute, legal: true }),
    [],
    "a 35 deg right turn on red after a full stop",
  );
  const shallow = junction({ arms: { w: 180, e: 0, n: 90, s: -25.5 } }),
    shallowRoute = shallow.routeData("s_out", "right");
  assert.equal(new Route(shallowRoute, shallow.map).controls[0].turn, "right");
  assert.deepEqual(run({ on: shallow.map, route: shallowRoute, legal: true }), [], "a 25.5 deg right turn on red");
  // a sharp right (123 deg, as from Kingsway onto East Broadway, which carries on 57 deg to the
  // left) faces no lane part way round, and the nearest is the far side of East Broadway
  const kink = junction({ arms: { w: 180, e: 0, n: 57, s: -123 } }),
    kinkRoute = kink.routeData("s_out", "right");
  assert.equal(new Route(kinkRoute, kink.map).controls[0].turn, "right");
  assert.deepEqual(run({ on: kink.map, route: kinkRoute, legal: true }), [], "a 123 deg right turn on red");
  // on a junction wide enough to be 16 m out part way round, beside the far side's lane: not yet judged
  const midTurn = setup({ stopped: true, on: kink.map, route: kinkRoute });
  driveThrough(midTurn, midTurn.route, { seconds: 1.5 });
  const kinkPending = midTurn.lastSignal?.rightOnRed;
  assert.equal(kinkPending?.turned, false);
  const sIn = kink.map.lane("s_in", 0),
    front = pointAt(sIn.pts, sIn.cum, sIn.cum.at(-1) - 16),
    psi = (-61 * Math.PI) / 180;
  assert.equal(
    kink.map.classifyTurn(kink.map.turnAngle("w_in", kink.map.nearestLane(...front, psi, 8).lane.edgeRef.id)),
    "left",
    "the nearest lane leads off to the left",
  );
  Object.assign(midTurn.ego, { x: front[0] - Math.cos(psi) * FRONT, y: front[1] - Math.sin(psi) * FRONT, psi });
  midTurn.events = [];
  midTurn.auditOncoming();
  assert.deepEqual(types(midTurn.events), [], "part way round a sharp right on red");
  assert.ok(midTurn.lastSignal?.rightOnRed === kinkPending, "still to be judged");
  // a sharp left (135 deg) leaves the junction behind its centre, and still runs the red
  const sharp = junction({ arms: { w: 180, e: 0, n: 135, s: -90 } }),
    sharpRoute = sharp.routeData("n_out", "left");
  assert.equal(new Route(sharpRoute, sharp.map).controls[0].turn, "left");
  assert.deepEqual(
    run({ on: sharp.map, route: sharpRoute, seconds: 12 }),
    ["red_light"],
    "stopped, then a 135 deg left",
  );
  assert.deepEqual(
    run({ on: sharp.map, route: sharpRoute, seconds: 12, free: true }),
    ["red_light"],
    "a 135 deg left, free drive",
  );
  // a swerve toward the 25.5 deg exit, 15 m past the centre, then back into the lane straight on
  const veer = setup({ stopped: true, on: shallow.map, route: shallowRoute });
  driveThrough(veer, veer.route, { seconds: 1.5 });
  assert.ok(veer.lastSignal?.rightOnRed);
  veer.events = [];
  for (const [x, y] of [
    [14 - FRONT, -5.6],
    [31 - FRONT, -HALF],
  ]) {
    Object.assign(veer.ego, { x, y, psi: 0 });
    veer.auditOncoming();
  }
  assert.deepEqual(types(veer.events), ["red_light"], "a swerve toward a shallow right-hand exit, then straight on");
  // Saskatoon: 20th Street West bears right (29 deg) onto 15.8 m of 20th Street East, which then
  // carries on nearly straight; the right turn holds on the street after it
  const sask = bareMap("ca5573a8d934.v7.pack.json");
  const bear = new World(sask, { parked: 0, pedestrians: 0 }),
    inter25 = sask.intersections.get("sig25");
  const bearPts = resample(
      joinLanes(joinLanes(sask.lane("e397", 1).pts, sask.lane("e220", 1).pts), sask.lane("e562", 1).pts),
    ),
    bearCum = cumulative(bearPts);
  const bearApproach = sask.headingIn("e397");
  bear.lastSignal = {
    centre: [inter25.x, inter25.y],
    nodes: sask.junctionNodes(inter25),
    approaches: new Set(inter25.approaches.map((a) => a.edge)),
    facing: bearApproach + Math.PI,
    exit: null,
    counted: false,
    rightOnRed: { edge: "e397", approach: bearApproach, exit: bearApproach - Math.PI / 2, turned: false },
  };
  const bearing = bear.lastSignal.rightOnRed;
  for (let s = 100; bear.lastSignal && s < bearCum.at(-1); s += 0.25) {
    const [x, y] = pointAt(bearPts, bearCum, s),
      [x2, y2] = pointAt(bearPts, bearCum, s + 0.5),
      psi = Math.atan2(y2 - y, x2 - x);
    Object.assign(bear.ego, { x: x - Math.cos(psi) * FRONT, y: y - Math.sin(psi) * FRONT, psi, v: 5 });
    bear.auditOncoming();
  }
  assert.deepEqual(types(bear.events), [], "a right turn on red by a short street that carries on");
  assert.equal(bearing.turned, true);
  // from 1 m past the line until it leaves the junction, along streets laid end to end from the
  // centre (`legs`: heading in degrees, length), beside another going straight on east
  const along = (legs) => {
    const ends = { w: [-ARM, 0], c: [0, 0], e: [ARM, 0] },
      edges = [],
      lanes = [],
      ids = ["w_in"];
    const at = (p, deg, d) => [p[0] + d * Math.cos((deg * Math.PI) / 180), p[1] + d * Math.sin((deg * Math.PI) / 180)];
    const links = [
      ["w_in", "w", "c"],
      ["c_e", "c", "e"],
    ];
    legs.forEach(([deg, d], k) => {
      const from = k ? `p${k}` : "c";
      ends[`p${k + 1}`] = at(ends[from], deg, d);
      links.push([`leg${k}`, from, `p${k + 1}`]);
      ids.push(`leg${k}`);
    });
    for (const [id, from, to] of links) {
      const pts = [ends[from], ends[to]],
        [rx, ry] = right(...pts),
        length = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
      edges.push({
        id,
        from,
        to,
        pts,
        length,
        lanes: 1,
        lane_width: 3.2,
        lane_offsets: [HALF],
        asphalt: [-3.2, 3.2],
        parking: [0, 0],
        cls: "secondary",
        limit: 13.9,
        oneway: true,
        name: id,
        ...(id === "w_in" ? { control: { type: "signal", id: "sig", s_line: LINE, group: "A" } } : {}),
      });
      lanes.push({ edge: id, idx: 0, pts: pts.map(([x, y]) => [x + rx * HALF, y + ry * HALF]) });
    }
    const m = new MapData({
      bbox: [0, 0, 1, 1],
      extent: [-ARM - 20, -ARM - 20, ARM + 20, ARM + 20],
      edges,
      lanes,
      nodes: Object.entries(ends).map(([id, [x, y]]) => ({ id, x, y })),
      intersections: [
        {
          id: "sig",
          x: 0,
          y: 0,
          offset_s: 0,
          vertices: ["c"],
          approaches: [{ edge: "w_in", group: "A", s_line: LINE }],
        },
      ],
      stops: [],
      buildings: [],
    });
    const pts = resample(ids.slice(1).reduce((p, id) => joinLanes(p, m.lane(id, 0).pts), m.lane("w_in", 0).pts)),
      cum = cumulative(pts);
    const turn = new Route({ id: "legs", polyline: pts, edges: ids, turns: [], start_s: 0, goal_s: 200 }, m).controls[0]
      .turn;
    const w = new World(m, { parked: 0, pedestrians: 0 }),
      inter = m.intersections.get("sig");
    w.lastSignal = {
      centre: [0, 0],
      nodes: m.junctionNodes(inter),
      approaches: new Set(["w_in"]),
      facing: Math.PI,
      exit: null,
      counted: false,
      rightOnRed: { edge: "w_in", approach: 0, exit: -Math.PI / 2, turned: false },
    };
    const r = w.lastSignal.rightOnRed;
    for (let s = LINE + 1; w.lastSignal && s < cum.at(-1); s += 0.25) {
      const [x, y] = pointAt(pts, cum, s),
        [x2, y2] = pointAt(pts, cum, s + 0.5),
        psi = Math.atan2(y2 - y, x2 - x);
      Object.assign(w.ego, { x: x - Math.cos(psi) * FRONT, y: y - Math.sin(psi) * FRONT, psi, v: 5 });
      w.auditOncoming();
    }
    return { turn, events: types(w.events), turned: r.turned };
  };
  // by a street of `first` m bearing 29 deg right, then `then` m nearly straight on (10 deg right
  // of the approach), then on
  const bearBy = (first, then) =>
    along([
      [-29, first],
      [-10, then],
      [-10, ARM],
    ]);
  assert.deepEqual(bearBy(12, 20), { turn: "right", events: [], turned: true }, "by a 12 m street bearing right");
  assert.deepEqual(
    bearBy(20, 5),
    { turn: "right", events: [], turned: true },
    "by a 20 m street bearing right, then 5 m on",
  );
  // straight on through the red, then right 8 m past the centre onto another street
  assert.deepEqual(
    along([
      [0, 8],
      [-90, ARM],
    ]),
    { turn: "straight", events: ["red_light"], turned: false },
    "straight on, then right off that street",
  );
  // a sharp lane change to the right just past the line, then straight on, is not a right turn
  const swerve = new Route(
    {
      id: "swerve",
      edges: ["w_in", "e_out"],
      turns: [],
      start_s: 0,
      goal_s: 120,
      polyline: resample([
        [-ARM, -HALF],
        [-8, -HALF],
        [-2, -HALF - 3.2],
        [ARM, -HALF - 3.2],
      ]),
    },
    map,
  );
  const swerving = setup({ stopped: true, route: STRAIGHT });
  // (this one-lane street's curb posts would stop the car; only the audit is under test here)
  swerving.route = swerve;
  swerving.staticObstacles = { sweep: () => null, overlaps: () => [] };
  assert.ok(
    Math.max(...[1, 3, 5].map((d) => Math.abs(swerve.headingAt(swerve.project(-8, -HALF).s + d)))) >
      (25 * Math.PI) / 180,
    "the swerve turns more than 25 deg",
  );
  assert.deepEqual(
    types(driveThrough(swerving, swerve, { seconds: 8 })),
    ["red_light"],
    "a swerve to the right, then straight on",
  );
  const montreal = junction();
  montreal.map.rightOnRed = false;
  assert.deepEqual(
    run({ on: montreal.map, route: montreal.routeData("s_out", "right") }),
    ["red_light"],
    "where it is not allowed",
  );
  // in front of a car from the left due within 2 s, on its way down North Street
  const cutOff = () => {
    const n = fromLeft(26, 11);
    n.path = new NpcPath(map, rng(1));
    n.path.start("n_in", 0, ARM - 26, [["s_out", 0]]);
    return n;
  };
  assert.deepEqual(run({ npcs: [cutOff()] }), ["failed_to_yield:cross traffic"]);
  assert.deepEqual(run({ npcs: [cutOff()], free: true }), ["failed_to_yield:cross traffic"]);
  // in front of one already through the junction, 3 m down North Street: cut off at 8 m/s (6 m
  // behind the car's front, under 1 s), not at 2 m/s (3 s)
  const through = (v) => {
    const w = setup({ stopped: true });
    driveThrough(w, w.route, { seconds: 1.5 });
    assert.ok(w.lastSignal?.rightOnRed);
    const n = fromLeft(-3, v);
    n.path = new NpcPath(map, rng(1));
    n.path.start("s_out", 0, 3);
    w.npcs = [n];
    w.events = [];
    Object.assign(w.ego, { x: -HALF, y: -9 + FRONT, psi: -Math.PI / 2 });
    w.auditOncoming();
    return types(w.events);
  };
  assert.deepEqual(through(8), ["failed_to_yield:cross traffic"]);
  assert.deepEqual(through(2), []);
  // nor one that followed the car round the corner from West Street, 13 m down North Street as
  // the car's front is 28 m down it, both at 8 m/s
  const followed = setup({ stopped: true });
  driveThrough(followed, followed.route, { seconds: 1.5 });
  const follower = car("follower", 0, 0, -Math.PI / 2, 8);
  follower.path = new NpcPath(map, rng(1));
  follower.path.start("w_in", 0, ARM - 20, [["s_out", 0]]);
  for (follower.path.s = 0; follower.path.pointAt(follower.path.s)[1] > -13; follower.path.s += 0.1);
  [follower.x, follower.y] = follower.path.pointAt(follower.path.s);
  followed.npcs = [follower];
  followed.events = [];
  Object.assign(followed.ego, { x: -HALF, y: -28 + FRONT, psi: -Math.PI / 2 });
  followed.auditOncoming();
  assert.deepEqual(types(followed.events), [], "a car following it round the corner");
  // nor while it is still in the junction, 8 m behind at 5 m/s
  follower.path.start("w_in", 0, ARM - 20, [["s_out", 0]]);
  follower.path.s = 148;
  [follower.x, follower.y] = follower.path.pointAt(148);
  follower.psi = follower.path.headingAt(148);
  follower.v = 5;
  Object.assign(followed.ego, { x: -HALF, y: -12 + FRONT, psi: -Math.PI / 2, v: 5 });
  followed.auditOncoming();
  assert.deepEqual(types(followed.events), [], "a car following it round the corner, in the junction");
}

{
  // from 40 m out on a red: stop, wait for two cars from the left, turn, arrive, all before the green
  const world = setup({
    x: -40,
    v: 9,
    t: LATE_RED - 6,
    npcs: [fromLeft(110), Object.assign(fromLeft(140), { id: "second" })],
  });
  const entry = trackEntry(map.intersections.get("sig"), "A", 30);
  let turnedAt = null;
  driveConstantTraffic(world, {
    seconds: 45,
    watch: (w, _ap) => {
      entry.sample(w.t, w.ego.v, LINE - ARM - w.ego.front[0]);
      if (turnedAt === null && w.ego.y < -HALF - 2)
        turnedAt = {
          t: w.t,
          light: phaseOf(map.intersections.get("sig"), w.t).A,
          last: Math.max(...w.npcs.map((n) => n.y)),
        };
    },
  });
  assertFields(world.violations, { collisions: 0, red_lights_run: 0, failed_to_yield: 0, safety_brakes: 0 });
  assert.equal(entry.light, "red", "crossed the line on red");
  assert.ok(entry.stoppedFor >= 0.7, `stopped at the line for ${entry.stoppedFor.toFixed(1)} s`);
  assert.equal(turnedAt?.light, "red", "turned on the red");
  assert.ok(
    turnedAt.last < -10,
    `after both cars from the left had gone by (the second was at y=${turnedAt?.last.toFixed(1)})`,
  );
  assert.ok(world.route === null, "arrived");
  console.log(
    `✓ Rules stops for the red, waits for two cars from the left, and turns right on red ${(turnedAt.t - (LATE_RED - 6)).toFixed(1)} s after setting off`,
  );
}

{
  // traffic cars: a car at the red turns right once stopped and clear, and waits for the driven car
  // (it sets off 30 m before the line at 6 m/s, turning right onto North Street)
  const start = LINE - 30 - FRONT;
  const queue = (world) => {
    const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
    const n = approachingCar(world, "npc", "w", start, { v: 6, exit: "s_out", fleet });
    n.v0 = 12;
    return { fleet, n };
  };
  const world = setup({ route: null });
  Object.assign(world.ego, { x: -HALF, y: 120, psi: -Math.PI / 2, v: 0 });
  const { fleet, n: npc } = queue(world);
  const signal = map.intersections.get("sig"),
    pose = npc.clone(),
    firstRed = world.t;
  let checkedBus = false;
  for (const visit of [1, 2]) {
    if (visit === 2) {
      // Skip the trip around the block, keeping the same driver and stop memory.
      Object.assign(npc, pose);
      npc.path.start("w_in", 0, start, [["s_out", 0]]);
      world.t = firstRed + signal.plan.cycle;
    }
    const entry = trackEntry(signal, "A", 60);
    for (let i = 0; i < 20 * 60 && npc.y > -20; i++) {
      fleet.step(1 / 60);
      world.t += 1 / 60;
      entry.sample(world.t, npc.v, LINE - ARM - npc.front[0]);
      if (!checkedBus && npc.stopMem.completed) {
        const front = npc.path.s + FRONT;
        const canTurn = () => fleet.rightOnRed(npc, npc.path.currentEdge(), LINE - front, front, 1 / 60);
        assert.equal(canTurn(), true, "a clear junction after the stop");
        fleet.vehicles.push(new Vehicle(-HALF, 10, -Math.PI / 2, 0, BUS));
        assert.equal(canTurn(), false, "a stopped bus reaches across the junction");
        fleet.vehicles.pop();
        checkedBus = true;
      }
    }
    assert.ok(npc.y < -20, `visit ${visit}: turned right`);
    assert.ok(entry.stoppedFor >= 0.7, `visit ${visit}: stopped for ${entry.stoppedFor.toFixed(2)} s`);
    assert.equal(entry.light, "red", `visit ${visit}: NPC crossed the line on red`);
  }
  assert.ok(checkedBus, "tested the turn after a completed stop");
  // with the driven car coming down North Street at 11 m/s, it waits for it
  const busy = setup({ route: null });
  Object.assign(busy.ego, { x: -HALF, y: 110, psi: -Math.PI / 2, v: 11 });
  const held = queue(busy);
  const waiting = trackEntry(signal, "A", 60);
  let ahead = -Infinity,
    waited = 0;
  for (let i = 0; i < 22 * 60 && held.n.y > -20; i++) {
    held.fleet.step(1 / 60);
    busy.t += 1 / 60;
    busy.ego.y -= 11 / 60;
    const bumper = held.n.front[0];
    waiting.sample(busy.t, held.n.v, LINE - ARM - bumper);
    if (busy.ego.y > -6) {
      ahead = Math.max(ahead, bumper);
      waited = waiting.stoppedFor;
    }
  }
  assert.ok(ahead < -8 + 0.5, `held behind the line (front at x=${ahead.toFixed(1)}) until the car had gone by`);
  assert.ok(waited >= 0.7, `waiting ${waited.toFixed(1)} s`);
  assert.equal(waiting.light, "red", "NPC crossed on red after yielding");
  assert.ok(held.n.y < -20, "then turned");
  const banned = junction();
  banned.map.rightOnRed = false;
  const strict = setup({ route: null, on: banned.map });
  Object.assign(strict.ego, { x: -HALF, y: 120, psi: -Math.PI / 2, v: 0 });
  const none = queue(strict);
  for (let i = 0; i < 15 * 60; i++) {
    none.fleet.step(1 / 60);
    strict.t += 1 / 60;
  }
  assert.ok(none.n.x < -8 - FRONT + 0.5, "and never where the map does not allow it");
}

{
  const challenge = CHALLENGES.find((c) => c.id === "right-on-red");
  const calgary = fixtureMap("a53c5bcf6438.v7.pack.json");
  const result = await evaluateChallenge(calgary, challenge);
  assert.equal(result.pass, true, JSON.stringify(result.report?.status));
  const ids = result.events.filter(
    (e) => e.type === "collision" || e.type === "red_light" || e.type === "failed_to_yield",
  );
  assert.deepEqual(ids, []);
  console.log(
    `✓ the Right on red challenge (Calgary) passes with Rules in ${result.report?.time_s ?? result.time_s} s`,
  );
}

process.exit(0);
