// Keep mapped buildings off the street. A footprint from OpenStreetMap can reach onto the asphalt the
// pack gives a street: the pack estimates a street's width from its lanes, puts a two-way street's
// direction divider on the mapped centreline (so the side with more lanes is wider), and keeps every
// closed `building=*` way, including roofed shelters on a bridge and stations over a road in a
// tunnel. The street wins: where a footprint reaches past the back of the curb (the asphalt edge
// plus the painted gutter and the curb, as map/streets.js draws them), it is cut back along that line.
// MapData applies this once, when it reads a pack, so collision (sim/static-obstacles.js), sight
// (sim/visibility.js), black-ice shade, the renderer and the minimap all see the same footprints.
//
// Along each centreline segment of each edge, in pack order, a footprint that has area inside the
// band from the left to the right curb is replaced by its parts beyond each curb line: a facade over
// the asphalt moves back to the curb, and a building the street runs under or through is split in two.
// Where the curb lines would also cut away building beyond the segment's ends, only the band's
// rectangle is removed, so a street that ends inside a footprint leaves a notch rather than a slot.
// A part smaller than MIN_PART_M2 or thinner than MIN_THICKNESS_M is left out. Building indices stay
// where they were (other code hashes them): the largest part keeps the building's place, a building
// with no part left keeps it with an empty footprint, and further parts are appended after the pack's
// buildings with `part_of` naming the original index. A footprint clear of every street is the same
// object as before, so a map with no intrusion is unchanged. scripts/audit_building_clearance.py
// reports what a pack has before and after.

import { CURB, GUTTER } from "./streets.js";

export const CLEARANCE_M = GUTTER + CURB; // beyond the asphalt edge: the back of the curb
export const MIN_PART_M2 = 15; // as jev/osm/buildings.py MIN_AREA_M2: smaller footprints are not mapped
export const MIN_THICKNESS_M = 1.5; // twice the area over the perimeter (a long strip's width)
const MIN_OVERLAP_M2 = 0.01; // less than this inside the band is rounding
// Cutting along the curb lines may take this much building beyond the segment's ends that no other
// band covers (a sliver at a bend); past it, only the band's own rectangle is removed (clearOfBand).
const SPILL_M2 = 0.5;
// Parts are cut this much beyond the curb line, so rounding their corners to the pack's 0.01 m cannot
// bring a long cut edge back over it (and clearing a cleared pack changes nothing).
const CUT_BEYOND_M = 0.01;
const CELL = 50;

const r2 = (v) => Math.round(v * 100) / 100;

function signedArea(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    sum += p[0] * q[1] - q[0] * p[1];
  }
  return sum / 2;
}

function perimeter(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    sum += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return sum;
}

// Sutherland-Hodgman against the half-plane where f(point) >= 0, f linear.
function clipHalf(pts, f) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length];
    const fa = f(a),
      fb = f(b);
    if (fa >= 0) out.push(a);
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function tidy(pts) {
  const out = [];
  for (const p of pts) {
    const q = [r2(p[0]), r2(p[1])];
    const last = out[out.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 0.05) out.push(q);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out.at(-1)[0], out[0][1] - out.at(-1)[1]) <= 0.05) out.pop();
  return out;
}

function bounds(pts) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

const usable = (pts) =>
  Array.isArray(pts) &&
  pts.length >= 3 &&
  pts.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));

// Every centreline segment with its curb-to-curb band: { p, ux, uy, length, lo, hi, box }.
function bands(edges) {
  const out = [];
  for (const e of edges) {
    const pts = e?.pts,
      asphalt = e?.asphalt;
    if (!Array.isArray(pts) || !Array.isArray(asphalt)) continue;
    const lo = asphalt[0] - CLEARANCE_M,
      hi = asphalt[1] + CLEARANCE_M;
    if (!(Number.isFinite(lo) && Number.isFinite(hi) && hi > lo)) continue;
    const reach = Math.max(Math.abs(lo), Math.abs(hi));
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i],
        q = pts[i + 1];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!(length > 1e-9)) continue;
      out.push({
        p,
        ux: (q[0] - p[0]) / length,
        uy: (q[1] - p[1]) / length,
        length,
        lo,
        hi,
        box: [
          Math.min(p[0], q[0]) - reach,
          Math.min(p[1], q[1]) - reach,
          Math.max(p[0], q[0]) + reach,
          Math.max(p[1], q[1]) + reach,
        ],
      });
    }
  }
  return out;
}

// Right of travel is lateral > 0 (the right normal is (uy, -ux)).
const along = (b) => (pt) => (pt[0] - b.p[0]) * b.ux + (pt[1] - b.p[1]) * b.uy;
const lateral = (b) => (pt) => (pt[0] - b.p[0]) * b.uy - (pt[1] - b.p[1]) * b.ux;

const areaOf = (pts) => (pts.length >= 3 ? Math.abs(signedArea(pts)) : 0);

// The footprint's area inside the band: between the segment's ends and between its two curb lines.
function bandOverlap(pts, b) {
  const s = along(b),
    l = lateral(b);
  let part = clipHalf(pts, s);
  if (part.length >= 3) part = clipHalf(part, (pt) => b.length - s(pt));
  if (part.length >= 3) part = clipHalf(part, (pt) => l(pt) - b.lo);
  if (part.length >= 3) part = clipHalf(part, (pt) => b.hi - l(pt));
  return areaOf(part);
}

