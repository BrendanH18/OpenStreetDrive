// The yards' plan (yard_plan_check.mjs says what it must keep) in the neighbourhoods from Ontario to the Atlantic;
// test_yard_plan.mjs has the others.
// node --experimental-default-type=module scripts/test_yard_plan_east.mjs
import { MAPS, checkPlans } from "./yard_plan_check.mjs";

const east = ["toronto", "ottawa", "montreal", "quebec_city", "halifax"];
checkPlans(east, ["halifax"]);
console.log(`yard plan OK: ${east.length} of ${Object.keys(MAPS).length} neighbourhoods`);
process.exit(0);
