// The gardens, fences, low walls and parking lots beside the streets (render/yard-plan.js), measured from the map
// itself and not with the planner's own grid. test_yard_plan.mjs and test_yard_plan_east.mjs share the bundled maps:
// - nothing stands on a road, sidewalk, crossing, curb ramp, driveway, bridge, rail line, park or water, or
//   overlaps a building, porch, step, hedge, shop door, trunk, post, bench or bus stop, and the painted
//   ground keeps off the pavement, bridges and water too;
// - only knee-high plants stand between a curb and a sidewalk, each in a painted bed, nothing is taller than a
//   metre but the fences and hedges of the side and back yards (at most 2 m) and their sheds and play sets
//   (2.3 m), and those only behind the front line of every street they are beside (the buildings' fronts,
//   measured from the map) and round the end of a dead end, and nothing near a driveway, crosswalk, sign or
//   signal is taller than about half;
// - from a lane, no piece and no car in a lot covers a child on the sidewalk, or a car in a lane of the street
//   ahead, that the simulation counts as visible;
// - a lot's curb cut is in front of its entrance, clear of the junctions, crossings, driveways, bus stops and
//   everything standing in the grass;
// - it opens where the fewest cars parked at the curb could stand across it, by the spaces the drives fill
//   (sim/parking.js), and its paving runs all the way to the sidewalk, on a bend too;
// - a parking lot reaches the street and covers nothing that was there before it, and its cars stay inside
//   it, apart from each other and away from the sidewalk and the entrance;
// - no fence or wall runs beside another, or stands alone as a stub;
// - shrub and gravel beds on open ground stay clear of both early and late fences;
// - each city's side and back yards have a mix of fences and things in them of their own, all of kinds the
//   yards' batch is built with before they are planned (LATER_KINDS);
// - the ground is drawn where the plan has it (yard_ground_check.mjs);
// - the same map gives the same plan without Math.random, and leaves the map as it was.
import { isDeepStrictEqual } from "node:util";
import assert from "./safe_assert.mjs";
import { loadMap } from "./k2_render_world_env.mjs";
import { checkGround } from "./yard_ground_check.mjs";

const { names } = await import("./drive_lab_maps.mjs");
const { buildingSteps } = await import("../static/js/render/buildings.js");
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { outskirtsOf } = await import("../static/js/render/surroundings.js");
const { streetFurniture } = await import("../static/js/render/furniture.js");
const { CURB_RAMP_M, LETDOWN_M, apronSites } = await import("../static/js/render/street-space.js");
const { BACK_KINDS, BACK_TOP_M, LATER_KINDS, PIECES, TALL_M, YARD_TOP_M, YardPlanner, yardPlanSteps } = await import(
  "../static/js/render/yard-plan.js"
);
const { YARD_STYLES } = await import("../static/js/render/yard-styles.js");
const { walksOf } = await import("../static/js/render/yards.js");
const { atOnce } = await import("../static/js/slices.js");
const { junctionFills } = await import("../static/js/map/junctions.js");
const { boxPolygon } = await import("../static/js/map/building-scenery.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { CURB, GUTTER, sidewalkOffset, streetOf } = await import("../static/js/map/streets.js");
const { Visibility } = await import("../static/js/sim/visibility.js");
const { ParkedCars } = await import("../static/js/sim/parking.js");
const { projectPoint } = await import("../static/js/map/mapdata.js");
const { RibbonPath } = await import("../static/js/map/ribbon.js");
const { obbPolygonOverlap } = await import("../static/js/sim/collision.js");
const { CAR } = await import("../static/js/sim/vehicle.js");

export const MAPS = Object.fromEntries(Object.entries(names).sort(([, a], [, b]) => a.localeCompare(b)));
const VERGE_TOP_M = 0.45; // between the curb and the sidewalk
const SLACK_M = 0.06; // the planner works on half-metre cells and leaves room, so this only absorbs rounding
const EYE_M = 1.2; // the driver's eyes
const CHILD_M = 0.7; // the chest of a child of about 1.1 m
const SEEN_M = 80; // how far the simulation sees (sim/visibility.js)
const CAR_M = 1; // the bonnet of a car in a lane
// The tallest a fence or hedge behind the houses may be (a Canadian back fence is about 1.8 m), and anything
// else there (a garden shed's roof).
const FENCE_TOP_M = 2,
  BACK_LIMIT_M = 2.3;
// The front line of a side of a street: the first wall within FRONT_DEEP_M of the sidewalk, where it is the face
// of a building seen over FACE_M of the street or no deeper than those either side, across a gap the deeper of
// the nearest ones within FRONT_REACH_M either side, and over open ground the side's usual setback but at least
// FRONT_OPEN_M; anything taller than a metre keeps FRONT_M behind it, give or take FRONT_SLACK_M. (The planner
// reaches a couple of metres further, as its stations, on curves, are not quite these.)
const FRONT_DEEP_M = 24,
  FRONT_REACH_M = 10,
  FRONT_OPEN_M = 6,
  FRONT_M = 0.6,
  FRONT_SLACK_M = 0.6,
  FACE_M = 4;
const CORNER = -2; // (a metre of street whose sidewalk ends on another street, or on a bridge or water: no front)
const CUT_TAPER_M = 0.8; // the slope at either end of a lowered curb (roads.js)
const POST_M = 3,
  CUT_STOP_M = 10,
  APPROACH_M = 14;

// Things by the 20 m squares they touch.
class Near {
  constructor(size = 20) {
    this.size = size;
    this.cells = new Map();
  }
  add(item, x0, y0, x1, y1) {
    const at = (n) => Math.floor(n / this.size);
    for (let i = at(x0); i <= at(x1); i++)
      for (let j = at(y0); j <= at(y1); j++) {
        const key = i * 65536 + j;
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push(item);
      }
  }
  at(x, y) {
    return this.cells.get(Math.floor(x / this.size) * 65536 + Math.floor(y / this.size)) ?? NONE;
  }
  near(x, y, r) {
    const i0 = Math.floor((x - r) / this.size),
      j0 = Math.floor((y - r) / this.size),
      i1 = Math.floor((x + r) / this.size),
      j1 = Math.floor((y + r) / this.size);
    if (i0 === i1 && j0 === j1) return this.at(x, y);
    const found = new Set();
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) for (const item of this.cells.get(i * 65536 + j) ?? NONE) found.add(item);
    return [...found];
  }
}
const NONE = [];
const bounds = (pts) => [
  Math.min(...pts.map((p) => p[0])),
  Math.min(...pts.map((p) => p[1])),
  Math.max(...pts.map((p) => p[0])),
  Math.max(...pts.map((p) => p[1])),
];
const inside = (x, y, pts) => {
  let yes = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i],
      b = pts[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) yes = !yes;
  }
  return yes;
};
// Polygons by where they are.
class Rings extends Near {
  add(pts) {
    const box = bounds(pts);
    super.add({ pts, box }, ...box);
  }
  holds(x, y) {
    return this.which(x, y) !== null;
  }
  which(x, y) {
    for (const ring of this.at(x, y)) {
      const { pts, box } = ring;
      if (x >= box[0] && y >= box[1] && x <= box[2] && y <= box[3] && inside(x, y, pts)) return ring;
    }
    return null;
  }
  // Those that may reach within `r` of a point, which is nearly always none.
  near(x, y, r) {
    const rings = super.near(x, y, r);
    return rings.filter(({ box: [x0, y0, x1, y1] }) => x + r >= x0 && y + r >= y0 && x - r <= x1 && y - r <= y1);
  }
}
const anyIn = (rings, points) => rings.some(({ pts }) => points.some(([x, y]) => inside(x, y, pts)));
// A point of an edge `s` metres along and `lat` to the right of travel.
function pointOn(e, s, lat) {
  let k = 0;
  while (k < e.pts.length - 2 && e.cum[k + 1] < s) k++;
  const [a, b] = [e.pts[k], e.pts[k + 1]];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / L,
    uy = (b[1] - a[1]) / L,
    t = s - e.cum[k];
  return [a[0] + ux * t + uy * lat, a[1] + uy * t - ux * lat];
}

const footprint = ({ kind, x, y, h, sx, size }) => {
  const { hl, hw } = PIECES[kind];
  return { x, y, ux: Math.cos(h), uy: Math.sin(h), hl: hl * sx, hw: hw * size };
};
const outline = ({ x, y, ux, uy, hl, hw }) =>
  [
    [0, 0],
    [1, 1],
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
  ].map(([a, b]) => [x + ux * hl * a - uy * hw * b, y + uy * hl * a + ux * hw * b]);
