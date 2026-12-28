// The lawn field's bake (render/lawn.js has the field and its shader): the curbs, walks, walls and lots of a
// map, given as plain shapes in typed arrays, drawn into a grid of signed distances. It imports nothing, so a
// worker can run it (render/lawn-worker.js): the page works out the shapes and the bake needs no map, no
// Three.js and no document. It is render-only and draws no random numbers.
//
// A plan (lawnPlanSteps in render/lawn.js makes one) holds the grid (lawnGrid) and, in map metres:
//   capsules  Float64Array, 6 a capsule: channel, ax, ay, bx, by, half (radius round the segment a-b)
//   boxes     Float64Array, 7 a box: channel, cx, cy, ux, uy, hl, hw (centre, unit axis, half length, half width)
//   rings     Float64Array, 4 a ring of the curb channel: x, y, inner, outer (inner 0: a disc)
//   polys     Float64Array of x, y; polyEnds (Uint32Array) where each polygon's points end; polyChannel
//             (Uint8Array) its channel
//   lots      Float64Array, 3 a building: cx, cy, value (its lot, 0 to 1)
//   parcels   Float64Array, 9 a surveyed lot: x, y of each of four corners, value
// Channels: CHANNEL.curb, .walk and .wall. Each texel keeps the nearest of its channel's shapes, so the order of the
// shapes changes nothing but which of two equally near buildings owns a lot (the first).

export const LAWN_CELL_M = 2;
export const LAWN_MAX_TEXELS = 700;
export const FIELD_NEAR = -2;
export const FIELD_FAR = 8;
export const LOT_REACH_M = 32; // how far a building's lot reaches where no parcel is mapped
export const CHANNEL = { curb: 0, walk: 1, wall: 2 };
const FIELD_SPAN = FIELD_FAR - FIELD_NEAR;
// Texels (times polygon sides) worked out between yields: about a millisecond and a half in Node, so a
// page that bakes on its own thread can run it in 4 ms slices. A single large polygon is one step.
const STEP_WORK = 1e5;

// The texels of a field over `bounds` ([x0, y0, x1, y1] in map metres), at most LAWN_MAX_TEXELS squared,
// with one neutral texel beyond every side: the shader clamps to the edge, so the ground past the field
// takes those.
export function lawnGrid(bounds) {
  const [x0, y0, x1, y1] = bounds;
  const w = x1 - x0,
    h = y1 - y0;
  const cell = Math.max(LAWN_CELL_M, Math.sqrt(w * h) / LAWN_MAX_TEXELS, Math.max(w, h) / (2 * LAWN_MAX_TEXELS));
  return {
    cell,
    width: Math.max(3, Math.ceil((x1 - x0) / cell) + 2),
    height: Math.max(3, Math.ceil((y1 - y0) / cell) + 2),
    x0: x0 - cell,
    y0: y0 - cell,
  };
}

// 32-bit hash of an integer to [0, 1).
export function lotHash(i) {
  let h = Math.imul(i + 0x9e37, 0x85ebca6b) ^ 0x27d4eb2f;
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

// The interior texels within `reach` metres of a box, and their centres.
function span(g, minX, minY, maxX, maxY, reach) {
  const i0 = Math.max(1, Math.floor((minX - reach - g.x0) / g.cell - 0.5)),
    i1 = Math.min(g.width - 2, Math.ceil((maxX + reach - g.x0) / g.cell - 0.5)),
    j0 = Math.max(1, Math.floor((minY - reach - g.y0) / g.cell - 0.5)),
    j1 = Math.min(g.height - 2, Math.ceil((maxY + reach - g.y0) / g.cell - 0.5));
  return { i0, i1, j0, j1 };
}
const texelsOf = ({ i0, i1, j0, j1 }) => Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);

// A capsule's signed distance (radius `half` round segment a-b) into channel `f`, keeping the nearest.
// Each of these returns the work it took.
function capsule(g, f, ax, ay, bx, by, half) {
  if (![ax, ay, bx, by, half].every(Number.isFinite)) return 0;
  const at = span(g, Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), half + FIELD_FAR);
  const { i0, i1, j0, j1 } = at;
  const dx = bx - ax,
    dy = by - ay,
    l2 = dx * dx + dy * dy || 1e-9;
  for (let j = j0; j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell - ay;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const x = g.x0 + (i + 0.5) * g.cell - ax;
      const t = Math.max(0, Math.min(1, (x * dx + y * dy) / l2));
      const ex = x - t * dx,
        ey = y - t * dy;
      const d = Math.sqrt(ex * ex + ey * ey) - half;
      if (d < f[k]) f[k] = d;
    }
  }
  return texelsOf(at);
}