// The parts of a footprint beyond each curb line, the lines running on past the segment's ends.
function beyondCurbs(pts, b) {
  const l = lateral(b);
  return [
    clipHalf(pts, (pt) => l(pt) - b.hi - CUT_BEYOND_M),
    clipHalf(pts, (pt) => b.lo - CUT_BEYOND_M - l(pt)),
  ].filter((side) => areaOf(side) >= MIN_OVERLAP_M2);
}

// A footprint's parts clear of one band. Cutting along the curb lines keeps a facade or a building the
// street runs under in one or two pieces. Where those lines would also take away building beyond the
// segment's ends (a street ending inside or just short of a footprint, the outside of a bend), only
// the band itself is removed: the parts beyond the curb lines are kept whole, and so are the parts
// between them beyond each end of the segment.
function clearOfBand(pts, b, near) {
  const s = along(b),
    l = lateral(b);
  // What the curb lines would take beyond each end of the segment that no other band covers.
  let spill = 0;
  for (const end of [(pt) => -s(pt), (pt) => s(pt) - b.length]) {
    let piece = clipHalf(pts, end);
    if (piece.length >= 3) piece = clipHalf(piece, (pt) => l(pt) - b.lo);
    if (piece.length >= 3) piece = clipHalf(piece, (pt) => b.hi - l(pt));
    const area = areaOf(piece);
    if (area < MIN_OVERLAP_M2) continue;
    // The most any one other band covers: bands overlap (a two-way street's two directions, the
    // segments either side of a bend), so their sum would count shared area twice.
    let covered = 0;
    for (const c of near) if (c !== b) covered = Math.max(covered, bandOverlap(piece, c));
    spill += area - covered;
  }
  if (spill <= SPILL_M2) return beyondCurbs(pts, b);
  // the parts beyond each curb line, whole, and between the lines the parts beyond each end
  let between = clipHalf(pts, (pt) => l(pt) - b.lo + CUT_BEYOND_M);
  if (between.length >= 3) between = clipHalf(between, (pt) => b.hi + CUT_BEYOND_M - l(pt));
  const ends =
    between.length >= 3
      ? [
          clipHalf(between, (pt) => -CUT_BEYOND_M - s(pt)),
          clipHalf(between, (pt) => s(pt) - b.length - CUT_BEYOND_M),
        ].filter((side) => areaOf(side) >= MIN_OVERLAP_M2)
      : [];
  return beyondCurbs(pts, b).concat(ends);
}

// One footprint against every band near it: its parts clear of the streets.
function clearFootprint(pts, near) {
  let parts = [pts];
  let cut = false;
  for (const b of near) {
    const next = [];
    for (const part of parts) {
      if (bandOverlap(part, b) < MIN_OVERLAP_M2) {
        next.push(part);
        continue;
      }
      cut = true;
      next.push(...clearOfBand(part, b, near));
    }
    parts = next;
    if (!parts.length) break;
  }
  if (!cut) return null;
  return parts
    .map(tidy)
    .filter((part) => {
      if (part.length < 3) return false;
      const area = Math.abs(signedArea(part));
      return area >= MIN_PART_M2 && (2 * area) / perimeter(part) >= MIN_THICKNESS_M;
    })
    .sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
}

// { buildings, cleared }: the pack's buildings kept clear of its streets, and for each building that
// changed { index, area, parts: [areas] } (area before, the parts kept after).
export function clearBuildings(pack) {
  const list = pack?.buildings;
  if (!Array.isArray(list) || !list.length || !Array.isArray(pack.edges)) return { buildings: list, cleared: [] };
  const grid = new Map();
  const cells = (box, visit) => {
    const x0 = Math.floor(box[0] / CELL),
      y0 = Math.floor(box[1] / CELL),
      x1 = Math.floor(box[2] / CELL),
      y1 = Math.floor(box[3] / CELL);
    if (![x0, y0, x1, y1].every(Number.isSafeInteger) || (x1 - x0 + 1) * (y1 - y0 + 1) > 1e4) return;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) visit(`${x},${y}`);
  };
  const all = bands(pack.edges);
  all.forEach((b, i) =>
    cells(b.box, (key) => {
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(i);
    }),
  );
  let out = null;
  const extra = [];
  const cleared = [];
  list.forEach((building, index) => {
    if (!usable(building?.pts)) return;
    const box = bounds(building.pts);
    const seen = new Set();
    cells(box, (key) => {
      for (const i of grid.get(key) || []) seen.add(i);
    });
    const near = [...seen]
      .sort((a, b) => a - b)
      .map((i) => all[i])
      .filter((b) => b.box[0] <= box[2] && b.box[2] >= box[0] && b.box[1] <= box[3] && b.box[3] >= box[1]);
    if (!near.length) return;
    const parts = clearFootprint(building.pts, near);
    if (!parts) return;
    out ??= list.slice();
    const { pts: _pts, ...rest } = building;
    out[index] = { ...rest, pts: parts[0] ?? [] };
    for (const part of parts.slice(1)) extra.push({ ...rest, pts: part, part_of: index });
    cleared.push({
      index,
      area: r2(Math.abs(signedArea(building.pts))),
      parts: parts.map((part) => r2(Math.abs(signedArea(part)))),
    });
  });
  if (!out) return { buildings: list, cleared };
  return { buildings: out.concat(extra), cleared };
}

// { pack, cleared }: the pack with its buildings cleared (the same pack when none reaches a street).
export function withClearBuildings(pack) {
  const { buildings, cleared } = clearBuildings(pack);
  return { pack: cleared.length ? { ...pack, buildings } : pack, cleared };
}