const topOf = ({ kind, size }) => PIECES[kind].top * size;
// How far two oriented boxes reach into each other, or a negative number when they are apart.
function overlap(a, b) {
  let least = Infinity;
  for (const [x, y] of [
    [a.ux, a.uy],
    [-a.uy, a.ux],
    [b.ux, b.uy],
    [-b.uy, b.ux],
  ]) {
    const half = (o) => o.hl * Math.abs(o.ux * x + o.uy * y) + o.hw * Math.abs(o.ux * y - o.uy * x);
    least = Math.min(least, half(a) + half(b) - Math.abs((b.x - a.x) * x + (b.y - a.y) * y));
  }
  return least;
}
const carBox = ({ x, y, psi }) => {
  const ux = Math.cos(psi),
    uy = Math.sin(psi),
    off = CAR.length / 2 - CAR.rearOverhang;
  return { x: x + ux * off, y: y + uy * off, ux, uy, hl: CAR.length / 2, hw: CAR.width / 2 };
};
const carsApart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) > CAR.width + 0.2 && overlap(a, b) <= 0;

// LotCars looks up the parked batch handles by object identity.
export function checkLotCars(id, { cars, lots }) {
  const unmatched = new Set(cars);
  assert.equal(unmatched.size, cars.length, `${id}: duplicate parked car`);
  for (const lot of lots)
    for (const car of lot.cars) assert.ok(unmatched.delete(car), `${id}: unknown or reused car at ${lot.x}, ${lot.y}`);
  assert.equal(unmatched.size, 0, `${id}: every car belongs to a lot`);
}

// A lot's entrance against the street it opens on: the cars that may park across it, and the ground before it.
function checkEntrances(id, map, { lots, ground, entrances }) {
  const half = CAR.length / 2 + 0.6; // (a car stands up to 0.6 m off the middle of its space)
  const { slots } = new ParkedCars(map, { seed: 7 });
  const paved = new Rings();
  for (const { surface, quads } of ground)
    if (surface === "asphalt") for (const quad of quads) paved.add(quad.map(([x, y]) => [x, y]));
  let [taken, twice, apart] = [0, 0, 0];
  for (const lot of lots) {
    const at = lot.side.lastIndexOf(":");
    const e = map.edges.get(lot.side.slice(0, at)),
      sign = Number(lot.side.slice(at + 1));
    const curb = sign > 0 ? e.asphalt[1] : e.asphalt[0];
    if (!lot.surveyed) {
      const over = slots.filter((slot) => {
        if (Math.hypot(slot.x - lot.x, slot.y - lot.y) > 80) return false;
        const back = CAR.length / 2 - CAR.rearOverhang;
        const q = projectPoint(e.pts, e.cum, [slot.x + Math.cos(slot.psi) * back, slot.y + Math.sin(slot.psi) * back]);
        return Math.abs(q.lateral - curb) < 2.5 && Math.abs(q.s - lot.entrance) < 3.2 + half;
      }).length;
      if (over) taken++;
      if (over > 1) twice++;
    }
    // (from the back of the sidewalk as it is drawn, up to the lot)
    const [verge, walk] = streetOf(e);
    const near = curb + sign * (GUTTER + CURB + verge),
      { rows } = new RibbonPath(e.pts);
    const pavement = new Rings();
    const row = (r, lat) => [r.x + r.nx * lat, r.y + r.ny * lat];
    for (let k = 1; k < rows.length; k++) {
      const [a, b] = [rows[k - 1], rows[k]];
      pavement.add([row(a, near), row(b, near), row(b, near + sign * walk), row(a, near + sign * walk)]);
    }
    for (let u = lot.gate - 3; u <= lot.gate + 3; u += 0.5)
      for (let v = -1; v < lot.front; v += 0.04) {
        const [x, y] = [0, 1].map((k) => lot.at[k] + lot.u[k] * u + lot.v[k] * v);
        if (!paved.holds(x, y) && !pavement.holds(x, y)) apart++;
      }
  }
  assert.equal(apart, 0, `${id}: ${apart} points of grass between a lot's entrance and the sidewalk`);
  // (most curbs with parking have a space at every step, so an entrance there faces one car at best)
  assert.ok(twice <= taken / 2, `${id}: ${twice} of ${taken} entrances on a parking curb could have two cars across`);
  const paving = [...entrances.values()].reduce((n, street) => n + street.paving.length, 0);
  assert.equal(paving, lots.length, `${id}: the lawn is told of every lot's paving`);
}

const boxAt = ({ cx, cy, ux, uy, hl, hw }) => ({ x: cx, y: cy, ux, uy, hl, hw });
const WALLS = new Set(["picket", "iron", "slat", "chain", "rail", "granite", "brick", "timber"]);
for (const kind of ["board", "mesh", "gate", "cedar"]) WALLS.add(kind); // (the side and back yards')

// Where a point is across the street it is nearest to: on the road, in the grass, on the sidewalk or clear.
export function streetBands(map) {
  const near = new Near(),
    wide = new Near(40);
  for (const e of map.edges.values()) {
    if (e.ring) continue;
    const [verge, walk] = streetOf(e);
    for (let k = 1; k < e.pts.length; k++) {
      const a = e.pts[k - 1],
        b = e.pts[k];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      const item = {
        a,
        ux: (b[0] - a[0]) / L,
        uy: (b[1] - a[1]) / L,
        L,
        lo: e.asphalt[0],
        hi: e.asphalt[1],
        verge,
        walk,
      };
      const r = Math.max(-item.lo, item.hi) + 6;
      const [x0, y0, x1, y1] = bounds([a, b]);
      near.add(item, x0 - r, y0 - r, x1 + r, y1 + r);
      wide.add(item, x0 - r - 20, y0 - r - 20, x1 + r + 20, y1 + r + 20);
    }
  }
  // (`under`: how far into the sidewalk still counts as beside it)
  const band = (x, y, under = SLACK_M) => {
    let where = "clear";
    for (const { a, ux, uy, L, lo, hi, verge, walk } of near.at(x, y)) {
      const t = (x - a[0]) * ux + (y - a[1]) * uy;
      if (t < 0 || t > L) continue;
      const lat = (x - a[0]) * uy - (y - a[1]) * ux;
      const out = Math.max(lo - lat, lat - hi) - GUTTER - CURB;
      if (out < -SLACK_M) return "road";
      if (out > verge + SLACK_M && out < verge + walk - under) where = "sidewalk";
      else if (out <= verge + SLACK_M && where === "clear") where = "verge";
    }
    return where;
  };
  // Whether any of a street's width is within `r` (at most 20 m) of a point.
  band.near = (x, y, r) =>
    wide.at(x, y).some(({ a, ux, uy, L, lo, hi, verge, walk }) => {
      const t = (x - a[0]) * ux + (y - a[1]) * uy,
        lat = (x - a[0]) * uy - (y - a[1]) * ux;
      const out = Math.max(lo - lat, lat - hi) - GUTTER - CURB;
      return t >= -r && t <= L + r && out <= verge + walk + SLACK_M + r;
    });
  // Whether a line at a point runs along one of the streets beside it.
  band.along = (x, y, dx, dy) => wide.at(x, y).some(({ ux, uy }) => Math.abs(ux * dx + uy * dy) > 0.8);
  return band;
}

// Measure each span on its recorded edge, including one recorded only on the reverse edge.
function bridgeAreas(map) {
  const near = new Near();
  for (const { edge, from, to } of map.bridges) {
    const e = map.edges.get(edge);
    const [verge, walk] = streetOf(e);
    const start = Math.min(from, to),
      end = Math.max(from, to);
    for (let k = 1; k < e.pts.length; k++) {
      const a = e.pts[k - 1],
        b = e.pts[k];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]),
        s = e.cum[k - 1];
      if (!L || s + L <= start - APPROACH_M || s >= end + APPROACH_M) continue;
      const out = GUTTER + CURB + verge + walk;
      const item = {
        a,
        ux: (b[0] - a[0]) / L,
        uy: (b[1] - a[1]) / L,
        L,
        s,
        start,
        end,
        lo: e.asphalt[0] - out,
        hi: e.asphalt[1] + out,
      };
      const r = Math.max(-item.lo, item.hi);
      const [x0, y0, x1, y1] = bounds([a, b]);
      near.add(item, x0 - r, y0 - r, x1 + r, y1 + r);
    }
  }
  return (x, y) => {
    let hit = null;
    for (const { a, ux, uy, L, s, start, end, lo, hi } of near.at(x, y)) {
      const t = (x - a[0]) * ux + (y - a[1]) * uy,
        lat = (x - a[0]) * uy - (y - a[1]) * ux;
      if (t < 0 || t > L || lat <= lo || lat >= hi) continue;
      const station = s + t;
      if (station >= start && station <= end) return "bridge";
      if (station > start - APPROACH_M && station < end + APPROACH_M) hit = "approach";
    }
    return hit;
  };
}