// An oriented box (centre, unit axis u, half length hl along u, half width hw) into channel `f`.
function box(g, f, cx, cy, ux, uy, hl, hw) {
  if (![cx, cy, ux, uy, hl, hw].every(Number.isFinite)) return 0;
  const ex = Math.abs(ux) * hl + Math.abs(uy) * hw,
    ey = Math.abs(uy) * hl + Math.abs(ux) * hw;
  const at = span(g, cx - ex, cy - ey, cx + ex, cy + ey, FIELD_FAR);
  const { i0, i1, j0, j1 } = at;
  for (let j = j0; j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell - cy;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const x = g.x0 + (i + 0.5) * g.cell - cx;
      const qx = Math.abs(x * ux + y * uy) - hl,
        qy = Math.abs(-x * uy + y * ux) - hw;
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
      if (d < f[k]) f[k] = d;
    }
  }
  return texelsOf(at);
}

// A disc's or a ring's signed distance: the carriageway of a roundabout, between its island and its outer edge.
function ring(g, f, x, y, inner, outer) {
  if (![x, y, inner, outer].every(Number.isFinite) || !(outer > 0)) return 0;
  const at = span(g, x - outer, y - outer, x + outer, y + outer, FIELD_FAR);
  const { i0, i1, j0, j1 } = at;
  for (let j = j0; j <= j1; j++) {
    const dy = g.y0 + (j + 0.5) * g.cell - y;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const r = Math.hypot(g.x0 + (i + 0.5) * g.cell - x, dy);
      const d = inner > 0 ? Math.max(r - outer, inner - r) : r - outer;
      if (d < f[k]) f[k] = d;
    }
  }
  return texelsOf(at);
}

// A closed polygon's signed distance (negative inside), its points `xy[2 * from]` up to `xy[2 * to]`.
function polygon(g, f, xy, from, to) {
  const n = to - from;
  if (n < 3) return 0;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let p = from; p < to; p++) {
    const x = xy[2 * p],
      y = xy[2 * p + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const at = span(g, minX, minY, maxX, maxY, FIELD_FAR);
  const { i0, i1, j0, j1 } = at;
  for (let j = j0; j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const x = g.x0 + (i + 0.5) * g.cell;
      let best = Infinity,
        inside = false;
      for (let a = from, b = to - 1; a < to; b = a++) {
        const ax = xy[2 * a],
          ay = xy[2 * a + 1],
          bx = xy[2 * b],
          by = xy[2 * b + 1];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
        const dx = bx - ax,
          dy = by - ay,
          t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-9)));
        const ex = x - ax - t * dx,
          ey = y - ay - t * dy;
        best = Math.min(best, ex * ex + ey * ey);
      }
      const d = inside ? -Math.sqrt(best) : Math.sqrt(best);
      if (d < f[k]) f[k] = d;
    }
  }
  return texelsOf(at) * n;
}

// Each building's ground out to LOT_REACH_M: the texel goes to the nearest building's centre, so a lot
// runs out to halfway between neighbours (the bilinear filter softens the line between them to a texel).
function lot(g, nearest, lots, cx, cy, value) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return 0;
  const at = span(g, cx, cy, cx, cy, LOT_REACH_M);
  const { i0, i1, j0, j1 } = at;
  for (let j = j0; j <= j1; j++) {
    const dy = g.y0 + (j + 0.5) * g.cell - cy;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const dx = g.x0 + (i + 0.5) * g.cell - cx,
        d2 = dx * dx + dy * dy;
      if (d2 < nearest[k]) {
        nearest[k] = d2;
        lots[k] = value;
      }
    }
  }
  return texelsOf(at);
}

