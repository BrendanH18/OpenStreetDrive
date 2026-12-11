// Shared by the hazards laid out along lanes — potholes, puddles — and black ice.

import { wrapAngle } from "../map/mapdata.js";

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

// Grid cell of the pothole and puddle placements.
export const CELL = 20;

// (the index of the route segment at arc length s, as a projection hint)
export function segAt(route, s) {
  const cum = route.cum;
  let lo = 0,
    hi = cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= s) lo = m;
    else hi = m;
  }
  return lo;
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
    seen = new Set();
  for (let s = 0; s <= route.length; s += CELL / 2) {
    const [x, y] = route.pointAt(s);
    for (const h of set.near(x, y, CELL / 2 + 6)) {
      if (seen.has(h.id)) continue;
      const p = route.project(
        h.x,
        h.y,
        Math.max(0, route.pts.length > 1 ? Math.min(route.pts.length - 2, segAt(route, s)) : 0),
      );
      if (!p || p.distance > 6 || Math.abs(wrapAngle(h.heading - p.heading)) > 0.6) continue;
      seen.add(h.id);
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
