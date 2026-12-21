// The trees' picture atlas (render/tree-shapes.js): sprays of broad, small and feathered leaves, bare winter twigs
// with snow lying on them, a spruce's bough and a pine's tufts. Pale greys that each tree's tint colours (the twigs
// keep their own). Plain pixels, so a worker paints them while the page fetches the map (paint/pictures.js).

import { LEAF_CUTOFF, cutoutLevels } from "./cutout.js";

const CELL = 256;
// [column, row] of each picture, rows counted from the bottom. (The shader tells the top row's apart by place.)
export const TREE_COLUMNS = 3,
  TREE_ROWS = 2;
export const TREE_PICTURES = {
  broad: [0, 0],
  fine: [1, 0],
  feather: [2, 0],
  twigs: [0, 1],
  bough: [1, 1],
  tuft: [2, 1],
};

const hash = (x, y, seed) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function sequence(seed) {
  let n = 0;
  return () => hash(++n, seed, 977);
}

// One picture, drawn back to front.
class Picture {
  constructor() {
    this.width = this.height = CELL;
    this.data = new Uint8ClampedArray(CELL * CELL * 4);
  }

  // (over what is there by how much of it there is: nothing lies under the first edge, and black under it would
  // draw a dark rim round every leaf)
  put(x, y, color, k, a) {
    const { data } = this;
    const i = (y * CELL + x) * 4;
    const under = (data[i + 3] / 255) * (1 - a);
    if (a + under <= 0) return;
    for (let c = 0; c < 3; c++) data[i + c] = (data[i + c] * under + color[c] * k * a) / (a + under);
    data[i + 3] = Math.max(data[i + 3], a * 255);
  }

  // A pointed oval from its stalk at (x, y): lighter along one half, with a midrib. What it covers darkens a
  // little round it, so overlapping leaves read apart.
  leaf(x, y, angle, long, wide, color) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const cx = x + (c * long) / 2,
      cy = y + (s * long) / 2,
      r = Math.ceil(long / 2 + 3);
    for (let py = Math.max(2, Math.floor(cy - r)); py <= Math.min(CELL - 3, cy + r); py++)
      for (let px = Math.max(2, Math.floor(cx - r)); px <= Math.min(CELL - 3, cx + r); px++) {
        const u = ((px - cx) * c + (py - cy) * s) / (long / 2),
          v = ((py - cy) * c - (px - cx) * s) / (wide / 2);
        const edge = 1 - Math.abs(u) ** 2.1 - Math.abs(v) ** 1.5;
        if (edge > 0) {
          const k = 1 + 0.1 * (v > 0 ? 1 : -1) - 0.2 * (1 - smooth(0, 0.22, Math.abs(v)));
          this.put(px, py, color, k, smooth(0, 0.3, edge));
        } else if (edge > -0.5) {
          const i = (py * CELL + px) * 4;
          if (this.data[i + 3] > 0) for (let q = 0; q < 3; q++) this.data[i + q] *= 1 - 0.3 * smooth(-0.5, 0, edge);
        }
      }
  }

  // A tapering stroke.
  stroke(x0, y0, x1, y1, w0, w1, color) {
    const dx = x1 - x0,
      dy = y1 - y0,
      l2 = dx * dx + dy * dy || 1,
      r = Math.max(w0, w1) / 2 + 1;
    for (let y = Math.max(1, Math.floor(Math.min(y0, y1) - r)); y <= Math.min(CELL - 2, Math.max(y0, y1) + r); y++)
      for (let x = Math.max(1, Math.floor(Math.min(x0, x1) - r)); x <= Math.min(CELL - 2, Math.max(x0, x1) + r); x++) {
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / l2));
        const away = Math.hypot(x - x0 - dx * t, y - y0 - dy * t);
        const a = Math.max(0, Math.min(1, (w0 + (w1 - w0) * t) / 2 + 0.5 - away));
        if (a > 0) this.put(x, y, color, 1, a);
      }
  }
}

const leafColor = (v) => [v * 0.96, v, v * 0.84];

// Leaves on twigs that fan out from the middle of the picture, the deepest and darkest first. `one` draws a leaf.
function spray(seed, twigs, perTwig, reach, one) {
  const p = new Picture(),
    next = sequence(seed);
  const leaves = [];
  for (let k = 0; k < twigs; k++) {
    const a = k * 2.39996 + (next() - 0.5) * 0.5;
    const long = reach * (0.55 + 0.45 * next());
    const bend = (next() - 0.5) * 0.9;
    let x = CELL / 2 + Math.cos(a) * 8 * next(),
      y = CELL / 2 + Math.sin(a) * 8 * next();
    for (let j = 0; j < perTwig; j++) {
      const t = (j + 1) / perTwig,
        turn = a + bend * t;
      const nx = x + (Math.cos(turn) * long) / perTwig,
        ny = y + (Math.sin(turn) * long) / perTwig;
      p.stroke(x, y, nx, ny, 2.6 - 1.4 * t, 2.4 - 1.4 * t, [92, 78, 62]);
      x = nx;
      y = ny;
      const side = j & 1 ? 1 : -1;
      leaves.push({ x, y, a: turn + side * (0.75 + 0.45 * next()), t, r: next(), order: next() + 0.5 * t });
    }
    leaves.push({ x, y, a: a + bend, t: 1, r: next(), order: 1.2 });
  }
  leaves.sort((a, b) => a.order - b.order);
  leaves.forEach((leaf, i) => {
    one(p, leaf, 138 + 74 * (i / leaves.length) + 34 * leaf.r);
  });
  return p;
}