// Whether a point stands before the front line of a street it is beside (see FRONT_DEEP_M), worked out from the
// map's own outlines one metre of street at a time as it is asked for: a wall is a face two metres wide at least,
// and the shallowest line of three metres in a row counts. A line from the sidewalk stops at a park, a rail line,
// water or another street, which are no front. Past the end of a dead end (a street that meets no other there)
// the front runs on round it: from the middle of the street out to its last line or the side's setback, whichever
// is deeper, and straight on as far as the setback. A street under 8 m, which the planner does not measure, has
// the least setback there is.
function frontLines(map, { solid, closed, tracks, water, bridge, band }) {
  const near = new Near(20);
  const { streets, legs } = sceneryFor(map).roads;
  for (const { edge: e } of streets) {
    const L = e.cum.at(-1);
    if (e.pts.length < 2) continue;
    const walk = streetOf(e)[1];
    const last = e.pts.length - 1,
      dead = [e.from, e.to].map((node) => legs.get(node)?.length === 1);
    for (const sign of [-1, 1]) {
      const side = { e, sign, base: sidewalkOffset(e, sign) + (sign * walk) / 2, n: Math.floor(L) + 1 };
      if (L < 8) side.open = FRONT_OPEN_M - 1;
      side.walls = new Float32Array(side.n).fill(-1); // (-1: not measured yet, NaN: none)
      side.rings = new Array(side.n).fill(null); // (the building each finds)
      side.faces = new Float32Array(side.n).fill(-1);
      for (let k = 1; k < e.pts.length; k++) {
        const [x0, y0, x1, y1] = bounds([e.pts[k - 1], e.pts[k]]);
        const ends = [k === 1 && dead[0], k === last && dead[1]];
        const r = Math.abs(side.base) + FRONT_DEEP_M + 2 + (ends.some(Boolean) ? FRONT_DEEP_M : 0);
        near.add({ side, k, ends }, x0 - r, y0 - r, x1 + r, y1 + r);
      }
    }
  }
  const stops = (x, y) =>
    water(x, y) ||
    closed.holds(x, y) ||
    tracks.at(x, y).some((track) => overlap({ x, y, ux: 1, uy: 0, hl: 0, hw: 0 }, track) > 0) ||
    (band.near(x, y, 0) && band(x, y, 1) !== "clear");
  const rayAt = (side, k) => {
    if (side.walls[k] !== -1) return side.walls[k];
    const { e, sign, base } = side;
    // (straight out from the street as it runs over a few metres: on a bend a single stretch would point
    // across the next house)
    const L = e.cum.at(-1);
    const [ax, ay] = pointOn(e, Math.max(0, k - 2), 0),
      [bx, by] = pointOn(e, Math.min(L, k + 2), 0),
      [cx, cy] = pointOn(e, Math.min(L, k), 0);
    const run = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (by - ay) / run,
      ny = -(bx - ax) / run;
    const x0 = cx + nx * base,
      y0 = cy + ny * base,
      x1 = x0 + nx * sign,
      y1 = y0 + ny * sign;
    const at = (d) => [x0 + (x1 - x0) * d, y0 + (y1 - y0) * d];
    const [ox, oy] = at(0.7);
    if ((band.near(ox, oy, 0) && band(ox, oy) !== "clear") || water(ox, oy) || bridge(ox, oy)) {
      side.walls[k] = CORNER;
      return CORNER;
    }
    let found = Number.NaN;
    for (let d = 0.5; d <= FRONT_DEEP_M; d += 0.5) {
      if (solid.holds(...at(d))) {
        // (to a few centimetres)
        let [a, b] = [d - 0.5, d];
        for (let n = 0; n < 4; n++) {
          const m = (a + b) / 2;
          if (solid.holds(...at(m))) b = m;
          else a = m;
        }
        // (and one about as deep as a front may be is not one here: the planner may measure it a little deeper)
        if (b < FRONT_DEEP_M - 1) {
          found = b;
          side.rings[k] = solid.which(...at(b));
        }
        break;
      }
      if (stops(...at(d))) break;
    }
    side.walls[k] = found;
    return found;
  };
  // (a face: the next metre either way finds about the same depth, where a line that grazes a corner finds
  // another; and how many metres in a row find the same building at about the same depth, up to FACE_M)
  const faceAt = (side, k) => {
    const d = rayAt(side, k);
    if (d === CORNER || Number.isNaN(d)) return 0;
    const same = (j) => j >= 0 && j < side.n && Math.abs(rayAt(side, j) - d) < 1.5;
    if (!same(k - 1) && !same(k + 1)) return 0;
    const ring = side.rings[k];
    const on = (j, from) =>
      j >= 0 &&
      j < side.n &&
      rayAt(side, j) >= 0 &&
      side.rings[j] === ring &&
      Math.abs(rayAt(side, j) - rayAt(side, from)) < 1.5;
    let wide = 1;
    for (let j = k - 1; wide < FACE_M && on(j, j + 1); j--) wide++;
    for (let j = k + 1; wide < FACE_M && on(j, j - 1); j++) wide++;
    return wide;
  };
  // (one through a gap between two houses sees only a little of what stands behind them)
  const wallAt = (side, k) => {
    if (side.faces[k] !== -1) return side.faces[k];
    let wall = Number.NaN;
    const wide = faceAt(side, k);
    if (wide >= FACE_M) wall = rayAt(side, k);
    else if (wide > 0) {
      const d = rayAt(side, k);
      let around = Number.NEGATIVE_INFINITY;
      for (const step of [-1, 1])
        for (let j = k + step, n = 0; n < FRONT_REACH_M && j >= 0 && j < side.n; j += step, n++)
          if (faceAt(side, j) >= FACE_M) {
            around = Math.max(around, rayAt(side, j));
            break;
          }
      if (d <= around + 1.5 || around === Number.NEGATIVE_INFINITY) wall = d;
    }
    side.faces[k] = wall;
    return wall;
  };
  const openOf = (side) => {
    if (side.open === undefined) {
      const walls = [];
      for (let k = 0; k < side.n; k += 3) {
        const d = wallAt(side, k);
        if (!Number.isNaN(d)) walls.push(d);
      }
      walls.sort((a, b) => a - b);
      // (a metre short of it: the planner takes the middle of its own measures)
      side.open = Math.max(FRONT_OPEN_M, walls[walls.length >> 1] ?? 0) - 1;
    }
    return side.open;
  };
  const lineAt = (side, k) => {
    if (side.e.cum.at(-1) < 8) return side.open;
    if (rayAt(side, k) === CORNER) return Number.NEGATIVE_INFINITY;
    const own = wallAt(side, k);
    if (!Number.isNaN(own)) return own;
    // (each the nearer of its first two metres: the first may only catch the corner of a slanting face)
    const face = (j, step) => {
      const next = j + step >= 0 && j + step < side.n ? wallAt(side, j + step) : Number.NaN;
      const d = wallAt(side, j);
      return !Number.isNaN(next) ? Math.min(d, next) : d;
    };
    let a = Number.NaN,
      b = Number.NaN;
    for (let j = 1; j <= FRONT_REACH_M && Number.isNaN(a); j++)
      if (k - j >= 0 && !Number.isNaN(wallAt(side, k - j))) a = face(k - j, -1);
    for (let j = 1; j <= FRONT_REACH_M && Number.isNaN(b); j++)
      if (k + j < side.n && !Number.isNaN(wallAt(side, k + j))) b = face(k + j, 1);
    if (Number.isNaN(a) && Number.isNaN(b)) return openOf(side);
    return Math.max(!Number.isNaN(a) ? a : 0, !Number.isNaN(b) ? b : 0);
  };
  // (past an end, the lines of its last metres, the nearer of the two)
  const pastEnd = (side, end, ahead, d) => {
    const k = end ? side.n - 1 : 0,
      line = Math.max(openOf(side), Math.min(lineAt(side, k), lineAt(side, end ? k - 1 : k + 1)));
    return (
      ahead < openOf(side) + FRONT_M - FRONT_SLACK_M &&
      d > -Math.abs(side.base) &&
      d < line + FRONT_M - FRONT_SLACK_M &&
      `${side.e.id} side ${side.sign} past its ${end ? "end" : "start"}, ${ahead.toFixed(1)} m on and ${d.toFixed(1)} m back`
    );
  };
  return (x, y) => {
    for (const { side, k, ends } of near.at(x, y)) {
      const { e, sign, base } = side;
      const a = e.pts[k - 1],
        b = e.pts[k];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      const ux = (b[0] - a[0]) / L,
        uy = (b[1] - a[1]) / L;
      const t = (x - a[0]) * ux + (y - a[1]) * uy;
      const d = ((x - a[0]) * uy - (y - a[1]) * ux - base) * sign;
      const past =
        (t < 0 && ends[0] && pastEnd(side, false, -t, d)) || (t > L && ends[1] && pastEnd(side, true, t - L, d));
      if (past) return past;
      if (t < 0 || t > L) continue;
      if (d < -0.3 || d > FRONT_DEEP_M + FRONT_M) continue;
      const s = Math.min(side.n - 1, Math.max(0, Math.round(e.cum[k - 1] + t)));
      // (the nearest metre either side as well: a line that only grazes a corner may miss it here)
      const line = Math.min(
        lineAt(side, s),
        lineAt(side, Math.max(0, s - 1)),
        lineAt(side, Math.min(side.n - 1, s + 1)),
      );
      if (d < line + FRONT_M - FRONT_SLACK_M)
        return `${e.id} side ${sign} at ${s} m, ${d.toFixed(1)} m back where it is ${line.toFixed(1)} m`;
    }
    return null;
  };
}

