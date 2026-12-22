// A map's quays, wharves and the paved waterfront between them, worked out from its coast layer (jev/osm/coast.py).
// Numbers only, so a worker can ask what ground they take (render/yard-worker.js); render/harbour.js draws them.
import { seaBodies, waterFinder, waterMask } from "./waters.js";

export const APRON_REACH_M = 150; // a waterfront apron lies within this of a quay or wharf...
export const APRON_STREET_M = 160; // ...and between a street a quay lines and the water, this far apart
export const KERB_M = 5; // it stops this far from a street's asphalt (its sidewalk and verge)
export const APRON_ROW_M = 2; // the apron is laid in east-west rows this deep
export const MIN_APRON_M = 6; // a shorter run of apron is left out
const APRON_SAMPLE_M = 4;

// Quay points with their inland width, deduplicated, and the right-hand normal (toward the water) at each.
export function quayRows(quay) {
  const rows = [];
  const pts = quay?.pts ?? [],
    widths = quay?.widths ?? [];
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i] ?? [];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (rows.length && Math.hypot(x - rows.at(-1).x, y - rows.at(-1).y) < 1e-3) continue;
    rows.push({ x, y, w: Number.isFinite(widths[i]) ? Math.max(0, widths[i]) : 0 });
  }
  let s = 0;
  for (let i = 0; i < rows.length; i++) {
    const a = rows[Math.max(0, i - 1)],
      b = rows[Math.min(rows.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    rows[i].nx = (b.y - a.y) / l; // right of travel: the water
    rows[i].ny = -(b.x - a.x) / l;
    if (i) s += Math.hypot(rows[i].x - rows[i - 1].x, rows[i].y - rows[i - 1].y);
    rows[i].s = s;
  }
  return rows;
}

// Points within `reach` of a set of points or segments, on a grid.
function nearIndex(cell) {
  const grid = new Map();
  const add = (seg) => {
    const [ax, ay, bx, by] = seg;
    for (let gx = Math.floor(Math.min(ax, bx) / cell); gx <= Math.floor(Math.max(ax, bx) / cell); gx++)
      for (let gy = Math.floor(Math.min(ay, by) / cell); gy <= Math.floor(Math.max(ay, by) / cell); gy++) {
        const k = `${gx},${gy}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(seg);
      }
  };
  // distance to the nearest segment within `reach` (Infinity beyond), less its half width
  const distance = (x, y, reach) => {
    let best = Infinity;
    const r = Math.ceil(reach / cell);
    const gx = Math.floor(x / cell),
      gy = Math.floor(y / cell);
    for (let i = gx - r; i <= gx + r; i++)
      for (let j = gy - r; j <= gy + r; j++)
        for (const [ax, ay, bx, by, half, capA, capB] of grid.get(`${i},${j}`) ?? []) {
          const dx = bx - ax,
            dy = by - ay,
            l2 = dx * dx + dy * dy;
          const u = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
          // (nothing past a capped end: where the map cut the street off)
          if ((capA && u < 0) || (capB && u > 1)) continue;
          const t = Math.max(0, Math.min(1, u));
          best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t) - half);
        }
    return best <= reach ? best : Infinity;
  };
  // is any segment within `reach`? (stops at the first)
  const within = (x, y, reach) => {
    const r = Math.ceil(reach / cell);
    const gx = Math.floor(x / cell),
      gy = Math.floor(y / cell);
    for (let i = gx - r; i <= gx + r; i++)
      for (let j = gy - r; j <= gy + r; j++)
        for (const [ax, ay, bx, by, half = 0] of grid.get(`${i},${j}`) ?? []) {
          const dx = bx - ax,
            dy = by - ay,
            l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
          if (Math.hypot(x - ax - dx * t, y - ay - dy * t) - half < reach) return true;
        }
    return false;
  };
  return {
    add,
    distance,
    within,
    get empty() {
      return !grid.size;
    },
  };
}

// The paved waterfront outside the surveyed map: east-west runs of apron, APRON_ROW_M deep, on land
// within APRON_REACH_M of a quay or wharf, between a street a quay lines and the shore (the two
// distances together at most APRON_STREET_M), short of KERB_M from any street's asphalt and off the
// wharves. There the filler city would lay lawn and houses between the
// streets and the harbour; inside the map its parks, buildings and ground say what is by the water.
// Each run is { y0, y1, x0, x1, wet0, wet1 }, `wet` where it ends at the water (a stone edge there).
export function waterfrontRuns(map, { quays = [], piers = [], wet = () => false, onPier = () => false } = {}) {
  const works = nearIndex(50);
  for (const rows of quays)
    for (let i = 0; i + 1 < rows.length; i++) works.add([rows[i].x, rows[i].y, rows[i + 1].x, rows[i + 1].y, 0]);
  for (const ring of piers)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      works.add([a[0], a[1], b[0], b[1], 0]);
    }
  if (works.empty || !map?.extent || !map.edges?.size) return [];
  // the streets the quays line (by edge, or the rest of the same named street), and every street for the kerb
  const lined = new Set(),
    names = new Set();
  for (const rows of quays) {
    const e = map.edges.get(rows.edge);
    if (!e) continue;
    lined.add(e.id);
    if (e.name) names.add(e.name);
  }
  const front = nearIndex(40),
    streets = nearIndex(40);
  const [ex0, ey0, ex1, ey1] = map.extent;
  const cut = (p) => p && !(p[0] > ex0 && p[0] < ex1 && p[1] > ey0 && p[1] < ey1);
  for (const e of map.edges.values()) {
    const half = Math.max(-(e.asphalt?.[0] ?? -3.5), e.asphalt?.[1] ?? 3.5);
    const lines = lined.has(e.id) || (e.name && names.has(e.name));
    const n = e.pts?.length ?? 0;
    for (let i = 0; i + 1 < n; i++) {
      const [ax, ay] = e.pts[i],
        [bx, by] = e.pts[i + 1];
      streets.add([ax, ay, bx, by, half]);
      // a street's ends outside the map are where the map cut it off, not where it ends
      if (lines) front.add([ax, ay, bx, by, half, i === 0 && cut(e.pts[0]), i === n - 2 && cut(e.pts[n - 1])]);
    }
  }
  if (front.empty) return [];
  const shore = nearIndex(50);
  for (const line of map.coast?.shores ?? []) {
    const pts = (line?.pts ?? []).filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
    for (let i = 0; i + 1 < pts.length; i++) shore.add([pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 0]);
  }
  // (cheapest first: most samples are inside the map, in the water or far from the works)
  const ok = (x, y) => {
    if (x > ex0 && x < ex1 && y > ey0 && y < ey1) return false;
    if (wet(x, y) || !works.within(x, y, APRON_REACH_M) || streets.within(x, y, KERB_M)) return false;
    // between a lined street and the water: no farther from both together than APRON_STREET_M
    const street = front.distance(x, y, APRON_STREET_M);
    if (street === Infinity || street + shore.distance(x, y, APRON_STREET_M - street) > APRON_STREET_M) return false;
    if (onPier(x, y)) return false;
    // (the map's own measure of the asphalt, lane offsets and all, has the last word on the kerb)
    return typeof map.roadDistance !== "function" || map.roadDistance(x, y).distance >= KERB_M;
  };
  // the box the works reach, sampled row by row; each run's ends found to a quarter meter
  let bx0 = Infinity,
    by0 = Infinity,
    bx1 = -Infinity,
    by1 = -Infinity;
  for (const rows of quays)
    for (const r of rows) {
      bx0 = Math.min(bx0, r.x);
      by0 = Math.min(by0, r.y);
      bx1 = Math.max(bx1, r.x);
      by1 = Math.max(by1, r.y);
    }
  for (const ring of piers)
    for (const [x, y] of ring) {
      bx0 = Math.min(bx0, x);
      by0 = Math.min(by0, y);
      bx1 = Math.max(bx1, x);
      by1 = Math.max(by1, y);
    }
  bx0 = Math.floor((bx0 - APRON_REACH_M) / APRON_SAMPLE_M) * APRON_SAMPLE_M;
  bx1 += APRON_REACH_M;
  by0 = Math.floor((by0 - APRON_REACH_M) / APRON_ROW_M) * APRON_ROW_M;
  by1 += APRON_REACH_M;
  const edge = (y, inside, outside) => {
    let a = inside,
      b = outside;
    for (let k = 0; k < 4; k++) {
      const m = (a + b) / 2;
      if (ok(m, y)) a = m;
      else b = m;
    }
    return a;
  };
  const runs = [];
  for (let y0 = by0; y0 < by1; y0 += APRON_ROW_M) {
    const y = y0 + APRON_ROW_M / 2;
    let start = null;
    for (let x = bx0; x <= bx1 + APRON_SAMPLE_M; x += APRON_SAMPLE_M) {
      const here = x <= bx1 && ok(x, y);
      if (here && start === null) start = x;
      if (!here && start !== null) {
        const last = x - APRON_SAMPLE_M;
        const x0 = start > bx0 ? edge(y, start, start - APRON_SAMPLE_M) : start,
          x1 = x <= bx1 ? edge(y, last, x) : last;
        if (x1 - x0 >= MIN_APRON_M)
          runs.push({ y0, y1: y0 + APRON_ROW_M, x0, x1, wet0: wet(x0 - 0.5, y), wet1: wet(x1 + 0.5, y) });
        start = null;
      }
    }
  }
  return runs;
}

function insideRing(ring, x, y) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// The quays' rows, the wharves, the water and the waterfront apron, once per map (the plan and the filler
// city's harbourGround both need them).
const shores = new WeakMap();
export function harbourShore(map) {
  if (map && shores.has(map)) return shores.get(map);
  const coast = map?.coast;
  const piers = (coast?.piers ?? []).map((p) => p?.ring).filter((r) => Array.isArray(r) && r.length >= 3);
  const wet = waterMask(seaBodies(map), 3);
  const onPier = (x, y) => piers.some((ring) => insideRing(ring, x, y));
  const quays = [];
  (coast?.quays ?? []).forEach((quay, q) => {
    const rows = quayRows(quay);
    if (rows.length < 2) return;
    rows.id = quay?.id ?? q;
    rows.edge = quay?.edge;
    quays.push(rows);
  });
  const apron = waterfrontRuns(map, { quays, piers, wet, onPier });
  const shore = { quays, piers, wet, onPier, apron };
  if (map) shores.set(map, shore);
  return shore;
}

// Ground clear of the harbour's dressing, for the filler city outside the map (surroundings.js): within
// `pad` meters inland of a quay's edge, on the waterfront apron or on a wharf.
export function harbourGround(map, pad = 10) {
  const { quays, piers, apron } = harbourShore(map);
  const cell = 20,
    grid = new Map();
  const square = (i, j) => i * 65536 + j;
  for (const quay of quays)
    for (const r of quay) {
      const k = square(Math.floor(r.x / cell), Math.floor(r.y / cell));
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(r);
    }
  const rows = new Map();
  for (const run of apron) {
    if (!rows.has(run.y0)) rows.set(run.y0, []);
    rows.get(run.y0).push(run);
  }
  if (!grid.size && !piers.length && !rows.size) return () => false;
  const onPier = waterFinder(piers.map((ring) => ({ outer: ring, holes: [] })));
  return (x, y) => {
    const gx = Math.floor(x / cell),
      gy = Math.floor(y / cell);
    for (let i = gx - 1; grid.size && i <= gx + 1; i++)
      for (let j = gy - 1; j <= gy + 1; j++) {
        const near = grid.get(square(i, j));
        if (near?.some((r) => Math.hypot(x - r.x, y - r.y) < pad + r.w)) return true;
      }
    const row = rows.get(Math.floor(y / APRON_ROW_M) * APRON_ROW_M);
    return !!row?.some((run) => x >= run.x0 && x <= run.x1) || onPier(x, y);
  };
}