// Lobed leaves the size of a hand (maples, planes).
const broad = () =>
  spray(31, 18, 6, 102, (p, { x, y, a, r }, v) => {
    const long = 25 + 9 * r;
    const color = leafColor(v);
    for (const side of [-1, 1]) p.leaf(x, y, a + side * 0.95, long * 0.72, long * 0.36, color);
    p.leaf(x, y, a, long, long * 0.46, color);
  });

// Small pointed leaves in two rows along each twig (elm, birch, cherry).
const fine = () =>
  spray(37, 26, 10, 112, (p, { x, y, a, r }, v) => p.leaf(x, y, a, 17 + 6 * r, 8 + 2.5 * r, leafColor(v)));

// Leaves of seven narrow leaflets along a stalk (ash).
const feather = () =>
  spray(47, 15, 4, 84, (p, { x, y, a, r }, v) => {
    const long = 40 + 12 * r,
      color = leafColor(v);
    const c = Math.cos(a),
      s = Math.sin(a);
    p.stroke(x, y, x + c * long * 0.8, y + s * long * 0.8, 1.6, 1.2, leafColor(v * 0.7));
    for (const t of [0.25, 0.5, 0.75])
      for (const side of [-1, 1])
        p.leaf(
          x + c * long * t,
          y + s * long * t,
          a + side * 0.95,
          19 + 3 * r,
          8.5,
          leafColor(v * (side > 0 ? 1.05 : 0.95)),
        );
    p.leaf(x + c * long * 0.75, y + s * long * 0.75, a, 20, 9, color);
  });

// A bare spray growing up from the middle of the foot, snow along whatever does not stand upright.
function twigs() {
  const p = new Picture(),
    next = sequence(41);
  const snow = [];
  const grow = (x, y, angle, long, wide, depth) => {
    const steps = Math.max(2, Math.round(long / 13));
    let a = angle;
    for (let k = 0; k < steps; k++) {
      const t = (k + 1) / steps;
      a += (next() - 0.5) * 0.34 + (Math.PI / 2 - a) * 0.05;
      const nx = x + (Math.cos(a) * long) / steps,
        ny = y + (Math.sin(a) * long) / steps;
      // (a rounded head, so the fans of a crown do not show their corners)
      if (Math.hypot((nx - CELL / 2) / (CELL * 0.47), Math.max(0, ny - CELL * 0.52) / (CELL * 0.46)) > 1) return;
      const w = wide * (1 - 0.6 * t),
        tone = 0.85 + 0.3 * next();
      p.stroke(x, y, nx, ny, wide * (1 - 0.6 * (t - 1 / steps)), w, [88 * tone, 74 * tone, 65 * tone]);
      const level = Math.abs(Math.cos(a));
      if (level > 0.45 && next() < 0.42) snow.push([x, y, nx, ny, w, level]);
      // (some leave a gap for the sky)
      if (depth > 0 && (depth === 3 ? k > 0 : next() < 0.78)) {
        const side = (k & 1 ? 1 : -1) * (next() < 0.88 ? 1 : -1);
        grow(nx, ny, a + side * (0.5 + 0.4 * next()), long * (0.66 - 0.24 * t), Math.max(1.5, w * 0.7), depth - 1);
      }
      x = nx;
      y = ny;
    }
  };
  grow(CELL / 2, 2, Math.PI / 2, 218, 6, 3);
  grow(CELL / 2, 4, Math.PI / 2 + 0.62, 168, 4.6, 2);
  grow(CELL / 2, 4, Math.PI / 2 - 0.62, 168, 4.6, 2);
  for (const [x0, y0, x1, y1, w, level] of snow) {
    const lift = w * 0.5 + 0.3;
    p.stroke(x0, y0 + lift, x1, y1 + lift, w * 0.4 + 0.8 * level, w * 0.35 + 0.6 * level, [222, 229, 238]);
  }
  return p;
}

