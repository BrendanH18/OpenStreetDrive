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
export const SEEN = 128; // ground a driver looks across, where only low pieces stand
export const BLOCKED = PAVED | BUILT | KEEP | STOP | USED | WALK;

const SIZE = 128; // cells a side of a tile
const tileKey = (tx, ty) => (tx + 4096) * 8192 + ty + 4096;
const crossings = []; // (of the row being filled)

export class GroundGrid {
  constructor(cell = 0.5, Tile = Uint8Array) {
    this.cell = cell;
    this.Tile = Tile;
    this.tiles = new Map();
    // the tile asked for last: neighbouring cells nearly always share one
    this.tx = this.ty = 1 << 20;
    this.tile = null;
  }

  // Makes (tx, ty) the last tile, or null where nothing is marked.
  open(tx, ty) {
    this.tx = tx;
    this.ty = ty;
    this.tile = this.tiles.get(tileKey(tx, ty)) ?? null;
    return this.tile;
  }

  at(x, y) {
    return this.get(Math.floor(x / this.cell), Math.floor(y / this.cell));
  }

  get(i, j) {
    const tile = i >> 7 === this.tx && j >> 7 === this.ty ? this.tile : this.open(i >> 7, j >> 7);
    return tile === null ? 0 : tile[((j & 127) << 7) | (i & 127)];
  }

  mark(x, y, flag) {
    const i = Math.floor(x / this.cell);
    this.span(Math.floor(y / this.cell), i, i, flag);
  }

  // Cells `from` to `to` of row j.
  span(j, from, to, flag) {
    const ty = j >> 7,
      row = (j & 127) << 7;
    while (from <= to) {
      const tx = from >> 7,
        end = Math.min(to, from | 127);
      let tile = tx === this.tx && ty === this.ty ? this.tile : this.open(tx, ty);
      if (tile === null) this.tiles.set(tileKey(tx, ty), (tile = this.tile = new this.Tile(SIZE * SIZE)));
      this.fill(tile, row | (from & 127), row | (end & 127), flag);
      from = end + 1;
    }
  }

  fill(tile, from, to, flag) {
    for (let at = from; at <= to; at++) tile[at] |= flag;
  }

  // Every cell whose centre is inside the polygon, and with a margin those that close to its outline.
  polygon(pts, flag, margin = 0) {
    const { cell } = this;
    const n = pts.length;
    let low = Infinity,
      high = -Infinity;
    for (let k = 0; k < n; k++) {
      const y = pts[k][1];
      if (y < low) low = y;
      if (y > high) high = y;
    }
    if (!Number.isFinite(low + high)) return;
    for (let j = Math.ceil(low / cell - 0.5); (j + 0.5) * cell <= high; j++) {
      const y = (j + 0.5) * cell;
      let count = 0;
      for (let k = 0, p = n - 1; k < n; p = k++) {
        const a = pts[p],
          b = pts[k];
        if (a[1] > y === b[1] > y) continue;
        const x = a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
        // (kept in order as they come: there are nearly always two)
        let at = count++;
        for (; at > 0 && crossings[at - 1] > x; at--) crossings[at] = crossings[at - 1];
        crossings[at] = x;
      }
      for (let k = 0; k + 1 < count; k += 2)
        this.span(j, Math.ceil(crossings[k] / cell - 0.5), Math.floor(crossings[k + 1] / cell - 0.5), flag);
    }
    if (margin > 0)
      for (let k = 0, p = n - 1; k < n; p = k++) this.stroke(pts[p][0], pts[p][1], pts[k][0], pts[k][1], margin, flag);
  }

  // Every cell whose centre is within `r` of the segment.
  stroke(ax, ay, bx, by, r, flag) {
    const { cell } = this;
    const dx = bx - ax,
      dy = by - ay,
      l2 = dx * dx + dy * dy;
    const i0 = Math.floor((Math.min(ax, bx) - r) / cell),
      i1 = Math.floor((Math.max(ax, bx) + r) / cell),
      j1 = Math.floor((Math.max(ay, by) + r) / cell);
    if (!Number.isFinite(i0 + i1 + j1 + l2)) return;
    for (let j = Math.floor((Math.min(ay, by) - r) / cell); j <= j1; j++) {
      const y = (j + 0.5) * cell - ay;
      // (in each row they lie side by side)
      let from = i1 + 1,
        to = i1;
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * cell - ax;
        const t = l2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / l2)) : 0;
        const ox = x - t * dx,
          oy = y - t * dy;
        if (ox * ox + oy * oy <= r * r) {
          if (from > i1) from = i;
        } else if (from <= i1) {
          to = i - 1;
          break;
        }
      }
      this.span(j, from, to, flag);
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

// Numbers instead of flags, the last one written to a cell: so a wall can be traced back to its building.
export class OwnerGrid extends GroundGrid {
  constructor(cell) {
    super(cell, Uint16Array);
  }

  fill(tile, from, to, value) {
    tile.fill(value, from, to + 1);
  }
}

// Outlines by the squares they touch, for the few questions the grid's cells are too coarse to settle.
export class Nearby {
  constructor(size = 8) {
    this.size = size;
    this.squares = new Map();
  }

  add(item, pts, margin = 0) {
    const { size, squares } = this;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (let k = 0; k < pts.length; k++) {
      const x = pts[k][0],
        y = pts[k][1];
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    if (!Number.isFinite(x0 + y0 + x1 + y1)) return;
    const i1 = Math.floor((x1 + margin) / size),
      j0 = Math.floor((y0 - margin) / size),
      j1 = Math.floor((y1 + margin) / size);
    for (let i = Math.floor((x0 - margin) / size); i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const key = tileKey(i, j);
        const list = squares.get(key);
        if (list) list.push(item);
        else squares.set(key, [item]);
      }
  }

  at(x, y) {
    return this.squares.get(tileKey(Math.floor(x / this.size), Math.floor(y / this.size))) ?? NOTHING;
  }
}
const NOTHING = Object.freeze([]);
