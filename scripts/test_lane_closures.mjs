import assert, { assertFields } from "./safe_assert.mjs";
import { junctionPack } from "./junction_fixtures.mjs";
import { fixtureMap, names, v1Map } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { advance, drive, runUntil, step } from "./drive_steps.mjs";
import { decide } from "./drive_checks.mjs";
import { challengeDrive } from "./challenge_drives.mjs";
import { MapData, cumulative, pointAt, headingAt, offsetPoint, projectPoint } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { World } from "../static/js/sim/world.js";
import { IDM, NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { CAR } from "../static/js/sim/vehicle.js";
import { TrafficVehicle } from "../static/js/sim/traffic-vehicle.js";
import { reserveSlot } from "../static/js/sim/parking.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { detourAt } from "../static/js/sim/controller.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import closures from "../static/js/sim/features/lane-closure.js";
import {
  GIVE_UP_S,
  LANE_CLOSURE_COUNT,
  LC_LIMIT_MPS,
  LET_IN_M,
  SPAN_M,
  TAPER_M,
  detourOf,
  laneClosureNotice,
  laneClosureSites,
} from "../static/js/sim/lane-closure.js";
import { DriveScore } from "../static/js/sim/drive-score.js";
import { DriveMetrics, failures } from "../static/js/bench/metrics.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { toJevState, situationClauses, needsMotionQuestion } from "../static/js/brain/state.js";
import { SYSTEM_PROMPT } from "../static/js/brain/llm-prompt.js";
import { Autopilot } from "../static/js/brain/brain.js";
import { CHALLENGES } from "../static/js/lab/challenges.js";
import { DriveRecorder } from "../static/js/lab/recorder.js";

const utc = -6;
const CAL = v1Map(names.calgary, utc);
const FRONT = CAR.length - CAR.rearOverhang;
// 14 Avenue SW, Calgary. The crew closes the right lane 70 m along the block.
const EDGE = "e592",
  NEXT = "e594",
  M = 70,
  E = CAL.edges.get(EDGE),
  CLOSED = 1,
  OPEN = 0;
// A northbound approach turning onto a one-way block. Eastbound front positions are exact x coordinates.
function eastBlock(length) {
  const pack = junctionPack(
    length,
    (arm) => (arm === "e" ? { oneway: true, lane_offsets: [-1.6, 1.6], asphalt: [-3.2, 5.3], parking: [0, 2.1] } : {}),
    { s: -90, e: 0 },
  );
  pack.edges = pack.edges.filter((e) => e.id !== "e_in");
  pack.lanes = pack.lanes.filter((l) => l.edge !== "e_in");
  return new MapData(pack);
}
function street({ map = CAL, edge = EDGE, m = M } = {}) {
  const world = new World(map, { seed: 3, parked: 0, pedestrians: 0 });
  const zone = world.laneClosures.place({ edge, m });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
  return { world, fleet, zone, autopilot: new Autopilot(world) };
}
function car({ fleet, zone }, lane, front, id, { v = 0, lcRate = 0, v0 = 11, turn = false } = {}) {
  const { map } = fleet,
    { edge } = zone,
    road = map.lane(edge, lane),
    s = front - FRONT;
  const n = new TrafficVehicle(...pointAt(road.pts, road.cum, s), headingAt(road.pts, road.cum, s), v);
  Object.assign(n, {
    id,
    v0,
    driver: { ...IDM, react: 0.5, lcRate },
    stopMem: new StopMemory(),
    path: new NpcPath(map, fleet.random),
    frozen: 0,
    waiting: 0,
  });
  if (turn) n.path.start("s_in", 0, 0, [[edge, lane]]);
  else n.path.start(edge, lane, s, edge === EDGE ? [[NEXT, lane]] : []);
  fleet.vehicles.push(n);
  return n;
}
function queueOpen(ctx, count, back = 1) {
  for (let i = 0; i < count; i++) car(ctx, OPEN, M - back - i * 7.5, `o${i + 1}`);
}
function placeEgo(world, lane, front, v = 0, routeLane = lane) {
  world.placeOnLane(CAL.lane(EDGE, lane), front - FRONT);
  world.ego.v = v;
  const lanes = [CAL.lane(EDGE, routeLane), CAL.lane(NEXT, routeLane)];
  world.route = new Route(routeFromLanes(CAL, lanes, front - FRONT, 60), CAL, world.ego.spec);
}
const along = (v, offset = 0) =>
  projectPoint(E.pts, E.cum, [v.x + offset * Math.cos(v.psi), v.y + offset * Math.sin(v.psi)]);
const frontOf = (v) => projectPoint(E.pts, E.cum, v.front).s;

const mergeFaults = new Set(["collision", "merged_out_of_turn", "merged_early", "took_merge_turn"]);
function checkClear(world, cars = [world.ego, ...world.npcs]) {
  for (const { type } of world.events) assert.ok(!mergeFaults.has(type), `${type} at ${world.t} s`);
  const boxes = cars.map((v) => v.obb());
  for (const [i, box] of boxes.entries()) {
    const id = cars[i].id ?? "ego";
    for (const z of world.laneClosures.zones) assert.ok(!obbOverlap(box, z.closure.obb(), 0), `${id} hit ${z.id}`);
    for (let j = 0; j < i; j++) assert.ok(!obbOverlap(box, boxes[j], 0), `${id} hit ${cars[j].id ?? "ego"}`);
  }
}

async function driveRules(ctx, target, seconds) {
  const { world, autopilot } = ctx;
  assert.ok(autopilot.setBrain("rules"));
  autopilot.setEnabled(true);
  const reached = await drive(
    ctx,
    seconds,
    () => checkClear(world),
    () => frontOf(world.ego) > target,
  );
  assert.ok(reached, `Rules did not pass ${target} m within ${seconds} s`);
}

await test("eligible two-lane blocks clear junctions, transit and crosswalks", () => {
  const sites = laneClosureSites(CAL);
  assert.ok(
    sites.some((s) => s.edge === EDGE),
    "14 Avenue SW",
  );
  const routed = new Set(CAL.transit.routes.flatMap((r) => r.runs.flatMap((run) => run.edges)));
  for (const s of sites) {
    const e = CAL.edges.get(s.edge);
    assert.equal(e.lanes, 2);
    assert.ok(!routed.has(s.edge) && !CAL.crosswalks.some((c) => c.edge === s.edge));
    assert.ok(s.lo >= 40 && s.hi + SPAN_M <= Math.min(e.length, e.control?.s_line ?? e.length) - 20 + 1e-6);
  }
  let total = 0;
  for (const key of [names.kitsilano, names.toronto, names.winnipeg, names.ottawa, names.saskatoon])
    total += laneClosureSites(v1Map(key, utc)).length;
  assert.ok(total >= 10, `${total} more on five other maps`);
});

await test("closure sites exclude bends, rings, both sides of a crossing and only the direction used by transit", () => {
  const block = () =>
    new MapData(
      junctionPack(
        200,
        (_arm, id) => (id === "e_out" ? { lane_offsets: [1.6, 4.8], asphalt: [-3.2, 6.4] } : { asphalt: [-6.4, 3.2] }),
        { e: 0 },
      ),
    );
  assert.equal(laneClosureSites(block())[0]?.edge, "e_out");
  const ring = block();
  ring.edges.get("e_out").ring = true;
  assert.equal(laneClosureSites(ring).length, 0);
  const bend = block(),
    e = bend.edges.get("e_out");
  e.pts = [e.pts[0], [100, 10], e.pts[1]];
  e.cum = cumulative(e.pts);
  e.length = e.cum.at(-1);
  assert.equal(laneClosureSites(bend).length, 0);
  const marked = block();
  marked.crosswalks.push({ edge: "e_in", s: 100 });
  assert.equal(laneClosureSites(marked).length, 0);
  for (const first of [false, true]) {
    const map = block();
    map.pxos.push({ edge: "e_in", s: 100, pxo: true });
    assert.equal(laneClosureSites(map, first).length, first ? 0 : 1);
    assert.equal(laneClosureSites(map, !first).length, first ? 1 : 0);
  }
  for (const edge of ["e_out", "e_in"]) {
    const map = block();
    map.transit = { routes: [{ runs: [{ edges: [edge] }] }] };
    assert.equal(laneClosureSites(map).length, edge === "e_out" ? 0 : 1);
  }
  const crossing = block(),
    road = crossing.edges.get("e_out");
  const edges = ["e_in", "e_out"].map((edge) => ({ edge, angle_deg: 90 }));
  crossing.rail = {
    tracks: [{ id: "track", pts: [offsetPoint(road, 100, -20), offsetPoint(road, 100, 20)] }],
    crossings: [{ track: "track", s: 20, x: 100, y: 0, edges }],
  };
  assert.equal(laneClosureSites(crossing).length, 0);
});

await test("the detour takes the curb lane left around the 24 m closure", () => {
  const { world, zone } = street();
  assertFields(zone, { closed: CLOSED, open: OPEN });
  assert.equal(zone.r, M + TAPER_M + 2);
  assert.equal(zone.to, M + SPAN_M);
  assert.ok(Math.abs(zone.shift - (E.lane_offsets[OPEN] - E.lane_offsets[CLOSED])) < 1e-9 && zone.shift < -3);
  const c = zone.closure,
    p = along(c);
  assert.ok(Math.abs(p.s - zone.r) < 0.2 && c.spec.length === 24, "the work starts where the taper ends");
  const halfW = c.spec.width / 2,
    lat = p.lateral;
  assert.ok(lat - halfW > (E.lane_offsets[0] + E.lane_offsets[1]) / 2, "clear of the open lane");
  assert.ok(lat + halfW >= E.asphalt[1] - 0.2, "out to the curb");
  assert.ok(world.parked.list.includes(c));
  const d = detourOf(zone);
  assert.equal(detourAt(d, M), 0);
  assert.ok(Math.abs(detourAt(d, M + TAPER_M + 5) - zone.shift) < 1e-9);
  assert.equal(detourAt(d, zone.to), 0);
});

await test("the audit counts first contact with the near end of the closed lane only once", () => {
  const { world, zone } = street(),
    lane = CAL.lane(EDGE, CLOSED);
  world.placeOnLane(lane, zone.r - 4);
  world.audit(1 / 60, world.roadInfo());
  assert.equal(world.violations.collisions, 0);
  world.placeOnLane(lane, zone.r - 3);
  assert.ok(
    !world.parked.near(world.ego.x, world.ego.y, 12).includes(zone.closure),
    "the centre is still out of range",
  );
  world.audit(1 / 60, world.roadInfo());
  assert.equal(world.violations.collisions, 1);
  assert.equal(world.events.find((e) => e.type === "collision")?.with, zone.closure.id);
  world.audit(1 / 60, world.roadInfo());
  assert.equal(world.violations.collisions, 1);
  assert.ok(!world.events.some((e) => e.type === "collision"));
});

await test("in light traffic both drivers pass the merge without stopping", () => {
  const ctx = street();
  const closed = car(ctx, CLOSED, M - 40, "c1", { v: 8 }),
    open = car(ctx, OPEN, M - 58, "o1", { v: 8 });
  placeEgo(ctx.world, OPEN, 5);
  const passed = runUntil(
    ctx,
    () => {
      if (frontOf(closed) < M + 5) assert.ok(closed.v > 3, `closed lane: ${closed.v} m/s`);
      if (frontOf(open) < M + 5) assert.ok(open.v > 2, `open lane: ${open.v} m/s`);
      return frontOf(open) > M + 10;
    },
    25,
  );
  assert.ok(passed, "open driver cleared the merge");
  assert.deepEqual(ctx.zone.passed.slice(0, 2), ["c1", "o1"]);
});

await test("a driver behind a slow car can pass in either lane only outside the zipper", () => {
  for (const lane of [OPEN, CLOSED]) {
    for (const [front, active, canPass] of [
      [M - 40, false, true],
      [M - 40, true, false],
      [M + SPAN_M - 1, true, false],
      [M + SPAN_M + 1, true, false],
      [M + SPAN_M + 7, true, true],
    ]) {
      const ctx = street();
      if (!active) ctx.world.laneClosures.retire(ctx.zone);
      placeEgo(ctx.world, lane, 5);
      car(ctx, lane, front + 20, "slow", { v: 2, v0: 2 });
      const keen = car(ctx, lane, front, "keen", { v: 8, lcRate: 1000 });
      step(ctx);
      assert.equal(keen.lead?.id, "slow");
      step(ctx);
      assert.equal(keen.lc?.to, canPass ? 1 - lane : undefined, `lane ${lane}, front ${front}, closure ${active}`);
    }
  }
});

// The fleet may reset its waiting timer while a merge still holds the car. Track actual half-metre gains.
function watchMerges(zones) {
  let previous = new Map();
  return (cars, tick) => {
    const current = new Map();
    for (const z of zones) {
      const e = CAL.edges.get(z.edge);
      for (const v of cars) {
        const p = projectPoint(e.pts, e.cum, [v.x, v.y]);
        if (Math.abs(p.lateral) >= 6 || p.s <= z.m - 30 || p.s >= z.m + 2) continue;
        const mark = previous.get(v);
        if (!mark || mark.edge !== z.edge || p.s >= mark.s + 0.5) current.set(v, { edge: z.edge, s: p.s, tick });
        else {
          if (tick - mark.tick > 30 * 60) return v.id;
          current.set(v, mark);
        }
      }
    }
    previous = current;
    return null;
  };
}

await test("traffic and cyclists pass three closures for two minutes without collisions or stalls", () => {
  const world = new World(CAL, { seed: 4, pedestrians: 0 });
  const zones = [EDGE, NEXT, "e328"].map((edge) => world.laneClosures.place({ edge, m: 45 }));
  const stalled = watchMerges(zones);
  world.placeOnLane(CAL.lane("e248", 0), 5);
  const fleet = new NpcFleet(world, { count: 80, bikes: 20, seed: 4 }),
    ctx = { world, fleet, autopilot: { enabled: false } };
  for (let i = 0; i < 60 * 120; i++) {
    step(ctx);
    if (i % 15) continue;
    const near = fleet.vehicles.filter((v) => zones.some((z) => Math.hypot(v.x - z.x, v.y - z.y) < 90));
    assert.equal(stalled(near, world.tick), null, "stalled at a merge for over 30 seconds");
    checkClear(world, near);
  }
  assert.ok(zones.reduce((n, z) => n + z.passed.length, 0) >= 5, "traffic goes through");
});

await test("the closed driver must wait for o1, then has an eligible path across the merge", async () => {
  const ctx = street(),
    { world, zone } = ctx;
  queueOpen(ctx, 4);
  zone.last = "closed";
  placeEgo(world, CLOSED, M - 0.8);
  await advance(ctx, 12);
  const { snap, candidates, rejected } = decide(world);
  const lz = snap.lane_closure;
  assertFields(lz, { side: "closed", closed_lane: "right" });
  assert.ok(lz.at_merge && lz.turn === "open" && lz.wait && !lz.let_in, JSON.stringify({ ...lz, detour: null }));
  assert.equal(lz.wait_for, "o1");
  assert.ok(Math.abs(lz.bumper_to_merge_m - 0.8) < 0.6, `${lz.bumper_to_merge_m}`);
  assert.ok(lz.detour && lz.detour.shift < -3);
  assert.ok(snap.limit <= LC_LIMIT_MPS + 0.01);
  assert.ok(candidates.some((c) => c.id === "wait_to_merge" && c.eligible));
  assert.ok(rejected.merges_out_of_turn > 0, JSON.stringify(rejected));
  for (const c of candidates.filter((c) => c.law.kind === "lane" && !c.change))
    assert.equal(c.law.detour?.shift, zone.shift, `${c.id} carries the way across`);

  assert.ok(runUntil(ctx, () => zone.grant === "ego", 15 - world.t));
  assert.deepEqual(zone.passed, ["o1"]);
  const granted = decide(world),
    merge = granted.snap.lane_closure;
  assert.ok(merge.let_in && !merge.wait);
  assert.ok(!granted.candidates.some((c) => c.reject === "merges_out_of_turn" || c.id === "wait_to_merge"));
  assert.ok(
    granted.eligible.some(
      (c) =>
        c.law.kind === "lane" && c.law.detour?.shift === zone.shift && c.sim.progress_m > merge.bumper_to_merge_m + 1,
    ),
    "a granted driver can follow the detour through the merge",
  );
});

await test("the first open driver must let c1 in and keeps that duty after speeding up", async () => {
  const ctx = street(),
    { world, zone } = ctx;
  car(ctx, CLOSED, M - 0.5, "c1");
  zone.last = "open";
  placeEgo(world, OPEN, M - LET_IN_M - 6, 1);
  await advance(ctx, 6);
  assert.equal(zone.turn, "closed");
  const { snap, candidates, rejected } = decide(world);
  const lz = snap.lane_closure;
  assertFields(lz, { side: "open", let_in_for: "c1", detour: null });
  assert.ok(Math.abs(lz.stop_s_route - lz.merge_s_route + LET_IN_M) < 0.6);
  assert.ok(candidates.some((c) => c.id === "let_merge_in" && c.eligible));
  assert.ok(rejected.takes_merge_turn > 0, JSON.stringify(rejected));
  assert.match(laneClosureNotice(world).text, /LET ONE CAR IN/);
  world.ego.v = 10;
  assert.equal(laneClosureNotice(world).stop, true, "a faster approach cannot cancel an existing wait");
});

await test("re-enabling Rules beside the work keeps the car in the open lane", async () => {
  const ctx = street(),
    { world, zone, autopilot } = ctx;
  placeEgo(world, CLOSED, M - 10, 4);
  await driveRules(ctx, zone.r + 4, 30);
  assert.ok(frontOf(world.ego) < zone.f);
  autopilot.setEnabled(false);
  autopilot.setEnabled(true);
  const cleared = await drive(
    ctx,
    10,
    () => {
      checkClear(world);
      const offset = Math.abs(along(world.ego).lateral - E.lane_offsets[OPEN]);
      assert.ok(offset < 0.8, `${offset} m off the open lane`);
    },
    () => frontOf(world.ego) >= zone.f,
  );
  assert.ok(cleared, "drives past the work after re-enabling");
});

await test("model instructions distinguish the approach from waiting for o1", async () => {
  const ctx = street(),
    { world, zone } = ctx;
  car(ctx, OPEN, M - 1, "o1");
  zone.last = "closed";
  placeEgo(world, CLOSED, M - 1.2);
  await advance(ctx, 6);
  const { snap, eligible } = decide(world);
  const state = toJevState(snap, eligible);
  assert.equal(state.lane_closure.lane.startsWith("closed"), true);
  assertFields(state.lane_closure, { stop: true, goes_first: "o1", your_turn: false });
  const text = situationClauses(snap).join(" ");
  assert.match(text, /zipper merge/);
  assert.match(text, /not the car's turn yet: `o1`/);
  assert.equal(needsMotionQuestion(snap), true);
  assert.match(SYSTEM_PROMPT, /wait_to_merge/);
  assert.match(SYSTEM_PROMPT, /let_merge_in/);
  placeEgo(world, CLOSED, M - 60, 8);
  await advance(ctx, 6);
  const far = situationClauses(buildSnapshot(world)).join(" ");
  assert.match(far, /Keep to the car's lane up to the merge point/);
  assert.doesNotMatch(far, /too close to stop/);
});

await test("prediction, control, sensing and audit count a waiting driver's first metre past the merge", () => {
  const map = eastBlock(256),
    ctx = street({ map, edge: "e_out" }),
    { world, zone } = ctx,
    lane = map.lane(zone.edge, CLOSED);
  world.placeOnLane(lane, M - 1 - FRONT);
  world.route = new Route(routeFromLanes(map, [lane]), map, world.ego.spec);
  zone.last = "closed";
  car(ctx, OPEN, M - 3, "first");
  step(ctx);
  const waiting = buildSnapshot(world);
  assertFields(waiting.lane_closure, { stop_s_route: M, wait_for: "first" });
  const prediction = closures.sim.run(world, waiting);
  for (const [distance, through] of [
    [0.999, false],
    [1, true],
    [1.001, true],
  ]) {
    world.ego.x = M + distance - FRONT;
    prediction.start();
    prediction.along(world.ego.x, FRONT);
    assert.equal(prediction.reject({ law: { kind: "lane" } }), through ? "merges_out_of_turn" : null);
    step(ctx);
    assert.equal(buildSnapshot(world).lane_closure.merged, through);
    assert.deepEqual(zone.passed, through ? ["ego"] : []);
    assert.equal(world.violations.merge_cut_ins || 0, Number(through));
  }
});

await test("a merging driver keeps moving after the grant clears, including on a rounded approach", () => {
  const map = eastBlock(256);
  // The first 60 Hz step travels exactly d, so the next starts at the 1 m boundary.
  const d = 2 ** -22;
  for (const [m, front, v, turn] of [
    [70, 71 - d, 60 * d, false],
    [128, 128.99, 0.8, false],
    [128, 128.99, 0.8, true],
  ]) {
    const ctx = street({ map, edge: "e_out", m }),
      { world, zone } = ctx;
    world.placeOnLane(map.lane(zone.edge, OPEN), 5);
    const n = car(ctx, CLOSED, front, "merging", { v, turn });
    step(ctx);
    assert.equal(zone.grant, n.id);
    assert.equal(n.path.currentEdge().id, zone.edge);
    if (m === 70) assert.equal(n.front[0], 71, "exact tie at the next control tick");
    else assert.ok(n.front[0] > 129);
    for (let i = 0; i < 3 * 60; i++) {
      step(ctx);
      assert.equal(zone.grant, null);
      assert.equal(n.mergeWait, null);
    }
    assert.deepEqual(zone.passed, [n.id]);
    assert.ok(n.front[0] > m + 3, `driver moved beyond the merge at ${m}, turn ${turn}`);
  }
});

function driveUntilEvent(ctx, type, metrics) {
  const { world, zone } = ctx;
  const score = new DriveScore(world, { route: world.route });
  ctx.input = { throttle: true };
  for (let i = 0; i < 6 * 60; i++) {
    const road = step(ctx);
    score.record(world, road, 1 / 60);
    metrics?.record(world, null, road, 1 / 60);
    const event = world.events.find((e) => e.type === type);
    if (event) {
      assert.equal(event.zone, zone.id);
      return { event, report: score.snapshot() };
    }
  }
  assert.fail(`no ${type} within 6 s`);
}

await test("forcing a merge fails the drive and earns a zipper tip", () => {
  const ctx = street(),
    { world, zone } = ctx;
  queueOpen(ctx, 3, 3);
  zone.last = "closed";
  placeEgo(world, CLOSED, M - 1);
  const metrics = new DriveMetrics(world.route.length);
  const { event, report } = driveUntilEvent(ctx, "merged_out_of_turn", metrics);
  assert.equal(world.violations.merge_cut_ins, 1);
  assert.match(event.cut, /^o[1-3]$/);
  const result = metrics.summary(world, { totals: { decisions: 0, fallbacks: 0 }, brainName: "manual" }, false);
  assert.equal(result.merge_cut_ins, 1);
  assert.ok(failures(result).includes("merged out of turn"));
  assert.equal(report.merge_cut_ins, 1);
  assert.ok(report.tips.some((t) => /zipper merge/.test(t)));
});

await test("an idle driver loses the turn until the open lane clears", () => {
  const short = street();
  queueOpen(short, 2, 3);
  placeEgo(short.world, CLOSED, M - 9);
  assert.ok(runUntil(short, () => short.zone.passed.includes("o2"), 3 * GIVE_UP_S + 10));
  assert.deepEqual(short.zone.passed, ["o1", "o2"]);

  const ctx = street(),
    { world, zone } = ctx;
  const first = car(ctx, OPEN, M - 20, "o1");
  placeEgo(world, CLOSED, M - 0.5);
  assert.ok(runUntil(ctx, () => zone.passed.includes("o1"), GIVE_UP_S + 8));
  assert.deepEqual(zone.passed, ["o1"]);
  assert.ok(world.t > GIVE_UP_S, `${world.t.toFixed(1)} s`);
  assert.ok(runUntil(ctx, () => frontOf(first) > M + 60, 10));
  assertFields(zone, { turn: "closed", grant: "ego" });
});

await test("the HUD follows the approach, wait, grant and crossing", () => {
  const ctx = street(),
    { world, zone } = ctx;
  placeEgo(world, CLOSED, M - 60);
  step(ctx);
  assert.match(laneClosureNotice(world).text, /RIGHT LANE CLOSED AHEAD · STAY IN LANE TO THE MERGE · TAKE TURNS/);
  car(ctx, OPEN, M - 3, "o1");
  zone.last = "closed";
  placeEgo(world, CLOSED, M - 2);
  step(ctx);
  assert.match(laneClosureNotice(world).text, /WAIT YOUR TURN/);
  assert.ok(runUntil(ctx, () => zone.grant === "ego", 10));
  assert.match(laneClosureNotice(world).text, /YOUR TURN · MERGE NOW/);
  placeEgo(world, CLOSED, M + 1.5);
  step(ctx);
  assert.equal(zone.grant, null);
  assert.equal(buildSnapshot(world).lane_closure.wait, false);
  assert.equal(laneClosureNotice(world), null);
});

await test("a visible warning sign prevents placement and retirement releases only the crew's bays", () => {
  const map = eastBlock(260),
    world = new World(map, { parked: 1, pedestrians: 0, closures: 1 }),
    lc = world.laneClosures;
  world.placeOnLane(map.lane("e_out", OPEN), 20);
  const approach = world.ego.clone();
  // Draw m = 136 from the permitted [40, 152] m.
  let draws = 0;
  lc.random = () => {
    draws++;
    return 6 / 7;
  };
  const bays = world.parked.slots.filter((b) => b.edge === "e_out" && b.x > 136 && b.x < 224),
    cars = bays.map((b) => b.occupant);
  assert.ok(bays.length > 1 && cars.every(Boolean));
  assert.ok(lc.spawn() === null);
  assert.equal(draws, 40, "20 proposals, no stay draw");
  assert.equal(lc.zones.length, 0);
  assert.ok(bays.every((b, i) => b.occupant === cars[i] && !b.reserved));

  world.placeOnLane(map.lane("s_in", 0), 160);
  const z = lc.spawn();
  assert.equal(z?.signs.ahead[0], 56);
  assert.equal(z.x, 180);
  assert.ok(world.visibility.canSee(approach, ...z.signs.ahead));
  assert.ok(!world.visibility.canSee(approach, ...z.signs.merge));
  assert.ok(!world.visibility.canSee(approach, z.x, z.y));
  assert.equal(draws, 43, "first hidden proposal gets a stay");
  assert.ok(bays.every((b) => !b.occupant && b.reserved?.owner === z.closure));
  reserveSlot(map, bays[0], world.ego);
  lc.retire(z);
  assert.ok(bays[0].reserved?.owner === world.ego);
  assert.ok(bays.slice(1).every((b) => b.reserved === null));
});

await test("free drive places one hidden closure 150 to 450 m away and clears it on expiry", () => {
  const world = new World(CAL, { seed: 4, parked: 0, pedestrians: 0, closures: LANE_CLOSURE_COUNT });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
  world.placeOnLane(CAL.lane("e328", 1), 20);
  const ctx = { world, fleet, autopilot: { enabled: false } };
  assert.ok(runUntil(ctx, () => world.laneClosures.zones.length > 0, 30));
  assert.equal(world.laneClosures.zones.length, 1);
  const [z] = world.laneClosures.zones;
  const d = Math.hypot(z.x - world.ego.x, z.y - world.ego.y);
  assert.ok(d >= 150 && d <= 450 && !world.laneClosures.seen(z), `${d.toFixed(0)} m`);
  assert.ok(z.left >= 240 && z.left <= 480);
  z.left = 0;
  const away = CAL.laneList.find((lane) => Math.hypot(lane.pts[0][0] - z.x, lane.pts[0][1] - z.y) > 200);
  world.placeOnLane(away, 2);
  assert.ok(Math.hypot(z.x - world.ego.x, z.y - world.ego.y) > 150 && !world.laneClosures.seen(z));
  step(ctx);
  assert.ok(!world.laneClosures.zones.includes(z), "packed up");
  assert.ok(!world.parked.list.includes(z.closure));
});

await test("a return to the same closure takes a fresh turn, once per visit even across rewind", () => {
  const ctx = { ...street(), setDrive() {}, clock: {} };
  const { world, zone } = ctx,
    recorder = new DriveRecorder();
  placeEgo(world, CLOSED, M - 1);
  step(ctx);
  placeEgo(world, CLOSED, M + 1.5);
  step(ctx);
  assert.deepEqual(zone.passed, ["ego"]);
  placeEgo(world, CLOSED, zone.to + 20);
  const first = car(ctx, OPEN, M - 1, "o1", { v: 4 });
  assert.ok(runUntil(ctx, () => frontOf(first) > M + 15, 8));
  assert.equal(zone.merger, null);
  car(ctx, OPEN, M - 15, "o2");
  car(ctx, CLOSED, M - 12, "c1");
  placeEgo(world, CLOSED, M - 1);
  step(ctx);
  assert.equal(zone.grant, "ego");
  placeEgo(world, CLOSED, M + 1.5);
  step(ctx);
  assert.deepEqual(zone.passed, ["ego", "o1", "ego"]);
  assertFields(zone, { merger: "ego", head: "c1", turn: "open" });
  recorder.record(ctx, true);
  placeEgo(world, CLOSED, zone.to + 20);
  step(ctx);
  assert.equal(zone.merger, null);
  recorder.restore(0, ctx);
  step(ctx);
  const [restored] = world.laneClosures.zones;
  assert.equal(restored.merger, "ego");
  assert.deepEqual(restored.passed, ["ego", "o1", "ego"]);
});

await test("rewind restores a nearly expired grant and reproduces the next four seconds of turns and crossings", () => {
  const ctx = { ...street(), setDrive() {}, clock: {} };
  const { world, zone } = ctx,
    recorder = new DriveRecorder();
  zone.last = "closed";
  car(ctx, OPEN, M - 1, "o1", { v: 3 });
  car(ctx, OPEN, M - 10, "o2");
  placeEgo(world, CLOSED, M - 0.5);
  assert.ok(runUntil(ctx, () => zone.grant === "ego" && zone.idle > GIVE_UP_S - 0.05, 15));
  const idle = zone.idle;
  assert.ok(idle < GIVE_UP_S);
  recorder.record(ctx, true);
  function trace(saveSkip = false) {
    const [z] = world.laneClosures.zones;
    const ticks = [];
    for (let i = 0; i < 4 * 60; i++) {
      const previous = z.skip;
      step(ctx);
      if (saveSkip && z.skip && !previous) recorder.record(ctx, true);
      ticks.push([world.tick, z.changes, z.turn, z.grant, z.skip, z.passed.join(), ...world.events.map((e) => e.type)]);
    }
    return ticks;
  }
  const expected = trace(true);
  assert.deepEqual(zone.passed, ["o1", "o2"]);
  recorder.restore(0, ctx);
  const z = world.laneClosures.zones[0];
  assert.deepEqual(z.passed, ["o1"]);
  assertFields(z, { last: "open", turn: "closed", grant: "ego" });
  assert.equal(z.idle, idle);
  assert.ok(world.laneClosures.world === world, "the restored lane closures point at the World");
  assert.ok(world.parked.list.includes(z.closure));
  assert.deepEqual(trace(), expected);
  recorder.restore(1, ctx);
  const [skipped] = world.laneClosures.zones;
  assertFields(skipped, { skip: "ego", turn: "open", grant: null });
  assert.deepEqual(skipped.passed, ["o1"]);
  step(ctx);
  assert.equal(skipped.turn, "open");
});

await test("Rules and cautious finish Take turns cleanly behind the third open car", async () => {
  const challenge = CHALLENGES.find((c) => c.id === "zipper");
  assertFields(challenge, { map: "calgary", title: "Take turns" });
  const map = fixtureMap(names.calgary, { utc });
  for (const brain of ["rules", "cautious"]) {
    const { ctx, run } = challengeDrive(map, challenge, brain);
    const { world } = ctx,
      z = world.laneClosures.zones[0];
    assert.equal(map.edges.get(world.route.edges[0]).name, "14 Avenue SW");
    assert.equal(world.route.edges[0], z.edge);
    const score = new DriveScore(world, { driver: brain, route: world.route });
    const arrived = await run({ limit: 120, score }, () => checkClear(world));
    const v = world.violations;
    assert.ok(arrived, `${brain} arrives`);
    assert.equal(
      v.collisions + v.red_lights_run + v.stop_signs_run + v.failed_to_yield + (v.merge_cut_ins || 0),
      0,
      `${brain}: ${JSON.stringify(v)}`,
    );
    assert.deepEqual(
      z.passed.slice(0, 6),
      [
        "challenge_queue_1",
        "challenge_merging_1",
        "challenge_queue_2",
        "challenge_merging_2",
        "challenge_queue_3",
        "ego",
      ],
      z.passed.join(" "),
    );
    const report = score.snapshot();
    assertFields(report, { merge_cut_ins: 0, early_merges: 0, wrong_way_s: 0 });
  }
});

process.exit(0);
