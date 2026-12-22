// Where a map's open water is: the lakes and rivers its parks layer outlines and the sea of its coast layer, and
// quick answers to whether a point is in them. Numbers only, so a worker can ask too (render/yard-worker.js);
// render/water.js draws them.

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

// Every mapped water body as { id, outer, holes }: closed ponds and lakes, and rivers joined from
// their banks. Rings are open (the first point is not repeated).
export function waterBodies(map) {
  const bodies = [];
  for (const a of map?.parks ?? []) {
    if (!["water", "river", "canal"].includes(a?.kind) || !Array.isArray(a.rings)) continue;
    const rings = a.rings.filter(finiteRing);
    if (!rings.length) continue;
    if (a.closed) {
      // the largest ring is the outline; the rest are islands in it
      const sorted = rings.map(open).sort((p, q) => Math.abs(area(q)) - Math.abs(area(p)));
      bodies.push({ id: a.id, outer: sorted[0], holes: sorted.slice(1) });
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
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const b of bodies)
    for (const [x, y] of b.outer) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  const w = Math.ceil((x1 - x0) / cell) + 1,
    h = Math.ceil((y1 - y0) / cell) + 1;
  const bits = new Uint8Array(w * h);
  const edges = [];
  for (const b of bodies)
    for (const ring of [b.outer, ...b.holes])
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) edges.push([ring[j], ring[i]]);
  // edges by the rows they cross
  const rows = Array.from({ length: h }, () => []);
  for (const [a, b] of edges) {
    const lo = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - y0) / cell - 0.5)),
      hi = Math.min(h - 1, Math.floor((Math.max(a[1], b[1]) - y0) / cell - 0.5));
    for (let r = lo; r <= hi; r++) rows[r].push([a, b]);
  }
  for (let r = 0; r < h; r++) {
    const y = y0 + (r + 0.5) * cell;
    const xs = [];
    for (const [a, b] of rows[r])
      if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - x0) / cell - 0.5)),
        c1 = Math.min(w - 1, Math.floor((xs[k + 1] - x0) / cell - 0.5));
      for (let c = c0; c <= c1; c++) bits[r * w + c] = 1;
    }
  }
  return (x, y) => {
    const c = Math.floor((x - x0) / cell),
      r = Math.floor((y - y0) / cell);
    return c >= 0 && r >= 0 && c < w && r < h && bits[r * w + c] === 1;
  };
}
