import { projectPoint } from "../map/mapdata.js";
import { CAR } from "./vehicle.js";

// Free-drive roadside stops to place in pairs of bays.
export const ROADSIDE_COUNT = 2;

// Keep slot indices so checkpoints can share the geometry while occupancy changes.
export function rightKerbBays(map, slots) {
  const byEdge = new Map();
  for (const [i, slot] of slots.entries()) {
    if (slot.curb !== "right") continue;
    const edge = map.edges.get(slot.edge);
    if (!edge) continue;
    const s = projectPoint(edge.pts, edge.cum, [slot.x, slot.y], null).s - CAR.rearOverhang;
    if (!byEdge.has(slot.edge)) byEdge.set(slot.edge, []);
    byEdge.get(slot.edge).push({ slot: i, s });
  }
  for (const list of byEdge.values()) list.sort((a, b) => a.s - b.s);
  return byEdge;
}
