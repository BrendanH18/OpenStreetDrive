// OSM ways can continue for several blocks past the building extract. Reserve space around
// these streets before laying out the distant grid. Only the renderer uses these lots.
import { boxPolygon, houseExterior } from "../map/building-scenery.js";
import { headingAt, pointAt } from "../map/mapdata.js";
import { analyzeStreets } from "../map/scenery.js";
import { CURB, GUTTER, sidewalkOffset, streetOf } from "../map/streets.js";
import { segmentHitsBox } from "../sim/crosswalk.js";
import { sceneryHash as hash01 } from "../map/scenery-hash.js";
import { PointGrid, apronSites, fixedScenery } from "./street-space.js";

const CELL = 64,
  CELL_STRIDE = 2 ** 20;

export function streetFringe(map) {
  const samples = new Map(); // the points in each cell, x and y in turn
  const lots = [];
  // (a number, since the ground past the map asks `near` tens of thousands of times)
  const key = (i, j) => i * CELL_STRIDE + j;
  const cell = (x) => Math.floor(x / CELL);
  // Samples are at most 6 m apart. The small extra margin covers the space between them.
  const near = (x, y, margin) => {
    const r = margin + 3;
    for (let i = cell(x - r); i <= cell(x + r); i++)
      for (let j = cell(y - r); j <= cell(y + r); j++) {
        const points = samples.get(key(i, j));
        if (!points) continue;
        for (let k = 0; k < points.length; k += 2)
          if ((x - points[k]) ** 2 + (y - points[k + 1]) ** 2 < r * r) return true;
      }
    return false;
  };
  if (!map.extent || !map.edges?.size || !map.nearestLane) return { near, lots };
  const [left, bottom, right, top] = map.extent;
  const outside = (x, y, pad) => x < left - pad || y < bottom - pad || x > right + pad || y > top + pad;
  const spans = map.bridges ?? [];
  for (const { edge: e, twin } of analyzeStreets(map).streets) {
    if (!e.pts.some(([x, y]) => outside(x, y, 0))) continue;
    const length = e.cum.at(-1);
    for (let s = 0; s < length + 6; s += 6) {
      const [x, y] = pointAt(e.pts, e.cum, Math.min(length, s));
      if (!outside(x, y, -12)) continue;
      const id = key(cell(x), cell(y));
      if (!samples.has(id)) samples.set(id, []);
      samples.get(id).push(x, y);
    }
    if (!["residential", "living_street"].includes(e.cls)) continue;
    for (let s = 12; s < length - 10; s += 14) {
      const [x, y] = pointAt(e.pts, e.cum, s);
      if (!outside(x, y, 6)) continue;
      if (
        spans.some((span) => {
          if (span.edge !== e.id && span.edge !== twin?.id) return false;
          const station = span.edge === e.id ? s : twin.cum.at(-1) - s;
          return station > Math.min(span.from, span.to) - 18 && station < Math.max(span.from, span.to) + 18;
        })
      )
        continue;
      const heading = headingAt(e.pts, e.cum, s);
      for (const side of [-1, 1]) {
        const i = `street:${e.id}:${s}:${side}`;
        // Leave breaks in the row for gardens and views between blocks.
        if (hash01(i, 14) < 0.14) continue;
        const ux = -side * Math.sin(heading),
          uy = side * Math.cos(heading);
        const hl = 5 + hash01(i, 1) * 1.5,
          hw = 3.5 + hash01(i, 2);
        const yard = 4.4 + hash01(i, 3) * 2.7;
        const d = Math.abs(sidewalkOffset(e, side)) + streetOf(e)[1] / 2 + yard + hl;
        const cx = x - ux * d,
          cy = y - uy * d;
        if (!outside(cx, cy, 9)) continue;
        const r = { cx, cy, ux, uy, hl, hw };
        const pts = boxPolygon(r);
        // Keep site corners away from another street at bends and intersections.
        if (pts.some(([px, py]) => near(px, py, 9))) continue;
        lots.push({ i, r, pts, cx, cy, kind: "house", pitched: true, h: 7.4 + hash01(i, 4) * 2.8 });
      }
    }
  }
  return { near, lots };
}

