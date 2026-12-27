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
const FAR_M = 100; // a place this far along from the last one is looked for by halves

// A point whose squared distance is over the nearest so far's times this is further away, whatever the
// rounding of the squares and of Math.hypot (a few parts in 2^52): only the others need Math.hypot, whose
// value decides. (The term added covers distances so small that their squares vanish.) Math.hypot is worth
// leaving out: it is slow, and leaves an array behind each time.
export const SURELY_FURTHER = 1 + 1e-9;
export const SQUARE_FLOOR = 1e-300;

// Last segment starting at or before s, keeping the last of any equal starts.
export function segIndex(cum, s, hi = cum.length - 2) {
  let lo = 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// The sign of Math.hypot(dx, dy) - r, for r from 0 up: over 0 when (dx, dy) is longer than r.
export function lengthOver(dx, dy, r) {
  const square = dx * dx + dy * dy,
    r2 = r * r;
  if (square > r2 * SURELY_FURTHER + SQUARE_FLOOR) return 1;
  if (square * SURELY_FURTHER + SQUARE_FLOOR < r2) return -1;
  return Math.hypot(dx, dy) - r;
}

// Whether (ax, ay) is shorter than (bx, by), as Math.hypot has them.
export function shorter(ax, ay, bx, by) {
  const a = ax * ax + ay * ay,
    b = bx * bx + by * by;
  if (a * SURELY_FURTHER + SQUARE_FLOOR < b) return true;
  if (b * SURELY_FURTHER + SQUARE_FLOOR < a) return false;
  return Math.hypot(ax, ay) < Math.hypot(bx, by);
}

// Where a point is along a line, as PolylineIndex.found gives it, with its distance and the nearest point on the
// line worked out only when asked for.
class Spot {
  constructor(index) {
    const { x, y, at, along } = index;
    this.s = index.s;
    this.lateral = index.lateral;
    this.index = at;
    this.heading = index.headings[at];
    this.ex = index.ex;
    this.ey = index.ey;
    this.px = x[at] + (x[at + 1] - x[at]) * along;
    this.py = y[at] + (y[at + 1] - y[at]) * along;
  }
  get distance() {
    return Math.hypot(this.ex, this.ey);
  }
  get point() {
    return [this.px, this.py];
  }
  // Whether it is more than `r` metres from the line.
  beyond(r) {
    return lengthOver(this.ex, this.ey, r) > 0;
  }
}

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

    // The point being looked for, and the squared distance beyond which a segment is surely further from it
    // than the nearest so far.
    this.px = this.py = this.limit = NaN;
    // What `find` found last: the segment (-1: none), how far along it from 0 to 1, the way from there to the
    // point and its square, and where that is along the line and to its right.
    this.at = -1;
    this.along = this.ex = this.ey = this.square = NaN;
    this.s = this.lateral = NaN;
    // For the line's owner: the segment it was on last, and what it has worked out along the line.
    this.own = 0;
    this.behind = this.ahead = 0; // (and those it asked about last, looking along the line: map/route.js)
    this.stood = null;
    this.bends = { s: NaN, lat: NaN, decel: NaN, length: NaN, speed: NaN };
    this.beside = null;
    this.way = null;
    this.swings = null;
    this.spans = null;
  }

  // How long each segment is, as Math.hypot has it (`cum` has their sums).
  lengths() {
    if (this.spans === null) {
      const { x, y } = this;
      this.spans = new Float64Array(this.segments);
      for (let i = 0; i < this.segments; i++) this.spans[i] = Math.hypot(x[i + 1] - x[i], y[i + 1] - y[i]);
    }
    return this.spans;
  }

  // How far the line turns, left and right alike, from segment `from` to segment `to` (rad): no two of the
  // segments there head further apart than that.
  swing(from, to) {
    const { headings } = this;
    if (this.swings === null) {
      this.swings = new Float64Array(this.segments);
      for (let i = 1; i < this.segments; i++) {
        const turn = Math.abs(headings[i] - headings[i - 1]);
        this.swings[i] = this.swings[i - 1] + (turn > Math.PI ? 2 * Math.PI - turn : turn);
      }
    }
    return this.swings[to] - this.swings[from];
  }

  // How far away what was found is.
  get distance() {
    return Math.hypot(this.ex, this.ey);
  }

  // Find the segment nearest to (px, py) among those from `from` up to `to`, the first of any as near.
  // `seed`, a segment there that is probably near, only saves time.
  find(px, py, from = 0, to = this.segments, seed = -1) {
    this.px = px;
    this.py = py;
    this.at = -1;
    this.limit = Infinity;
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
      this.limit = (ex * ex + ey * ey) * SURELY_FURTHER + SQUARE_FLOOR;
    }
    this.search(from, to);
    this.place();
  }

  // Find the segment nearest to (px, py) of them all, or none when every one is surely further away than the
  // squared distance `limit` allows (the `limit` another line's index was left with, say).
  findWithin(px, py, limit) {
    this.px = px;
    this.py = py;
    this.at = -1;
    this.limit = limit;
    this.search(0, this.segments);
    this.place();
  }

  // projectPoint with a hint: the segments around `hint` first, and all of them if the nearest of those is
  // not close, or is the last of them.
  findFrom(px, py, hint) {
    const last = this.segments;
    if (!Number.isInteger(hint) || hint < 0 || hint >= last) return this.find(px, py);
    const lo = Math.max(0, hint - 5),
      hi = Math.min(last, hint + 25);
    this.px = px;
    this.py = py;
    this.at = -1;
    this.limit = Infinity;
    this.search(lo, hi);
    const atEdge = (this.at === lo && lo > 0) || (this.at === hi - 1 && hi < last);
    if (!(lengthOver(this.ex, this.ey, 6) < 0) || atEdge) this.search(0, last);
    this.place();
  }

  // Look for a segment nearer than the one found so far, and within `limit`.
  search(from, to) {
    const { x, y, boxes, px, py } = this;
    let { at, along, ex: nearX, ey: nearY, square: least, limit } = this;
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
          const further = square * SURELY_FURTHER + SQUARE_FLOOR;
          // (surely nearer, or nearer by what Math.hypot makes of the two)
          if (at < 0 || further < least || Math.hypot(ex, ey) < Math.hypot(nearX, nearY)) {
            at = i;
            along = t;
            nearX = ex;
            nearY = ey;
            least = square;
            limit = further;
          }
        }
        ax = nx;
        ay = ny;
      }
    }
    this.at = at;
    this.along = along;
    this.ex = nearX;
    this.ey = nearY;
    this.square = least;
    this.limit = limit;
  }

  // Where the point of the segment found is along the line, and the point looked for to the right of it.
  place() {
    const { x, y, at, along, px, py } = this;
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

  // The same, for one who seldom asks how far away it is or which point of the line is nearest.
  spot() {
    return new Spot(this);
  }

  // The point of the line at arc length `s`, as pointAt has it.
  pointAt(s) {
    const { pts, cum, x, y, segments } = this;
    if (s <= 0) return pts[0];
    if (s >= cum[segments]) return pts[segments];
    const i = (this.behind = this.segmentNear(s, this.behind)),
      length = cum[i + 1] - cum[i],
      t = length > 0 ? (s - cum[i]) / length : 0;
    return [x[i] + (x[i + 1] - x[i]) * t, y[i] + (y[i + 1] - y[i]) * t];
  }

  // The point `d` metres to the right of the line at arc length `s`, put into `out` at `k` and `k + 1`: what
  // pointAt and headingAt make of it, without an array for each. Returns the segment it is on, from which to look
  // for one further along.
  offsetPoint(s, d, out, k, from = 0) {
    const { x, y, cum, segments } = this,
      total = cum[segments];
    const at = this.segmentAt(Math.max(0, Math.min(s, total)), from),
      h = this.headings[at];
    let px = x[0],
      py = y[0];
    if (s >= total) {
      px = x[segments];
      py = y[segments];
    } else if (s > 0) {
      const length = cum[at + 1] - cum[at],
        t = length > 0 ? (s - cum[at]) / length : 0;
      px = x[at] + (x[at + 1] - x[at]) * t;
      py = y[at] + (y[at + 1] - y[at]) * t;
    }
    out[k] = px + Math.sin(h) * d;
    out[k + 1] = py - Math.cos(h) * d;
    return at;
  }

  // The segment that pointAt and headingAt take for arc length s, looked for onward from segment `from`
  // unless that is past it.
  segmentAt(s, from = 0) {
    const { cum, segments } = this;
    let i = cum[from] <= s ? from : 0;
    while (i + 1 < segments && cum[i + 1] <= s) i++;
    return i;
  }

  // The same, looked for either way from segment `from`: for a line asked about here and there.
  segmentNear(s, from) {
    const { cum } = this,
      last = this.segments - 1;
    let i = Math.min(from, last);
    if (Math.abs(cum[i] - s) > FAR_M) return segIndex(cum, s, last);
    while (i < last && cum[i + 1] <= s) i++;
    while (i > 0 && cum[i] > s) i--;
    return i;
  }
}

const indexes = new WeakMap();
let last = null; // the one asked for last: a driver asks for its path's several times in a row

// The index of the polyline `pts`, with its arc lengths `cum`.
export function polylineIndex(pts, cum) {
  if (last !== null && last.pts === pts && last.cum === cum && last.x.length === pts.length) return last;
  let index = indexes.get(pts);
  if (!index || index.cum !== cum || index.x.length !== pts.length) {
    index = new PolylineIndex(pts, cum);
    indexes.set(pts, index);
  }
  return (last = index);
}