function clearanceIndexes(map, circles, shapes, doors, furniture) {
  const posts = new Near();
  for (const c of circles) {
    const r = Math.max(POST_M, c.radius + 0.3);
    posts.add(c, c.x - r, c.y - r, c.x + r, c.y + r);
  }
  const tracks = new Near();
  for (const { pts = [] } of map.rail?.tracks ?? [])
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const box = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, ux: (b[0] - a[0]) / L, uy: (b[1] - a[1]) / L };
      const track = { ...box, hl: L / 2, hw: 1.5, rail: true };
      tracks.add(track, ...bounds(outline(track)));
    }
  // a house's porch, steps and hedge, and the way in to a shop or lobby
  const fittings = new Near();
  for (const { boxes = [] } of shapes)
    for (const box of boxes)
      if (["porch", "porch_step", "hedge"].includes(box.part))
        fittings.add({ ...boxAt(box), what: "fitting" }, ...bounds(boxPolygon(box)));
  for (const { x, y, nx, ny, half } of doors) {
    const box = { cx: x + nx * 0.8, cy: y + ny * 0.8, ux: nx, uy: ny, hl: 0.8, hw: half };
    fittings.add({ ...boxAt(box), what: "door" }, ...bounds(boxPolygon(box)));
  }
  const things = new Near();
  for (const { x, y } of furniture) things.add({ x, y, r: 0.3 }, x - 2, y - 2, x + 2, y + 2);
  for (const { x, y } of map.transit?.stops ?? [])
    things.add({ x, y, r: 8, stop: true }, x - CUT_STOP_M, y - CUT_STOP_M, x + CUT_STOP_M, y + CUT_STOP_M);
  return { posts, tracks, fittings, things };
}

function checkClearanceBoundaries() {
  // The sign, bus stop, rail centre and whole porch are on the other side of the cell boundary at x = 20.
  const map = {
    rail: { tracks: [{ pts: [5, 15].map((y) => [18.9, y]) }] },
    transit: { stops: [{ x: 10.75, y: 10 }] },
  };
  const sign = { x: 17.5, y: 10, kind: "sign_post", radius: 0.035 };
  const porch = { cx: 19.5, cy: 10, ux: 1, uy: 0, hl: 0.45, hw: 1, part: "porch" };
  const { posts, tracks, fittings, things } = clearanceIndexes(map, [sign], [{ boxes: [porch] }], [], []);
  const plant = footprint({ kind: "ball", x: 20.25, y: 10, h: 0, sx: 1, size: 1 });
  const { x, y } = plant;
  assert.equal(posts.at(x, y).length, 1, "a sign 2.75 m from a tall plant");
  assert.equal(things.at(x, y).length, 1, "a bus stop 9.5 m from a curb cut");
  assert.ok(
    tracks.at(x, y).some((track) => overlap(plant, track) > 0),
    "the rail bed crosses the cell boundary",
  );
  const nearby = fittings.near(x, y, Math.hypot(plant.hl, plant.hw));
  assert.ok(
    nearby.some((box) => overlap(plant, box) > 0.03),
    "the plant reaches the porch in the next cell",
  );

  const parked = carBox({ x: 0, y: 0, psi: 0 });
  assert.ok(!carsApart(parked, carBox({ x: 3, y: 0, psi: 0 })), "parked cars overlap end to end");
  assert.ok(carsApart(parked, carBox({ x: 0, y: 3, psi: 0 })), "the same spacing fits side by side");
}

function checkBridgeApproaches() {
  // A dry verge on each side of an 80 m street, with the span at x = 30 to 45 recorded only on its twin.
  const cum = [0, 20, 40, 60, 80];
  const east = { id: "east", from: 0, to: 1, length: 80, cls: "residential", asphalt: [-3, 3], cum };
  east.pts = cum.map((x) => [x, 0]);
  const west = { ...east, id: "west", from: 1, to: 0, pts: [...east.pts].reverse() };
  for (const edge of [east, west]) {
    const twin = edge === east ? west : east;
    const span = edge === east ? { edge: "west", from: 50, to: 35 } : { edge: "east", from: 30, to: 45 };
    const map = { edges: new Map([edge, twin].map((e) => [e.id, e])), bridges: [span] };
    const bridge = bridgeAreas(map);
    const planner = new YardPlanner(map, { shapes: [], furniture: [] });
    const side = { edge, at: (s, d) => pointOn(edge, s, d) };
    for (const [x, expected] of [
      [15.9, null],
      [16.1, "approach"],
      [25, "approach"],
      [37, "bridge"],
      [50, "approach"],
      [58.9, "approach"],
      [59.1, null],
    ])
      for (const y of [-4, 4]) {
        const s = edge === east ? x : 80 - x;
        assert.equal(bridge(x, y), expected, `${edge.id} verge at ${x}, ${y}`);
        assert.equal(planner.afloat(side, s, y), !!expected, `${edge.id} bridge exclusion at ${s} m`);
      }
  }
}

// Check actual panels at full width, including estimated fences off the surveyed
// lines. An early hedge can meet a later bed, or a late panel cut through one.
function checkOpenBeds(id, rims, pieces) {
  assert.ok(rims.length > 0, `${id}: no open-ground beds checked`);
  const beds = new Rings(6);
  for (const rim of rims) beds.add(rim);
  for (const { kind, x, y, h, sx, size } of pieces) {
    if (!EDGES.includes(kind) && !BACKS.includes(kind) && kind !== "gate") continue;
    const halfLength = PIECES[kind].hl * sx;
    const halfWidth = PIECES[kind].hw * size;
    for (const { pts } of beds.near(x, y, halfLength + halfWidth)) {
      if (obbPolygonOverlap({ center: [x, y], heading: h, halfLength, halfWidth }, pts))
        assert.fail(`${id}: ${kind} at ${x.toFixed(2)}, ${y.toFixed(2)} crosses a bed on open ground`);
    }
  }
}

