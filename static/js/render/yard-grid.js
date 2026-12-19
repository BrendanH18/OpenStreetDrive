// What stands where beside the streets, as flags on a fine ground grid. The yard planner (yard-plan.js)
// paints the map into it once, then asks it about every fence panel, plant and parking stall, which is far
// cheaper than testing each against the map's polygons. Render-only.
export const PAVED = 1; // a street out to the back of its sidewalk, a junction, a roundabout
export const BUILT = 2; // a building drawn on the map
export const KEEP = 4; // a porch, step, hedge, driveway, shop door, market, tree or post
export const STOP = 8; // a park, a rail line or water: not a yard
export const USED = 16; // a yard laid out already
export const SIM = 32; // a building the simulation sees, which hides what is behind it
export const WALK = 64; // a garden walk or the paving before a shop
export const BLOCKED = PAVED | BUILT | KEEP | STOP | USED | WALK;

const SIZE = 128; // cells a side of a tile
const tileKey = (tx, ty) => (tx + 4096) * 8192 + ty + 4096;

export class GroundGrid {
  constructor(cell = 0.5) {
    this.cell = cell;
    this.tiles = new Map();
    this.key = NaN;
    this.tile = null;
  }

  // The tile of cell (i, j), kept between calls: neighbouring cells nearly always share one.
  open(i, j, create) {
    const key = tileKey(i >> 7, j >> 7);
    if (key !== this.key || (create && !this.tile)) {
      this.key = key;
      this.tile = this.tiles.get(key) ?? null;
      if (!this.tile && create) this.tiles.set(key, (this.tile = new Uint8Array(SIZE * SIZE)));
    }
    return this.tile;
  }

  at(x, y) {
    const i = Math.floor(x / this.cell),
      j = Math.floor(y / this.cell);
    const tile = this.open(i, j, false);
    return tile ? tile[((j & 127) << 7) | (i & 127)] : 0;
  }

  set(i, j, flag) {
    this.open(i, j, true)[((j & 127) << 7) | (i & 127)] |= flag;
  }

  mark(x, y, flag) {
    this.set(Math.floor(x / this.cell), Math.floor(y / this.cell), flag);
  }

  // Every cell whose centre is inside the polygon, and with a margin those that close to its outline.
  polygon(pts, flag, margin = 0) {
    const { cell } = this;
    let low = Infinity,
      high = -Infinity;
    for (const [, y] of pts) {
      if (y < low) low = y;
      if (y > high) high = y;
    }
    if (!Number.isFinite(low + high)) return;
    const xs = [];
    for (let j = Math.ceil(low / cell - 0.5); (j + 0.5) * cell <= high; j++) {
      const y = (j + 0.5) * cell;
      xs.length = 0;
      for (let k = 0, p = pts.length - 1; k < pts.length; p = k++) {
        const a = pts[p],
          b = pts[k];
        if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const end = Math.floor(xs[k + 1] / cell - 0.5);
        for (let i = Math.ceil(xs[k] / cell - 0.5); i <= end; i++) this.set(i, j, flag);
      }
    }
    if (margin > 0)
      for (let k = 0, p = pts.length - 1; k < pts.length; p = k++)
        this.stroke(pts[p][0], pts[p][1], pts[k][0], pts[k][1], margin, flag);
  }

  // Every cell whose centre is within `r` of the segment.
  stroke(ax, ay, bx, by, r, flag) {
    const { cell } = this;
    const dx = bx - ax,
      dy = by - ay,
      l2 = dx * dx + dy * dy;
    const i1 = Math.floor((Math.max(ax, bx) + r) / cell),
      j1 = Math.floor((Math.max(ay, by) + r) / cell);
    if (!Number.isFinite(i1 + j1 + l2)) return;
    for (let j = Math.floor((Math.min(ay, by) - r) / cell); j <= j1; j++)
      for (let i = Math.floor((Math.min(ax, bx) - r) / cell); i <= i1; i++) {
        const x = (i + 0.5) * cell - ax,
          y = (j + 0.5) * cell - ay;
        const t = l2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / l2)) : 0;
        if ((x - t * dx) ** 2 + (y - t * dy) ** 2 <= r * r) this.set(i, j, flag);
      }
  }

  disc(x, y, r, flag) {
    this.stroke(x, y, x, y, r, flag);
  }

  // Whether any sampled cell of an oriented box has one of `flags`. Samples lie at most a cell apart and
  // include the corners.
  hits(cx, cy, ux, uy, hl, hw, flags) {
    return (this.under(cx, cy, ux, uy, hl, hw, flags) & flags) !== 0;
  }

  // The flags of those cells together, or as many as it takes to find one of `enough`.
  under(cx, cy, ux, uy, hl, hw, enough = 0) {
    let found = 0;
    const n = Math.max(1, Math.ceil((2 * hl) / this.cell)),
      m = Math.max(1, Math.ceil((2 * hw) / this.cell));
    for (let a = 0; a <= n; a++) {
      const l = -hl + (2 * hl * a) / n;
      for (let b = 0; b <= m; b++) {
        const w = -hw + (2 * hw * b) / m;
        found |= this.at(cx + ux * l - uy * w, cy + uy * l + ux * w);
        if (found & enough) return found;
      }
    }
    return found;
  }
}

// Outlines by the squares they touch, for the few questions the grid's cells are too coarse to settle.
export class Nearby {
  constructor(size = 8) {
    this.size = size;
    this.squares = new Map();
  }

  add(item, pts, margin = 0) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pts) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    if (!Number.isFinite(x0 + y0 + x1 + y1)) return;
    const at = (n) => Math.floor(n / this.size);
    for (let i = at(x0 - margin); i <= at(x1 + margin); i++)
      for (let j = at(y0 - margin); j <= at(y1 + margin); j++) {
        const key = tileKey(i, j);
        if (!this.squares.has(key)) this.squares.set(key, []);
        this.squares.get(key).push(item);
      }
  }

  at(x, y) {
    return this.squares.get(tileKey(Math.floor(x / this.size), Math.floor(y / this.size))) ?? NOTHING;
  }
}
const NOTHING = Object.freeze([]);
