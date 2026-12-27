// Oncoming traffic includes a car waiting for a driver who has started around the van.
import assert from "./safe_assert.mjs";
import { names, v1Map } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { brunswickStreet } from "./drive_setup.mjs";
import { projectPoint } from "../static/js/map/mapdata.js";
import { stepWorld } from "../static/js/sim/step.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { goingRound, wayRound } from "../static/js/sim/double-parked.js";

const TOR = v1Map(names.toronto, -4);
const { idle, BRUNSWICK, npc, setup: street } = brunswickStreet(TOR);
const setup = () => street({ at: 5, held: true });

const along = (v) => projectPoint(BRUNSWICK.pts, BRUNSWICK.cum, [v.x, v.y], null);
const frontOn = (v) => projectPoint(BRUNSWICK.pts, BRUNSWICK.cum, v.front).s;

function step({ world, fleet, van }, cars) {
  stepWorld({ world, fleet, autopilot: idle }, 1 / 60, world.t * 1000);
  assert.ok(world.parked.list.includes(van.van), "the van stayed in the lane");
  const here = [van.van, ...cars.filter((c) => fleet.vehicles.includes(c))];
  for (let a = 0; a < here.length; a++)
    for (let b = a + 1; b < here.length; b++)
      assert.ok(!obbOverlap(here[a].obb(), here[b].obb()), `${here[a].id} touched ${here[b].id} at ${world.t} s`);
}

function start(ctx, cars, ready) {
  for (let i = 0; i < 20 * 60; i++) {
    step(ctx, cars);
    assert.ok(
      cars.every((c) => ctx.fleet.vehicles.includes(c)),
      "the drivers stayed for the approach",
    );
    if (cars[0].vanGo === ctx.van.id && ready()) return;
  }
  assert.fail("the first car never started round the van");
}

// Each car has to cross the far end of the detour while still in traffic.
function run(ctx, cars, coming, watch, limit = 180) {
  const { van, fleet } = ctx;
  const drivers = [...cars, coming];
  const pending = new Set(drivers);
  for (let i = 0; i < limit * 60; i++) {
    step(ctx, drivers);
    for (const car of pending) {
      assert.ok(fleet.vehicles.includes(car), `${car.id} disappeared before passing the van`);
      if (car === coming ? frontOn(car) < van.detour.from - 2 : frontOn(car) > van.detour.to + 2) pending.delete(car);
    }
    watch();
    if (!pending.size) return;
  }
  assert.fail(`still waiting after ${limit} s for ${[...pending].map((c) => c.id).join(", ")}`);
}

await test("a late arrival stops and, when nose to nose, backs off to let the passer by", () => {
  // Both arrivals are inside the detour. At 6.8 m there isn't room for the passer to merge back.
  for (const past of [6.8, 14]) {
    const ctx = setup();
    const { world, van, fleet } = ctx;
    const passer = npc(world, fleet, { back: 14, v: 5, id: "passer" });
    start(ctx, [passer], () => along(passer).lateral < 0.5);
    assert.ok(goingRound(world, van) === passer, "and is the one going round");
    const late = npc(world, fleet, { past, v: 3, id: "late" });
    assert.ok(Math.abs(frontOn(late) - frontOn(van.van) - past) < 0.01, `late car starts with a ${past} m gap`);
    let stoppedAt = null,
      backed = 0;
    run(ctx, [passer], late, () => {
      if (stoppedAt === null && Math.abs(late.v) < 0.1) stoppedAt = frontOn(late);
      if (stoppedAt !== null && late.v < -0.2 && frontOn(passer) < van.detour.to)
        backed = Math.max(backed, frontOn(late) - stoppedAt);
    });
    assert.ok(stoppedAt !== null && stoppedAt < van.detour.to, "the late driver stopped inside the detour");
    if (past === 6.8) assert.ok(backed > 1, `the late driver reversed ${backed} m away from the passer`);
    assert.ok(world.t < 90, `within 90 s (${world.t.toFixed(0)} s)`);
  }
});

await test("one coming the other way while a car goes round waits short of the way round, then goes before the next in the queue", () => {
  const ctx = setup();
  const { world, van, fleet } = ctx;
  const passer = npc(world, fleet, { back: 14, v: 5, id: "passer" });
  const next = npc(world, fleet, { back: 45, v: 5, id: "next" });
  start(ctx, [passer, next], () => frontOn(passer) > van.rear - 2);
  // (40 m past the van's front at 8 m/s: room to stop short of the way round)
  const coming = npc(world, fleet, { past: 40, v: 8, id: "coming" });
  assert.ok(Math.abs(frontOn(coming) - frontOn(van.van) - 40) < 0.01, "oncoming car starts with a 40 m gap");
  let deepest = Infinity,
    passerBack = null,
    comingBy = null,
    nextAcross = null,
    slowest = Infinity,
    counted = false;
  run(ctx, [passer, next], coming, () => {
    const f = frontOn(coming);
    if (passerBack === null) {
      deepest = Math.min(deepest, f);
      if (frontOn(passer) > van.detour.to) passerBack = world.t;
    }
    if (coming.vanHeld === van.id) {
      slowest = Math.min(slowest, coming.v);
      if (!counted && frontOn(next) < van.wait + 1.5) {
        const way = wayRound(world, van, frontOn(next), next.v, [coming]);
        counted = !way.clear && way.oncoming?.vehicle === coming && way.oncoming.eta_s === 0;
      }
    }
    if (comingBy === null && f < van.detour.from) comingBy = world.t;
    if (nextAcross === null && along(next).lateral < 0 && frontOn(next) > van.detour.from) nextAcross = world.t;
  });
  assert.ok(slowest < 1, "it slowed to a crawl for the car going round");
  assert.ok(counted, "and the next in the queue counted it as coming");
  assert.ok(deepest >= van.detour.to, `it kept out of the way round (front at ${deepest.toFixed(1)} m)`);
  assert.ok(
    comingBy !== null && nextAcross !== null && nextAcross > comingBy,
    "the next in the queue went round after it",
  );
});

await test("with nobody going round, nobody coming the other way is held", () => {
  const ctx = setup();
  const { world, van, fleet } = ctx;
  const coming = npc(world, fleet, { past: 40, v: 8, id: "coming" });
  run(ctx, [], coming, () => assert.notEqual(coming.vanHeld, van.id, "it drove straight by"), 30);
  assert.ok(goingRound(world, van) === null, "nobody going round");
});

process.exit(0);
