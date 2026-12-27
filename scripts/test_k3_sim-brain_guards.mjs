import assert from "./safe_assert.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { drive, run, state } = await import("./k2_sim_brain_fixture.mjs");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
const { StepProfiler } = await import("../static/js/sim/step-profile.js");
const { hashString, worldFingerprint } = await import("../static/js/sim/determinism.js");

const ctx = drive(),
  twin = drive();

await test("World.stepManual says it needs the controls", () => {
  const { world } = drive({ city: false, npcs: 0 });
  assert.throws(
    () => world.stepManual(1 / 60),
    /World\.stepManual needs the controls: \{ throttle, brake, left, right \}/,
  );
  assert.throws(() => world.stepManual(1 / 60, null), TypeError);
  assert.throws(() => world.stepManual(1 / 60, "throttle"), TypeError);
  const before = world.ego.v;
  world.stepManual(1 / 60, { throttle: true });
  assert.ok(world.ego.v > before, "full throttle still speeds the car up");
});

await test("a reset puts a car that left the streets far behind back on the nearest one", () => {
  const { world } = drive({ city: false, npcs: 0 });
  const { ego, map, events } = world;
  const { x, y } = ego;
  world.resetToLane();
  assert.ok(Math.hypot(ego.x - x, ego.y - y) < 80, "a car on a street stays by it");
  // Straight out from the map's western edge, further than any lane's 80 m.
  const west = Math.min(...[...map.lanes.values()].flatMap((lane) => lane.pts.map((p) => p[0])));
  ego.x = west - 900;
  ego.v = 12;
  assert.ok(!map.nearestLane(ego.x, ego.y, null, 80));
  const { point, heading } = map.nearestLane(ego.x, ego.y, null, 1e6);
  ego.psi = heading + Math.PI;
  const before = events.length;
  world.resetToLane();
  assert.deepEqual([ego.x, ego.y, ego.psi], [...point, heading]);
  assert.equal(map.roadDistance(ego.x, ego.y).distance, 0);
  assert.equal(ego.v, 0);
  assert.equal(events.length, before + 1);
  assert.equal(events.at(-1).type, "reset");
});

await test("Route.laneSpan refuses a fraction of a lane", () => {
  const route = ctx.world.route;
  assert.throws(() => route.laneSpan(0, 0.5), /Route\.laneSpan takes a whole number of lanes to the right/);
  assert.throws(() => route.laneSpan(0, NaN), TypeError);
  assert.throws(() => route.laneSpan(0, "1"), TypeError);
  for (const delta of [-1, 0, 1]) {
    const span = route.laneSpan(0, delta);
    assert.ok(span === null || (Number.isFinite(span.offset) && span.until > 0), `delta ${delta}`);
  }
  assert.ok(route.laneSpan(0, 0), "the route's own lane has a span");
});

await test("an Autopilot refuses to be built without a World", () => {
  assert.throws(() => new Autopilot(), /Autopilot requires the World it drives in/);
  assert.throws(() => new Autopilot(null), TypeError);
  assert.throws(() => new Autopilot("world"), TypeError);
});

await test("freeDriveOptions says it takes a URLSearchParams", () => {
  assert.throws(
    () => freeDriveOptions({ potholes: "0" }),
    /freeDriveOptions takes a URLSearchParams \(or anything with get\(name\)\), not a plain object/,
  );
  assert.throws(() => freeDriveOptions(null), TypeError);
  const all = freeDriveOptions(),
    without = freeDriveOptions(new URLSearchParams("potholes=0"));
  assert.equal(all.world.potholes, true);
  assert.equal(without.world.potholes, false);
  assert.equal(freeDriveOptions({ get: (name) => (name === "geese" ? "0" : null) }).world.geese, false);
});

await test("StepProfiler.report refuses a row count that would empty the report", async () => {
  const profiler = new StepProfiler();
  await run(ctx, 2, null, { profiler });
  assert.throws(() => profiler.report({ top: 0 }), /top must be a whole number of rows from 1, or Infinity/);
  assert.throws(() => profiler.report({ top: NaN }), RangeError);
  assert.throws(() => profiler.report({ top: 2.5 }), RangeError);
  const full = profiler.report(),
    cut = profiler.report({ top: 3 });
  assert.equal(full.steps, 120);
  assert.equal(cut.stages.length, 3);
  assert.ok(full.stages.length > 3);
});

await test("hashString refuses what is not a string", () => {
  assert.throws(() => hashString(42), /hashString takes a string/);
  assert.throws(() => hashString({ length: 3 }), TypeError);
  assert.throws(() => hashString(undefined), TypeError);
  assert.equal(hashString("abc"), hashString("abc"));
  assert.notEqual(hashString("abc"), hashString("abd"));
  assert.match(hashString(""), /^[0-9a-f]{16}$/);
});

await test("the guarded drive plays out as its twin", async () => {
  await run(twin, 2);
  assert.equal(state(ctx), state(twin));
  assert.equal(worldFingerprint(ctx.world), worldFingerprint(twin.world));
});

process.exit(0);
