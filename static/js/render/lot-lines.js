// A yard usually ends halfway to its neighbours. Where a house fits a mapped parcel, use its
// actual sides and back instead. Only layout changes: the yard planner still checks every
// panel, hedge and bed against the street, the buildings and the driver's sight lines.
import { projectPoint } from "../map/mapdata.js";
import { bounds } from "../map/polygon.js";
import { finiteRing, inside } from "../map/waters.js";
import { obbPolygonOverlap } from "../sim/collision.js";
import { Nearby } from "./yard-grid.js";

// As in jev/osm/parcels.py, subtracting two centimetre coordinates can round an exact limit either way.
const DISTANCE_EPSILON = 1e-9;

// Yards and lawns use the same simple quadrilaterals. Require four turns in one direction
// and bound the grid work even on a hand-made map.
function* parcelsOf(layer) {
  if (layer?.parcels_version !== "1" || !Array.isArray(layer.parcels)) return;
  for (const parcel of layer.parcels) {
    const pts = parcel?.pts;
    if (typeof parcel?.id !== "string" || !parcel.id.trim()) continue;
    if (pts?.length !== 4 || !finiteRing(pts)) continue;
    let turns = 0;
    for (const [i, b] of pts.entries()) {
      if (!Array.isArray(b) || b.length !== 2 || Math.max(Math.abs(b[0]), Math.abs(b[1])) > 1e6) break;
      const a = pts.at(i - 1),
        c = pts[(i + 1) % 4];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 4 - DISTANCE_EPSILON || length > 60 + DISTANCE_EPSILON) break;
      turns += Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]));
    }
    if (Math.abs(turns) === 4) yield parcel;
  }
}

// Let the lawn plan copy the polygons while indexing them, yielding between batches.
export function* parcelIndexSteps(layer, visit) {
  let index = null;
  let count = 0;
  for (const parcel of parcelsOf(layer)) {
    index ??= new Nearby(36);
    index.add(parcel, parcel.pts);
    visit?.(parcel);
    if (++count % 256 === 0) yield;
  }
  return index;
}

export function parcelAt(index, x, y) {
  let found = null;
  for (const parcel of index.at(x, y)) {
    if (!inside(parcel.pts, x, y)) continue;
    if (found) return null;
    found = parcel;
  }
  return found;
}

// A gap seen from a cross street can reach a back yard whose fence goes up after
// the first frame. Keep beds clear of the thickest hedge the yard can get.
export class LotLines extends Nearby {
  constructor(halfWidth) {
    super();
    this.halfWidth = halfWidth;
  }

  addLot({ pts }) {
    const { halfWidth } = this;
    for (const [i, a] of pts.entries()) {
      const b = pts.at(i - 1);
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      const line = {
        center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        halfLength: Math.hypot(dx, dy) / 2 + halfWidth,
        halfWidth,
        heading: Math.atan2(dy, dx),
      };
      // Include both corners of the square end, even on a diagonal boundary.
      this.add(line, [a, b], halfWidth * Math.SQRT2);
    }
  }

  crosses(outline) {
    // A corner can cut the bed between two vertices without either vertex lying inside.
    return this.someIn(bounds(outline), (line) => obbPolygonOverlap(line, outline));
  }
}

// Work in the same coordinates as the planner: s along the street and d from the back of the
// sidewalk. The two surveys may disagree, particularly on corners, on bends, at the end of
// a street or where a single footprint straddles several properties. Keep the estimate there.
function facing(side, f, house, parcel) {
  const { edge } = side;
  const corners = parcel.pts.map((p) => {
    const { s, lateral } = projectPoint(edge.pts, edge.cum, p);
    return { p, s, d: (lateral - side.base) * side.sign };
  });
  corners.sort((a, b) => a.d - b.d);
  const byStation = (a, b) => a.s - b.s;
  const [a, b] = corners.slice(0, 2).sort(byStation);
  const [c, d] = corners.slice(2).sort(byStation);
  if (
    Math.min(a.d, b.d) < -3 ||
    Math.max(a.d, b.d) > 5 ||
    Math.abs(a.d - b.d) > 1 ||
    Math.abs(c.d - d.d) > 1 ||
    Math.abs(a.s - c.s) > 1.5 ||
    Math.abs(b.s - d.s) > 1.5 ||
    b.s - a.s < 5 ||
    b.s - a.s > 30 ||
    c.d - a.d < 12 ||
    a.s > f.k0 ||
    b.s < f.k1 ||
    Math.abs(a.s - f.s0) > 4 ||
    Math.abs(b.s - f.s1) > 4 ||
    (f.before && a.s <= f.before.k1) ||
    (f.after && b.s >= f.after.k0) ||
    side.who[Math.floor(a.s)] === -2 ||
    side.who[Math.ceil(b.s)] === -2
  )
    return null;
  for (const { p, s, d } of corners) {
    const [x, y] = side.at(s, d);
    if (Math.hypot(x - p[0], y - p[1]) > 0.5) return null;
  }
  if (!house.pts.every(([x, y]) => inside(parcel.pts, x, y))) return null;
  const front = (a.d + b.d) / 2,
    back = (c.d + d.d) / 2;
  // Interpolating the corners keeps a fence on its boundary all the way down the lot, even
  // where that line isn't quite at right angles to the street.
  function at(s, depth) {
    const u = (s - a.s) / (b.s - a.s),
      v = (depth - front) / (back - front);
    const x = a.p[0] + (b.p[0] - a.p[0]) * u,
      y = a.p[1] + (b.p[1] - a.p[1]) * u;
    return [x + (c.p[0] + (d.p[0] - c.p[0]) * u - x) * v, y + (c.p[1] + (d.p[1] - c.p[1]) * u - y) * v];
  }
  const sign = side.sign;
  const angle = Math.atan2(sign * (b.p[1] - a.p[1]), sign * (b.p[0] - a.p[0]));
  // Depth is measured at the middle of the frontage. Keep even its nearer end off the walk.
  const skew = Math.abs(a.d - b.d) / 2;
  return { id: parcel.id, s0: a.s, s1: b.s, front, back, skew, at, sign, heading: () => angle };
}

// Move both ends of a shared line together. A missing lot never moves a fence away
// from its mapped neighbour, and a real gap between two parcels stays open.
export function matchLots(index, side, fronts, shapes, lines) {
  for (const f of fronts) {
    const house = shapes[f.b];
    if (house.kind !== "house" || typeof house.i !== "number") continue;
    const { cx, cy } = house;
    const parcel = parcelAt(index, cx, cy);
    if (!parcel) continue;
    const lot = facing(side, f, house, parcel);
    if (!lot) continue;
    const { before, after } = f;
    if (before?.lot && lot.s0 < before.s1) continue;
    if (before && !before.lot && (before.s1 === f.s0 || before.s1 > lot.s0)) before.s1 = lot.s0;
    if (after && (after.s0 === f.s1 || after.s0 < lot.s1)) after.s0 = lot.s1;
    lines?.addLot(parcel);
    f.lot = lot;
    f.s0 = lot.s0;
    f.s1 = lot.s1;
  }
}