// A shoot clothed in needles, darkest at the back.
function shoot(p, next, x, y, angle, long, needle, [dark, light], bend = 0) {
  const n = Math.ceil(long / 2.6);
  for (const pass of [0, 1]) {
    let sx = x,
      sy = y;
    for (let k = 0; k < n; k++) {
      const t = k / n,
        a = angle + bend * t;
      for (const side of [-1, 1]) {
        const turn = a + side * (0.5 + 0.55 * next());
        const reach = needle * (pass ? 0.82 : 1.05) * (0.75 + 0.5 * next()) * (1 - 0.35 * t);
        const v = pass ? light * (0.72 + 0.28 * t) + 40 * next() : dark + 26 * next();
        p.stroke(sx, sy, sx + Math.cos(turn) * reach, sy + Math.sin(turn) * reach, 1.9, 1.1, [v * 0.9, v, v * 0.86]);
      }
      sx += Math.cos(a) * (long / n);
      sy += Math.sin(a) * (long / n);
    }
  }
}

// A spruce's bough from its root (the foot) to its tip: side shoots along a stem, with gaps between them, that
// fork once and hang a little back.
function bough() {
  const p = new Picture(),
    next = sequence(43);
  const stem = [104, 84, 66];
  p.stroke(CELL / 2, 1, CELL / 2, CELL - 30, 4.5, 1.5, stem);
  const pairs = 12;
  for (let k = 0; k < pairs; k++) {
    const t = 0.03 + 0.86 * (k / (pairs - 1));
    // (widest a third of the way out, drawn in to a point)
    const wide = 118 * Math.min(1, 0.66 + t) * (1 - t) ** 0.7 + 14;
    for (const side of [-1, 1]) {
      const long = wide * (0.8 + 0.34 * next()),
        a = Math.PI / 2 - side * (1.12 - 0.5 * t + 0.16 * (next() - 0.5));
      const y = 6 + (t + 0.02 * side) * (CELL - 26);
      if (long > 52)
        for (const [from, turn] of [
          [0.34, -0.62],
          [0.52, 0.6],
        ])
          shoot(
            p,
            next,
            CELL / 2 + Math.cos(a) * long * from,
            y + Math.sin(a) * long * from,
            a + side * turn,
            long * 0.4 * (0.8 + 0.4 * next()),
            6.5,
            [104, 176],
          );
      shoot(p, next, CELL / 2, y, a, long, 7.5, [108, 192], side * 0.3);
    }
  }
  shoot(p, next, CELL / 2, CELL - 48, Math.PI / 2, 40, 7.5, [112, 204]);
  return p;
}

// Pine: tufts of long needles at the ends of a few bare twigs.
function tuft() {
  const p = new Picture(),
    next = sequence(53);
  const tufts = [];
  const count = 30;
  for (let k = 0; k < count; k++) {
    const a = k * 2.39996,
      d = 104 * Math.sqrt((k + 0.4) / count);
    const x = CELL / 2 + Math.cos(a) * d,
      y = CELL / 2 + Math.sin(a) * d;
    p.stroke(CELL / 2, CELL / 2, x, y, 3, 1.6, [98, 80, 62]);
    tufts.push([x, y, a, k / count]);
  }
  for (const [x, y, a, order] of tufts)
    for (let j = 0; j < 46; j++) {
      const turn = a + (next() - 0.5) * 4.4,
        long = 13 + 10 * next();
      const v = 116 + 66 * (j / 46) + 40 * next() + 20 * order;
      p.stroke(x, y, x + Math.cos(turn) * long, y + Math.sin(turn) * long, 2.1, 1.3, [v * 0.92, v, v * 0.8]);
    }
  return p;
}

// The atlas's mip chain, from the full size down. Each picture keeps its own coverage (cutout.js): together, the
// fine twigs would fade with distance while the leaves closed up.
export function treeAtlasLevels() {
  const pictures = { broad: broad(), fine: fine(), feather: feather(), twigs: twigs(), bough: bough(), tuft: tuft() };
  const levels = [];
  for (const [name, picture] of Object.entries(pictures)) {
    const [col, row] = TREE_PICTURES[name];
    cutoutLevels(picture, LEAF_CUTOFF).forEach((cell, k) => {
      const size = cell.width,
        width = size * TREE_COLUMNS,
        height = size * TREE_ROWS;
      levels[k] ??= { data: new Uint8Array(width * height * 4), width, height };
      for (let y = 0; y < size; y++)
        levels[k].data.set(
          cell.data.subarray(y * size * 4, (y + 1) * size * 4),
          ((row * size + y) * width + col * size) * 4,
        );
    });
  }
  const { data } = levels.at(-1),
    cells = data.length / 4;
  const mean = new Uint8Array(4);
  for (let c = 0; c < 4; c++) {
    let sum = 0;
    for (let i = 0; i < cells; i++) sum += data[i * 4 + c];
    mean[c] = sum / cells;
  }
  levels.push({ data: mean, width: 1, height: 1 });
  return levels;
}
