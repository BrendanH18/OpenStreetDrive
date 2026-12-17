// Long work in slices (js/slices.js): the same result as doing it at once, with a pause whenever a slice
// has used its time, and a builder's failure reaching whoever waits for it.
// node --experimental-default-type=module scripts/test_slices.mjs
import assert from "./safe_assert.mjs";
import { atOnce, breathe, inSlices, shown } from "../static/js/slices.js";

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

// A builder whose every step takes `cost` ms of a hand-moved clock.
function* build(clock, steps, cost, log = []) {
  for (let i = 0; i < steps; i++) {
    clock.ms += cost;
    log.push(i);
    yield;
  }
  return log;
}
const clocked = (clock, pauses) => ({
  sliceMs: 8,
  now: () => clock.ms,
  pause: async () => pauses.push(clock.ms),
});

await test("both ways return what the builder returns, with every step done in order", async () => {
  const clock = { ms: 0 };
  assert.deepEqual(atOnce(build(clock, 5, 1)), [0, 1, 2, 3, 4]);
  assert.deepEqual(await inSlices(build(clock, 5, 1), clocked(clock, [])), [0, 1, 2, 3, 4]);
});

await test("the page gets a turn each time a slice has used its 8 ms", async () => {
  const clock = { ms: 0 },
    pauses = [];
  await inSlices(build(clock, 10, 3), clocked(clock, pauses));
  // (three 3 ms steps pass 8 ms, and the next slice starts counting after the pause)
  assert.deepEqual(pauses, [9, 18, 27]);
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

await test("a page that never draws does not hold up the street", async () => {
  const had = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  await shown(5);
  globalThis.requestAnimationFrame = (draw) => setImmediate(draw);
  const started = performance.now();
  await shown(5000);
  assert.ok(performance.now() - started < 1000);
  globalThis.requestAnimationFrame = had;
});

console.log(`${checks} slice checks passed`);