// Count complete panels on a surveyed line, independently of the planner's frontage match.
function checkMappedFences(id, parcels, pieces, ground) {
  const edges = new Near();
  for (const { pts } of parcels) {
    for (const [i, [x, y]] of pts.entries()) {
      const [a, b] = pts.at(i - 1);
      const length = Math.hypot(a - x, b - y);
      const edge = { x, y, length, ux: (a - x) / length, uy: (b - y) / length };
      edges.add(edge, ...bounds([pts[i], pts.at(i - 1)]));
    }
  }
  // A stone rim is a fan of triangles around one centre. Check the finished
  // panels, including the ones that arrived after the cross street's beds.
  const beds = new Rings(6);
  for (const { surface, quads } of ground) {
    if (surface !== "stone" || quads.length < 3 || !quads.every(([p]) => p === quads[0][0])) continue;
    beds.add(quads.map((q) => q[1]));
  }
  assert.ok(beds.cells.size > 0, `${id}: no island beds checked`);
  let low = 0,
    tall = 0;
  for (const { kind, x, y, h, sx } of pieces) {
    const front = EDGES.includes(kind);
    if (!front && !BACKS.includes(kind)) continue;
    for (const edge of edges.at(x, y)) {
      const { ux, uy, length } = edge;
      const dx = x - edge.x,
        dy = y - edge.y;
      const along = dx * ux + dy * uy;
      if (along < sx || along > length - sx || Math.abs(dx * uy - dy * ux) > 1e-6) continue;
      if (Math.abs(Math.sin(h) * ux - Math.cos(h) * uy) > 1e-6) continue;
      for (let d = -sx; d <= sx; d += 0.1)
        if (beds.holds(x + d * ux, y + d * uy))
          assert.fail(`${id}: ${kind} at ${x.toFixed(2)}, ${y.toFixed(2)} runs through a planting bed`);
      if (front) low++;
      else tall++;
      break;
    }
  }
  const [minLow, minTall] = id === "kitsilano" ? [2000, 6700] : [700, 2400];
  assert.ok(low >= minLow && tall >= minTall, `${id}: only ${low} low and ${tall} tall panels on mapped boundaries`);
  console.log(`${id}: ${low} low and ${tall} tall fence, wall or hedge panels follow mapped boundaries`);
}

