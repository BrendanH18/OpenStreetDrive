// Shared by the hazards laid out along lanes — potholes, puddles — and black ice.

import { r1 } from "../common.js";
import { cellKey, laneKey } from "../map/keys.js";
import { headingAt, pointAt, wrapAngle } from "../map/mapdata.js";
import { polylineIndex, segIndex } from "../map/polyline-index.js";

// Road classes: main streets, tertiary and up, and quiet ones.
export const MAIN = new Set([
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "trunk",
  "trunk_link",
]);
export const QUIET = new Set(["residential", "unclassified", "living_street"]);

// Puddles and potholes use the same lane coordinates. Positive offset is to the right.
export function laneHazard(lane, edge, index, s, { id, offset, a, b, depth, shape }) {
  const [x, y] = pointAt(lane.pts, lane.cum, s);
  const heading = headingAt(lane.pts, lane.cum, s);
  return {
    id,
    edge,
    lane: index,
    s,
    offset,
    a,
    b,
    depth,
    shape,
    x: x + Math.sin(heading) * offset,
    y: y - Math.cos(heading) * offset,
    heading,
    lane_w: lane.edgeRef.lane_width,
  };
}

// Grid cell of the pothole and puddle placements.
export const CELL = 20;

// Replace the indexes as well as the list. Traffic keys its path cache on the byLane map.
export function indexLaneHazards(set, list) {
  set.list = list.filter(Boolean);
  set.grid = new Map();
  set.byLane = new Map();
  set.version++;
  for (const h of set.list) {
    const r = Math.max(h.a, h.b) + 0.5;
    for (let i = Math.floor((h.x - r) / CELL); i <= Math.floor((h.x + r) / CELL); i++)
      for (let j = Math.floor((h.y - r) / CELL); j <= Math.floor((h.y + r) / CELL); j++) {
        const key = cellKey(i, j);
        if (!set.grid.has(key)) set.grid.set(key, []);
        set.grid.get(key).push(h);
      }
    const key = laneKey(h.edge, h.lane);
    if (!set.byLane.has(key)) set.byLane.set(key, []);
    set.byLane.get(key).push(h);
  }
  for (const lane of set.byLane.values()) lane.sort((x, y) => x.s - y.s);
}

// The route segment at arc length s.
export function segAt(route, s) {
  return segIndex(route.cum, s);
}

// Round the distance before applying the sign so the same move reads alike in both directions.
export const laneOffset = (m) => Math.sign(m) * r1(Math.abs(m));
export const offsetText = (m) => `${Math.abs(laneOffset(m)).toFixed(1)} m ${m < 0 ? "left" : "right"}`;

// Each hazard contributes its own slow window to a lane law, even when several overlap.
export function hazardSpeed(law, ahead, progress = Infinity) {
  if (!law.slowTo || !ahead) return null;
  let speed = Infinity;
  for (const h of ahead) {
    if (h.wheels_in_m > progress || !law.slowTo.includes(h.slow)) continue;
    speed = Math.min(speed, h.slow.mps);
  }
  return speed === Infinity ? null : speed;
}

// A lateral path can call for slowing well beyond the end of the prediction.
export function wheelOutcome(c, ahead, hazard) {
  if (!ahead || c.sim.end_speed <= 0.5) return null;
  const reached = hazardSpeed(c.law, ahead, c.sim.progress_m);
  if (reached !== null) return `clear, reaches the ${hazard} with a planned limit of ${r1(reached)} m/s`;
  const speed = hazardSpeed(c.law, ahead);
  return speed === null ? null : `clear, aims for at most ${r1(speed)} m/s if it reaches the ${hazard}`;
}

export function cachedAlong(cache, set, route, build) {
  const cached = cache.get(route);
  if (cached && cached.version === set.version && cached.list === set.list) return cached.marks;
  const marks = build(set, route);
  cache.set(route, { version: set.version, list: set.list, marks });
  return marks;
}

// The potholes and puddles along a route (cached by route and placement): { h, s (route arc length of
// its centre), lateral (metres right of the route) }, in order. Only those lying along the route's
// street, going its way, within 6 m of its line.
const laneMarks = new WeakMap();
function buildLaneMarks(set, route) {
  const marks = [],
    step = CELL / 2,
    reach = step + 6,
    last = route.pts.length - 2,
    index = last >= 0 ? polylineIndex(route.pts, route.cum) : null;
  for (let s = 0; s <= route.length; s += step) {
    const [x, y] = route.pointAt(s);
    for (const h of set.near(x, y, reach)) {
      // Project locally, then let just the sample owning [s, s + step) record this visit.
      // The next pass over the same lane has its own arc length.
      if (index) {
        const lo = Math.min(last, segAt(route, s - reach)),
          hi = Math.min(last, segAt(route, s + reach));
        index.find(h.x, h.y, lo, hi + 1);
      }
      const p = index ? index.found() : route.project(h.x, h.y, 0);
      if (!p || p.s < s || p.s >= s + step || p.distance > 6 || Math.abs(wrapAngle(h.heading - p.heading)) > 0.6)
        continue;
      marks.push({ h, s: p.s, lateral: p.lateral });
    }
  }
  marks.sort((x, y) => x.s - y.s);
  return marks;
}

export function marksAlong(set, route) {
  let cache = laneMarks.get(set);
  if (!cache) {
    cache = new WeakMap();
    laneMarks.set(set, cache);
  }
  return cachedAlong(cache, set, route, buildLaneMarks);
}
