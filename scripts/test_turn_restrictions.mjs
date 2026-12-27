import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap } from "./drive_lab_maps.mjs";
import { test } from "./named_checks.mjs";
const { pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcPath } = await import("../static/js/sim/npc.js");
const { Route } = await import("../static/js/map/route.js");
const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");
const { restrictionActive, turnBanned } = await import("../static/js/sim/turn-restrictions.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { routeFromLanes, browserRoute } = await import("../static/js/demo/routing.js");
const { WorldClock } = await import("../static/js/sim/world-clock.js");
const { DriveMetrics } = await import("../static/js/bench/metrics.js");
const { rng } = await import("../static/js/common.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { RulesBrain } = await import("../static/js/brain/rules.js");
const { CautiousAgent } = await import("../static/js/agents/cautious.js");
const map = fixtureMap("4a96d42cb3f2.v7.pack.json"),
  ch = CHALLENGES.find((c) => c.id === "no-left-turn"),
  scenario = challengeScenario(map, ch);
const fromLane = map.lane(scenario.start.edge, scenario.start.lane);
const record = map.restrictions.find((r) => r.id === scenario.restriction);
const toLane = map.lane(record.to[0], 0);
function world(restrictions = true) {
  const w = new World(map, { parked: 0, pedestrians: 0, restrictions });
  w.placeOnLane(fromLane, scenario.start.s);
  w.setClock({ hour: 9, weekday: 0 });
  w.route = new Route(scenario.route, map);
  return w;
}
test("conditional boundaries and midnight calendar rollover", () => {
  const r = { condition: { days: [0, 1, 2, 3, 4], start: 420, end: 540 } };
  assert.equal(restrictionActive(r, { hour: 8, weekday: 0 }), true);
  assert.equal(restrictionActive(r, { hour: 9, weekday: 0 }), false);
  assert.equal(restrictionActive(r, { hour: 8, weekday: 5 }), false);
  const overnight = { condition: { days: [4], start: 22 * 60, end: 2 * 60 } };
  const clock = new WorldClock(22, 60, 4);
  clock.update(0);
  assert.equal(restrictionActive(overnight, clock), true, "Friday at the inclusive start");
  clock.update(180);
  assert.equal(clock.weekday, 5);
  assert.equal(restrictionActive(overnight, clock), true, "Friday's ban still applies at 01:00 Saturday");
  clock.update(240);
  assert.equal(restrictionActive(overnight, clock), false, "Saturday at the exclusive end");
  assert.equal(restrictionActive(overnight, { hour: 1, weekday: 4 }), false, "Thursday had no ban");
});
test("real challenge detours around banned shortest route", () => {
  assert.equal(scenario.street, "Bathurst Street");
  for (let i = 1; i < scenario.route.edges.length; i++)
    assert.equal(turnBanned(map, scenario.route.edges[i - 1], scenario.route.edges[i], { hour: 9 }), false);
  const p = pointAt(fromLane.pts, fromLane.cum, scenario.start.s);
  const direct = browserRoute(
    map,
    { x: p[0], y: p[1], heading: headingAt(fromLane.pts, fromLane.cum, scenario.start.s) },
    { x: scenario.goal[0], y: scenario.goal[1] },
  );
  assert.equal(
    direct.edges.some((e, i) => e === record.from && direct.edges[i + 1] === record.to[0]),
    true,
  );
});
test("sensing reports signs and disabled state omits field", () => {
  const w = world();
  const s = buildSnapshot(w, null);
  assertFields(s.turn_restriction, { in_effect: true, banned: false });
  assert.equal("turn_restriction" in buildSnapshot(world(false), null), false);
});
test("an illegal planned turn offers a stopping law to both local brains", () => {
  const w = world();
  w.placeOnLane(fromLane, fromLane.length - 40);
  w.route = new Route(routeFromLanes(map, [fromLane, toLane], 5, 30), map);
  const snap = buildSnapshot(w, null);
  assert.equal(snap.turn_restriction.banned, true);
  const candidates = sampleCandidates(snap, w),
    { eligible } = simulateAll(candidates, snap, w);

  assert.equal(
    eligible.some((c) => c.id === "stop_for_turn_restriction"),
    true,
  );
  assert.equal(new CautiousAgent().decideSync(snap, eligible).candidateId, "stop_for_turn_restriction");
  assert.equal(new RulesBrain().decideSync(snap, eligible).candidateId, "stop_for_turn_restriction");
});
test("the world audits a forbidden transition once and only with restrictions enabled", () => {
  const [x, y] = pointAt(toLane.pts, toLane.cum, 15);
  const psi = headingAt(toLane.pts, toLane.cum, 15);
  for (const enabled of [false, true]) {
    const w = world(enabled);
    const audit = () => w.audit(1 / 60, w.roadInfo());
    const turns = () => w.events.filter((event) => event.type === "illegal_turn").length;
    w.placeOnLane(fromLane, fromLane.length - 15);
    audit();
    assert.equal(w.restrictionsSeen, enabled);
    assert.equal(turns(), 0);
    Object.assign(w.ego, { x, y, psi });
    audit();
    assert.equal(turns(), enabled ? 1 : 0);
    audit();
    assert.equal(turns(), 0);
    assert.equal(w.violations.illegal_turns, enabled ? 1 : undefined);
    const result = new DriveMetrics(w.route.length).summary(w, { totals: {} }, true);
    assert.equal(Object.hasOwn(result, "illegal_turns"), enabled);
    assert.equal(result.failures.includes("made a prohibited turn"), enabled);
  }
});
test("NPC choices respect bans; option off retains exact random stream", () => {
  const w = world(),
    disabled = world(false);
  const choose = (world) => {
    const path = new NpcPath(map, () => 0.99, { world });
    path.start(record.from, 0, fromLane.length - 20);
    return path.edges;
  };
  assert.equal(choose(disabled)[1]?.id, record.to[0], "the unrestricted draw turns left");
  const edges = choose(w);
  assert.equal(edges[1]?.id, "e194", "continue straight on Bathurst");
  for (let i = 1; i < edges.length; i++) assert.equal(turnBanned(map, edges[i - 1].id, edges[i].id, w.clock), false);
  const random = rng(13),
    copy = rng(13),
    off = new NpcPath(map, random, { world: disabled }),
    old = new NpcPath(map, copy);
  off.start(record.from, 0, 0);
  old.start(record.from, 0, 0);
  assert.equal(JSON.stringify(off.edges), JSON.stringify(old.edges));
  assert.equal(random(), copy());
});
const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");
for (const brain of ["rules", "cautious"]) {
  const result = await evaluateChallenge(map, ch, { brain, limit: 240 });
  console.log(brain, result.arrived, result.pass, result.illegal_turns, result.failures);
  assertFields(result, { illegal_turns: 0, pass: true });
}
process.exit(0);
