import { west } from "./test_yard_plan_east.mjs";
import { checkPlans } from "./yard_plan_check.mjs";

const only = process.argv.slice(2);
checkPlans(only.length ? only : west, only);
process.exit(0);
