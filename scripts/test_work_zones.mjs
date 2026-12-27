import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap, names, v1Map } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { throughStreet } from "./straight_roads.mjs";
import { advance, runUntil, step } from "./drive_steps.mjs";
import { decide, decisionRequest } from "./drive_checks.mjs";
import { challengeDrive } from "./challenge_drives.mjs";
import { pointAt, headingAt, offsetPoint, projectPoint } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { World } from "../static/js/sim/world.js";
import { IDM, NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { TrafficVehicle } from "../static/js/sim/traffic-vehicle.js";
import { CAR } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { setWeather } from "../static/js/sim/weather.js";
import { detourAt, lateralAt } from "../static/js/sim/controller.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import {
  CLEAR_S,
  SPAN_M,
  WORK_ZONE_COUNT,
  WZ_LIMIT_MPS,
  detourOf,
  marksOn,
  paddle,
  stopKey,
  workZoneNotice,
  workZoneSites,
} from "../static/js/sim/work-zone.js";
import { DriveScore, SPEED_GRACE_MPS } from "../static/js/sim/drive-score.js";
import { Autopilot } from "../static/js/brain/brain.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { toJevState, situationClauses } from "../static/js/brain/state.js";
import { SYSTEM_PROMPT } from "../static/js/brain/llm-prompt.js";
import { CHALLENGES } from "../static/js/lab/challenges.js";
import { setupChallenge } from "../static/js/lab/evaluation.js";
import { DriveRecorder } from "../static/js/lab/recorder.js";

const utc = -4;
const OTT = v1Map(names.ottawa, utc);
const FRONT = CAR.length - CAR.rearOverhang;
// Queen Street, Ottawa. The eastbound stop line is 90 m along the block.
const CLOSED = "e103",
  OPEN = "e104",
  A = 90;
const QUEEN = OTT.edges.get(CLOSED);
// College Lane SW, Calgary, has through exits and room for 70 m approaches on both sides.
const COLLEGE = { map: v1Map(names.calgary), closed: "e53", open: "e54" };
// On Frank Street, Ottawa, the only exit from the closed side is a U-turn.
const FRANK = { map: OTT, closed: "e144", open: "e145" };
function street({ phase = "open", parked = 0, map = OTT, closed = CLOSED, open = OPEN } = {}) {
  const world = new World(map, { seed: 3, parked, pedestrians: 0 });
  const zone = world.workZones.place({ closed, open, a: A, phase });
  return { world, zone };
}

function traffic(site, options) {
  const { world, zone } = street(site);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5, ...options });
  return { world, zone, fleet, autopilot: { enabled: false } };
}

const positionOn = (e, v, offset = 0) =>
  projectPoint(e.pts, e.cum, [v.x + offset * Math.cos(v.psi), v.y + offset * Math.sin(v.psi)]);
const frontOn = (edge, v) => projectPoint(edge.pts, edge.cum, v.front).s;
function approach(map, zone, side, back) {
  const lane = map.lane(zone[side], 0),
    edge = lane.edgeRef,
    s = marksOn(zone, side).line - back - FRONT;
  assert.ok(s >= 0 && s <= lane.length, `${side} approach starts on the lane`);
  function checkBumper(v) {
    const short = (side === "closed" ? zone.a : edge.length - zone.b) - frontOn(edge, v);
    assert.ok(Math.abs(short - back) < 0.2, `${side} bumper ${short.toFixed(2)} m short, expected ${back} m`);
  }
  return { lane, s, checkBumper };
}
function placeEgo(world, zone, { side = "closed", back, v = 0 }) {
  const { map } = world;
  const { lane, s, checkBumper } = approach(map, zone, side, back);
  world.placeOnLane(lane, s);
  world.ego.v = v;
  checkBumper(world.ego);
  const next = map
    .successors(lane.edge)
    .map((id) => map.lane(id, 0))
    .sort((a, b) => Math.abs(map.turnAngle(lane.edge, a.edge)) - Math.abs(map.turnAngle(lane.edge, b.edge)))[0];
  world.route = new Route(routeFromLanes(map, [lane, next], s, next.length - 5), map, world.ego.spec);
}

