import assert from "./safe_assert.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { atOnce, breathe, inSlices, shown } from "../static/js/slices.js";

// A builder whose every step takes `cost` ms of a hand-moved clock.
function* build(clock, steps, cost, log = []) {
  for (let i = 0; i < steps; i++) {
    clock.ms += cost;
    log.push(i);
    yield;
  }
  return log;
}
const clocked = (clock, pauses, wait) => ({
  sliceMs: 8,
  now: () => clock.ms,
  pause: () => {
    pauses.push(clock.ms);
    return wait;
  },
});

await test("both ways return what the builder returns, with every step done in order", async () => {
  const clock = { ms: 0 };
  assert.deepEqual(atOnce(build(clock, 5, 1)), [0, 1, 2, 3, 4]);
  assert.deepEqual(await inSlices(build(clock, 5, 1), clocked(clock, [])), [0, 1, 2, 3, 4]);
});

await test("the page gets a turn each time a slice has used its 8 ms", async () => {
  const clock = { ms: 0 },
    gate = Promise.withResolvers(),
    log = [],
    pauses = [];
  const work = inSlices(build(clock, 10, 3, log), clocked(clock, pauses, gate.promise));
  await Promise.resolve();
  assert.deepEqual(log, [0, 1, 2]);
  clock.ms += 100; // Time spent paused must not count against the next slice.
  gate.resolve();
  await work;
  assert.deepEqual(pauses, [9, 118, 127]);
});

await test("short work is never interrupted", async () => {
  const pauses = [],
    clock = { ms: 0 };
  await inSlices(build(clock, 7, 1), clocked(clock, pauses));
  assert.equal(pauses.length, 0);
});

await test("a step longer than a slice is followed by one pause, not several", async () => {
  const clock = { ms: 0 },
    pauses = [];
  await inSlices(build(clock, 2, 100), clocked(clock, pauses));
  assert.deepEqual(pauses, [100, 200]);
});

await test("a builder's error rejects the wait", async () => {
  function* broken() {
    yield;
    throw new Error("no streets here");
  }
  assert.throws(() => atOnce(broken()), /no streets here/);
  await assert.rejects(inSlices(broken(), clocked({ ms: 0 }, [])), /no streets here/);
});

await test("other work runs during a pause", async () => {
  const order = [];
  setImmediate(() => order.push("input"));
  for (let i = 0; i < 20; i++) await breathe();
  order.push("builder");
  assert.deepEqual(order, ["input", "builder"]);
});

await test("shown waits for two frames but times out on a page that never draws", async () => {
  const had = globalThis.requestAnimationFrame;
  try {
    globalThis.requestAnimationFrame = () => 0;
    await shown(5);
    const frames = [];
    globalThis.requestAnimationFrame = (draw) => frames.push(draw);
    let done = false;
    const started = performance.now();
    const painted = shown(5000).then(() => {
      done = true;
    });
    for (let i = 0; i < 2; i++) {
      await Promise.resolve();
      assert.equal(done, false);
      assert.equal(frames.length, 1);
      frames.shift()();
    }
    await painted;
    assert.ok(performance.now() - started < 1000);
  } finally {
    globalThis.requestAnimationFrame = had;
  }
});