function checkPlan(id, key) {
  const map = loadMap(key);
  const before = JSON.stringify(map.pack);
  const style = CITY_STYLES[id];
  const buildings = atOnce(
    buildingSteps(map, { houseColors: style?.houses, frontage: style?.frontage, look: style?.look }),
  );
  const { shapes, doors } = buildings.userData;
  const walks = walksOf(buildings);
  const { water } = outskirtsOf(map);
  const furniture = streetFurniture(map);
  const options = { id, shapes, doors, keep: walks, water, furniture };
  const rims = [];
  const { random } = Math;
  const { island } = YardPlanner.prototype;
  let plan;
  try {
    Math.random = () => assert.fail("a plan must not draw random numbers");
    YardPlanner.prototype.island = function (side, s, d, along, deep, key, ...rest) {
      const rim = island.call(this, side, s, d, along, deep, key, ...rest);
      if (rim && key.startsWith("open:")) rims.push(rim);
      return rim;
    };
    plan = atOnce(yardPlanSteps(map, options));
  } finally {
    Math.random = random;
    YardPlanner.prototype.island = island;
  }
  assert.ok(JSON.stringify(map.pack) === before, `${id}: planning leaves the map alone`);
  const { pieces, ground, cars, lots, counts, later } = plan;
  checkOpenBeds(id, rims, pieces);
  if (id === "kitsilano" || id === "mount_pleasant") checkMappedFences(id, map.pack.parcels.parcels, pieces, ground);
  checkGround(id, ground);
  assert.ok(pieces.length > 10000 && counts.yards > 300 && lots.length > 30, `${id}: ${JSON.stringify(counts)}`);
  // (the yards' batch is built before the side and back yards are planned, with the shapes of LATER_KINDS only)
  const unknown = [...new Set(later.map(({ kind }) => kind))].filter((kind) => !LATER_KINDS.includes(kind));
  assert.ok(later.length > 1000, `${id}: ${later.length} pieces in the side and back yards`);
  assert.ok(
    unknown.length === 0,
    `${id}: the side and back yards place ${unknown.join(", ")}, which the yards' batch has no shapes for (LATER_KINDS)`,
  );

  // --- off the pavement, the buildings, the trunks and the posts ---
  const band = streetBands(map);
  const solid = new Rings();
  for (const { pts } of shapes) solid.add(pts);
  for (const b of map.pack.buildings ?? []) if (b?.pts?.length) solid.add(b.pts);
  const fills = new Rings();
  for (const { poly } of junctionFills(map)) fills.add(poly);
  const { posts, tracks, fittings, things } = clearanceIndexes(map, sceneryFor(map).circles, shapes, doors, furniture);
  const bridge = bridgeAreas(map);
  const closed = new Rings();
  for (const area of map.parks ?? []) if (area.closed) for (const ring of area.rings ?? []) closed.add(ring);
  const crosswalks = new Near();
  for (const c of map.crosswalks) {
    const e = map.edges.get(c.edge);
    for (const side of [-1, 1]) {
      const [x, y] = pointOn(e, c.s, sidewalkOffset(e, side));
      crosswalks.add([x, y], x - 8, y - 8, x + 8, y + 8);
    }
  }
  const aprons = new Near();
  for (const s of apronSites(map)) aprons.add(s, s.cx - 14, s.cy - 14, s.cx + 14, s.cy + 14);
  // where each driveway crosses the grass between the curb and the sidewalk
  const letdowns = new Rings();
  for (const d of map.driveways) {
    const e = map.edges.get(d.edge);
    const [verge] = streetOf(e);
    const s = (d.s * e.cum.at(-1)) / e.length,
      sign = d.side === "left" ? -1 : 1;
    const curb = (sign > 0 ? e.asphalt[1] : e.asphalt[0]) + sign * (GUTTER + CURB);
    const corner = (along, out) => pointOn(e, s + along * LETDOWN_M, curb + sign * out);
    if (verge) letdowns.add([corner(-1, 0), corner(1, 0), corner(1, verge), corner(-1, verge)]);
  }
  const paths = new Rings(4);
  for (const poly of walks) paths.add(poly);
  const wrong = {
    path: 0,
    road: 0,
    sidewalk: 0,
    junction: 0,
    building: 0,
    post: 0,
    driveway: 0,
    letdown: 0,
    sparse: 0,
    trunk: 0,
    tall: 0,
    verge: 0,
    bare: 0,
    high: 0,
    water: 0,
    bridge: 0,
    approach: 0,
    park: 0,
    fitting: 0,
    door: 0,
    furniture: 0,
    stop: 0,
    crosswalk: 0,
    ground: 0,
    lot: 0,
    twin: 0,
    stub: 0,
    front: 0,
    cut: 0,
  };
  const painted = new Rings();
  for (const { quads } of ground) for (const quad of quads) painted.add(quad);
  let low = 0;
  const first = {};
  const fault = (what, piece) => {
    wrong[what]++;
    first[what] ??= `${piece.kind} at ${piece.x.toFixed(1)}, ${piece.y.toFixed(1)}`;
  };
  const roundabouts = [...map.roundabouts.values()];
  const onRoundabout = ({ x, y }) => roundabouts.some((rb) => Math.hypot(rb.x - x, rb.y - y) < rb.outer_r);
  const nearCrosswalk = (x, y) => crosswalks.at(x, y).some((c) => Math.hypot(c[0] - x, c[1] - y) < 5.5);
  // (by the buildings drawn: one the map has and the street leaves out makes no front)
  const drawn = new Rings();
  for (const { pts } of shapes) drawn.add(pts);
  const beforeFront = frontLines(map, { solid: drawn, closed, tracks, water, bridge, band });
  let back = 0;
  for (const piece of pieces) {
    const top = topOf(piece);
    const box = footprint(piece);
    const points = outline(box);
    const limit = BACK_KINDS.has(piece.kind)
      ? Math.min(BACK_TOP_M, WALLS.has(piece.kind) ? FENCE_TOP_M : BACK_LIMIT_M)
      : YARD_TOP_M;
    if (![piece.x, piece.y, piece.h, top].every(Number.isFinite) || top > limit) fault("high", piece);
    if (top > YARD_TOP_M) {
      back++;
      for (const [x, y] of points) {
        const street = beforeFront(x, y);
        if (!street) continue;
        fault("front", { ...piece, kind: `${piece.kind} before the front of ${street}` });
        break;
      }
    }
    const r = Math.hypot(box.hl, box.hw) + 0.01;
    const at = band.near(piece.x, piece.y, r) ? points.map(([x, y]) => band(x, y)) : NONE;
    if (at.includes("road") || onRoundabout(piece)) fault("road", piece);
    else if (at.includes("sidewalk")) fault("sidewalk", piece);
    else if (at.includes("verge")) {
      low++;
      if (top > VERGE_TOP_M) fault("verge", piece);
      if (!painted.holds(piece.x, piece.y)) fault("bare", piece);
      if (anyIn(letdowns.near(piece.x, piece.y, r), points)) fault("letdown", piece);
    }
    if (anyIn(fills.near(piece.x, piece.y, r), points)) fault("junction", piece);
    const walls = solid.near(piece.x, piece.y, r),
      paving = paths.near(piece.x, piece.y, r);
    if (walls.length || paving.length) {
      // (a plant against a wall may brush it)
      const core = outline({ ...box, hl: Math.max(0, box.hl - 0.12), hw: Math.max(0, box.hw - 0.12) });
      if (anyIn(walls, core)) fault("building", piece);
      // (tubs and benches may stand on the paving before a shop)
      if (!["planter", "bench"].includes(piece.kind) && anyIn(paving, core)) fault("path", piece);
    }
    for (const c of posts.near(piece.x, piece.y, r)) {
      const dx = c.x - box.x,
        dy = c.y - box.y;
      const a = Math.max(0, Math.abs(dx * box.ux + dy * box.uy) - box.hl),
        b = Math.max(0, Math.abs(dy * box.ux - dx * box.uy) - box.hw);
      if (Math.hypot(a, b) < c.radius) fault("post", piece);
      if (top > TALL_M && !["tree", "lamp_post"].includes(c.kind) && Math.hypot(dx, dy) < POST_M) fault("tall", piece);
    }
    if (points.some(([x, y]) => water(x, y))) fault("water", piece);
    for (const [x, y] of points) {
      const hit = bridge(x, y);
      if (!hit) continue;
      fault(hit, piece);
      break;
    }
    if (
      // (the last post of a fence may stand on the line)
      closed
        .at(piece.x, piece.y)
        .some(({ pts }) =>
          [-0.3, 0.3].every((d) => inside(piece.x + d, piece.y, pts) && inside(piece.x, piece.y + d, pts)),
        ) ||
      tracks.near(piece.x, piece.y, r).some((track) => overlap(box, track) > 0)
    )
      fault("park", piece);
    // (a bed by the curb has the sidewalk between it and a door)
    for (const other of fittings.near(piece.x, piece.y, r))
      if (overlap(box, other) > 0.03 && !(other.what === "door" && at.includes("verge"))) fault(other.what, piece);
    for (const { x, y, r: reach, stop } of things.near(piece.x, piece.y, r)) {
      const on = overlap(box, { x, y, ux: 1, uy: 0, hl: 0, hw: 0 });
      if (stop ? at.includes("verge") && Math.hypot(x - piece.x, y - piece.y) < reach : on > -reach)
        fault(stop ? "stop" : "furniture", piece);
    }
    if (top > TALL_M && nearCrosswalk(piece.x, piece.y)) fault("crosswalk", piece);
    for (const { cx, cy, ux, uy, hl, hw } of aprons.near(piece.x, piece.y, r)) {
      const deep = (piece.x - cx) * ux + (piece.y - cy) * uy + hl,
        wide = Math.abs((piece.y - cy) * ux - (piece.x - cx) * uy);
      if (
        points.some(
          ([x, y]) => Math.abs((x - cx) * ux + (y - cy) * uy) < hl && Math.abs((y - cy) * ux - (x - cx) * uy) < hw,
        )
      )
        fault("driveway", piece);
      // either side of a driveway a driver looks along the sidewalk
      else if (top > TALL_M && deep > 0 && deep < 3 && wide < 9) fault("tall", piece);
    }
  }
  assert.ok(low > 500, `${id}: ${low} plants beside the curb`);
  assert.ok(back > 3000, `${id}: ${back} fences, sheds and play sets taller than a metre`);
  // a bed beside the curb has plants in it, and room in its middle only for the tree that stands there
  const standing = new Near(4),
    trunks = new Near(4);
  for (const { x, y } of pieces) standing.add([x, y], x, y, x, y);
  for (const c of sceneryFor(map).circles) if (c.kind === "tree") trunks.add([c.x, c.y], c.x, c.y, c.x, c.y);
  let beds = 0;
  for (const { surface, quads } of ground) {
    if (surface !== "mulch") continue;
    const middle = (pts) => [0, 1].map((k) => pts.reduce((sum, p) => sum + p[k], 0) / pts.length);
    if (!quads.map(middle).every(([x, y]) => band.near(x, y, 1) && band(x, y) === "verge")) continue;
    const [x, y] = middle([quads[0][0], quads[0][3], quads.at(-1)[1], quads.at(-1)[2]]);
    beds++;
    const around = (near) => new Set([-3, 0, 3].flatMap((a) => [-3, 0, 3].flatMap((b) => near.at(x + a, y + b))));
    const away = ([px, py]) => Math.hypot(px - x, py - y);
    const inBed = [...around(standing)].filter(([px, py]) => quads.some((quad) => inside(px, py, quad)));
    if (inBed.length < 2) fault("sparse", { kind: `bed of ${inBed.length}`, x, y });
    else if (Math.min(...inBed.map(away)) > 0.8 && ![...around(trunks)].some((trunk) => away(trunk) < 0.8))
      fault("trunk", { kind: "bed", x, y });
  }
  // (some street trees have a bed; most stand in plain grass)
  assert.ok(beds > 150, `${id}: ${beds} beds beside the curb`);

  // --- the painted ground ---
  // (a bed or a lot starts right behind the sidewalk, and a lot's entrance meets it)
  for (const { surface, quads } of ground)
    for (const [a, b, c, d] of quads) {
      const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]))),
        m = Math.max(2, Math.ceil(Math.hypot(d[0] - a[0], d[1] - a[1]) / 2));
      // (most of it is nowhere near a street or a junction)
      const cx = (a[0] + c[0]) / 2,
        cy = (a[1] + c[1]) / 2,
        r = Math.max(...[a, b, c, d].map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
      const street = r > 19 || band.near(cx, cy, r),
        junction = fills.near(cx, cy, r).length > 0;
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= m; j++) {
          const u = i / n,
            v = j / m;
          const x = (a[0] * (1 - u) + b[0] * u) * (1 - v) + (d[0] * (1 - u) + c[0] * u) * v,
            y = (a[1] * (1 - u) + b[1] * u) * (1 - v) + (d[1] * (1 - u) + c[1] * u) * v;
          const spot = { kind: surface, x, y };
          const where = street ? band(x, y, 1) : "clear";
          assert.ok(Number.isFinite(x + y + a[2] + a[3]), `${id}: ${surface} without a place`);
          if (where === "road" || where === "sidewalk" || (junction && fills.holds(x, y))) fault("ground", spot);
          if (where === "verge" && letdowns.holds(x, y)) fault("letdown", spot);
          if (water(x, y)) fault("water", spot);
          const hit = bridge(x, y);
          if (hit) fault(hit, spot);
        }
    }

  // --- fences and walls ---
  const panels = pieces.filter(({ kind }) => WALLS.has(kind)).map((piece) => ({ ...footprint(piece), piece }));
  const beside = new Near(4);
  for (const panel of panels) beside.add(panel, ...bounds(outline(panel)));
  const ends = ({ x, y, ux, uy, hl }) => [
    [x - ux * hl, y - uy * hl],
    [x + ux * hl, y + uy * hl],
  ];
  const away = ([x, y], { x: cx, y: cy, ux, uy, hl }) =>
    Math.hypot(Math.max(0, Math.abs((x - cx) * ux + (y - cy) * uy) - hl), Math.abs((y - cy) * ux - (x - cx) * uy));
  const run = new Map(panels.map((panel) => [panel, panel])); // (each stretch of touching panels by one of them)
  const root = (panel) => {
    while (run.get(panel) !== panel) panel = run.get(panel);
    return panel;
  };
  for (const panel of panels) {
    const { x, y, ux, uy, hl } = panel;
    const near = new Set(
      [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => beside.at(x + i * (hl + 0.6), y + j * (hl + 0.6)))),
    );
    for (const other of near) {
      if (other === panel) continue;
      const along = Math.abs((other.x - x) * ux + (other.y - y) * uy),
        aside = Math.abs((other.y - y) * ux - (other.x - x) * uy);
      const parallel = Math.abs(ux * other.uy - uy * other.ux) < 0.2;
      if (parallel && aside < 0.6 && hl + other.hl - along > 0.5) fault("twin", panel.piece);
      if (ends(panel).some((end) => away(end, other) < 0.6)) run.set(root(panel), root(other));
    }
  }
  // (a side wall belongs to a front one, so a short stretch that only runs away from the street is a stub)
  const stretches = new Map();
  for (const panel of panels) {
    const stretch = stretches.get(root(panel)) ?? { length: 0, front: false };
    stretches.set(root(panel), stretch);
    stretch.length += 2 * panel.hl;
    stretch.front ||= band.along(panel.x, panel.y, panel.ux, panel.uy);
  }
  for (const [panel, { length, front }] of stretches)
    if (length < 0.6 || (length < 3 && !front)) fault("stub", panel.piece);

  // --- what a driver sees ---
  const tall = new Near(10);
  for (const piece of pieces)
    if (topOf(piece) > TALL_M)
      tall.add({ ...footprint(piece), top: topOf(piece), kind: piece.kind }, ...bounds(outline(footprint(piece))));
  for (const car of cars) {
    const box = { ...carBox(car), top: 1.4, kind: "car" };
    tall.add(box, ...bounds(outline(box)));
    if (nearCrosswalk(box.x, box.y)) fault("crosswalk", box);
  }
  const visibility = new Visibility(map);
  const covers = (eye, child, height = CHILD_M) => {
    const L = Math.hypot(child[0] - eye[0], child[1] - eye[1]);
    const ux = (child[0] - eye[0]) / L,
      uy = (child[1] - eye[1]) / L;
    const seen = new Set();
    for (let t = 2; t < L; t += 4)
      for (const piece of tall.at(eye[0] + ux * t, eye[1] + uy * t)) {
        if (seen.has(piece)) continue;
        seen.add(piece);
        const { x, y, ux: bx, uy: by, hl, hw, top } = piece;
        const along = (x - eye[0]) * ux + (y - eye[1]) * uy,
          aside = Math.abs((y - eye[1]) * ux - (x - eye[0]) * uy);
        const reach = hl * Math.abs(bx * uy - by * ux) + hw * Math.abs(bx * ux + by * uy);
        if (along < 0 || along > L || aside > reach) continue;
        if (EYE_M + ((height - EYE_M) * along) / L < top) return piece;
      }
    return null;
  };
  const meeting = new Map();
  for (const e of map.edges.values())
    for (const [node, out] of [
      [e.from, true],
      [e.to, false],
    ]) {
      if (!meeting.has(node)) meeting.set(node, []);
      meeting.get(node).push({ e, out });
    }
  let looks = 0,
    open = 0,
    hidden = 0;
  let lanes = 0;
  const look = (eye, child, where, height = CHILD_M) => {
    if (Math.hypot(child[0] - eye[0], child[1] - eye[1]) > SEEN_M) return;
    if (height !== CHILD_M) lanes++;
    const piece = covers(eye, child, height);
    // (asking the simulation about every line would take longer than the rest of this check)
    if (!piece && looks++ % 16) return;
    if (visibility.occluded(eye, child)) return;
    open++;
    if (piece && !hidden++)
      first.hidden = `${piece.kind} at ${piece.x.toFixed(1)}, ${piece.y.toFixed(1)} seen from ${where}`;
  };
  let k = 0;
  for (const e of map.edges.values()) {
    const L = e.cum.at(-1);
    if (e.ring || L < 12) continue;
    const lane = e.lane_offsets[k++ % e.lane_offsets.length];
    // into the streets that meet ahead
    for (const back of [5, 9, 13, 18, 24, 32, 41, 55])
      if (back < L - 1)
        // (the same street the other way is behind the driver)
        for (const { e: f, out } of meeting.get(e.to) ?? [])
          if (f !== e && !f.ring && !(f.from === e.to && f.to === e.from))
            for (const far of [4, 7, 11, 16, 23, 30, 37, 46, 55, 66]) {
              const M = f.cum.at(-1);
              if (far > M - 1) continue;
              for (const side of [-1, 1])
                look(
                  pointOn(e, L - back, lane),
                  pointOn(f, out ? far : M - far, sidewalkOffset(f, side)),
                  `${e.id} ${back} m before ${f.id}, ${far} m along it on side ${side}`,
                );
              // (and a car in each of its lanes)
              for (const at of f.lane_offsets)
                look(
                  pointOn(e, L - back, lane),
                  pointOn(f, out ? far : M - far, at),
                  `${e.id} ${back} m before ${f.id}, ${far} m along it in the lane at ${at}`,
                  CAR_M,
                );
            }
    // and along the street itself, round its bends
    if (e.pts.length > 2)
      for (let s = 2; s < L - 20; s += 5)
        for (const ahead of [19, 29, 38, 49, 61, 74])
          if (s + ahead < L)
            for (const side of [-1, 1])
              look(
                pointOn(e, s, lane),
                pointOn(e, s + ahead, sidewalkOffset(e, side)),
                `${e.id} at ${s}, ${ahead} m ahead on side ${side}`,
              );
  }
  assert.ok(looks > 30000 && open > looks / 64, `${id}: ${looks} sight lines, ${open} of every 16th open`);
  assert.ok(lanes > looks / 4, `${id}: ${lanes} of the sight lines to a car in a lane`);

  // --- parking lots ---
  const pavedOf = ({ at, u, v, W, front, back }) => {
    const b = (front + back) / 2;
    const [x, y] = [0, 1].map((i) => at[i] + (u[i] * W) / 2 + v[i] * b);
    return { x, y, ux: u[0], uy: u[1], hl: W / 2, hw: (back - front) / 2 };
  };
  checkLotCars(id, plan);
  for (const lot of lots) {
    const where = `${id}: lot at ${lot.x.toFixed(0)}, ${lot.y.toFixed(0)}`;
    const local = ([x, y]) => {
      const dx = x - lot.at[0],
        dy = y - lot.at[1];
      return [dx * lot.u[0] + dy * lot.u[1], dx * lot.v[0] + dy * lot.v[1]];
    };
    // the entrance starts at a sidewalk
    const entrance = { ux: lot.u[0], uy: lot.u[1], hl: 2.6, hw: lot.front + 2 };
    [entrance.x, entrance.y] = [0, 1].map((k) => lot.at[k] + lot.u[k] * lot.gate);
    const mouth = [lot.at[0] + lot.u[0] * lot.gate - lot.v[0] * 0.5, lot.at[1] + lot.u[1] * lot.gate - lot.v[1] * 0.5];
    assert.equal(band(...mouth), "sidewalk", `${where} opens onto a sidewalk`);
    // it covers nothing that was there before
    const { u, v, at: from, W, back } = lot;
    const spot = (a, b) => [from[0] + u[0] * a + v[0] * b, from[1] + u[1] * a + v[1] * b];
    const paved = pavedOf(lot);
    const taken = { ...paved, kind: "lot" };
    const around = new Set();
    for (let a = 0; a <= W; a += 0.5)
      for (let b = 0.1; b <= back; b += 0.5) {
        const [x, y] = spot(Math.min(a, W), b);
        if (b > 0.5 && band(x, y) !== "clear") fault("lot", taken);
        if (closed.holds(x, y)) fault("lot", taken);
        if (solid.holds(x, y)) fault("building", taken);
        if (paths.holds(x, y)) fault("path", taken);
        for (const other of [...posts.at(x, y), ...fittings.at(x, y), ...solid.at(x, y), ...tracks.at(x, y)])
          around.add(other);
      }
    for (const other of around)
      if (other.pts) {
        if (
          other.pts.some(
            (p) => local(p)[0] > 0.1 && local(p)[0] < W - 0.1 && local(p)[1] > 0.2 && local(p)[1] < back - 0.1,
          )
        )
          fault("building", taken);
      } else if (other.what || other.rail) {
        if (overlap(paved, other) > 0.03) fault("lot", taken);
      } else if (overlap(paved, { x: other.x, y: other.y, ux: 1, uy: 0, hl: 0, hw: 0 }) > -other.radius)
        fault("post", taken);
    for (const other of lots) if (other !== lot && overlap(paved, pavedOf(other)) > 0) fault("lot", taken);
    const boxes = lot.cars.map(carBox);
    for (const [i, box] of boxes.entries()) {
      for (const point of outline(box)) {
        const [u, v] = local(point);
        assert.ok(u > 0 && u < lot.W && v > lot.front && v < lot.back + 0.3, `${where}: a car sticks out`);
        assert.ok(v > 2.5, `${where}: a car stands by the sidewalk`);
        assert.ok(!solid.holds(...point), `${where}: a car stands in a building`);
      }
      if (overlap(box, entrance) > 0) fault("lot", { ...box, kind: "car in the entrance" });
      for (const other of boxes.slice(i + 1)) assert.ok(carsApart(box, other), `${where}: two cars overlap`);
    }
  }
  checkEntrances(id, map, plan);
  // --- the curb cut before a lot's entrance, where the map has no driveway ---
  const curbs = [];
  for (const c of map.crosswalks)
    for (const side of [-1, 1])
      curbs.push({
        at: pointOn(map.edges.get(c.edge), c.s, sidewalkOffset(map.edges.get(c.edge), side)),
        half: CURB_RAMP_M,
      });
  for (const d of map.driveways) {
    const e = map.edges.get(d.edge);
    const s = (d.s * e.cum.at(-1)) / e.length;
    curbs.push({ at: pointOn(e, s, sidewalkOffset(e, d.side === "left" ? -1 : 1)), half: LETDOWN_M });
  }
  for (const e of map.edges.values())
    if (e.control?.type === "signal")
      for (const side of [-1, 1])
        curbs.push({ at: pointOn(e, e.control.s_line + 2.5, sidewalkOffset(e, side)), half: CURB_RAMP_M });
  const openings = new Near();
  for (const curb of curbs) openings.add(curb, curb.at[0] - 20, curb.at[1] - 20, curb.at[0] + 20, curb.at[1] + 20);
  const uncut = new Set(lots.filter((lot) => !lot.surveyed));
  assert.ok(uncut.size, `${id}: expected lots needing new curb cuts`);
  for (const [edgeId, bySide] of plan.entrances)
    for (const sign of [-1, 1])
      for (const { s, half } of bySide[sign]) {
        const e = map.edges.get(edgeId);
        const [verge, walk] = streetOf(e);
        const curb = (sign > 0 ? e.asphalt[1] : e.asphalt[0]) + sign * (GUTTER + CURB);
        const lot = lots.find((one) => one.side === `${edgeId}:${sign}` && one.entrance === s);
        const where = { kind: `curb cut on ${edgeId} side ${sign} at ${s.toFixed(1)}`, x: 0, y: 0 };
        [where.x, where.y] = pointOn(e, s, curb);
        const cut = (why) => fault("cut", { ...where, kind: `${where.kind}: ${why}` });
        if (!uncut.delete(lot)) {
          cut("no matching unserved lot");
          continue;
        }
        // (in front of the entrance, which opens at the back of the sidewalk, or a little behind it where a lot's
        // straight front meets the inside of a bend)
        const mouth = [0, 1].map((k) => lot.at[k] + lot.u[k] * lot.gate);
        const back = sidewalkOffset(e, sign) + (sign * walk) / 2;
        const [bx, by] = pointOn(e, s, back),
          [ax, ay] = pointOn(e, s - 0.5, back),
          [cx, cy] = pointOn(e, s + 0.5, back);
        const tl = Math.hypot(cx - ax, cy - ay) || 1;
        const tx = (cx - ax) / tl,
          ty = (cy - ay) / tl;
        const along = (mouth[0] - bx) * tx + (mouth[1] - by) * ty,
          behind = ((mouth[0] - bx) * ty - (mouth[1] - by) * tx) * sign;
        if (Math.abs(along) > 1 || behind < -0.5 || behind > 2.5)
          cut(`not before the entrance (${along.toFixed(2)} m along, ${behind.toFixed(2)} m behind)`);
        const [mx, my] = pointOn(e, s, sidewalkOffset(e, sign));
        const reach = half + CUT_TAPER_M;
        // (no ramp or letdown runs into it, and the junction is beyond its slopes)
        for (const other of openings.at(where.x, where.y))
          if (Math.hypot(other.at[0] - mx, other.at[1] - my) < reach + other.half) cut("an opening");
        for (const along of [-reach, 0, reach])
          if (fills.holds(...pointOn(e, s + along, curb)) || s + along < 0 || s + along > e.cum.at(-1))
            cut("a junction");
        // (nothing stands in the grass across it, and no bus stops beside it)
        for (const along of [-reach, -reach / 2, 0, reach / 2, reach])
          for (const out of [0, verge / 2, verge]) {
            const [x, y] = pointOn(e, s + along, curb + sign * out);
            for (const c of posts.at(x, y)) if (Math.hypot(c.x - x, c.y - y) < c.radius + 0.3) cut(c.kind ?? "a post");
            for (const thing of things.at(x, y))
              if (Math.hypot(thing.x - x, thing.y - y) < (thing.stop ? CUT_STOP_M : thing.r + 0.5))
                cut(thing.stop ? "a bus stop" : "furniture");
          }
      }
  assert.equal(uncut.size, 0, `${id}: every lot without a mapped driveway needs a curb cut`);
  assert.ok(cars.length > lots.length, `${id}: ${cars.length} cars in ${lots.length} lots`);
  // only wheel stops stand on a lot's asphalt
  const asphalt = new Near();
  for (const lot of lots) {
    const box = pavedOf(lot);
    asphalt.add(box, ...bounds(outline(box)));
  }
  for (const piece of pieces) {
    if (piece.kind === "stop") continue;
    const box = footprint(piece);
    if (asphalt.near(box.x, box.y, Math.hypot(box.hl, box.hw)).some((lot) => overlap(box, lot) > 0.25))
      fault("lot", piece);
  }
  // (the street is drawn over the ground, so the odd corner of a sheet may lie under a sidewalk or a junction)
  if (wrong.ground <= 10) wrong.ground = 0;
  const faults = Object.fromEntries(Object.entries({ ...wrong, hidden }).filter(([, n]) => n));
  assert.deepEqual(
    faults,
    {},
    `${id}: ${JSON.stringify(faults)}, first ${JSON.stringify(first)} (${looks} sight lines)`,
  );
  return { plan, again: () => atOnce(yardPlanSteps(loadMap(key), options)), looks };
}

