import assert, { assertFields } from "./safe_assert.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { drive, run, state } = await import("./k2_sim_brain_fixture.mjs");
const { DriveLog, compareDriveLogs, DRIVE_LOG_COLUMNS, DRIVE_LOG_FORMAT } = await import(
  "../static/js/sim/drive-log.js"
);
const d = await import("../static/js/sim/digest-log.js");
const { NearMissLog } = await import("../static/js/sim/near-miss-log.js");
const { worldDigest } = await import("../static/js/sim/determinism.js");

// A World-shaped object for crafted logs: only what DriveLog.sample reads.
const fake = (t, tick, v, extra = {}) => ({
  t,
  tick,
  ego: { x: extra.x ?? t * 10, y: extra.y ?? 0, psi: extra.psi ?? 0, v },
  violations: extra.violations ?? { collisions: 0, red_lights_run: 0 },
  events: extra.events ?? [],
  _road: extra.road ?? { limit: 10, on_road: true, distance_to_road: 0 },
});
// 10 Hz for `speeds.length` samples.
function crafted(speeds, each = () => ({})) {
  const log = new DriveLog();
  let x = 0;
  speeds.forEach((v, i) => {
    x += v * 0.1;
    log.sample(fake(i * 0.1, i, v, { x, ...each(i) }));
  });
  return log;
}

const logged = drive(),
  plain = drive();
const log = new DriveLog();
const misses = new NearMissLog({ reachM: 6 });
const digests = new d.DigestLog({ every: 30, parts: true }),
  twinDigests = new d.DigestLog({ every: 30, parts: true });
await run(logged, 25, () => {
  log.sample(logged.world);
  misses.note(logged.world);
  digests.note(logged.world);
});
const observed = [];
let previous;
await run(plain, 25, () => {
  twinDigests.note(plain.world);
  const { t, tick, violations } = plain.world;
  if (previous) {
    for (const [counter, to] of Object.entries(violations)) {
      const from = previous[counter] ?? 0;
      if (to !== from) observed.push({ t, tick, counter, from, to });
    }
  }
  previous = { ...violations };
});

await test("a logged drive plays out as its unlogged twin", () => {
  assert.equal(state(logged), state(plain));
  assert.equal(log.size, 25 * 60);
  assert.equal(log.dropped, 0);
  assert.ok(Math.abs(log.duration - (25 - 1 / 60)) < 1e-6, `${log.duration} s`);
  // (the same tick twice is recorded once)
  assert.equal(log.sample(logged.world), false);
  assert.equal(log.size, 25 * 60);
});

await test("rows carry the car's pose, the limit and the distance off the road at each tick", () => {
  const rows = log.rows();
  assert.deepEqual(Object.keys(rows[0]), [...DRIVE_LOG_COLUMNS]);
  const last = rows.at(-1);
  assertFields(last, { tick: logged.world.tick, x: logged.world.ego.x, v: logged.world.ego.v });
  assert.ok(rows.every((row) => row.limit > 0 && row.off_road_m === 0));
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i].tick, rows[i - 1].tick + 1);
  // (copies: changing one changes nothing in the log)
  rows[0].x = 1e9;
  assert.notEqual(log.rows()[0].x, 1e9);
});

await test("kinematics measures the distance, the time standing and the peaks", () => {
  const k = log.kinematics();
  assert.equal(k.samples, 1500);
  assert.ok(k.distance_m > 30 && k.distance_m < 25 * 20, `${k.distance_m} m`);
  assert.ok(Math.abs(k.moving_s + k.standing_s - k.duration_s) < 0.02);
  assert.ok(k.max_speed_mps > 3 && k.max_speed_mps < 20);
  assert.ok(k.peak_accel_mps2 > 0.3 && k.peak_accel_mps2 < 8 && k.peak_brake_mps2 < 15);
  assert.ok(k.mean_moving_speed_mps >= k.mean_speed_mps);
  console.log(`  ${JSON.stringify(k)}`);
  // A crafted drive: 2 s at 5 m/s, then stopped for 3 s.
  const c = crafted([...Array(21).fill(5), ...Array(30).fill(0)]).kinematics();
  assertFields(c, { distance_m: 10, standing_s: 3, max_speed_mps: 5, peak_brake_mps2: 50 });
  const rounded = crafted([0, 3.456, 3.456, 0]).kinematics();
  assertFields(rounded, { distance_m: 0.69, standing_share: 0.333 });
  assert.equal(crafted([0, Number.MAX_VALUE]).kinematics().peak_accel_mps2, null);
  assert.throws(() => log.kinematics({ standingMps: -1 }), /standingMps/);
});

