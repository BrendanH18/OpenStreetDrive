// Roadside fixture spacing: the one rule that keeps the render-only fixtures at the curb and in
// the lanes from crowding each other or the fixtures the simulation knows about.
//
// At the curb, tall fixtures (street lamps, wire poles, park lanterns) each claim CURB_CLAIM_M of
// curb on either side. A wire pole (furniture.js) or a park lantern (parks.js) keeps its claim clear
// of the street lamps' claims, so it never stands on top of a lamp; poles and lanterns are spaced
// against the lamps and their own kind, not yet against each other, and the harbour's quay lamps
// (harbour.js) stand on quays rather than at a street curb. Every fixture stands on its street's curbside line, so the
// distance between two on the same side is their gap along the curb. Small pieces (hydrants,
// bins, boxes) keep only their own footprint clearance (furniture.js).
//
// Anchors never move. They are the street lamps of map/scenery.js, which the simulation reads:
// each is a static obstacle (sim/static-obstacles.js) and lights the high-beam test
// (sim/high-beams.js). The packs carry no mapped lamp, pole or cover points, so nothing here is
// placed from OpenStreetMap. A fixture given as `mapped` would be an anchor too. Render-only
// fixtures yield: they shift along the curb by up to MAX_SHIFT_M, else they are left out. Lamps
// that the simulation placed close together stay where they are (see the fixture-spacing
// validation notes).
//
// In the lanes, a utility cover keeps clear of the lane paint, the gutters and every other
// carriageway's raised curb. On a divided road it is then not drawn against the centre divider:
// it tries the street's other lanes, else it is left out.
//
// Everything here is render-only and placed by hash, with no random numbers drawn.

import { analyzeStreets, sceneryFor, trimAt } from "../map/scenery.js";
import { CURB, GUTTER } from "../map/streets.js";
import { PointGrid } from "./street-space.js";

export const CURB_CLAIM_M = 2.5;
export const TALL = new Set(["lamp", "pole", "lantern"]);
export const SHIFT_STEP_M = 1;
export const MAX_SHIFT_M = 6;
export const PAINT_CLEAR_M = 0.25; // from a cover's rim to the middle of a painted line
export const CURB_CLEAR_M = 0.3; // from a cover's rim to a gutter or a raised curb

// Station offsets to try for a fixture of `kind`: just where it was for a small piece, and for a
// tall one outward from there, nearer first and forward before back.
export function curbShifts(kind) {
  if (!TALL.has(kind)) return [0];
  const out = [0];
  for (let d = SHIFT_STEP_M; d <= MAX_SHIFT_M + 1e-9; d += SHIFT_STEP_M) out.push(d, -d);
  return out;
}

// The tall fixtures standing on a map's curbs: seeded with the simulation's lamps, then every
// render-only one that claims its stretch.
export class CurbSpacing {
  constructor(anchors = []) {
    this.grid = new PointGrid();
    for (const { x, y } of anchors) this.claim(x, y, true);
  }

  // Whether a tall fixture at (x, y) keeps its claim clear of every other.
  clear(x, y) {
    return this.grid.near(x, y, 2 * CURB_CLAIM_M - 1e-9).length === 0;
  }

  claim(x, y, anchor = false) {
    this.grid.add({ x, y, anchor });
  }
}

// A map's curb spacing, seeded with its sim-visible street lamps (and any mapped tall fixture).
export function curbSpacing(map, mapped = []) {
  return new CurbSpacing([...sceneryFor(map).lamps, ...mapped]);
}

// The tally of what the rule did: moved and dropped fixtures by kind.
export function spacingReport() {
  return { moved: {}, dropped: {} };
}
export function tally(report, outcome, kind) {
  if (report) report[outcome][kind] = (report[outcome][kind] ?? 0) + 1;
}

// Where a utility cover may lie on a map's carriageways. `clear(e, lat, r, x, y)` is true when a
// cover of radius `r` centred at (x, y), `lat` right of street edge `e`, keeps clear of that
// street's lane paint and gutters and of every other carriageway's raised curb.
export function coverSpace(map) {
  const { streets, legs, nodeR } = analyzeStreets(map);
  const curbs = [];
  const twinOf = new Map();
  for (const { edge: e, twin } of streets) {
    if (twin) twinOf.set(e.id, twin.id).set(twin.id, e.id);
    const L = e.cum.at(-1);
    // the raised curb faces run between the junction mouths (roads.js)
    const from = trimAt(nodeR, legs, e.from) + 1.5,
      to = L - trimAt(nodeR, legs, e.to) - 1.5;
    if (!(to > from)) continue;
    const xs = e.pts.map((p) => p[0]),
      ys = e.pts.map((p) => p[1]);
    const box = [Math.min(...xs) - 15, Math.min(...ys) - 15, Math.max(...xs) + 15, Math.max(...ys) + 15];
    curbs.push({ e, from, to, box });
  }
  return function clear(e, lat, r, x, y) {
    if (lat - r < e.asphalt[0] + CURB_CLEAR_M || lat + r > e.asphalt[1] - CURB_CLEAR_M) return false;
    // the dashes between lanes, and the centre line of a two-way street
    const offs = e.lane_offsets ?? [];
    for (let i = 1; i < offs.length; i++)
      if (Math.abs(lat - (offs[i - 1] + offs[i]) / 2) < r + PAINT_CLEAR_M) return false;
    if (twinOf.has(e.id) && Math.abs(lat) < r + PAINT_CLEAR_M) return false;
    for (const c of curbs) {
      if (c.e.id === e.id || c.e.id === twinOf.get(e.id)) continue;
      const [x0, y0, x1, y1] = c.box;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const at = project(c.e, x, y);
      if (!at || at.s < c.from || at.s > c.to) continue;
      // each raised curb: its face at the gutter's outer edge, and its top CURB beyond
      const lo = c.e.asphalt[0] - GUTTER,
        hi = c.e.asphalt[1] + GUTTER;
      const reach = r + CURB_CLEAR_M;
      if (at.lat > lo - CURB - reach && at.lat < lo + reach) return false;
      if (at.lat > hi - reach && at.lat < hi + CURB + reach) return false;
    }
    return true;
  };
}

// The nearest point of an edge's centreline to (x, y): its station and the signed offset to the
// right of travel, or null when no segment lies beside (x, y).
function project({ pts, cum }, x, y) {
  let best = null;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1],
      [bx, by] = pts[i];
    const len = cum[i] - cum[i - 1];
    if (!(len > 0)) continue;
    const ux = (bx - ax) / len,
      uy = (by - ay) / len;
    const along = (x - ax) * ux + (y - ay) * uy;
    if (along < 0 || along > len) continue;
    const lat = (x - ax) * uy - (y - ay) * ux;
    if (!best || Math.abs(lat) < Math.abs(best.lat)) best = { s: cum[i - 1] + along, lat };
  }
  return best;
}
