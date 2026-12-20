// Geometric perception shared by sensing, prediction and the emergency brake. Map geometry is
// known; moving objects and signal phases are observed only inside weather range and line of sight.
import { current as weather } from "./weather.js";
import { polygonBounds } from "./collision.js";

const CELL = 25;
export const DAYLIGHT_RANGE_M = 80; // the farthest the car sees anything, in clear daylight
// Looking along a straight street for oncoming traffic before passing a cyclist through the oncoming
// lane (sim/cyclist-pass.js), by day in clear weather only, the car sees this far: `reach` below.
export const PASS_SIGHT_M = 250;
// (the two ends of the line canSee asks `occluded` about, which does not keep them)
const EYE = [NaN, NaN],
  MARK = [NaN, NaN];

function inside(x, y, pts) {
  let yes = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i],
      b = pts[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) yes = !yes;
  }
  return yes;
}

// Whether the building with corners `pts` hides (x1, y1) from (x0, y0).
function blocks(x0, y0, x1, y1, pts) {
  if (inside(x0, y0, pts) || inside(x1, y1, pts)) return true;
  const rx = x1 - x0,
    ry = y1 - y0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length];
    const sx = b[0] - a[0],
      sy = b[1] - a[1],
      wx = a[0] - x0,
      wy = a[1] - y0;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) continue;
    const t = (wx * sy - wy * sx) / den,
      u = (wx * ry - wy * rx) / den;
    if (t > 1e-6 && t < 1 - 1e-6 && u >= 0 && u <= 1) return true;
  }
  return false;
}

export class Visibility {
  constructor(map) {
    this.night = 0;
    // Low sun glare (sim/sun-glare.js), installed by a World with `sunGlare` on: (observer, x, y) ->
    // how far that observer sees towards (x, y) into the sun (Infinity where it does not dazzle).
    this.glare = null;
    // the buildings by the cells they reach into: column, then row
    this.grid = new Map();
    for (const building of map.pack?.buildings || []) {
      if (!building || building.h < 1.5) continue;
      const { pts } = building;
      const bounds = polygonBounds(pts);
      if (!bounds) continue;
      const [x0, y0, x1, y1] = bounds.map((n) => Math.floor(n / CELL));
      if (![x0, y0, x1, y1].every(Number.isSafeInteger)) continue;
      const standing = { pts, x0, y0 };
      for (let x = x0; x <= x1; x++) {
        if (!this.grid.has(x)) this.grid.set(x, new Map());
        const column = this.grid.get(x);
        for (let y = y0; y <= y1; y++) {
          if (!column.has(y)) column.set(y, []);
          column.get(y).push(standing);
        }
      }
    }
  }

  // Low beams preserve a forward sight line after dark, while unlit peripheral
  // hazards are visible over a shorter distance. Weather remains the upper bound.
  setNight(value) {
    this.night = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  }
  get range() {
    return Math.min(weather.visibility, DAYLIGHT_RANGE_M - 35 * this.night);
  }

  rangeAt(observer, x, y) {
    const range = this.lightRangeAt(observer, x, y);
    return this.glare ? Math.min(range, this.glare(observer, x, y)) : range;
  }

  lightRangeAt(observer, x, y) {
    if (!this.night || !Number.isFinite(observer.psi)) return this.range;
    const bearing = Math.atan2(y - observer.y, x - observer.x) - observer.psi;
    const angle = Math.abs(Math.atan2(Math.sin(bearing), Math.cos(bearing)));
    const beam = Math.max(0, Math.min(1, (Math.PI / 3 - angle) / (Math.PI / 6)));
    return Math.min(weather.visibility, DAYLIGHT_RANGE_M - this.night * (58 - 23 * beam));
  }

  // How far `observer` sees towards (x, y), looking out to `reach` (see PASS_SIGHT_M) where that is
  // given: by day in clear weather only; otherwise as ever. (Into a low sun, no further than the
  // glare lets it: sim/sun-glare.js)
  reachAt(observer, x, y, reach = 0) {
    if (!(reach && !this.night && weather.visibility >= DAYLIGHT_RANGE_M)) return this.rangeAt(observer, x, y);
    const far = Math.max(reach, DAYLIGHT_RANGE_M);
    return this.glare ? Math.min(far, this.glare(observer, x, y)) : far;
  }

  canSee(observer, x, y, reach = 0, high = false) {
    const d = Math.hypot(x - observer.x, y - observer.y);
    if (!Number.isFinite(d)) return false;
    let range = this.reachAt(observer, x, y, reach);
    if (high) {
      const forward = (x - observer.x) * Math.cos(observer.psi) + (y - observer.y) * Math.sin(observer.psi);
      const side = Math.abs((x - observer.x) * Math.sin(observer.psi) - (y - observer.y) * Math.cos(observer.psi));
      if (forward > 0 && side < forward * 0.4) range = Math.min(weather.visibility, DAYLIGHT_RANGE_M);
    }
    if (!(d <= range)) return false;
    EYE[0] = observer.x;
    EYE[1] = observer.y;
    MARK[0] = x;
    MARK[1] = y;
    return !this.occluded(EYE, MARK);
  }

  // Geometry-only query for authoring repeatable blind-corner challenges, independent of weather.
  occluded(from, to) {
    const x0 = Math.floor(Math.min(from[0], to[0]) / CELL),
      x1 = Math.floor(Math.max(from[0], to[0]) / CELL),
      y0 = Math.floor(Math.min(from[1], to[1]) / CELL),
      y1 = Math.floor(Math.max(from[1], to[1]) / CELL);
    if (
      !Number.isSafeInteger(x0) ||
      !Number.isSafeInteger(x1) ||
      !Number.isSafeInteger(y0) ||
      !Number.isSafeInteger(y1)
    )
      return true;
    // Visit the ray's bounded rectangle, including cells the ray only clips at a corner.
    for (let cx = x0; cx <= x1; cx++) {
      const column = this.grid.get(cx);
      if (!column) continue;
      for (let cy = y0; cy <= y1; cy++) {
        const cell = column.get(cy);
        if (!cell) continue;
        for (const standing of cell) {
          // (once each: in the first cell of the rectangle it reaches into)
          if (cx !== Math.max(x0, standing.x0) || cy !== Math.max(y0, standing.y0)) continue;
          if (blocks(from[0], from[1], to[0], to[1], standing.pts)) return true;
        }
      }
    }
    return false;
  }

  sees(observer, object, reach = 0, high = false) {
    const box = object.obb();
    const [x, y] = box.center;
    if (this.canSee(observer, x, y, reach, high)) return true;
    // A visible nose still counts when the center is behind a corner.
    const dx = Math.cos(box.heading) * box.halfLength,
      dy = Math.sin(box.heading) * box.halfLength;
    return this.canSee(observer, x + dx, y + dy, reach, high) || this.canSee(observer, x - dx, y - dy, reach, high);
  }
}
