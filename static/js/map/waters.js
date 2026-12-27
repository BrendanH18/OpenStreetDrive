// Where a map's open water is: the lakes and rivers its parks layer outlines and the sea of its coast layer, and
// quick answers to whether a point is in them. Numbers only, so a worker can ask too (render/yard-worker.js);
// render/water.js draws them.
import { bounds } from "./polygon.js";

export { area, finiteRing, inside };

const area = (ring) => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
};
const finiteRing = (ring) =>
  Array.isArray(ring) && ring.length >= 3 && ring.every((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
const open = (ring) =>
  ring.slice(0, ring.length - (ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? 1 : 0));

// A river cut off by the download's edge comes as its two banks, unclosed. Join them into one
// outline the way that keeps the two joins short (they run across the river at the map's edge).
export function joinBanks(a, b) {
  if (!finiteRing(a) || !finiteRing(b)) return null;
  const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const straight = d(a.at(-1), b[0]) + d(b.at(-1), a[0]);
  const reversed = d(a.at(-1), b.at(-1)) + d(b[0], a[0]);
  const ring = straight <= reversed ? [...a, ...b] : [...a, ...[...b].reverse()];
  return Math.abs(area(ring)) > 100 ? ring : null;
}

// Closed park and water outlines have no role tags. A ring inside a filled part cuts a hole in it,
// while a ring inside a hole starts a new part. Keep the original id for the largest part.
export function polygonParts(id, rings) {
  const parts = [];
  const sorted = rings.toSorted(
    (p, q) => Math.abs(area(q)) - Math.abs(area(p)) || p[0][0] - q[0][0] || p[0][1] - q[0][1],
  );
  for (const ring of sorted) {
    const parent = parts.find(
      ({ outer, holes }) => ring.every(([x, y]) => inside(outer, x, y)) && !holes.some((h) => inside(h, ...ring[0])),
    );
    if (parent) parent.holes.push(ring);
    else parts.push({ id: parts.length ? `${id}:${parts.length}` : id, outer: ring, holes: [] });
  }
  return parts;
}

// Every mapped water body as { id, outer, holes }: closed ponds and lakes, and rivers joined from
// their banks. Rings are open (the first point is not repeated).
export function waterBodies(map) {
  const bodies = [];
  for (const a of map?.parks ?? []) {
    if (!["water", "river", "canal"].includes(a?.kind) || !Array.isArray(a.rings)) continue;
    const rings = a.rings.filter(finiteRing);
    if (!rings.length) continue;
    if (a.closed) {
      bodies.push(...polygonParts(a.id, rings.map(open)));
    } else if (rings.length === 2) {
      const ring = joinBanks(rings[0], rings[1]);
      if (ring) bodies.push({ id: a.id, outer: ring, holes: [] });
    }
  }
  return bodies;
}

const inside = (ring, x, y) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
export function inWater(bodies, x, y) {
  return bodies.some((b) => inside(b.outer, x, y) && !b.holes.some((h) => inside(h, x, y)));
}

// The same answers as inWater for thousands of questions: each outline's edges by the strips of the map they
// cross, so a question only looks at the few beside it.
const STRIP_M = 16;
export function waterFinder(bodies) {
  const strips = new Map(); // strip -> [{ outer, holes }], each a list of edges
  for (const body of bodies) {
    const own = new Map();
    for (const [h, ring] of [body.outer, ...body.holes].entries())
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const first = Math.floor(Math.min(ring[i][1], ring[j][1]) / STRIP_M),
          last = Math.floor(Math.max(ring[i][1], ring[j][1]) / STRIP_M);
        for (let k = first; k <= last; k++) {
          if (!own.has(k)) own.set(k, { outer: [], holes: body.holes.map(() => []) });
          (h ? own.get(k).holes[h - 1] : own.get(k).outer).push([ring[i], ring[j]]);
        }
      }
    for (const [k, part] of own) {
      if (!strips.has(k)) strips.set(k, []);
      strips.get(k).push(part);
    }
  }
  const within = (edges, x, y) => {
    let c = false;
    for (let k = 0; k < edges.length; k++) {
      const a = edges[k][0],
        b = edges[k][1];
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  return (x, y) =>
    strips
      .get(Math.floor(y / STRIP_M))
      ?.some(({ outer, holes }) => within(outer, x, y) && !holes.some((hole) => within(hole, x, y))) ?? false;
}

// The sea from a map's coast layer (jev/osm/coast.py; map.coast), as water bodies with `shores`: the
// coastline (land on its left), where the shallows are, so the edge of the box the sea was cut to
// stays deep. Rings are open.
export function seaBodies(map) {
  const shores = (map?.coast?.shores ?? []).map((s) => s?.pts).filter((pts) => Array.isArray(pts) && pts.length >= 2);
  const bodies = [];
  for (const sea of map?.coast?.sea ?? []) {
    if (!finiteRing(sea?.outer)) continue;
    bodies.push({ id: sea.id, outer: sea.outer, holes: (sea.holes ?? []).filter(finiteRing), shores });
  }
  return bodies;
}

// A raster of where water bodies lie, `cell` meters square, for the many quick questions the
// scenery asks of a sea thousands of points round (inWater tests every edge each time). Rows are
// filled between crossings of their centre line, so a cell is wet when its centre is.
export function waterMask(bodies, cell = 4) {
  if (!bodies.length) return () => false;
  const [x0, y0, x1, y1] = bounds(bodies.flatMap((b) => b.outer));
  const w = Math.ceil((x1 - x0) / cell) + 1,
    h = Math.ceil((y1 - y0) / cell) + 1;
  const bits = new Uint8Array(w * h);
  // Pair crossings within one body (including its islands), then add its wet spans to the mask.
  const firstCentre = (v, origin) => Math.ceil((v - origin) / cell - 0.5);
  for (const body of bodies) {
    const rows = new Map();
    for (const ring of [body.outer, ...body.holes])
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i],
          b = ring[j];
        const lo = Math.max(0, firstCentre(Math.min(a[1], b[1]), y0)),
          hi = Math.min(h, firstCentre(Math.max(a[1], b[1]), y0));
        for (let r = lo; r < hi; r++) {
          const y = y0 + (r + 0.5) * cell;
          if (!rows.has(r)) rows.set(r, []);
          rows.get(r).push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
      }
    for (const [r, xs] of rows) {
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, firstCentre(xs[k], x0)),
          c1 = Math.min(w, firstCentre(xs[k + 1], x0));
        if (c0 < c1) bits.fill(1, r * w + c0, r * w + c1);
      }
    }
  }
  return (x, y) => {
    const c = Math.floor((x - x0) / cell),
      r = Math.floor((y - y0) / cell);
    return c >= 0 && r >= 0 && c < w && r < h && bits[r * w + c] === 1;
  };
}
