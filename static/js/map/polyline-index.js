// A polyline made ready for many projections: the answers projectPoint (map/mapdata.js) gives, to the last
// bit, without measuring every segment. Traffic asks where everything around each driver lies along its
// path, 60 times a second, and most of a path is nowhere near any of it. The segments are taken a block at
// a time, and a block whose box is further away than the nearest segment so far is passed over.
//
// An index copies the points, so it is only for a line whose owner replaces its points rather than editing
// them: a traffic driver's path (sim/npc.js NpcPath) and a route (map/route.js).

const BLOCK = 8; // segments
// The boxes are this much larger all round than what they hold, so that a nearest point rounded to just
// outside its segment is still inside its block's box.
const BOX_SLACK_M = 1e-6;

// A point whose squared distance is over the nearest so far's times this is further away, whatever the
// rounding of the squares and of Math.hypot (a few parts in 2^52): only the others need Math.hypot, whose
// value decides. (The term added covers distances so small that their squares vanish.)
export const SURELY_FURTHER = 1 + 1e-9;
export const SQUARE_FLOOR = 1e-300;

export class PolylineIndex {
  constructor(pts, cum) {
    const count = pts.length,
      segments = Math.max(0, count - 1);
    this.pts = pts;
    this.cum = cum;
    this.segments = segments;
    this.x = new Float64Array(count);
    this.y = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      this.x[i] = pts[i][0];
      this.y[i] = pts[i][1];
    }
    // each block's box: its least x and y, then its greatest
    this.boxes = new Float64Array(4 * Math.ceil(segments / BLOCK));
    for (let b = 0; b * BLOCK < segments; b++) {
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      const end = Math.min(segments, (b + 1) * BLOCK);
      for (let i = b * BLOCK; i <= end; i++) {
        minX = Math.min(minX, this.x[i]);
        minY = Math.min(minY, this.y[i]);
        maxX = Math.max(maxX, this.x[i]);
        maxY = Math.max(maxY, this.y[i]);
      }
      this.boxes[4 * b] = minX - BOX_SLACK_M;
      this.boxes[4 * b + 1] = minY - BOX_SLACK_M;
      this.boxes[4 * b + 2] = maxX + BOX_SLACK_M;
      this.boxes[4 * b + 3] = maxY + BOX_SLACK_M;
    }
    // the direction of each segment, as headingAt gives it
    this.headings = new Float64Array(segments);
    for (let i = 0; i < segments; i++)
      this.headings[i] = Math.atan2(this.y[i + 1] - this.y[i], this.x[i + 1] - this.x[i]);

    // What `find` found last: the segment (-1: none), how far along it from 0 to 1, how far away it is, and
    // where that is along the line and to its right.
    this.at = -1;
    this.along = 0;
    this.distance = 0;
    this.s = 0;
    this.lateral = 0;
    // For the line's owner: the segment it was on last, and what it has worked out along the line.
    this.own = 0;
    this.beside = null;
  }

  // Find the segment nearest to (px, py) among those from `from` up to `to`, the first of any as near.
  // `seed`, a segment there that is probably near, only saves time.
  find(px, py, from = 0, to = this.segments, seed = -1) {
    this.at = -1;
    let limit = Infinity;
    if (seed >= from && seed < to) {
      const { x, y } = this,
        ax = x[seed],
        ay = y[seed],
        dx = x[seed + 1] - ax,
        dy = y[seed + 1] - ay,
        seg2 = dx * dx + dy * dy;
      const t = seg2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / seg2));
      const ex = px - (ax + dx * t),
        ey = py - (ay + dy * t);
      limit = (ex * ex + ey * ey) * SURELY_FURTHER + SQUARE_FLOOR;
    }
    this.search(px, py, from, to, limit);
    this.place(px, py);
  }

  // projectPoint with a hint: the segments around `hint` first, and all of them if the nearest of those is
  // not close, or is the last of them.
  findFrom(px, py, hint) {
    const last = this.segments;
    if (!Number.isInteger(hint) || hint < 0 || hint >= last) return this.find(px, py);
    const lo = Math.max(0, hint - 5),
      hi = Math.min(last, hint + 25);
    this.at = -1;
    const limit = this.search(px, py, lo, hi, Infinity);
    const atEdge = (this.at === lo && lo > 0) || (this.at === hi - 1 && hi < last);
    if (!(this.distance < 6) || atEdge) this.search(px, py, 0, last, limit);
    this.place(px, py);
  }

  // Look for a segment nearer to (px, py) than the one found so far. Returns the limit on the squared
  // distance of a nearer one still.
  search(px, py, from, to, limit) {
    const { x, y, boxes } = this;
    let { at, along, distance } = this;
    for (let i = from; i < to; ) {
      const b = (i / BLOCK) | 0,
        end = Math.min(to, (b + 1) * BLOCK);
      const bx = Math.max(boxes[4 * b] - px, 0, px - boxes[4 * b + 2]),
        by = Math.max(boxes[4 * b + 1] - py, 0, py - boxes[4 * b + 3]);
      if (bx * bx + by * by > limit) {
        i = end;
        continue;
      }
      let ax = x[i],
        ay = y[i];
      for (; i < end; i++) {
        const nx = x[i + 1],
          ny = y[i + 1],
          dx = nx - ax,
          dy = ny - ay,
          seg2 = dx * dx + dy * dy;
        const t = seg2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / seg2));
        const ex = px - (ax + dx * t),
          ey = py - (ay + dy * t),
          square = ex * ex + ey * ey;
        if (!(square > limit)) {
          const d = Math.hypot(ex, ey);
          if (at < 0 || d < distance) {
            at = i;
            along = t;
            distance = d;
            limit = square * SURELY_FURTHER + SQUARE_FLOOR;
          }
        }
        ax = nx;
        ay = ny;
      }
    }
    this.at = at;
    this.along = along;
    this.distance = distance;
    return limit;
  }

  // Where the point of the segment found is along the line, and (px, py) to the right of it.
  place(px, py) {
    const { x, y, at, along } = this;
    if (at < 0) {
      this.s = this.lateral = NaN;
      return;
    }
    const ax = x[at],
      ay = y[at],
      dx = x[at + 1] - ax,
      dy = y[at + 1] - ay,
      length = Math.sqrt(dx * dx + dy * dy);
    this.s = this.cum[at] + along * length;
    this.lateral = length > 0 ? ((px - (ax + dx * along)) * dy - (py - (ay + dy * along)) * dx) / length : 0;
  }

  // What was found, as projectPoint returns it.
  found() {
    const { x, y, at, along } = this;
    return {
      distance: this.distance,
      s: this.s,
      lateral: this.lateral,
      index: at,
      point: [x[at] + (x[at + 1] - x[at]) * along, y[at] + (y[at + 1] - y[at]) * along],
      heading: this.headings[at],
    };
  }

  // The segment that pointAt and headingAt take for arc length s, looked for onward from segment `from`
  // unless that is past it.
  segmentAt(s, from = 0) {
    const { cum, segments } = this;
    let i = cum[from] <= s ? from : 0;
    while (i + 1 < segments && cum[i + 1] <= s) i++;
    return i;
  }
}

const indexes = new WeakMap();

// The index of the polyline `pts`, with its arc lengths `cum`.
export function polylineIndex(pts, cum) {
  let index = indexes.get(pts);
  if (!index || index.cum !== cum || index.x.length !== pts.length) {
    index = new PolylineIndex(pts, cum);
    indexes.set(pts, index);
  }
  return index;
}
