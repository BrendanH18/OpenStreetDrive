// The side and back yards a drive adds once its street is on screen (render/yards.js, userData.later), on the two
// maps with the most of them, with and without WEBGL_multi_draw:
// - no step of them takes longer than STEP_MS, so the 4 ms slices main.js runs them in between frames stay
//   about that long (each the shortest of up to RUNS builds, as a pause to collect garbage is not a step's own);
// - once they are done, the planner and the plan of the front yards are freed, although the steps themselves are
//   still held, as main.js holds them for __jev.advance.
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
const { yardSteps } = await import("../static/js/render/yards.js");
const { atOnce } = await import("../static/js/slices.js");

const STEP_MS = 8;
const RUNS = 8;

const only = process.argv.slice(2);
const ids = only.includes("all") ? Object.keys(MAPS) : only.length ? only : ["kitsilano", "ottawa"];

v8.setFlagsFromString("--expose_gc");
const gc = vm.runInNewContext("gc");
// (the last planner to plan the side and back yards, and the ground of its front yards, held weakly)
let held = null;
const { laterSteps } = YardPlanner.prototype;
YardPlanner.prototype.laterSteps = function () {
  held = { planner: new WeakRef(this), ground: new WeakRef(this.ground) };
  return laterSteps.call(this);
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

for (const id of ids) {
  const map = loadMap(MAPS[id]);
  const style = CITY_STYLES[id];
  const buildings = atOnce(
    buildingSteps(map, { houseColors: style?.houses, frontage: style?.frontage, look: style?.look }),
  );
  for (const multiDraw of [true, false]) {
    setMultiDraw(multiDraw);
    const what = `${id} ${multiDraw ? "with" : "without"} multi-draw`;
    const shortest = [];
    let longest = Number.POSITIVE_INFINITY;
    for (let run = 0; run < RUNS && longest > STEP_MS; run++) {
      const root = atOnce(yardSteps(map, { id, buildings }));
      const later = root.userData.later();
      let k = 0;
      for (let done = false; !done; k++) {
        const t0 = performance.now();
        done = later.next().done;
        const ms = performance.now() - t0;
        shortest[k] = Math.min(shortest[k] ?? Number.POSITIVE_INFINITY, ms);
      }
      assert.equal(k, shortest.length, `${what}: the same steps on every build`);
      longest = Math.max(...shortest);
      if (run > 0) continue;
      assert.ok(root.userData.later === undefined, `${what}: the steps are dropped once done`);
      // (still holding the steps and the yards, as main.js does)
      await settle();
      gc();
      assert.ok(held.planner.deref() === undefined, `${what}: the planner is freed once the back yards are drawn`);
      assert.ok(held.ground.deref() === undefined, `${what}: the front yards' plan is freed with it`);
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