// A surveyed lot replaces the nearest-building estimate. Fill between crossings of each row's
// centre line, left inclusive and right exclusive so neighbours agree on their shared edge.
function parcel(g, nearest, lots, xy, p) {
  const a = xy[p + 1],
    b = xy[p + 3],
    c = xy[p + 5],
    d = xy[p + 7];
  const j0 = Math.max(1, Math.ceil((Math.min(a, b, c, d) - g.y0) / g.cell - 0.5)),
    j1 = Math.min(g.height - 1, Math.ceil((Math.max(a, b, c, d) - g.y0) / g.cell - 0.5));
  const cuts = [];
  let work = 0;
  for (let j = j0; j < j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell;
    cuts.length = 0;
    for (let i = p, k = p + 6; i < p + 8; k = i, i += 2) {
      const yi = xy[i + 1],
        yk = xy[k + 1];
      if (yi > y !== yk > y) {
        const x = xy[i] + ((xy[k] - xy[i]) * (y - yi)) / (yk - yi);
        cuts.push(Math.ceil((x - g.x0) / g.cell - 0.5));
      }
    }
    if (cuts.length > 2) cuts.sort((x, y) => x - y); // concave lot
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const left = Math.max(1, Math.min(cuts[i], cuts[i + 1])),
        right = Math.min(g.width - 1, Math.max(cuts[i], cuts[i + 1]));
      if (left >= right) continue;
      // A negative distance marks a surveyed texel. Where two surveys overlap slightly,
      // keep the higher hash so the order of the parcels makes no difference.
      for (let k = j * g.width + left; k < j * g.width + right; k++) {
        if (nearest[k] >= 0 || lots[k] < xy[p + 8]) lots[k] = xy[p + 8];
        nearest[k] = -1;
      }
      work += right - left;
    }
  }
  return work;
}

// The field of a plan, a few thousand texels at a time (a generator for slices.js): { cell, width,
// height, x0, y0, data } with four bytes a texel (render/lawn.js says what each holds).
export function* lawnRasterSteps(plan) {
  const g = plan.grid;
  const texels = g.width * g.height;
  const channels = [0, 1, 2].map(() => new Float32Array(texels).fill(FIELD_FAR));
  const lots = new Float32Array(texels).fill(0.5),
    nearest = new Float32Array(texels).fill(LOT_REACH_M * LOT_REACH_M);
  let work = 0;
  const done = (w) => {
    work += w;
    if (work < STEP_WORK) return false;
    work = 0;
    return true;
  };
  const { capsules, boxes, rings, polys, polyEnds, polyChannel } = plan;
  // (a channel is a number in the plan's typed arrays; `| 0` keeps it one, since the plan reaches the worker as
  // message data and a key such as "__proto__" must never pick the array a shape writes to)
  for (let c = 0; c < capsules.length; c += 6) {
    const f = channels[capsules[c] | 0];
    if (done(capsule(g, f, capsules[c + 1], capsules[c + 2], capsules[c + 3], capsules[c + 4], capsules[c + 5]))) yield;
  }
  for (let c = 0; c < boxes.length; c += 7) {
    const f = channels[boxes[c] | 0];
    if (done(box(g, f, boxes[c + 1], boxes[c + 2], boxes[c + 3], boxes[c + 4], boxes[c + 5], boxes[c + 6]))) yield;
  }
  for (let c = 0; c < rings.length; c += 4)
    if (done(ring(g, channels[CHANNEL.curb], rings[c], rings[c + 1], rings[c + 2], rings[c + 3]))) yield;
  for (let p = 0, from = 0; p < polyEnds.length; from = polyEnds[p++])
    if (done(polygon(g, channels[polyChannel[p] | 0], polys, from, polyEnds[p]))) yield;
  const owners = plan.lots;
  for (let c = 0; c < owners.length; c += 3)
    if (done(lot(g, nearest, lots, owners[c], owners[c + 1], owners[c + 2]))) yield;
  const parcels = plan.parcels ?? [];
  for (let p = 0; p < parcels.length; p += 9) if (done(parcel(g, nearest, lots, parcels, p))) yield;
  const data = new Uint8Array(texels * 4);
  const byte = (d) => Math.round((Math.max(FIELD_NEAR, Math.min(FIELD_FAR, d)) - FIELD_NEAR) * (255 / FIELD_SPAN));
  const [curb, walk, wall] = channels;
  for (let j = 0, k = 0, o = 0; j < g.height; j++) {
    for (let i = 0; i < g.width; i++, k++, o += 4) {
      data[o] = byte(curb[k]);
      data[o + 1] = byte(walk[k]);
      data[o + 2] = byte(wall[k]);
      data[o + 3] = Math.round(lots[k] * 255);
    }
    if (done(g.width)) yield;
  }
  return { ...g, data };
}

// The whole field at once.
export function bakeLawnField(plan) {
  const steps = lawnRasterSteps(plan);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
