// The streets the device check drives (ui/device-check.js): one loop of Kitsilano that starts on the block
// a seed 1 free drive starts on. The route handed to the driver is the rest of the lap, and a new one
// replaces it well before its end, so the car circles the loop for as long as the check needs without
// parking. Everything follows from the car's position, so a restarted drive takes the same turns.
import { routeFromLanes } from "../demo/routing.js";
import { projectPoint } from "../map/mapdata.js";

export const LOOP = Object.freeze(
  "e321 e194 e192 e190 e188 e186 e184 e182 e180 e480 e482 e147 e145 e539 e541 e538 e534 e535 e219 e109 e111".split(" "),
);

// A lap is extended with this much of it left: before the driver looks for a space to park in
// (sim/parallel-park.js) or a lane for the end of the route (map/route.js PREPARE_LANE_M), both 150 m.
const EXTEND_M = 230;
// Not this close to either end of a block, where the nearest lane can be a crossing street's.
const CLEAR_M = 12;

export class CheckLoop {
  constructor(map, edges = LOOP) {
    this.map = map;
    const next = (i) => edges[(i + 1) % edges.length];
    this.lanes = edges.map((id, i) => {
      const edge = map.edges.get(id);
      if (!edge || !map.successors(id).includes(next(i)))
        throw new Error("The device check's route is missing from this map of Kitsilano.");
      // (the lane the routers take: the left one before a left turn, otherwise the right one)
      const left = map.classifyTurn(map.turnAngle(id, next(i))) === "left";
      return map.lane(id, edge.lanes <= 1 || left ? 0 : edge.lanes - 1);
    });
    this.at = new Map(edges.map((id, i) => [id, i]));
  }

  // Asked before every simulation step: the route to swap in when the one being driven runs short, or null.
  next({ world, autopilot }) {
    if (!(autopilot.snap?.nav?.remaining_m < EXTEND_M) || world.tick % 6 !== 0) return null;
    return this.lap(world.ego);
  }

  // The rest of the lap from a car at `pose`, up to the end of the block behind it: route data for
  // Route (map/route.js), or null where the car is not on the loop.
  lap({ x, y, psi }) {
    const near = this.map.nearestLane(x, y, psi);
    if (!near) return null;
    const first = this.at.get(near.lane.edge);
    if (first === undefined) return null;
    const chain = this.lanes.slice(first).concat(this.lanes.slice(0, first));
    const { s } = projectPoint(chain[0].pts, chain[0].cum, [x, y]);
    if (s < CLEAR_M || chain[0].length - s < CLEAR_M) return null;
    return routeFromLanes(this.map, chain.slice(0, -1), s);
  }
}
