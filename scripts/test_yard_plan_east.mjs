// The yards' plan (yard_plan_check.mjs says what it must keep) in the neighbourhoods from Ontario to the Atlantic;
// test_yard_plan.mjs has the others.
import { isMain } from "./cli_tools.mjs";
import assert from "./safe_assert.mjs";
import { MAPS, checkPlans } from "./yard_plan_check.mjs";

export const west = ["victoria", "kitsilano", "mount_pleasant", "calgary", "edmonton", "saskatoon", "winnipeg"];
const east = ["toronto", "ottawa", "montreal", "quebec_city", "halifax"];
assert.deepEqual([...west, ...east].sort(), Object.keys(MAPS).sort(), "each map belongs to exactly one yard check");
if (isMain(import.meta.url)) {
  checkPlans(east, ["halifax"]);
  console.log(`yard plan OK: ${east.length} of ${Object.keys(MAPS).length} neighbourhoods`);
  process.exit(0);
}