// The share each kind of front edge has of the fences, walls and hedges.
const EDGES = ["picket", "iron", "slat", "chain", "rail", "granite", "brick", "timber", "box"];
// and the side and back yards': their tall fences and hedges, and what stands in them
const BACKS = ["board", "mesh", "cedar"];
const ITEMS = { patio: ["table"], veg: ["veg"], shed: ["shed"], play: ["swing", "climber"] };
const shares = (amounts) => {
  const total = amounts.reduce((a, b) => a + b, 0);
  return amounts.map((v) => v / total);
};
const apart = (p, q) => p.reduce((sum, v, k) => sum + Math.abs(v - q[k]), 0) / 2;
function checkMixes(mixes, what) {
  for (const [i, [a, p]] of mixes.entries())
    for (const [b, q] of mixes.slice(i + 1))
      assert.ok(apart(p, q) > 0.08, `${a} and ${b} have nearly the same ${what} (${apart(p, q).toFixed(2)} apart)`);
}

// Checks the plans of these neighbourhoods, and that no two of them look alike. `twice`: the ones planned again.
export function checkPlans(ids, twice = []) {
  checkClearanceBoundaries();
  checkBridgeApproaches();
  assert.deepEqual(Object.keys(YARD_STYLES).sort(), Object.keys(MAPS).sort(), "every neighbourhood has its own yards");
  checkMixes(
    Object.entries(YARD_STYLES).map(([id, { edges }]) => [id, shares(EDGES.map((kind) => edges[kind] ?? 0))]),
    "choice of fences and walls",
  );
  const backs = ({ fences, items }) => [
    ...shares(BACKS.map((kind) => fences[kind] ?? 0)),
    ...shares(Object.keys(ITEMS).map((item) => items[item] ?? 0)),
  ];
  checkMixes(
    Object.entries(YARD_STYLES).map(([id, style]) => [id, backs(style.backs)]),
    "choice of side and back yards",
  );
  const mixes = [],
    backMixes = [];
  for (const id of ids) {
    const { plan, again, looks } = checkPlan(id, MAPS[id]);
    // (a boolean: a failure must not print two plans)
    if (twice.includes(id)) assert.ok(isDeepStrictEqual(plan, again()), `${id}: the same map gives the same yards`);
    const count = (kinds) => plan.pieces.filter((piece) => kinds.includes(piece.kind)).length;
    mixes.push([id, shares(EDGES.map((kind) => count([kind])))]);
    backMixes.push([
      id,
      backs({
        fences: Object.fromEntries(BACKS.map((kind) => [kind, count([kind])])),
        items: Object.fromEntries(Object.entries(ITEMS).map(([item, kinds]) => [item, count(kinds)])),
      }),
    ]);
    console.log(
      `${id}: ${plan.pieces.length} pieces, ${plan.lots.length} lots, ${plan.cars.length} cars, ${looks} sight lines clear`,
    );
  }
  checkMixes(mixes, "fences and walls");
  checkMixes(backMixes, "side and back yards");
}