await test("stops lists where the car stood still, for how long", () => {
  const c = crafted([...Array(10).fill(4), ...Array(25).fill(0), ...Array(10).fill(4), ...Array(5).fill(0)]);
  const stops = c.stops({ minS: 1 });
  assert.equal(stops.length, 1);
  assertFields(stops[0], { from_s: 1, seconds: 2.4 });
  assert.equal(c.stops({ minS: 0 }).length, 2);
  const short = new DriveLog();
  short.sample(fake(0, 0, 0));
  short.sample(fake(0.996, 1, 0));
  assert.equal(short.stops({ minS: 1 }).length, 0);
  short.sample(fake(1.001, 2, 0));
  assert.equal(short.stops({ minS: 1.001 })[0].seconds, 1);
  assert.throws(() => c.stops({ minS: NaN }), /minS/);
});

await test("hardBrakes finds braking over a threshold with its peak and the speed it took off", () => {
  // 10 m/s, then 6 m/s^2 for one second, then steady at 4 m/s
  const speeds = [
    ...Array(10).fill(10),
    ...Array.from({ length: 10 }, (_, i) => 10 - 0.6 * (i + 1)),
    ...Array(10).fill(4),
  ];
  const c = crafted(speeds);
  assert.deepEqual(c.hardBrakes({ decel: 3.5 }), [
    { from_s: 0.9, to_s: 1.9, seconds: 1, peak_mps2: 6, from_mps: 10, to_mps: 4 },
  ]);
  assert.equal(crafted([5, 4]).hardBrakes()[0].seconds, 0.1);
  assert.equal(c.hardBrakes({ decel: 7 }).length, 0);
  assert.throws(() => c.hardBrakes({ decel: 0 }), /above 0/);
});

await test("reversing, speeding and offRoad find their stretches", () => {
  const c = crafted([3, 3, 3, -1, -1, -1, -1, 3, 14, 14, 14, 3, 3], (i) =>
    i >= 11 ? { road: { limit: 10, on_road: false, distance_to_road: 1.5 + i / 10 } } : {},
  );
  const back = c.reversing();
  assert.equal(back.length, 1);
  assert.equal(back[0].from_s, 0.3);
  assert.ok(Math.abs(back[0].distance_m - 0.4) < 0.01);
  const fast = c.speeding();
  assert.equal(fast.length, 1);
  assertFields(fast[0], { limit_mps: 10, peak_over_mps: 4 });
  assert.equal(c.speeding({ marginMps: 5 }).length, 0);
  const off = c.offRoad();
  assert.equal(off.length, 1);
  assert.equal(off[0].max_distance_m, 2.7);
  assert.equal(log.offRoad().length, 0);
  assert.equal(log.reversing().length, 0);
});

