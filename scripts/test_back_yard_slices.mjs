// Measure individual deferred yard steps on the busiest maps, both on the page and in a worker.
// node --experimental-default-type=module scripts/test_back_yard_slices.mjs [neighbourhood ... | all]
import v8 from "node:v8";
import vm from "node:vm";
import assert from "./safe_assert.mjs";
import { loadMap } from "./k2_render_world_env.mjs";
import { MAPS } from "./yard_plan_check.mjs";

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { buildingSteps } = await import("../static/js/render/buildings.js");
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { YardPlanner } = await import("../static/js/render/yard-plan.js");
const { yardInputs, yardSteps } = await import("../static/js/render/yards.js");
const { YardWork } = await import("../static/js/render/yard-pack.js");
const { streetFurniture } = await import("../static/js/render/furniture.js");
const { IndexedGeoBuilder } = await import("../static/js/render/geo.js");
const { atOnce } = await import("../static/js/slices.js");

const STEP_MS = 8;
const RUNS = 8;

// Work like a step's own (boxes into typed arrays, then into one geometry), and how long it takes on the Boat
// machine the limit was set on with nothing else running.
const YARDSTICK_MS = 14;
function yardstick() {
  const t0 = performance.now();
  const builder = new IndexedGeoBuilder({ colors: true });
  for (let k = 0; k < 6000; k++) builder.box(k % 97, k % 89, 1, 0, 1, 1, 0, 1 + (k % 5), [1, 1, 1]);
  builder.toGeometry();
  return performance.now() - t0;
}
for (let k = 0; k < 20; k++) yardstick(); // (compiled by now, as the page's own builders are)

const only = process.argv.slice(2);
const ids = only.includes("all") ? Object.keys(MAPS) : only.length ? only : ["kitsilano", "ottawa"];

v8.setFlagsFromString("--expose_gc");
const gc = vm.runInNewContext("gc");
// Follow the actual objects handed to the packer. The planner starts new lists for the back yards.
let held = null;
const { steps } = YardPlanner.prototype;
YardPlanner.prototype.steps = function* (...args) {
  const plan = yield* steps.apply(this, args);
  held = { planner: new WeakRef(this), ground: new WeakRef(plan.ground[0]), piece: new WeakRef(plan.pieces[0]) };
  return plan;
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

for (const id of ids) {
  const map = loadMap(MAPS[id]);
  const style = CITY_STYLES[id];
  const buildings = atOnce(
    buildingSteps(map, { houseColors: style?.houses, frontage: style?.frontage, look: style?.look }),
  );
  const furniture = streetFurniture(map);
  for (const [multiDraw, worker] of [
    [true, false],
    [false, false],
    [true, true],
    [false, true],
  ]) {
    setMultiDraw(multiDraw);
    const what = `${id} ${multiDraw ? "with" : "without"} multi-draw, planned ${worker ? "by the worker" : "on the page"}`;
    const shortest = [];
    let longest = Number.POSITIVE_INFINITY;
    for (let run = 0; run < RUNS && longest > STEP_MS; run++) {
      const inputs = yardInputs({ id, buildings, furniture });
      const work = worker ? new YardWork(map, inputs) : null;
      const front = work && atOnce(work.front());
      const root = atOnce(yardSteps(map, { id, inputs, front }));
      if (!run) {
        await settle();
        gc();
        assert.ok(held.piece.deref() === undefined, `${what}: the original pieces go once packed`);
        // Without multi-draw the back yards can still rebuild a shared ground square.
        if (multiDraw) assert.ok(held.ground.deref() === undefined, `${what}: the packed ground goes too`);
      }
      const later = root.userData.later(undefined, work && atOnce(work.back()));
      const taken = [];
      const before = yardstick();
      for (let done = false; !done; ) {
        const t0 = performance.now();
        done = later.next().done;
        taken.push(performance.now() - t0);
      }
      const slower = Math.max(1, Math.max(before, yardstick()) / YARDSTICK_MS);
      if (run > 0) assert.equal(taken.length, shortest.length, `${what}: the same steps on every build`);
      taken.forEach((ms, i) => {
        shortest[i] = Math.min(shortest[i] ?? Number.POSITIVE_INFINITY, ms / slower);
      });
      longest = Math.max(...shortest);
      if (run > 0 || worker) continue; // (the worker's planner goes with it: yards-ahead.js stop)
      assert.ok(root.userData.later === undefined, `${what}: the steps are dropped once done`);
      // (still holding the steps and the yards, as main.js does)
      await settle();
      gc();
      assert.ok(held.planner.deref() === undefined, `${what}: the planner is freed once the back yards are drawn`);
      assert.ok(held.ground.deref() === undefined, `${what}: even the shared ground sheets are freed`);
      assert.ok(later.next().done && root.children.length > 0, `${what}: the yards are still there`);
    }
    const total = shortest.reduce((sum, ms) => sum + ms, 0);
    const at = shortest.indexOf(longest);
    console.log(
      `${what}: ${shortest.length} steps, ${total.toFixed(0)} ms in all, the longest ${longest.toFixed(1)} ms (step ${at})`,
    );
    assert.ok(longest <= STEP_MS, `${what}: step ${at} of ${shortest.length} takes ${longest.toFixed(1)} ms`);
  }
}
console.log(`back yard slices OK: ${ids.length} of ${Object.keys(MAPS).length} neighbourhoods`);
process.exit(0);
