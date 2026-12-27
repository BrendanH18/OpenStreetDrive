// A road-closure detour extends the bench deadline only once its re-plan has replaced the route
// (bench/runner.js watchClosureReplans); a failed or empty re-plan, or any other re-plan, does not.
import assert from "node:assert/strict";
import { watchClosureReplans } from "../static/js/bench/runner.js";
const settle = () => new Promise((r) => setTimeout(r, 0));
const setup = () => {
  const autopilot = { detourRouting: null },
    world = { route: { length: 500 } },
    metrics = { distance: 200 },
    got = [];
  return { autopilot, world, metrics, got, step: watchClosureReplans(autopilot, world, metrics, (m) => got.push(m)) };
};
// A pending request can find nothing, install the current route, or be superseded before its callback.
for (const outcome of ["empty", "installed", "superseded"]) {
  const t = setup();
  const { promise, resolve } = Promise.withResolvers();
  t.autopilot.detourRouting = promise;
  t.step();
  t.step();
  t.world.route = { length: 900 };
  resolve(outcome === "empty" ? undefined : t.world.route);
  if (outcome === "superseded") t.world.route = { length: 900 };
  await settle();
  assert.deepEqual(t.got, outcome === "installed" ? [1100] : [], outcome);
}
{
  // one that finds no route, then an unrelated re-plan: no extension
  const t = setup();
  t.autopilot.detourRouting = Promise.resolve();
  t.step();
  await settle();
  t.autopilot.detourRouting = null;
  t.world.route = { length: 800 };
  t.step();
  await settle();
  assert.deepEqual(t.got, []);
}
{
  // one that fails
  const t = setup();
  t.autopilot.detourRouting = Promise.reject(new Error("offline"));
  t.step();
  await settle();
  assert.deepEqual(t.got, []);
}
{
  // a re-plan with no closure at all
  const t = setup();
  t.world.route = { length: 800 };
  t.step();
  await settle();
  assert.deepEqual(t.got, []);
}
process.exit(0);