export function buildingSites(shapes) {
  return shapes.flatMap((b) => [b.pts, ...b.boxes.map(boxPolygon)]);
}

// Keep buildings and porch steps off real properties, driveways, park rings
// and the track bed. Use the map's own coordinates even outside the extract.
export function reservedSites(map, mapped) {
  const polygons = buildingSites(mapped);
  for (const area of map.parks ?? []) if (area.closed) polygons.push(...(area.rings ?? []));
  for (const track of map.rail?.tracks ?? []) {
    const pts = track.pts ?? [];
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1],
        [bx, by] = pts[i];
      const len = Math.hypot(bx - ax, by - ay);
      if (len > 0)
        polygons.push(
          boxPolygon({
            cx: (ax + bx) / 2,
            cy: (ay + by) / 2,
            ux: (bx - ax) / len,
            uy: (by - ay) / len,
            hl: len / 2 + 1,
            hw: 4,
          }),
        );
    }
  }
  for (const site of apronSites(map)) polygons.push(boxPolygon(site));
  return polygons;
}

// The real footprints take priority. Check both the land and the setback on all four
// corners before adding porches to these houses with the shared wall and step dimensions.
export function streetHouses(map, lots, footprints, water) {
  const homes = [];
  const placed = new PointGrid();
  for (const lot of lots) {
    const { cx, cy, r, pts, i } = lot;
    if (footprints.near(cx, cy, 9) || water(cx, cy) || pts.some(([x, y]) => water(x, y))) continue;
    if (pts.some(([x, y]) => map.roadDistance(x, y).distance < 5)) continue;
    const boxes = houseExterior(map, r, i);
    const blocked = boxes.some(
      (b) =>
        footprints.near(b.cx, b.cy, Math.hypot(b.hl, b.hw) + 0.25) ||
        boxPolygon(b).some(([x, y]) => water(x, y) || map.roadDistance(x, y).distance < 3.5),
    );
    if (blocked) continue;
    if (placed.near(cx, cy, 13.5).length) continue;
    // Catch corners of skewed lots across side streets. Adjacent, parallel
    // houses can share a fence line without losing the whole row.
    const rects = [r, ...boxes.filter((b) => b.part === "porch" || b.part === "hedge" || b.part === "porch_step")];
    if (placed.near(cx, cy, 28).some((home) => home.rects.some((a) => rects.some((b) => overlap(a, b))))) continue;
    placed.add({ x: cx, y: cy, rects });
    homes.push({ ...lot, boxes });
  }
  return homes;
}

// Reserve the whole rectangle, including the approach from the sidewalk. A street
// turning through a corner may cross the plot without covering any of its vertices.
function clearPlot(map, plot, sites, water, overhang = false) {
  const { cx, cy, ux, uy, hl, hw } = plot;
  if (sites.overlaps(plot) || water(cx, cy)) return false;
  // A shoulder can extend beyond the outer lane, especially on one-way streets.
  for (const [x, y] of boxPolygon(plot)) {
    if (water(x, y) || map.roadDistance(x, y).distance < GUTTER + CURB + 0.1) return false;
  }
  const radius = Math.hypot(hl, hw);
  for (const p of fixedScenery(map).near(cx, cy, radius + 3)) {
    const dx = p.x - cx,
      dy = p.y - cy;
    const space = p.kind === "tree" ? 3 : p.radius + 0.1;
    if (Math.abs(dx * ux + dy * uy) < hl + space && Math.abs(dx * uy - dy * ux) < hw + space) return false;
  }
  const box = { center: [cx, cy], heading: Math.atan2(uy, ux) };
  for (const lane of map.lanesNear(cx, cy, radius + 12)) {
    const [verge, walk] = streetOf(lane.edgeRef);
    // A hanging sign can project over the walk, never over the kerb.
    const margin = (lane.edgeRef.lane_width || 3.5) / 2 + GUTTER + CURB + (overhang ? 0 : verge + walk);
    box.halfLength = hl + margin;
    box.halfWidth = hw + margin;
    for (let k = 1; k < lane.pts.length; k++) if (segmentHitsBox(lane.pts[k - 1], lane.pts[k], box)) return false;
  }
  return true;
}

