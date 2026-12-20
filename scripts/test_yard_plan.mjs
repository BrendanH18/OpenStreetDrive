// The yards' plan (yard_plan_check.mjs says what it must keep) in the neighbourhoods from Manitoba to the Pacific;
// test_yard_plan_east.mjs has the others.
// node --experimental-default-type=module scripts/test_yard_plan.mjs [neighbourhood ...]
import { checkPlans } from "./yard_plan_check.mjs";

const only = process.argv.slice(2);
const west = ["victoria", "kitsilano", "mount_pleasant", "calgary", "edmonton", "saskatoon", "winnipeg"];
checkPlans(only.length ? only : west, only);
console.log("yard plan OK");
process.exit(0);
