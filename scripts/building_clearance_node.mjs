// The bundled maps' buildings as MapData keeps them: after the load-time clearance rule
// (static/js/map/building-clearance.js). Prints { <map id>: { buildings, cleared } } for
// scripts/audit_building_clearance.py --cleared, which measures them with the same audit.
//
//   node scripts/building_clearance_node.mjs [MAP_ID ...]     (default: every bundled map)
import { load, names } from "./drive_lab_maps.mjs";

const ids = process.argv.slice(2);
if (ids.includes("--help") || ids.includes("-h")) {
  console.log("Usage: node scripts/building_clearance_node.mjs [MAP_ID ...]   (default: every bundled map)");
  process.exit(0);
}
const out = {};
for (const id of ids.length ? ids : Object.keys(names)) {
  const map = load(id);
  out[id] = { buildings: map.pack.buildings, cleared: map.clearedBuildings };
}
process.stdout.write(JSON.stringify(out));