// Clear the full canopy and projecting blade. Start a centimetre out so a
// shared wall with the footprint itself does not block the whole frontage.
export function clearShop(map, { x, y, nx, ny, half = 1.4 }, { sites, water }) {
  const plot = { cx: x + nx * 0.95, cy: y + ny * 0.95, ux: nx, uy: ny, hl: 0.94, hw: half + 0.05 };
  return clearPlot(map, plot, sites, water, true);
}

// Low shop buildings extend a main street only beyond the building extract.
// On surveyed streets keep vacant sites open, with an occasional tent market.
export function commercialFronts(map, frontage, sites, water) {
  const shops = [];
  const markets = [];
  const market = frontage === "market";
  if ((!market && frontage !== "shop-row") || !map.extent || !map.lanesNear) return { shops, markets };
  const [left, bottom, right, top] = map.extent;
  const spans = new Set(map.bridges?.map((b) => b.edge));
  for (const { edge: e, twin } of analyzeStreets(map).streets) {
    if (e.cls !== (market ? "secondary" : "primary") || spans.has(e.id) || spans.has(twin?.id)) continue;
    const length = e.cum.at(-1);
    if (market && length < 100) continue;
    const step = market ? length / 3 : 17;
    for (let s = market ? step : 16; s < length - 14; s += step) {
      const [x, y] = pointAt(e.pts, e.cum, s);
      const inset = Math.min(x - left, right - x, y - bottom, top - y);
      if (market ? inset < 28 : inset > -28) continue;
      const heading = headingAt(e.pts, e.cum, s);
      for (const side of [-1, 1]) {
        const i = `retail:${e.id}:${Math.round(s)}:${side}`;
        if (!market && hash01(i, 1) < 0.22) continue;
        const ux = -side * Math.sin(heading),
          uy = side * Math.cos(heading);
        const hw = market ? 8 : 6.4 + 1.1 * hash01(i, 2);
        const hl = market ? 2.4 : 2.85;
        const setback = market ? 4.5 : 1.95;
        const back = Math.abs(sidewalkOffset(e, side)) + streetOf(e)[1] / 2;
        const d = back + setback + hl;
        const cx = x - ux * d,
          cy = y - uy * d;
        const r = { cx, cy, ux, uy, hl, hw };
        const extra = (setback - 0.25) / 2;
        const plot = { ...r, cx: cx + ux * extra, cy: cy + uy * extra, hl: hl + extra };
        if (!clearPlot(map, plot, sites, water)) continue;
        const pts = boxPolygon(r);
        const lot = { i, r, cx, cy, pts, boxes: [] };
        if (market) markets.push({ ...lot, setback });
        else
          shops.push({
            ...lot,
            kind: "block",
            pitched: false,
            shopRow: true,
            h: 3.56 + 3 * Math.floor(3 * hash01(i, 3)),
          });
        sites.add([market ? boxPolygon(plot) : pts]);
      }
    }
  }
  return { shops, markets };
}

function overlap(a, b) {
  const radius = (box, x, y) => Math.abs(box.ux * x + box.uy * y) * box.hl + Math.abs(box.ux * y - box.uy * x) * box.hw;
  const apart = (x, y) => Math.abs((a.cx - b.cx) * x + (a.cy - b.cy) * y) > radius(a, x, y) + radius(b, x, y) + 0.04;
  return !apart(a.ux, a.uy) && !apart(-a.uy, a.ux) && !apart(b.ux, b.uy) && !apart(-b.uy, b.ux);
}

