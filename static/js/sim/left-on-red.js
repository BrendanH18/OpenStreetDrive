// Deliberately limited to the bundled Canadian map regions. Unknown regions fail closed.
import { turnBanned } from "./turn-restrictions.js";
import { reachableRedTurnEdges, redTurnBanned, routeRedTurnEdges } from "./red-turn-signs.js";
// Centres of the supported packs must lie in these reviewed city regions. A new map needs
// its jurisdiction checked before adding it; never guess a province across the Ottawa River.
const REGIONS = [
  [-123.17, 49.26, -123.15, 49.27], // BC: Kitsilano
  [-123.112, 49.257, -123.094, 49.268], // BC: Mount Pleasant
  [-123.374, 48.419, -123.357, 48.432], // BC: Victoria
  [-114.087, 51.034, -114.063, 51.045], // Alberta: Calgary
  [-113.512, 53.513, -113.488, 53.523], // Alberta: Edmonton
  [-106.672, 52.117, -106.65, 52.131], // Saskatchewan: Saskatoon
  [-97.15, 49.892, -97.131, 49.903], // Manitoba: Winnipeg
  [-79.412, 43.66, -79.394, 43.671], // Ontario: Toronto
  [-75.708, 45.407, -75.687, 45.421], // Ontario: Ottawa
  [-63.59, 44.64, -63.57, 44.652], // Nova Scotia: Halifax
];
export function leftOnRedRegion(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !Array.from(bbox).every(Number.isFinite)) return false;
  if (bbox[0] > bbox[2] || bbox[1] > bbox[3]) return false;
  const x = (bbox[0] + bbox[2]) / 2,
    y = (bbox[1] + bbox[3]) / 2;
  return REGIONS.some(([w, south, east, north]) => x >= w && x <= east && y >= south && y <= north);
}
// The approach and exit determine the turn. Signs govern each consecutive pair, including a
// straight link inside a grouped junction. The shared turn-on-red machinery checks stops and gaps.
function eligibleApproach(world, from) {
  return world?.leftOnRed && leftOnRedRegion(world.map?.routingBbox) && world.map.edges?.get(from)?.oneway;
}
function leftExit(map, from, to) {
  return from !== to && map.edges.get(to)?.oneway && map.classifyTurn(map.turnAngle(from, to)) === "left";
}
function allowedStep(world, from, to) {
  const edge = world.map.edges.get(from);
  return (
    !edge.control?.no_left_on_red &&
    !edge.no_left_on_red &&
    !redTurnBanned(world, from, to) &&
    !turnBanned(world.map, from, to, world.clock)
  );
}
export function leftOnRedAllowed(world, from, to, links = []) {
  if (!eligibleApproach(world, from) || !leftExit(world.map, from, to)) return false;
  let prev = from;
  for (const link of links) {
    if (!allowedStep(world, prev, link)) return false;
    prev = link;
  }
  return allowedStep(world, prev, to);
}
export function leftOnRedExit(world, control) {
  if (!world?.leftOnRed) return false;
  const edges = routeRedTurnEdges(world, control);
  return edges.length > 1 && leftOnRedAllowed(world, edges[0], edges.at(-1), edges.slice(1, -1));
}

export function leftOnRedExits(world, edge) {
  if (!eligibleApproach(world, edge.id)) return [];
  const open = reachableRedTurnEdges(world.map, edge.id, (a, b) => allowedStep(world, a, b));
  return [...open].filter((id) => leftExit(world.map, edge.id, id));
}