await test("counter changes and events survive saving, slicing and appending", () => {
  assert.deepEqual(log.counterTimeline(), observed);
  const c = new DriveLog();
  const start = { collisions: 0, red_lights_run: 0, stop_signs: 3 };
  const red = { ...start, red_lights_run: 1 };
  const hit = { ...red, collisions: 1, off_road_s: 0.1 };
  const light = { type: "red_light", id: "sig3", lane: { big: true } };
  c.sample(fake(0, 0, 5, { violations: start }));
  c.sample(fake(0.1, 1, 5, { violations: red, events: [light] }));
  c.sample(fake(0.2, 2, 5, { violations: hit, events: [{ type: "collision" }] }));
  const changes = [
    { t: 0.1, tick: 1, counter: "red_lights_run", from: 0, to: 1 },
    { t: 0.2, tick: 2, counter: "collisions", from: 0, to: 1 },
    { t: 0.2, tick: 2, counter: "off_road_s", from: 0, to: 0.1 },
  ];
  const events = [
    { t: 0.1, tick: 1, type: "red_light", id: "sig3" },
    { t: 0.2, tick: 2, type: "collision" },
  ];
  assert.deepEqual(c.counterTimeline({ counter: "collisions" }), [changes[1]]);
  assert.deepEqual(c.eventLog({ type: "collision" }), [events[1]]);
  assert.deepEqual(c.eventLog({ type: "stop_sign" }), []);
  assert.throws(() => c.counterTimeline({ counter: 3 }), /counter's name/);
  const saved = JSON.parse(JSON.stringify(c.export()));
  const back = DriveLog.fromExport(saved);
  const { lastCounters, ...legacy } = back.export();
  const end = back.window(0.2, 0.2);
  const next = fake(0.3, 3, 5, { violations: { ...hit, collisions: 2 }, events: [{ type: "collision" }] });
  c.sample(next);
  const middle = c.window(0.1, 0.2);
  assert.deepEqual([lastCounters, end.export().lastCounters, middle.export().lastCounters], [hit, hit, hit]);
  for (const copy of [back, end, middle, DriveLog.fromExport(legacy)]) {
    const first = copy === end ? 1 : 0;
    assert.deepEqual(copy.counterTimeline(), changes.slice(first));
    assert.deepEqual(copy.eventLog(), events.slice(first));
    copy.sample(next);
    assert.deepEqual(copy.counterTimeline(), [
      ...changes.slice(first),
      { t: 0.3, tick: 3, counter: "collisions", from: 1, to: 2 },
    ]);
  }
});

await test("at gives the pose between two samples, path the line driven and window the seconds round a moment", () => {
  const c = crafted(Array(21).fill(5));
  const mid = c.at(0.55);
  assert.ok(Math.abs(mid.x - (0.5 + 5 * 0.55)) < 1e-9, `${mid.x}`);
  assert.equal(c.at(-1), null);
  assert.equal(c.at(99), null);
  assert.throws(() => c.at("now"), /sim time/);
  const line = c.path({ everyM: 2 });
  assert.ok(line.length >= 5 && line.length <= 7, `${line.length} points`);
  assert.equal(line.at(-1).t, 2);
  const live = log.path({ everyM: 5 });
  assert.ok(live.length > 5 && live.length < log.size);
  const part = log.window(10, 12);
  assert.ok(part.size >= 119 && part.size <= 121, `${part.size}`);
  assert.ok(part.rows().every((row) => row.t >= 10 && row.t <= 12));
  assert.throws(() => log.window(5, 1), /start is after the end/);
});

await test("the log exports to CSV and JSON and reads back the same", () => {
  const csv = log.toCSV().split("\n");
  assert.equal(csv[0], DRIVE_LOG_COLUMNS.join(","));
  assert.equal(csv.length, log.size + 2);
  assert.equal(csv[1].split(",").length, DRIVE_LOG_COLUMNS.length);
  const saved = JSON.parse(JSON.stringify(log.export()));
  assert.equal(saved.format, DRIVE_LOG_FORMAT);
  const back = DriveLog.fromExport(saved);
  assert.equal(back.size, log.size);
  assert.equal(compareDriveLogs(log, back), null);
  assert.deepEqual(back.kinematics(), log.kinematics());
  assert.deepEqual(back.counterTimeline(), observed);
  assert.deepEqual(back.eventLog(), log.eventLog());
  assert.throws(() => DriveLog.fromExport({ format: "something else" }), /Not a drive log export/);
  assert.throws(() => DriveLog.fromExport({ ...saved, version: 99 }), /version 99 is not supported/);
  assert.throws(() => DriveLog.fromExport({ ...saved, rows: [[0, 0, 0]] }), /row 0 does not have 8 values/);
  assert.throws(
    () => DriveLog.fromExport({ ...saved, rows: [saved.rows[5], saved.rows[4]] }),
    /earlier than the row before/,
  );
});

await test("compareDriveLogs finds the first sample at which two logs part", () => {
  const a = crafted(Array(20).fill(5));
  const b = crafted(Array(20).fill(5), (i) => (i >= 12 ? { psi: 1e-9 } : {}));
  const diff = compareDriveLogs(a, b);
  assertFields(diff, { index: 12, field: "psi", second: 1e-9 });
  assert.equal(compareDriveLogs(a, b, { tolerance: 1e-6 }), null);
  const stopped = crafted([-0]);
  const restored = DriveLog.fromExport(JSON.parse(JSON.stringify(stopped.export())));
  assert.equal(stopped.rows()[0].v, -0);
  assert.equal(restored.rows()[0].v, 0);
  assert.equal(compareDriveLogs(stopped, restored), null);
  const shorter = crafted(Array(15).fill(5));
  assert.equal(compareDriveLogs(a, shorter).field, "length");
  assert.throws(() => compareDriveLogs(a, {}), /two DriveLog objects/);
});

await test("the log keeps to its capacity, starts again when the clock goes back and refuses a bad World", () => {
  const small = new DriveLog({ capacity: 100 });
  for (let i = 0; i < 2000; i++) small.sample(fake(i * 0.1, i, 1));
  assert.ok(small.size <= 700 && small.size >= 100, `${small.size}`);
  assert.equal(small.size + small.dropped, 2000);
  small.sample(fake(0, 0, 1));
  assert.equal(small.size, 1);
  assert.throws(() => small.sample({}), /requires a World/);
  assert.throws(() => small.sample(fake(1, 1, NaN)), /pose is not finite at tick 1/);
  assert.throws(() => new DriveLog({ capacity: 1 }), /capacity/);
});

await test("NearMissLog keeps the closest pass of each road user with its time, side and speeds", () => {
  const all = misses.report({ movingKmh: 0 });
  assert.equal(all.length, misses.size);
  assert.ok(all.length > 5, `${all.length} things came within 6 m on a city street`);
  assert.ok(all.every((row, i) => row.gap_m <= 6 && (!i || all[i - 1].gap_m <= row.gap_m)));
  assert.ok(misses.report().every((row) => row.car_kmh >= 5));
  // A cyclist passed 0.8 m off on the right, then left behind.
  const body = (x, y, halfLength, halfWidth) => ({ center: [x, y], heading: 0, halfLength, halfWidth });
  const bike = { kind: "cyclist", id: "c1", v: 5, obb: () => body(20, -2.1, 0.9, 0.3) };
  const ego = { v: 10, psi: 0, x: 0, obb: () => body(ego.x, 0, 2.4, 1) };
  const made = new NearMissLog();
  for (ego.x = 0; ego.x <= 40; ego.x += 0.5) made.note({ t: ego.x / 10, ego, obstaclesNear: () => [bike] });
  const [pass] = made.report({ underM: 1, kind: "cyclist" });
  assertFields(pass, { gap_m: 0.8, car_kmh: 36, other_kmh: 18, id: "c1" });
  assert.ok(pass.t >= 1.6 && pass.t <= 2.4, `passed at ${pass.t} s`);
  assert.equal(made.report({ underM: 0.5 }).length, 0);
  made.clear();
  assert.equal(made.size, 0);
  // The moving pass can first reach its minimum gap while the cyclist is still ahead.
  ego.x = 20;
  const left = { ...bike, id: "c2", obb: () => body(20, 2.1, 0.9, 0.3) };
  made.note({ t: 2, ego, obstaclesNear: () => [bike, left] });
  assert.deepEqual(Object.fromEntries(made.report().map((p) => [p.id, p.side])), { c1: "right", c2: "left" });
  assert.throws(() => made.note({}), /takes a World with a car/);
  assert.throws(() => new NearMissLog({ reachM: 0 }), /reachM must be metres above 0/);
});

await test("floatHex and hexFloat carry a double's exact bits, and ulpDistance counts the steps between two", () => {
  for (const x of [0, -0, 1, -1.5, Math.PI, 1e-310, Number.MAX_VALUE, Infinity])
    assert.ok(Object.is(d.hexFloat(d.floatHex(x)), x), String(x));
  assert.equal(d.floatHex(1), "3ff0000000000000");
  assert.notEqual(d.floatHex(0), d.floatHex(-0));
  assert.ok(Number.isNaN(d.hexFloat(d.floatHex(NaN))));
  assert.equal(d.ulpDistance(1, 1), 0);
  assert.equal(d.ulpDistance(1, 1 + Number.EPSILON), 1);
  assert.equal(d.ulpDistance(0.1 + 0.2, 0.3), 1);
  assert.equal(d.ulpDistance(-2, 2), Infinity);
  assert.throws(() => d.floatHex("1"), /takes a number/);
  assert.throws(() => d.hexFloat("xyz"), /16 hex digits/);
});

await test("partValues and firstDifference name the first value on which two Worlds differ", () => {
  assert.equal(d.firstDifference(logged.world, plain.world), null);
  const traffic = d.partValues(logged.world, "traffic");
  assertFields(traffic[0], { name: "traffic.count", value: logged.world.npcs.length });
  assert.equal(traffic.length, 1 + 6 * logged.world.npcs.length);
  assert.throws(() => d.partValues(logged.world, "weather"), /no part "weather"; parts: clock, ego/);
  // (one more unit in the last place of one traffic vehicle's x)
  const n = plain.world.npcs[3];
  const was = n.x;
  n.x = d.hexFloat((BigInt(`0x${d.floatHex(was)}`) + 1n).toString(16).padStart(16, "0"));
  const diff = d.firstDifference(logged.world, plain.world);
  assert.equal(diff.part, "traffic");
  assert.equal(diff.name, `traffic[3:${n.id}].x`);
  assertFields(diff, { ulps: 1, first: was });
  assert.notEqual(diff.first_bits, diff.second_bits);
  n.x = was;
  assert.equal(d.firstDifference(logged.world, plain.world), null);
});

await test("worldCensus counts what a World holds", () => {
  const c = d.worldCensus(logged.world);
  assert.equal(c.traffic_total, logged.world.npcs.length);
  assert.equal(
    Object.values(c.traffic).reduce((a, b) => a + b, 0),
    c.traffic_total,
  );
  assertFields(c, { people: logged.world.crowd.list.length, parked: logged.world.parked.list.length });
  assert.ok(c.route_m > 300);
  assert.ok(Object.values(c.counters).every((v) => v));
  assert.throws(() => d.worldCensus(null), /requires a World/);
  console.log(`  ${JSON.stringify(c)}`);
});

await test("DigestLog keeps a drive's fingerprints at a cadence, and twin drives' logs agree", () => {
  assertFields(digests, { size: 50, every: 30 });
  const entries = digests.entries();
  assert.equal(entries[0].step, 30);
  const original = worldDigest(logged.world);
  assert.equal(entries.at(-1).fingerprint, original.fingerprint);
  const single = new d.DigestLog({ every: 1, parts: true });
  single.note(logged.world).parts.ego = "changed";
  const [entry] = single.entries();
  assert.equal(entry.parts.ego, original.parts.ego);
  entry.parts.ego = "changed again";
  assert.equal(single.export().entries[0].parts.ego, original.parts.ego);
  assert.equal(d.compareDigestLogs(digests, twinDigests), null);
  const saved = JSON.parse(JSON.stringify(digests.export({ engine: "node" })));
  assert.equal(saved.label.engine, "node");
  assert.equal(d.compareDigestLogs(saved, twinDigests.export()), null);
  assert.deepEqual(d.digestLogOverlap(saved, twinDigests), { entries: 50, step: 1500, first_only: 0, second_only: 0 });
  assert.throws(() => new d.DigestLog({ every: 0 }), /whole number of steps/);
  assert.throws(() => digests.export("node"), /object of labels/);
});

await test("compareDigestLogs names the step and the parts where two logs part", () => {
  const other = JSON.parse(JSON.stringify(twinDigests.export()));
  other.entries[20].parts.crowd = "0000000000000000";
  assert.deepEqual(d.compareDigestLogs(digests, other)?.parts, ["crowd"]);
  other.entries[20].fingerprint = "0000000000000000";
  const diff = d.compareDigestLogs(digests, other);
  assertFields(diff, { index: 20, step: 630, last_agreed_step: 600 });
  assert.deepEqual(diff.parts, ["crowd"]);
  const sparse = new d.DigestLog({ every: 60 });
  assert.throws(() => d.compareDigestLogs(digests, sparse), /every 30 and every 60 steps cannot be compared/);
  assert.throws(() => d.compareDigestLogs(digests, { format: "nope" }), /Not a digest log/);
  // (a shorter log agrees as far as it goes)
  other.entries.length = 10;
  assert.equal(d.compareDigestLogs(digests, other), null);
  assert.equal(d.digestLogOverlap(digests, other).first_only, 40);
});

process.exit(0);