// Add only the missing render footprints to the chase sweep. This wrapper
// never changes physics, route projection or what the autopilot can see.
export function fringeObstacles(fringe) {
  const grid = new PointGrid();
  for (const h of fringe) {
    grid.add({ kind: "building", x: h.cx, y: h.cy, pts: h.pts });
    for (const box of h.boxes)
      if (box.part === "porch_post") grid.add({ kind: box.part, x: box.cx, y: box.cy, pts: boxPolygon(box) });
  }
  return grid;
}

export function chaseIndex(original, grid, canopy) {
  return {
    canopy,
    query(bounds) {
      const [x, y, right, top] = bounds;
      const extra = grid.near((x + right) / 2, (y + top) / 2, Math.hypot(right - x, top - y) / 2 + 9);
      return original.query(bounds).concat(extra);
    },
  };
}

// A garden walk starts at the foot of the lowest porch step and finishes just inside
// the back edge of the public sidewalk. A hedge spanning the yard remains unbroken.
export function gardenWalk(map, boxes, sites) {
  if (!boxes.length || boxes.some((b) => b.part === "hedge")) return null;
  const step = boxes.findLast((b) => b.part === "porch_step");
  if (!step) return null;
  const { ux, uy } = step;
  const x = step.cx + ux * step.hl,
    y = step.cy + uy * step.hl;
  return walkToSidewalk(map, x, y, ux, uy, 0.62, sites);
}

// Whether a point is off the street it is nearest to: past the far edge of its sidewalk.
export function offStreet(map, x, y) {
  const near = map.nearestLane(x, y, null, 30);
  if (!near) return true;
  const { lane, lateral, distance } = near;
  const back =
    Math.abs(sidewalkOffset(lane.edgeRef, lateral > 0 ? 1 : -1) - lane.offset) + streetOf(lane.edgeRef)[1] / 2;
  return Math.max(Math.abs(lateral), distance) > back;
}

// The front edge of a porch step or a street-level threshold. A pair of
// entrances needs a wider path and the same clearance on both sides.
export function walkToSidewalk(map, x, y, ux, uy, halfWidth, sites) {
  const near = map.nearestLane(x, y, null, 30);
  if (!near) return null;
  const { lane, lateral } = near;
  const side = lateral > 0 ? 1 : -1;
  const back = Math.abs(sidewalkOffset(lane.edgeRef, side) - lane.offset) + streetOf(lane.edgeRef)[1] / 2;
  const facing = ((near.point[0] - x) * ux + (near.point[1] - y) * uy) / Math.max(0.01, near.distance);
  if (facing < 0.8) return null;
  const length = (Math.abs(lateral) - back + 0.14) / facing;
  if (!(length > 0.2 && length < 16)) return null;
  // On a bend or just beyond a lane end the straight tangent can miss the
  // pavement. Don't draw a walk that stops on the grass or runs past the kerb.
  const end = map.nearestLane(x + length * ux, y + length * uy, null, 30);
  if (!end || end.distance - Math.abs(end.lateral) > 0.02) return null;
  const centre = sidewalkOffset(end.lane.edgeRef, Math.sign(end.lateral)) - end.lane.offset;
  if (Math.abs(end.lateral - centre) >= streetOf(end.lane.edgeRef)[1] / 2) return null;
  // Stop a centimetre short of the threshold in this test only, so the
  // shared edge of the step or house does not reject its own walk.
  const path = { cx: x + (length * ux) / 2, cy: y + (length * uy) / 2, ux, uy, hl: length / 2 - 0.01, hw: halfWidth };
  if (sites.overlaps(path)) return null;
  for (const obj of fixedScenery(map).near(path.cx, path.cy, length / 2 + halfWidth + 0.7)) {
    const dx = obj.x - x,
      dy = obj.y - y;
    const along = Math.max(0, Math.min(length, dx * ux + dy * uy));
    if (Math.hypot(dx - along * ux, dy - along * uy) < halfWidth + obj.radius) return null;
  }
  return { x, y, ux, uy, length, width: 2 * halfWidth };
}
