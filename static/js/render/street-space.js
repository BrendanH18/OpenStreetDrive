// Small spatial queries shared by planting, paving and the outer neighbourhood.
// Entries keep the original position of each object in the driving map.
import { sceneryFor } from "../map/scenery.js";
import { headingAt, pointAt } from "../map/mapdata.js";
import { sidewalkOffset, streetOf } from "../map/streets.js";
import { CAR } from "../sim/vehicle.js";

const CELL = 16;
const cell = (value) => Math.floor(value / CELL);
export class PointGrid {
  constructor(points = []) {
    this.buckets = new Map();
    for (const point of points) this.add(point);
  }

  add(point) {
    const key = `${cell(point.x)},${cell(point.y)}`;
    if (!this.buckets.has(key)) this.buckets.set(key, []);
    this.buckets.get(key).push(point);
  }

  near(x, y, radius) {
    const out = [];
    for (let i = cell(x - radius); i <= cell(x + radius); i++)
      for (let j = cell(y - radius); j <= cell(y + radius); j++) {
        const list = this.buckets.get(`${i},${j}`);
        if (list) for (const p of list) if ((p.x - x) ** 2 + (p.y - y) ** 2 <= radius * radius) out.push(p);
      }
    return out;
  }
}

const fixed = new WeakMap();
export function fixedScenery(map) {
  if (!fixed.has(map)) fixed.set(map, new PointGrid(sceneryFor(map).circles));
  return fixed.get(map);
}

export const CURB_RAMP_M = 2; // half the flush kerb at a pedestrian crossing
export const LETDOWN_M = 2.2; // half a driveway opening

// Driveway stations use nominal edge length. Paving follows the drawn polyline.
function drivewayStation(e, d) {
  return (Math.max(0, Math.min(e.length, d.s)) * e.cum.at(-1)) / Math.max(1e-6, e.length);
}

// In the direction in which each street's pavement is drawn. Reserve exactly
// the same openings when placing hydrants, utility poles and other furniture.
export function streetOpenings(map, streets) {
  const byEdge = new Map();
  function add(edge, s, sign, half) {
    if (!byEdge.has(edge)) byEdge.set(edge, []);
    byEdge.get(edge).push({ s, sign, half });
  }
  for (const d of map.driveways ?? []) {
    const e = map.edges.get(d.edge);
    if (e && Number.isFinite(d.s)) add(d.edge, drivewayStation(e, d), d.side === "left" ? -1 : 1, LETDOWN_M);
  }
  for (const c of map.crosswalks ?? []) if (Number.isFinite(c.s)) add(c.edge, c.s, 0, CURB_RAMP_M);
  const result = new Map();
  for (const { edge, twin } of streets) {
    const sides = { 1: [], [-1]: [], crossings: [] };
    for (const e of [edge, twin]) {
      if (!e) continue;
      const cuts = byEdge.get(e.id) ?? [];
      const signal =
        e.control?.type === "signal" && Number.isFinite(e.control.s_line) && e.control.s_line + 4.2 < e.cum.at(-1);
      if (signal) cuts.push({ s: e.control.s_line + 2.5, sign: 0, half: CURB_RAMP_M });
      for (const cut of cuts) {
        const s = e === edge ? cut.s : e.cum.at(-1) - cut.s;
        const sign = e === edge ? cut.sign : -cut.sign;
        if (!sign) sides.crossings.push(s);
        for (const side of [-1, 1]) if (!sign || sign === side) sides[side].push({ s, half: cut.half });
      }
    }
    for (const side of [-1, 1]) sides[side] = mergeOpenings(sides[side]);
    result.set(edge.id, sides);
  }
  return result;
}

// A signal crossing may also have a mapped mid-block record. Draw the union,
// preserving the ends of the dropped kerb and leaving a single snow track.
function mergeOpenings(cuts) {
  if (cuts.length < 2) return cuts;
  const result = [];
  for (const { s, half } of cuts.sort((a, b) => a.s - a.half - (b.s - b.half))) {
    const last = result.at(-1);
    if (!last || last.s + last.half < s - half) result.push({ s, half });
    else {
      const from = last.s - last.half,
        to = Math.max(last.s + last.half, s + half);
      last.s = (from + to) / 2;
      last.half = (to - from) / 2;
    }
  }
  return result;
}

// Leave a car's length plus the half metre behind the sidewalk where a
// nose-in car stands. Doors and garden paths use these same rectangles.
const sitesByMap = new WeakMap();
export function apronSites(map) {
  if (sitesByMap.has(map)) return sitesByMap.get(map);
  const sites = [];
  for (const d of map.driveways ?? []) {
    const e = map.edges.get(d.edge);
    if (!e || !Number.isFinite(d.s)) continue;
    const sign = d.side === "left" ? -1 : 1;
    const s = drivewayStation(e, d);
    const [x, y] = pointAt(e.pts, e.cum, s),
      h = headingAt(e.pts, e.cum, s);
    const ux = sign * Math.sin(h),
      uy = -sign * Math.cos(h);
    const hl = (CAR.length + 0.6) / 2;
    const back = Math.abs(sidewalkOffset(e, sign)) + streetOf(e)[1] / 2 + hl;
    sites.push({ cx: x + ux * back, cy: y + uy * back, ux, uy, hl, hw: 1.8 });
  }
  sitesByMap.set(map, sites);
  return sites;
}