function car({ fleet, zone }, side, back, id, v = 0) {
  const { lane, s, checkBumper } = approach(fleet.map, zone, side, back);
  const n = new TrafficVehicle(...pointAt(lane.pts, lane.cum, s), headingAt(lane.pts, lane.cum, s), v);
  checkBumper(n);
  Object.assign(n, {
    id,
    v0: Math.max(11, v),
    driver: { ...IDM, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(fleet.map, fleet.random),
    frozen: 0,
    waiting: 0,
  });
  n.path.start(lane.edge, 0, s);
  fleet.vehicles.push(n);
  return n;
}

await test("work sites need two clear directions and room before each junction", () => {
  const sites = workZoneSites(OTT);
  assert.ok(sites.length > 10, `${sites.length} sites in Centretown`);
  const routed = new Set(OTT.transit.routes.flatMap((r) => r.runs.flatMap((run) => run.edges)));
  for (const s of sites) {
    const e = OTT.edges.get(s.closed),
      o = OTT.edges.get(s.open);
    assert.ok(!e.oneway && !o.oneway && e.lanes === 1 && o.lanes === 1 && o.from === e.to && o.to === e.from);
    assert.ok(
      !OTT.crosswalks.some((c) => c.edge === e.id || c.edge === o.id) && !routed.has(e.id) && !routed.has(o.id),
    );
    assert.ok(
      s.lo >= 20 &&
        e.length - s.lo <= (o.control?.s_line ?? e.length) - 20 + 1e-6 &&
        s.hi + SPAN_M <= Math.min(e.length, e.control?.s_line ?? e.length) - 20 + 1e-6,
      "clear of the junctions and their lines",
    );
  }
  assert.ok(
    sites.some((s) => s.closed === CLOSED) && sites.some((s) => s.closed === OPEN),
    "either side of Queen Street can be the one closed",
  );
});

await test("the 100 m zone covers the closed lane and its bays between two 30 m tapers", () => {
  const { world, zone } = street({ parked: 0.9 });
  const { from, full, back, to } = detourOf(zone);
  assert.equal(from - zone.a, 6);
  assert.equal(full - from, 30);
  assert.equal(zone.r - full, 2);
  assert.equal(zone.f - zone.r, 24);
  assert.equal(back - zone.f, 2);
  assert.equal(to - back, 30);
  assert.equal(zone.b - to, 6);
  assert.equal(zone.b - zone.a, SPAN_M);
  assert.equal(
    zone.shift,
    -(QUEEN.lane_offsets[0] + OTT.edges.get(OPEN).lane_offsets[0]),
    "from the closed lane's centre to the open one's",
  );
  const box = zone.closure.obb();
  const inside = (s, lat) =>
    obbOverlap(box, { center: offsetPoint(QUEEN, s, lat), heading: box.heading, halfLength: 0.05, halfWidth: 0.05 });
  const lane = QUEEN.lane_offsets[0];
  assert.ok(inside(zone.r + 1, lane) && inside(zone.f - 1, QUEEN.asphalt[1] - 0.5), "closed lane and curb");
  assert.ok(!inside((zone.r + zone.f) / 2, -0.3) && !inside(zone.r - 1, lane), "open lane and approach stay clear");
  assert.ok(world.parked.list.includes(zone.closure));
  const bays = world.parked.slots.filter((slot) => zone.bays.includes(slot));
  assert.ok(bays.length > 4 && bays.every((b) => b.reserved?.owner === zone.closure && !b.occupant));
  world.workZones.retire(zone);
  assert.ok(!world.parked.list.includes(zone.closure) && bays.every((b) => !b.reserved));
});

await test("the detour eases in and out and preserves the lane offset", () => {
  const d = { from: 10, full: 40, back: 70, to: 100, shift: -3.5 };
  assert.equal(detourAt(d, 5), 0);
  assert.equal(detourAt(d, 100), 0);
  assert.equal(detourAt(null, 50), 0);
  assert.equal(detourAt(d, 40), -3.5);
  assert.equal(detourAt(d, 55), -3.5);
  assert.equal(detourAt(d, 25), -1.75);
  assert.equal(detourAt(d, 85), -1.75);
  assert.equal(detourAt(d, 17.5), -0.546875, "eased entry at a quarter of the taper");
  assert.equal(detourAt(d, 92.5), -0.546875, "eased return with a quarter left");
  assert.equal(lateralAt({ kind: "lane", offset: 0.5, detour: d }, 55), -3);
  assert.equal(lateralAt({ kind: "lane", offset: 0.5 }, 55), 0.5, "a law without one is unchanged");
});

await test("SLOW holds without a queue, then switches only after the last car clears", async () => {
  const ctx = traffic(),
    { world, zone } = ctx;
  await advance(ctx, 60 * 40);
  assertFields(zone, { phase: "open", changes: 0 });
  const waiter = car(ctx, "closed", 3, "waiter");
  const through = car(ctx, "open", 0, "through", 6);
  let clearAt,
    occupied = false;
  const released = runUntil(
    ctx,
    () => {
      if (zone.phase === "clear") {
        clearAt ??= world.t;
        occupied ||= world.workZones.occupied(zone);
      }
      return zone.phase === "closed";
    },
    60,
  );
  assert.ok(released && world.t - clearAt >= CLEAR_S, "the closed side gets SLOW after clearance");
  assert.ok(occupied, "both paddles held STOP while the lane was occupied");
  const rear = positionOn(OTT.edges.get(OPEN), through, -through.spec.rearOverhang);
  assert.ok(rear.s > marksOn(zone, "open").to, "the last open car cleared the one lane");
  assert.equal(stopKey(zone, "open"), `${zone.id}:open:1`, "the open side's paddle has turned to STOP once");
  assert.equal(stopKey(zone, "closed"), `${zone.id}:closed:0`, "STOP to STOP is no new stop for the closed side");
  await advance(ctx, 60 * 5);
  assert.ok(waiter.v > 1 || frontOn(QUEEN, waiter) > zone.a + 3);
});

await test("traffic stops at the line and detours through the other lane at 30 km/h", async () => {
  const ctx = traffic(),
    { world, zone } = ctx;
  zone.held = true;
  const n = car(ctx, "closed", 60, "eastbound", 11);
  await advance(ctx, 60 * 20);
  const short = zone.a - frontOn(QUEEN, n);
  assert.ok(n.v < 0.1 && short > -0.5 && short < 3, `stopped ${short.toFixed(1)} m short of its line`);
  world.workZones.turn(zone, "closed");
  let maxV = 0,
    minLat = Infinity;
  for (let i = 0; i < 60 * 25; i++) {
    step(ctx);
    const f = frontOn(QUEEN, n);
    if (f > zone.d0 && f < zone.d1) {
      maxV = Math.max(maxV, n.v);
      minLat = Math.min(minLat, positionOn(QUEEN, n).lateral);
    }
    assert.ok(!obbOverlap(n.obb(), zone.closure.obb()), "eastbound driver touched the work");
  }
  assert.ok(frontOn(QUEEN, n) > zone.d1 + 5, "through");
  assert.ok(minLat < -1.2, `round it in the other lane (${minLat.toFixed(2)} m right of the centre line)`);
  assert.ok(Math.abs(positionOn(QUEEN, n).lateral - QUEEN.lane_offsets[0]) < 0.4, "and back in its own lane");
  assert.ok(maxV < WZ_LIMIT_MPS + 0.6, `at ${(maxV * 3.6).toFixed(1)} km/h`);
});

await test("the other side gets SLOW only after a car too close or too fast to stop has cleared the one lane", () => {
  for (const [id, back, speed] of [
    ["late", 4, 8],
    ["fast", 25, 14],
  ]) {
    const ctx = traffic({ phase: "closed" }),
      { world, zone } = ctx;
    const n = car(ctx, "closed", back, id, speed);
    world.workZones.turn(zone, "clear");
    zone.next = "open";
    let rear;
    for (let i = 0; i < 60 * 20 && zone.phase === "clear"; i++) {
      if (id === "fast" && i === 120) assert.ok(frontOn(QUEEN, n) < zone.d0, "still approaching at 2 s");
      // The paddle is set before traffic moves this tick.
      rear = positionOn(QUEEN, n, -n.spec.rearOverhang).s;
      step(ctx);
    }
    assert.equal(zone.phase, "open", `${id} car released the opposing queue`);
    assert.ok(rear >= zone.d1, `${id} car's rear at ${rear} m when the other side got SLOW`);
  }
});

await test("a detour past the work stays on the outbound leg of Frank Street, even after rewind", () => {
  const ctx = traffic({ ...FRANK, phase: "closed" }, { seed: 11 }),
    { world, zone, fleet } = ctx;
  const n = car(ctx, "closed", 70, "outbound");
  const recorder = new DriveRecorder();
  Object.assign(ctx, { autopilot: new Autopilot(world), clock: {}, setDrive() {} });
  assert.ok(
    runUntil(ctx, () => n.path.edges[1]?.id === zone.open, 30),
    "the path extends back along Frank Street",
  );
  const nearest = projectPoint(n.path.pts, n.path.cum, [n.x, n.y]);
  assert.ok(nearest.s > n.path.edges[0].sEnd, "the return leg is closer while passing the work");
  const outbound = positionOn(OTT.lane(zone.closed, 0), n).s;
  recorder.record(ctx, true);
  function next() {
    step(ctx);
    const [v] = fleet.vehicles;
    assert.equal(v.path.currentEdge().id, zone.closed);
    assert.ok(Math.abs(v.path.s - outbound) < 1e-6, "progress follows the outbound lane");
    return [v.path.s, v.x, v.y, v.psi, v.v];
  }
  const first = next();
  recorder.restore(0, ctx);
  assert.deepEqual(next(), first);
  const [restored] = fleet.vehicles;
  assert.ok(runUntil(ctx, () => restored.path.currentEdge().id === zone.open, 45));
  assert.ok(positionOn(OTT.edges.get(zone.closed), restored).s > zone.length - 10, "at the end of the block");
});

function soak(site) {
  const ctx = traffic({ ...site, parked: 0.5 }, { count: 30, bikes: 4, seed: 11 });
  const { world, zone, fleet } = ctx;
  const feeds = ["closed", "open"].map((side) => {
    const { lane, s } = approach(world.map, zone, side, 70);
    return { side, edge: lane.edgeRef, exit: marksOn(zone, side).to, point: pointAt(lane.pts, lane.cum, s) };
  });
  const pending = new Map(),
    crossed = { closed: 0, open: 0 };
  let turns = 0,
    phase = zone.phase,
    k = 0;
  for (let i = 0; i < 60 * 180; i++) {
    if (i % (60 * 9) === 0) {
      for (const feed of feeds) {
        const [x, y] = feed.point;
        if (fleet.vehicles.some((n) => Math.hypot(n.x - x, n.y - y) < 12)) continue;
        const n = car(ctx, feed.side, 70, `feed_${feed.side}_${k++}`);
        pending.set(n, feed);
      }
    }
    step(ctx);
    if (zone.phase !== phase) {
      phase = zone.phase;
      turns++;
    }
    if (i % 6) continue;
    const near = fleet.vehicles.filter((n) => Math.hypot(n.x - zone.x, n.y - zone.y) < SPAN_M);
    for (const [index, n] of near.entries()) {
      const box = n.obb();
      assert.ok(!obbOverlap(box, zone.closure.obb()), `${n.id} hit the work at ${world.t} s`);
      for (let j = 0; j < index; j++) assert.ok(!obbOverlap(box, near[j].obb()), `${n.id} hit ${near[j].id}`);
      const feed = pending.get(n);
      if (!feed || n.path.currentEdge().id !== feed.edge.id) continue;
      if (positionOn(feed.edge, n, -n.spec.rearOverhang).s > feed.exit) {
        pending.delete(n);
        crossed[feed.side]++;
      }
    }
  }
  assert.ok(turns >= 6, `${turns} turns of the paddles`);
  assert.ok(crossed.closed >= 5 && crossed.open >= 5, `${crossed.closed} closed and ${crossed.open} open cars through`);
}

await test("three minutes of two-way traffic on College Lane", () => soak(COLLEGE));
await test("three minutes of two-way traffic and U-turns on Frank Street", () => soak(FRANK));

await test("STOP offers a viable stop on approach and carries the detour on every lane and brake law", () => {
  const { world, zone } = street();
  placeEgo(world, zone, { back: 40, v: 8 });
  const { snap, candidates, eligible } = decide(world);
  const w = snap.work_zone;
  assert.ok(w && w.side === "closed" && w.paddle === "stop" && w.wait, "a stop it owes");
  assert.ok(Math.abs(w.bumper_to_stop_m - 40) < 1.5, `${w.bumper_to_stop_m.toFixed(1)} m to the line`);
  assert.ok(
    w.detour && w.detour.shift === zone.shift && w.detour.from > w.stop_s_route && w.detour.to < w.one_lane.to_s + 0.5,
  );
  assert.ok(eligible.some((c) => c.id === "stop_for_flagger"));
  for (const kind of ["lane", "hard_brake"]) {
    const laws = candidates.filter((c) => c.law.kind === kind);
    assert.ok(laws.length && laws.every((c) => c.law.detour === w.detour), `${kind} detour`);
  }
  placeEgo(world, zone, { back: 6, v: 4 });
  const near = decide(world);
  assert.ok(near.eligible.some((c) => c.id === "stop_for_flagger"));
  assert.ok(near.eligible.some((c) => c.id === "hard_brake" && !c.reject));
  const overrun = near.candidates.find((c) => c.id === "keep_lane_faster");
  assert.ok(overrun.sim.progress_m > near.snap.work_zone.bumper_to_stop_m + 1.5);
  assert.equal(overrun.reject, "runs_flagger_stop");
  assert.ok(!near.eligible.includes(overrun));
});

await test("on the open side there is no detour and fog hides the distant flagger", () => {
  const { world, zone } = street({ ...COLLEGE, phase: "closed" });
  placeEgo(world, zone, { side: "open", back: 40, v: 8 });
  const open = buildSnapshot(world).work_zone;
  assert.ok(open && open.side === "open" && open.paddle === "stop" && open.wait && !open.detour);
  placeEgo(world, zone, { side: "open", back: 60, v: 8 });
  assert.equal(buildSnapshot(world).work_zone?.paddle, "stop", "visible at 60 m in clear weather");
  setWeather("fog");
  const hidden = buildSnapshot(world);
  setWeather("dry");
  assert.equal(hidden.work_zone, null);
});

await test("a visible barricade with a hidden flagger keeps the base following label", () => {
  const { world, zone } = street();
  placeEgo(world, zone, { back: 1, v: 5 });
  const [flaggerX, flaggerY] = zone.flaggers.closed;
  world.visibility.canSee = (_car, x, y) => x !== flaggerX || y !== flaggerY;
  const snap = buildSnapshot(world);
  assert.equal(snap.work_zone, null);
  assert.equal(snap.following?.id, zone.closure.id);
  assert.equal(snap.following.kind, "parked car");
  assert.equal(toJevState(snap, []).following.kind, "parked car");
  placeEgo(world, zone, { back: -5, v: 5 });
  const roadside = buildSnapshot(world).roadside.find((o) => o.id === zone.closure.id);
  assert.equal(roadside?.kind, "work zone");
});

function advice(world) {
  const { snap, request } = decisionRequest({ world });
  return {
    state: request.state,
    line: situationClauses(snap).find((c) => c.includes("work zone")),
    motion: request.questions.motion,
    wait: snap.work_zone.wait,
    hasStop: request.candidates.some((c) => c.id === "stop_for_flagger"),
  };
}

await test("a late STOP tells models to continue through the one lane", () => {
  const { world, zone } = street({ phase: "closed" });
  placeEgo(world, zone, { back: 3, v: 10 });
  assert.equal(buildSnapshot(world).work_zone.paddle, "slow");
  world.workZones.turn(zone, "clear");
  const late = advice(world);
  assert.equal(late.state.work_zone.flagger, "STOP");
  assert.equal(late.state.work_zone.stop, undefined, "too close to stop at 3.5 m/s^2");
  assert.equal(late.state.work_zone.wait_in_m, undefined);
  assertFields(late, { wait: false, hasStop: false });
  assert.match(late.line, /too close to stop.*keep going through the one lane/);
  assert.doesNotMatch(late.line, /stop_for_flagger|Stop at the line|Hold still/);
});

await test("a driver stopped just over the line must hold through clearance", () => {
  const { world, zone } = street();
  placeEgo(world, zone, { back: -0.5 });
  const hold = advice(world);
  assertFields(hold.state.work_zone, { flagger: "STOP", stop: true, wait_in_m: 0 });
  assertFields(hold, { wait: true, hasStop: false });
  assert.match(hold.line, /Hold still/);
  assert.doesNotMatch(hold.line, /stop_for_flagger/);
  assert.match(hold.motion.criteria.stop, /work_zone\.wait_in_m/);
  world.workZones.turn(zone, "clear");
  assert.ok(buildSnapshot(world).work_zone.wait);
});

await test("the model state, stop criterion and wording follow the paddle", () => {
  const { world, zone } = street();
  placeEgo(world, zone, { back: 30, v: 6 });
  const { state, line, motion } = advice(world);
  assert.equal(state.work_zone.flagger, "STOP");
  assert.ok(state.work_zone.stop && state.work_zone.wait_in_m > 25 && /closed/.test(state.work_zone.lane));
  assert.ok(
    line && /Stop at the line/.test(line) && /stop_for_flagger/.test(line) && /through the other lane/.test(line),
    line,
  );
  assert.ok(state.candidates.some((c) => c.id === "stop_for_flagger" && /short of the flagger/.test(c.outcome)));
  assert.match(motion.criteria.stop, /work_zone\.wait_in_m/);
  assert.match(SYSTEM_PROMPT, /When `work_zone\.stop` is true, choose `stop_for_flagger` if offered/);
  assert.match(SYSTEM_PROMPT, /Once stopped at the line, hold still until SLOW/);
  assert.match(SYSTEM_PROMPT, /STOP came too late and `work_zone\.stop` is absent, continue with care/);
  world.workZones.turn(zone, "closed");
  const go = situationClauses(buildSnapshot(world)).find((c) => c.includes("work zone"));
  assert.match(go, /Go on with care at no more than 30 km\/h/);
});

// Follow the lane at a fixed speed so the audit sees the intended violation.
function scorePass({ back, v, seconds, phase }) {
  const ctx = traffic({ phase }),
    { world, zone } = ctx;
  const { lane, s, checkBumper } = approach(world.map, zone, "closed", back);
  const { ego } = world;
  world.placeOnLane(lane, s);
  checkBumper(ego);
  const stops = [],
    score = new DriveScore(world);
  for (let i = 1; i <= seconds * 60; i++) {
    const at = s + (v * i) / 60;
    [ego.x, ego.y] = pointAt(lane.pts, lane.cum, at);
    ego.psi = headingAt(lane.pts, lane.cum, at);
    ego.v = v;
    score.record(world, step(ctx), 1 / 60);
    stops.push(...world.events.filter((e) => e.type === "stop_sign"));
  }
  return { missed: world.violations.stop_signs_run, stops, score: score.snapshot() };
}

await test("the audit counts an owed STOP once and excuses a car too close to stop", () => {
  const owed = scorePass({ back: 30, v: 6, seconds: 6 });
  assert.equal(owed.missed, 1);
  assert.ok(owed.stops.length === 1 && owed.stops[0].flagger);
  assertFields(owed.score, { flagger_stops_run: 1, stop_signs: 1 });
  assert.ok(owed.score.tips.some((t) => /flagger’s STOP paddle/.test(t)));

  const late = scorePass({ back: 4, v: 10, seconds: 6 });
  assert.equal(late.missed, 0);
  assert.equal(late.stops.length, 0);
  assert.equal(late.score.flagger_stops_run, 0);
});

await test("speeding through a work zone earns a coaching tip", () => {
  const { score: snap } = scorePass({ phase: "closed", back: 5, v: 11, seconds: 4 });
  assert.ok(
    11 > WZ_LIMIT_MPS + SPEED_GRACE_MPS && snap.work_zone_speeding_s > 2,
    `${snap.work_zone_speeding_s} s too fast`,
  );
  assert.ok(snap.incidents.some((i) => i.type === "work_zone_speeding"));
  assert.ok(snap.tips.some((t) => /30 km\/h through a work zone/.test(t)));
});

await test("the HUD shows the paddle and directs only the closed side around the work", () => {
  const { world, zone } = street();
  placeEgo(world, zone, { back: 30, v: 6 });
  assert.equal(workZoneNotice(world).text, "WORK ZONE · FLAGGER SHOWS STOP · WAIT AT THE LINE");
  world.workZones.turn(zone, "closed");
  assert.equal(workZoneNotice(world).text, "WORK ZONE · SLOW · 30 · ONE LANE · GO ROUND IT");
  placeEgo(world, zone, { side: "open", back: 30, v: 6 });
  world.workZones.turn(zone, "open");
  assert.equal(workZoneNotice(world).text, "WORK ZONE · SLOW · 30 · ONE LANE");
});

await test("a flagger never sends traffic through a snowbank narrowing in either direction", () => {
  const map = throughStreet();
  for (const [pick, closed] of [
    [0.25, "in"],
    [0.75, "out"],
  ]) {
    for (const [weather, snowbanks] of [
      ["snow", true],
      ["snow", false],
      ["dry", true],
    ]) {
      const world = new World(map, { seed: 4, parked: 1, pedestrians: 0, weather, snowbanks, workZones: 1 });
      world.visibility.canSee = () => false;
      Object.assign(world.ego, { x: 0, y: 250 });
      // Either direction puts the work in the middle of the street, over the narrowing in snow.
      let draws = 0;
      world.workZones.random = () => (draws++ % 3 === 0 ? pick : 0.5);
      const revision = world.parked.revision;
      const zone = world.workZones.spawn();
      if (weather === "snow" && snowbanks) {
        const { nw } = world.snowbanks.on(closed);
        assert.ok(nw.a < nw.L / 2 && nw.b > nw.L / 2);
        assert.equal(!!zone, false, "the bus needs the middle of the street to clear the banks");
        assert.equal(world.parked.revision, revision, "cars pushed out by the banks stay in place");
        assert.ok(!world.parked.slots.some((b) => b.reserved));
        assert.ok(draws > 3 && draws % 3 === 0, "each rejected site still draws its position and duration");
      } else {
        assert.equal(zone?.closed, closed);
        assertFields(zone, { a: 150, left: 360 });
        assert.equal(draws, 3);
      }
    }
  }
});

await test("free drive replaces an expired zone out of sight", () => {
  const world = new World(OTT, { seed: 4, parked: 0.5, pedestrians: 0, workZones: WORK_ZONE_COUNT });
  const fleet = new NpcFleet(world, { count: 20, bikes: 0, seed: 9 });
  const ctx = { world, fleet, autopilot: { enabled: false } };
  const { zones } = world.workZones;
  assert.equal(zones.length, 0);
  step(ctx);
  assert.equal(zones.length, 1);
  const [zone] = zones;
  const d = Math.hypot(zone.x - world.ego.x, zone.y - world.ego.y);
  assert.ok(d >= 150 - 1e-6 && d <= 450 + 1e-6 && !world.workZones.seen(zone), `${d} m away, out of sight`);
  assert.ok(zone.left >= 240 && zone.left <= 480, `initial stay of ${zone.left} s`);
  assert.ok(workZoneSites(OTT).some((s) => s.closed === zone.closed && zone.a >= s.lo - 1e-6 && zone.a <= s.hi + 1e-6));
  zone.left = 0;
  assert.ok(runUntil(ctx, () => !zones.includes(zone), 30));
  assert.ok(runUntil(ctx, () => zones.length > 0, 12));
  assert.equal(zones.length, 1);
  assert.ok(!world.workZones.seen(zones[0]));
});

const challenge = CHALLENGES.find((c) => c.id === "flagger");
const challengeMap = fixtureMap(names.ottawa, { utc });
await test("a restored checkpoint ties the zones back to the live world", () => {
  const ctx = { ...setupChallenge(challengeMap, challenge), clock: {}, setDrive() {} };
  const { world } = ctx,
    recorder = new DriveRecorder();
  const [zone] = world.workZones.zones;
  recorder.record(ctx, true);
  world.workZones.retire(zone);
  assert.equal(world.workZones.zones.length, 0);
  recorder.restore(0, ctx);
  const [restored] = world.workZones.zones;
  assert.equal(world.workZones.zones.length, 1);
  assert.equal(restored.id, zone.id);
  assert.ok(world.parked.list.includes(restored.closure));
  assert.ok(world.workZones.world === world, "stepping it steps the live world");
});

await test("Rules and cautious wait for oncoming traffic and finish Follow the flagger on SLOW", async () => {
  assert.equal(challenge.map, "ottawa");
  for (const brain of ["rules", "cautious"]) {
    const { ctx, run } = challengeDrive(challengeMap, challenge, brain);
    const { world, fleet } = ctx,
      zone = world.workZones.zones[0],
      closed = world.map.edges.get(zone.closed),
      score = new DriveScore(world);
    assert.ok(
      world.map.pxos.some((c) => c.id === "x2317854682"),
      "the Metcalfe Street pedestrian crossover",
    );
    assert.equal(closed.name, "Queen Street", "on Queen Street");
    assert.equal(world.route.edges[0], zone.closed, "the car's lane closed");
    let waited = 0,
      met = false,
      minLat = Infinity;
    const arrived = await run({ limit: 120, score }, () => {
      const f = frontOn(closed, world.ego);
      if (world.ego.v < 0.1 && f < zone.a + 1 && f > zone.a - 3) waited++;
      if (f > zone.d0 && f < zone.d1) {
        assert.equal(paddle(zone, "closed"), "slow", `${brain} entered the one lane on STOP`);
        minLat = Math.min(minLat, positionOn(closed, world.ego).lateral);
      }
      for (const id of world.challenge.zoneCarIds) {
        const n = fleet.vehicles.find((v) => v.id === id);
        if (n && Math.hypot(n.x - world.ego.x, n.y - world.ego.y) < 8) met = true;
      }
    });
    const v = world.violations;
    assert.ok(arrived, `${brain} arrives`);
    assert.equal(
      v.collisions + v.stop_signs_run + v.failed_to_yield + v.red_lights_run + v.safety_brakes,
      0,
      `${brain}: ${JSON.stringify(v)}`,
    );
    assert.ok(waited > 8 * 60, `${brain} waited ${(waited / 60).toFixed(1)} s at the line`);
    assert.ok(met, "the oncoming cars passed");
    assert.ok(minLat < -1, `${brain} went round the work`);
    assert.equal(score.snapshot().wrong_way_s, 0, `${brain}: going round is not the wrong way`);
  }
});

process.exit(0);
