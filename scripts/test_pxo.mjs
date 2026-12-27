import assert, { assertFields, near } from "./safe_assert.mjs";
import fs from "node:fs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { World } = await import("../static/js/sim/world.js");
const { Pedestrian, crosswalkConflict } = await import("../static/js/sim/pedestrians.js");
const { pxoPedestrian, auditPxo } = await import("../static/js/sim/pxo.js");
const { frontTo } = await import("../static/js/sim/crosswalk.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { situationClauses, toJevState } = await import("../static/js/brain/state.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { cloneState } = await import("../static/js/lab/recorder.js");
const { failures, DriveMetrics } = await import("../static/js/bench/metrics.js");
const { DriveScore } = await import("../static/js/sim/drive-score.js");
const root = new URL("../data/maps/", import.meta.url);
const maps = fs
  .readdirSync(root)
  .filter((f) => f.endsWith(".crossings.v2.json"))
  .map((f) => fixtureMap(f.split(".")[0]));
const map = maps.find((m) => m.pxos.some((c) => c.id === "x2317854682"));
assert.equal(map?.servedPack.name, names.ottawa, "Metcalfe Street PXO in Ottawa");
const old = fixtureMap(map.servedPack.name, { versions: [1] });
const challenge = CHALLENGES.find((c) => c.id === "pxo-far-curb");

function moveWalker(ped, u) {
  const { from, to } = ped.crossing;
  ped.x = from[0] * (1 - u) + to[0] * u;
  ped.y = from[1] * (1 - u) + to[1] * u;
}
function crossover(weather = "dry") {
  const { world } = setupChallenge(map, { ...challenge, weather });
  const [ped] = world.crowd.list;
  const cw = world.crowd.marked.find((c) => c.id === ped.crossing.marked);
  const car = world.ego;
  moveWalker(ped, 0.5);
  function approach(distance) {
    const advance = frontTo(cw, car) - distance;
    car.x += advance * Math.cos(car.psi);
    car.y += advance * Math.sin(car.psi);
  }
  return { world, ped, cw, approach };
}
await test("three explicit OSM PXOs on Ontario maps; ordinary crossings unchanged", () => {
  for (const m of maps) {
    assert.equal(m.servedPack.crossings.crossings_version, "2");
    for (const crossing of m.pxos) assert.equal(crossing.pxo, true, crossing.id);
  }
  for (const layer of ["driveways", "parks", "bridges"]) assert.equal(map.servedPack[layer]?.name, names.ottawa, layer);
  assert.equal(old.servedPack.crossings.crossings_version, "1");
  assert.equal(old.pxos.length, 0);
  assert.equal(
    maps.reduce((n, m) => n + m.pxos.length, 0),
    3,
  );
  assert.deepEqual(
    map.crosswalks.map((c) => c.id),
    old.crosswalks.map((c) => c.id),
  );
});
await test("option off preserves crowd geometry, pedestrians and random streams", () => {
  const a = new World(map, { seed: 4, parked: 0, pedestrians: 30 }),
    b = new World(old, { seed: 4, parked: 0, pedestrians: 30 });
  assert.equal(a.pxo, false);
  assert.deepEqual(
    a.crowd.marked.map((c) => c.id),
    b.crowd.marked.map((c) => c.id),
  );
  assert.deepEqual(
    a.crowd.list.map((p) => [p.id, p.x, p.y, p.speed]),
    b.crowd.list.map((p) => [p.id, p.x, p.y, p.speed]),
  );
  assert.equal(a.crowd.marking(), b.crowd.marking());
  assert.equal(Object.hasOwn(new DriveMetrics(100).summary(a, { totals: {} }, false), "pxo_early_goes"), false);
});
await test("PXO sensing, whole-road occupancy and traffic conflict persist after lane clears", () => {
  const { world, ped, approach } = crossover();
  approach(40);
  const route = world.route;
  let sawCleared = false;
  for (let u = 0.1; u < 0.95; u += 0.05) {
    moveWalker(ped, u);
    const plain = crosswalkConflict(route.pts, route.cum, 0, route.length, { list: [ped] });
    const full = crosswalkConflict(route.pts, route.cum, 0, route.length, world.crowd);
    if (!plain && pxoPedestrian(world.crowd, ped)) {
      assert.equal(!!full, true);
      sawCleared = true;
      break;
    }
  }
  assert.equal(sawCleared, true, "challenge must expose lane-clear interval");
  const snap = buildSnapshot(world);
  assert.equal(snap.pedestrian.id, ped.id);
  assert.equal(toJevState(snap, [], {}).pxo.occupied, true);
  const lone = situationClauses(snap).join(" ");
  assert.match(lone, /PXO.*40 m ahead.*WHOLE roadway/);
  assert.doesNotMatch(lone, /A pedestrian is crossing/);
  const s = snap.routeProj.s + snap.ego.front_m + 6;
  const [x, y] = route.pointAt(s);
  const crossing = { jaywalk: true, from: route.offsetPointAt(s, -5), to: route.offsetPointAt(s, 5) };
  world.crowd.list.push(new Pedestrian({ ...ped, id: "jaywalker", x, y, crossing }));
  const mixed = buildSnapshot(world);
  assert.equal(mixed.pedestrian.id, "jaywalker");
  near(mixed.pedestrian.bumper_to_crosswalk_m, 6);
  const both = situationClauses(mixed).join(" ");
  assert.match(both, /A pedestrian is crossing mid-block/);
  assert.match(both, /PXO.*40 m ahead.*WHOLE roadway/);
  ped.crossing = null;
  assert.equal(pxoPedestrian(world.crowd, ped), false);
  assert.equal(!!buildSnapshot(world).pxo, false);
});
await test("even a hidden walker counts at the two-metre hold line, once per crossing", () => {
  const { world, ped, approach } = crossover();
  const score = new DriveScore(world);
  world.ego.v = 2;
  world.sees = () => false;
  function checkAt(distance, count) {
    approach(distance);
    auditPxo(world);
    assert.equal(world.violations.pxo_early_goes ?? 0, count, `${distance} m from the crossover`);
  }
  checkAt(2.01, 0);
  checkAt(1.99, 1);
  checkAt(1.99, 1);
  ped.crossing = null;
  checkAt(2.01, 1);
  checkAt(1.99, 1);
  assert.equal(world.pxoSeen, true);
  score.record(world, null, 1 / 60);
  assert.equal(score.snapshot().pxo_early_goes, 1);
  assert.equal(new DriveMetrics(100).summary(world, { totals: {} }, false).pxo_early_goes, 1);
  assert.equal(failures({ pxo_early_goes: 1 }).includes("left a pedestrian crossover before the far curb"), true);
});
await test("every walker must clear; replay preserves occupancy and line memory", () => {
  const { world, ped, cw } = crossover();
  const second = new Pedestrian({ ...ped, id: "second_pxo_walker" });
  world.crowd.list.push(second);
  ped.crossing = null;
  assert.deepEqual(buildSnapshot(world).pxo.pedestrian_ids, [second.id]);
  world.pxoLines.set(cw.id, 3);
  const copy = cloneState(world, new Set([map]));
  second.crossing = null;
  world.pxoLines.set(cw.id, 1);
  assert.equal(!!buildSnapshot(world).pxo, false);
  assert.equal(copy.pxoLines.get(cw.id), 3);
  assert.equal(copy.crowd.pxo, true);
  assert.deepEqual(buildSnapshot(copy).pxo.pedestrian_ids, ["second_pxo_walker"]);
});
await test("Ontario gate excludes other maps; free-drive corner legs use the real PXO", () => {
  const nonOntario = Object.create(map);
  nonOntario.routingBbox = [-123.2, 49.2, -123.1, 49.3];
  const off = new World(nonOntario, { pxo: true, parked: 0, pedestrians: 0 });
  assert.equal(off.pxo, false);
  const { world } = setupChallenge(map, challenge);
  const legs = [...world.crowd.legsAt.values()].flatMap((i) => i.list).filter((l) => l.pxo);
  assert.ok(legs.some((l) => l.pxo === "x2317854682"));
  for (const l of legs) {
    const cw = world.crowd.marked.find((c) => c.id === l.pxo);
    assert.equal(l.s, cw.s);
  }
});
for (const weather of ["dry", "snow"])
  for (const brain of ["rules", "cautious"])
    await test(`challenge finishes with ${brain} in ${weather} weather`, async () => {
      const run = await evaluateChallenge(map, { ...challenge, weather }, { brain, limit: 90 });
      assertFields(run, { pxo_early_goes: 0, arrived: true });
      assert.equal(run.pass, true, run.failures.join(", "));
    });
process.exit(0);
