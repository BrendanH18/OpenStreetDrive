// Where the gardens, fences, low walls and parking lots beside the streets go. Render-only: the simulation
// knows nothing of them, so every piece stays off the pavement and low enough not to hide what the driver is
// judged on (see TALL_M and sightSteps). The same map gives the same plan: every choice hashes a street or
// building id. yards.js draws the plan.
import { boxPolygon, buildingShapes } from "../map/building-scenery.js";
import { junctionFills } from "../map/junctions.js";
import { headingAt, pointAt, projectPoint } from "../map/mapdata.js";
import { bounds } from "../map/polygon.js";
import { sceneryFor, trimAt } from "../map/scenery.js";
import { CURB, GUTTER, sidewalkOffset, streetOf } from "../map/streets.js";
import { inside } from "../map/waters.js";
import { obbPolygonOverlap } from "../sim/collision.js";
import { ParkedCars } from "../sim/parking.js";
import { CAR } from "../sim/vehicle.js";
import { RibbonPath } from "../map/ribbon.js";
import { sceneryHash as hash01 } from "../map/scenery-hash.js";
import { apronSites, streetOpenings } from "./street-space.js";
import {
  BLOCKED,
  BUILT,
  DRIVE,
  GroundGrid,
  KEEP,
  Nearby,
  OwnerGrid,
  PAVED,
  SIM,
  STOP,
  USED,
  WALK,
} from "./yard-grid.js";
import { LOW_EDGE, yardStyle } from "./yard-styles.js";
import { LotLines, matchLots, parcelIndexSteps } from "./lot-lines.js";

// Half length along the street, half width and height of each piece, in metres.
export const PIECES = {
  picket: { hl: 1, hw: 0.07, top: 0.95 },
  iron: { hl: 1, hw: 0.05, top: 1 },
  slat: { hl: 1, hw: 0.07, top: 0.95 },
  chain: { hl: 1, hw: 0.05, top: 1 },
  rail: { hl: 1, hw: 0.08, top: 0.85 },
  granite: { hl: 1, hw: 0.17, top: 0.45 },
  brick: { hl: 1, hw: 0.14, top: 0.48 },
  timber: { hl: 1, hw: 0.1, top: 0.3 },
  box: { hl: 1, hw: 0.24, top: 0.46 },
  post: { hl: 0.07, hw: 0.07, top: 1 },
  pier: { hl: 0.2, hw: 0.2, top: 0.95 },
  border: { hl: 0.7, hw: 0.42, top: 0.5 },
  low: { hl: 0.7, hw: 0.42, top: 0.34 },
  wild: { hl: 0.7, hw: 0.45, top: 0.5 },
  bush: { hl: 0.6, hw: 0.6, top: 0.95 },
  ball: { hl: 0.42, hw: 0.42, top: 0.8 },
  grass: { hl: 0.45, hw: 0.45, top: 0.9 },
  rock: { hl: 0.5, hw: 0.4, top: 0.42 },
  veg: { hl: 1.2, hw: 0.55, top: 0.8 },
  planter: { hl: 0.45, hw: 0.45, top: 0.95 },
  bench: { hl: 0.8, hw: 0.25, top: 0.8 },
  stop: { hl: 0.9, hw: 0.08, top: 0.13 },
  // beside and behind the houses (backsAlong)
  board: { hl: 1, hw: 0.07, top: 1.8 },
  mesh: { hl: 1, hw: 0.05, top: 1.5 },
  cedar: { hl: 1, hw: 0.4, top: 1.7 },
  gate: { hl: 1, hw: 0.07, top: 1.8 },
  tallpost: { hl: 0.07, hw: 0.07, top: 1.9 },
  bins: { hl: 0.95, hw: 0.38, top: 1 },
  shed: { hl: 1.25, hw: 0.95, top: 2.25 },
  swing: { hl: 1.6, hw: 0.9, top: 2.05 },
  climber: { hl: 1.6, hw: 0.75, top: 2.2 },
  table: { hl: 0.95, hw: 0.85, top: 0.78 },
};
export const YARD_TOP_M = 1;
// Only behind the front of a house, off every sight line, does anything stand taller than YARD_TOP_M, and
// nothing taller than this. Canadian back fences are about 1.8 m.
export const BACK_TOP_M = 2.3;
export const BACK_KINDS = new Set(["board", "mesh", "cedar", "gate", "tallpost", "shed", "swing", "climber"]);
// Every kind the side and back yards place (laterSteps): the lower fences and hedges that stand in for the tall
// ones, the bins and the things in the yards, and the plants of a bed along the back fence.
export const LATER_KINDS = [
  ...BACK_KINDS,
  ...["slat", "chain", "box", "post", "bins", "table", "veg"],
  ...["bush", "grass", "border", "low"],
];
// Anything taller than this stays out of the sight lines into side streets, and away from crossings,
// driveways, signs and signals.
export const TALL_M = 0.52;
// How many pieces the last look (sweep) judges between steps: about half a millisecond's worth.
const SWEEP_STEP = 512;
const TRUNK_M = 0.9; // from the middle of a trunk to the middle of the first plant
const TRUNK_OFF_M = 0.5; // a trunk farther than this from the middle of the grass gets no bed
// Most street trees stand in plain grass: this share of a city's own (yard-styles.js `verge`) has a bed.
const VERGE_SHARE = 0.4;
const VERGE_GAP_M = 0.8;
const VERGE_TOP_M = 0.42; // beds between the curb and the sidewalk
const CORNER_M = 0.4; // a side fence starts where the front one ends
const BED_GAP_M = 0.2; // grass between the stone edging and a hedge, including on the half-metre grid
const TWIN_M = 0.6; // fences and walls this close side by side would be one
const EVEN_TWIN_M = 1; // and an even line's (behind the houses), past the end of the other by up to EVEN_PAST_M
const EVEN_PAST_M = 0.5;
const EVEN_OFF_M = 0.3;
const FENCES = { picket: 0, iron: 1, slat: 2, chain: 3, rail: 4 }; // and the post each one ends on
const TALL_FENCES = { board: 0, mesh: 1, gate: 0 }; // (on a tall post)
const FRONT_WHY = 1,
  SIGHT_WHY = 2,
  THICK_WHY = 4;
// The front line: the fronts of the houses along a street, and between them the deeper of the two either side.
// Anything taller than YARD_TOP_M keeps FRONT_M behind it.
const FRONT_M = 0.6;
const FRONT_REACH = 12; // stations either side a gap takes its line from
const FRONT_EDGE_M = 0.36; // half a cell's diagonal
const FRONT_SPREAD = 2; // stations either side whose line a station's front takes too, the deepest
const FRONT_DEEP_M = 24; // a wall farther back than this is not a front
const FRONT_OPEN_M = 6; // the line across open ground, at least

// What covers the ground, in the order yards.js shades them.
export const SURFACES = ["mulch", "gravel", "paver", "ivy", "meadow", "stone", "asphalt", "paint"];

// The parts of a street's width (across), from the outside in.
const CLEAR = 0,
  VERGE = 1,
  SIDEWALK = 2,
  ROAD = 3;
const REACH_M = 40; // how far behind a sidewalk a yard is measured
const FRINGE_M = 180; // streets running on past the buildings are planted this far
const ARTERIAL_FRINGE_M = 620;
const LOT_STALL_M = 2.7;
const BLOCK_LAWN_M = 12; // reserve only this much lawn in front of a large building set well back
const LOT_CAR_COLORS = [0xd9dbdd, 0x2a2d31, 0x8d9299, 0x3b4a63, 0x7d2a2a, 0xf0f0ec, 0x5c6a58, 0xb7a88f, 0x1d2126];
const SIGHT_M = 80; // how far the car sees (sim/visibility.js)
// How closely sightSteps looks, in metres: eyes near a corner and farther back, targets, points on a line.
const EYE_STEP = 3,
  FAR_STEP = 7,
  TARGET_STEP = 3,
  BEND_STEP = 8,
  LOOK_STEP = 1.4;
// A line through less of a building than this may really pass its corner, so it takes this many points in a row.
const CUT_M = 12;
const CUT = Math.floor(CUT_M / LOOK_STEP) + 1;
const SLAB_M = 0.36; // a point this far inside a polygon is in a cell the grid has marked for it
const LOW_SHIFT = 2,
  LOW_CELLS = 1 << LOW_SHIFT; // ground for low pieces is marked in squares this many cells of the grid wide
const BESIDE_M = 1; // room between a line and anything tall
const APPROACH_M = 14; // nothing is planted this near the end of a bridge
const SHORE_M = 26; // water farther back than this is past the last shrubs
const SOUND_M = 3;
const ENTRY_M = 3.2; // half the flat of a lot's lowered curb
const CURB_TAPER_M = 0.8; // and the slope at either end (roads.js)
const GATE_M = 3.4; // from the middle of a lot's entrance to the end of the lot, at least
const GATE_STEP = 0.5; // how finely another place for an entrance is looked for
// How near the middle of a curb parking space has its car over an entrance's flat: half the entrance, half a car
// and what a car may stand off the middle of its space (sim/parking.js).
const BAY_REACH_M = ENTRY_M + CAR.length / 2 + 0.6;
const JOIN_M = 0.005; // a gap this wide between a lot's entrance and the sidewalk is closed
const PAVED_FROM_M = 5; // how far behind the sidewalk the lawn's field takes a lot's paving from
const NO_BAYS = Object.freeze([]);
const COMMERCIAL = new Set(["primary", "secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"]);

const pick = (weights, r) => {
  const entries = Object.entries(weights);
  let at = r * entries.reduce((n, [, w]) => n + w, 0);
  for (const [name, w] of entries) if ((at -= w) < 0) return name;
  return entries.at(-1)[0];
};

// The stretches of each street on a bridge or close to one, by its edge's id.
function bridgeSpans(map, streets) {
  const spans = new Map();
  const add = (id, a, b) => spans.set(id, [...(spans.get(id) ?? []), [a - APPROACH_M, b + APPROACH_M]]);
  for (const { edge, from, to } of map.bridges ?? []) add(edge, Math.min(from, to), Math.max(from, to));
  // (a two-way street is planned along one of its edges, so its other edge's spans are measured from there)
  for (const { edge, twin } of streets) {
    const L = edge.cum.at(-1);
    for (const [a, b] of (twin && spans.get(twin.id)) ?? []) add(edge.id, L - b + APPROACH_M, L - a - APPROACH_M);
  }
  return spans;
}

// The rows of a street's ribbon, worked out once.
const ribbons = new WeakMap();
function ribbonOf(edge) {
  if (!ribbons.has(edge)) ribbons.set(edge, new RibbonPath(edge.pts).rows);
  return ribbons.get(edge);
}

// One side of a street, measured from the back of its sidewalk: `s` along the street, `d` away from it.
class Side {
  constructor(edge, sign) {
    this.edge = edge;
    this.sign = sign;
    this.id = `${edge.id}:${sign}`;
    this.rows = ribbonOf(edge);
    this.length = this.rows.at(-1)?.s ?? 0;
    this.base = sidewalkOffset(edge, sign) + (sign * streetOf(edge)[1]) / 2;
    this.commercial = COMMERCIAL.has(edge.cls);
    this.k = 0;
  }

  // Moves to the stretch of the street that station `s` is on, and returns how far along it.
  seek(s) {
    const { rows } = this;
    s = Math.max(0, Math.min(this.length, s));
    while (this.k > 0 && rows[this.k].s > s) this.k--;
    while (this.k < rows.length - 2 && rows[this.k + 1].s < s) this.k++;
    const from = rows[this.k].s;
    return (s - from) / Math.max(1e-6, rows[this.k + 1].s - from);
  }

  frame(s) {
    const t = this.seek(s);
    const a = this.rows[this.k],
      b = this.rows[this.k + 1];
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      nx: a.nx + (b.nx - a.nx) * t,
      ny: a.ny + (b.ny - a.ny) * t,
    };
  }

  at(s, d) {
    const t = this.seek(s),
      lat = this.base + this.sign * d;
    const a = this.rows[this.k],
      b = this.rows[this.k + 1];
    return [
      a.x + (b.x - a.x) * t + (a.nx + (b.nx - a.nx) * t) * lat,
      a.y + (b.y - a.y) * t + (a.ny + (b.ny - a.ny) * t) * lat,
    ];
  }

  // The way a piece on this side faces: its own right-hand side is away from the street.
  heading(s) {
    const t = this.seek(s);
    const a = this.rows[this.k],
      b = this.rows[this.k + 1];
    return Math.atan2(this.sign * (a.nx + (b.nx - a.nx) * t), -this.sign * (a.ny + (b.ny - a.ny) * t));
  }
}

export class YardPlanner {
  constructor(map, inputs = null) {
    this.map = map;
    this.prepared = false;
    this.grid = new GroundGrid();
    this.owner = new OwnerGrid(1);
    this.low = new GroundGrid(this.grid.cell * LOW_CELLS); // low pieces only, including across sight lines
    this.front = new GroundGrid(); // the ground before the front line (backsAlong)
    this.slabs = new Map(); // the stretches of each street's pavement, by the ids of its edges
    this.streets = new Nearby();
    this.walls = new Nearby();
    this.posts = new Nearby();
    this.boxes = new Nearby(); // porches, steps and hedges
    this.fences = new Nearby(); // fences and walls placed so far
    this.pieces = [];
    this.fronts = new Map(); // the front panel each piece of a side fence or wall turns back from
    this.ground = [];
    this.cars = [];
    this.lots = [];
    this.anchor = { x: 0, y: 0 };
    this.counts = { yards: 0, lots: 0, open: 0, forecourts: 0, verges: 0, backs: 0 };
    this.entrances = new Map(); // where a lot's entrance crosses the curb, by edge and side (roads.js drops it)
    this.bays = new Map(); // the stations of the curb parking spaces, by side of a street (curbBays)
    this.sides = [];
    this.roads = sceneryFor(map).roads;
    this.spans = bridgeSpans(map, this.roads.streets);
    if (inputs) this.setInputs(inputs);
  }

  // `shapes`: every building drawn (buildings.js), `doors`: the shop fronts and lobby doors among them,
  // `keep`: polygons of the walks and paving already drawn, `water(x, y)`: wet or harbour ground, `furniture`:
  // streetFurniture(map) (furniture.js), which draws too, and this has to load without Three.js.
  setInputs({ id = null, shapes, doors = [], keep = [], water = () => false, furniture }) {
    if (!Array.isArray(furniture)) throw new TypeError("The yards' plan needs the street furniture.");
    this.style = yardStyle(id);
    this.shapes = shapes;
    this.doors = doors;
    this.keep = keep;
    this.water = water;
    this.furniture = furniture;
    this.shops = new Set(doors.filter((d) => d.shop).map((d) => d.i));
  }

  // Whether there is no ground at (s, d) beside a street: a bridge carries the street there, or it is water.
  afloat(side, s, d) {
    const spans = this.spans.get(side.edge.id);
    if (spans?.some((span) => s > span[0] && s < span[1])) return true;
    const at = side.at(s, d);
    return this.water(at[0], at[1]);
  }

  // `lotsPlanned(entrances)` is called once the parking lots are laid out, about halfway: no entrance is added after.
  *steps(lotsPlanned = () => {}) {
    if (!this.prepared) yield* this.prepareMap(this.shapes);
    yield* this.paintBuildings();
    yield* this.measure();
    if (this.style.lots)
      for (const side of this.sides) {
        this.lotsAlong(side);
        yield;
      }
    lotsPlanned(this.entrances);
    const lines = this.parcels && new LotLines(PIECES.cedar.hw + BED_GAP_M);
    for (const side of this.sides) {
      this.frontsAlong(side, lines);
      yield;
    }
    for (const side of this.sides) {
      this.openAlong(side, lines);
      yield;
    }
    yield* this.sweep();
    // Verge beds check each plant themselves before adding it.
    if (this.style.verge) yield* this.verges();
    const { pieces, ground, cars, lots, counts, entrances } = this;
    // Hand these lists to the caller. Once packed, the individual pieces and
    // quads can go even if the back yards wait until after the first draw.
    this.pieces = [];
    this.ground = [];
    this.fronts.clear();
    return { pieces, ground, cars, lots, counts, entrances };
  }

  // The side and back yards, after the rest (yards.js draws them once the street is ready): only what they add.
  *laterSteps() {
    if (this.style.backs) yield* this.backs();
    // The median rear depth can leave one end of a yard over water.
    yield* this.sweep(this.water);
    return { pieces: this.pieces, ground: this.ground, counts: this.counts };
  }

  // --- what is already there ---

  *prepareMap(shapes = buildingShapes(this.map)) {
    const { map, grid } = this;
    this.parcels = yield* parcelIndexSteps(map.pack?.parcels);
    for (const { edge: e, twin } of this.roads.streets) {
      const rows = ribbonOf(e);
      const slabs = [];
      for (const edge of [e, twin]) if (edge) this.slabs.set(edge.id, slabs);
      const [verge, walk] = streetOf(e);
      const out = GUTTER + CURB + verge + walk;
      const lo = e.asphalt[0] - out,
        hi = e.asphalt[1] + out;
      for (let k = 1; k < rows.length; k++) {
        const a = rows[k - 1],
          b = rows[k];
        const at = (r, lat) => [r.x + r.nx * lat, r.y + r.ny * lat];
        const quad = [at(a, lo), at(b, lo), at(b, hi), at(a, hi)];
        grid.polygon(quad, PAVED);
        const slab = slabOf(quad);
        if (slab) slabs.push(slab);
      }
      for (let k = 1; k < e.pts.length; k++) {
        const [a, b] = [e.pts[k - 1], e.pts[k]];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 1e-6) continue;
        const ux = (b[0] - a[0]) / L,
          uy = (b[1] - a[1]) / L;
        this.streets.add({ a, ux, uy, L, lo: e.asphalt[0], hi: e.asphalt[1], verge, walk }, [a, b], Math.max(-lo, hi));
      }
      yield;
    }
    for (const { poly } of junctionFills(map)) grid.polygon(poly, PAVED, 0.3);
    for (const rb of map.roundabouts?.values?.() ?? []) grid.disc(rb.x, rb.y, rb.outer_r + GUTTER + 2.5, PAVED);
    yield;
    // The simulation sees just the mapped buildings. Their walls are known before the page draws the
    // porches, walks and extra houses, so a worker can already trace the sight lines.
    let walls = 0;
    for (const b of shapes) {
      if (typeof b.i !== "number") continue;
      grid.polygon(b.pts, BUILT | SIM);
      if (++walls % 64 === 0) yield;
    }
    // (and as they were surveyed: a wall is drawn a little inside its outline)
    for (const { pts } of map.pack?.buildings ?? []) {
      if (!pts?.length) continue;
      grid.polygon(pts, BUILT | SIM);
      this.addWall(pts);
      if (++walls % 64 === 0) yield;
    }
    yield;
    for (const area of map.parks ?? []) if (area.closed) for (const ring of area.rings ?? []) grid.polygon(ring, STOP);
    for (const { pts = [] } of map.rail?.tracks ?? [])
      for (let k = 1; k < pts.length; k++) grid.stroke(pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1], 4.5, STOP);
    for (const site of apronSites(map)) {
      grid.polygon(boxPolygon(site), KEEP | DRIVE, 0.5);
      // (the sidewalk end of the driveway too, which the car's own rectangle stops short of)
      const reach = { ...site, cx: site.cx - site.ux * 1, cy: site.cy - site.uy * 1 };
      grid.polygon(boxPolygon(reach), KEEP | DRIVE, 0.5);
      const along = { cx: site.cx, cy: site.cy, ux: -site.uy, uy: site.ux, hl: 11, hw: 3.6 };
      this.low.polygon(boxPolygon(along), 1, 1);
    }
    yield;
    const scenery = sceneryFor(map);
    for (const c of scenery.circles) {
      grid.disc(c.x, c.y, c.radius + 0.4, KEEP);
      this.posts.add(c, [[c.x, c.y]], 1.5);
      if (c.kind !== "tree" && c.kind !== "lamp_post") this.low.disc(c.x, c.y, 4, 1);
    }
    for (const c of map.crosswalks ?? []) {
      const e = map.edges.get(c.edge);
      if (!e) continue;
      for (const sign of [-1, 1]) {
        const p = new Side(e, sign).at(c.s, 0);
        this.low.disc(p[0], p[1], 8, 1);
      }
    }
    this.bays = curbBays(map, this.roads.streets);
    yield;
    yield* this.sightSteps();
    this.slabs.clear(); // (only the sight lines use these)
    this.prepared = true;
  }

  // The rest needs the buildings as drawn, in their drawing order for the owner of each cell.
  *paintBuildings() {
    const { grid } = this;
    for (const [k, b] of this.shapes.entries()) {
      if (typeof b.i !== "number") grid.polygon(b.pts, BUILT);
      this.owner.polygon(b.pts, k + 1);
      this.addWall(b.pts);
      for (const box of b.boxes ?? []) {
        if (!["porch", "porch_step", "hedge"].includes(box.part)) continue;
        const outline = boxPolygon(box);
        grid.polygon(outline, KEEP, 0.3);
        this.boxes.add(box, outline, 1.5);
      }
      if (k % 64 === 63) yield;
    }
    let paths = 0;
    for (const { x, y, nx, ny, half, shop } of this.doors) {
      const deep = shop ? 0.9 : 2.4;
      grid.polygon(
        boxPolygon({ cx: x + nx * deep, cy: y + ny * deep, ux: nx, uy: ny, hl: deep, hw: half + 0.2 }),
        KEEP,
      );
      if (++paths % 256 === 0) yield;
    }
    for (const poly of this.keep) {
      grid.polygon(poly, WALK, 0.3);
      if (++paths % 256 === 0) yield;
    }
    yield;
  }

  // The ground a driver looks across into a side street: every line from a lane within SIGHT_M of a
  // junction to the sidewalks of the streets that meet there, and along the inside of a bend, unless a
  // building the simulation knows is in the way. Only low pieces stand on it, and no parked cars.
  *sightSteps() {
    const { map } = this;
    const { legs } = this.roads;
    const points = (edge, sign, from, to, step) => {
      const side = new Side(edge, sign);
      const inner = -streetOf(edge)[1] / 2;
      const out = [];
      for (let s = from; s <= to; s += step) out.push(...side.at(s, inner)); // (x, y, x, y...)
      return out;
    };
    for (const [id, list] of legs) {
      if (list.length < 2 && !list.some(({ st }) => st.twin)) continue;
      const targets = list.map(({ st, out }) => {
        const L = st.edge.cum.at(-1);
        const reach = Math.min(L, SIGHT_M);
        const found = [-1, 1].flatMap((sign) =>
          out ? points(st.edge, sign, 2, reach, TARGET_STEP) : points(st.edge, sign, L - reach, L - 2, TARGET_STEP),
        );
        const on = [];
        for (let k = 0; k < found.length; k += 2) on.push(this.slabAt(st.edge, found[k], found[k + 1]));
        return { st, found, on };
      });
      for (const into of map.inn?.get(id) ?? []) {
        const e = map.edges.get(into);
        if (!e) continue;
        const L = e.cum.at(-1);
        const rows = new Side(e, 1);
        const lanes = e.lane_offsets;
        for (let back = 3; back < Math.min(L, SIGHT_M); back += back < 24 ? EYE_STEP : FAR_STEP) {
          const f = rows.frame(L - back);
          for (const lat of lanes) {
            const eyeX = f.x + f.nx * lat,
              eyeY = f.y + f.ny * lat;
            const from = this.slabAt(e, eyeX, eyeY);
            for (const { st, found, on } of targets) {
              if (st.edge === e || st.twin === e) continue;
              for (let k = 0; k < found.length; k += 2) {
                const dx = found[k] - eyeX,
                  dy = found[k + 1] - eyeY;
                if (dx * dx + dy * dy < (SIGHT_M + 2) ** 2)
                  this.look(eyeX, eyeY, found[k], found[k + 1], from, on[k >> 1]);
              }
            }
          }
        }
      }
      yield;
    }
    for (const { edge: e, twin } of this.roads.streets) {
      const L = e.cum.at(-1);
      if (L < 24 || e.pts.length < 3) continue;
      const sides = [-1, 1].map((sign) => new Side(e, sign));
      const road = (s) => sides[0].at(s, sides[0].base); // (the centreline)
      const walks = (s) => sides.map((side) => side.at(s, -streetOf(e)[1] / 2));
      for (let s = 0; s < L - 12; s += BEND_STEP) {
        const here = road(s);
        for (let far = 12; far < SIGHT_M && s + far < L; far += BEND_STEP) {
          // (on a straight street the line never leaves the pavement)
          const there = road(s + far);
          const bends = [0.25, 0.5, 0.75].some((t) => {
            const [x, y] = road(s + far * t);
            return Math.hypot(x - here[0] - (there[0] - here[0]) * t, y - here[1] - (there[1] - here[1]) * t) > 0.5;
          });
          if (!bends) continue;
          for (const walk of walks(s + far)) this.look(here[0], here[1], walk[0], walk[1]);
          // (and from the car coming the other way)
          if (twin) for (const walk of walks(s)) this.look(there[0], there[1], walk[0], walk[1]);
        }
      }
      yield;
    }
  }

  // The stretch of a street's pavement that (x, y) is on, or null.
  slabAt(edge, x, y) {
    for (const slab of this.slabs.get(edge.id) ?? [])
      if (slab.every(({ nx, ny, c }) => nx * x + ny * y >= c)) return slab;
    return null;
  }

  // One of those lines, from a to b, which stand on the stretches of pavement `from` and `to`.
  look(ax, ay, bx, by, from = null, to = null) {
    const { grid, low } = this;
    const n = Math.ceil(Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2) / LOOK_STEP);
    // (it can only meet open ground between the two)
    const first = from ? Math.floor(n * shareOn(from, ax, ay, bx - ax, by - ay)) + 1 : 1,
      last = to ? Math.ceil(n * (1 - shareOn(to, bx, by, ax - bx, ay - by))) - 1 : n - 1;
    if (first > last) return;
    // (counted in cells from here on)
    const dx = (bx - ax) / n / grid.cell,
      dy = (by - ay) / n / grid.cell;
    ax /= grid.cell;
    ay /= grid.cell;
    let clear = false;
    for (let k = first; k <= last; k++) {
      const i = Math.floor(ax + dx * k),
        j = Math.floor(ay + dy * k);
      // (a whole square already restricted to low pieces needs no further check)
      const si = i >> LOW_SHIFT,
        sj = j >> LOW_SHIFT;
      if (low.get(si, sj) || grid.get(i, j) & PAVED) continue;
      if (!clear && this.walled(ax, ay, dx, dy, n)) return;
      clear = true;
      low.span(sj, si, si, 1);
    }
  }

  // Whether CUT points in a row of a line lie in a building: then one of every CUT does.
  walled(ax, ay, dx, dy, n) {
    const { grid } = this;
    const wall = (k) => (grid.get(Math.floor(ax + dx * k), Math.floor(ay + dy * k)) & SIM) !== 0;
    for (let k = CUT; k < n; k += CUT) {
      if (!wall(k)) continue;
      let from = k,
        to = k;
      while (from > 1 && wall(from - 1)) from--;
      while (to < n - 1 && to - from < CUT && wall(to + 1)) to++;
      if (to - from + 1 >= CUT) return true; // (the grid is coarser than the simulation's outlines)
    }
    return false;
  }

  // For each metre of each side of each street: the first wall behind the sidewalk, whose it is, and how
  // much open ground there is before anything at all.
  *measure() {
    const { map, grid, owner, shapes } = this;
    const [left, bottom, right, top] = map.extent ?? [-Infinity, -Infinity, Infinity, Infinity];
    for (const { edge: e } of this.roads.streets) {
      const L = e.cum.at(-1);
      for (const sign of [1, -1]) {
        const side = new Side(e, sign);
        if (side.rows.length < 2 || L < 8) continue;
        const n = Math.floor(L) + 1;
        const past = side.commercial ? ARTERIAL_FRINGE_M : FRINGE_M;
        side.n = n;
        side.wall = new Float32Array(n).fill(Infinity);
        side.open = new Float32Array(n);
        side.who = new Int32Array(n).fill(-2); // a shape, -1 for none within reach, -2 for no yard here
        for (let k = 0; k < n; k++) {
          const { x: x0, y: y0, ux, uy } = this.ray(side, k);
          if (x0 < left - past || x0 > right + past || y0 < bottom - past || y0 > top + past) continue;
          if (grid.at(x0 + ux * 0.7, y0 + uy * 0.7) & (PAVED | STOP) || this.afloat(side, k, 1)) continue;
          let d = 0.6,
            open = 0,
            paved = false;
          let flags = 0;
          for (; d < REACH_M; d += 0.5) {
            const x = x0 + ux * d,
              y = y0 + uy * d;
            flags = grid.at(x, y);
            if (!open && flags & BLOCKED && !(flags & DRIVE)) open = d;
            if (flags & (BUILT | STOP)) break;
            if (flags & PAVED) {
              paved = true;
              break;
            }
          }
          // (a traffic island or the sliver between two streets is not a yard)
          if (paved && d < 13) continue;
          const dry = this.dry(side, k, Math.min(d, SHORE_M));
          if (dry < 12) continue;
          side.open[k] = Math.min(open || d, dry);
          side.who[k] = -1;
          if (!(flags & BUILT) || dry < d) continue;
          let who = 0;
          for (let more = 0; more <= 1.5 && !who; more += 0.5)
            who = owner.at(x0 + ux * (d + more), y0 + uy * (d + more));
          if (!who) continue;
          const wall = hitWall(shapes[who - 1].pts, x0, y0, ux, uy);
          if (wall > d + 1.5 || wall < d - 1.5) continue;
          side.wall[k] = wall;
          side.who[k] = who - 1;
        }
        this.sides.push(side);
        yield;
      }
    }
  }

  // How far from a sidewalk the ground goes on before any water, or Infinity when there is none within `far`.
  dry(side, s, far) {
    // measure already excluded bridges here. Every sample out from this station shares one street frame.
    const { x, y, nx, ny } = side.frame(s);
    for (let d = SOUND_M; d < far + SOUND_M; d += SOUND_M) {
      const lat = side.base + side.sign * Math.min(d, far);
      if (this.water(x + nx * lat, y + ny * lat)) return d - SOUND_M;
    }
    return Infinity;
  }

  // What part of a street's width a point is on: its asphalt, its sidewalk, the grass between, or none.
  across(x, y) {
    let part = CLEAR;
    const near = this.streets.at(x, y);
    for (let k = 0; k < near.length; k++) {
      const { a, ux, uy, L, lo, hi, verge, walk } = near[k];
      const t = (x - a[0]) * ux + (y - a[1]) * uy;
      if (t < 0 || t > L) continue;
      const lat = (x - a[0]) * uy - (y - a[1]) * ux;
      const out = Math.max(lo - lat, lat - hi) - GUTTER - CURB;
      if (out < 0) return ROAD;
      if (out < verge) part = Math.max(part, VERGE);
      else if (out < verge + walk) part = SIDEWALK;
    }
    return part;
  }

  addWall(pts) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pts) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    this.walls.add({ pts, box }, pts);
  }

  inWall(x, y) {
    const near = this.walls.at(x, y);
    for (let k = 0; k < near.length; k++) {
      const { pts, box } = near[k];
      if (x > box[0] && x < box[2] && y > box[1] && y < box[3] && inside(pts, x, y)) return true;
    }
    return false;
  }

  // Whether a piece stands clear by the map's own outlines: the grid is half a metre coarse, and a straight
  // panel cuts a corner on a bend.
  stands({ kind, x, y, h, sx, size }, water = null) {
    const ux = Math.cos(h),
      uy = Math.sin(h);
    const hl = PIECES[kind].hl * sx,
      hw = PIECES[kind].hw * size;
    // (leaves may brush a wall)
    const l = Math.max(0, hl - 0.1),
      w = Math.max(0, hw - 0.1);
    const near = this.grid.under(x, y, ux, uy, hl + 0.4, hw + 0.4);
    if (water || near & (PAVED | BUILT))
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const px = x + ux * a * hl - uy * b * hw,
            py = y + uy * a * hl + ux * b * hw;
          if (water?.(px, py) || (near & PAVED && b && this.across(px, py) >= SIDEWALK)) return false;
          if (near & BUILT && this.inWall(x + ux * a * l - uy * b * w, y + uy * a * l + ux * b * w)) return false;
        }
    for (const post of this.posts.at(x, y)) {
      const dx = post.x - x,
        dy = post.y - y;
      const long = Math.max(0, Math.abs(dx * ux + dy * uy) - hl),
        wide = Math.max(0, Math.abs(dy * ux - dx * uy) - hw);
      if (long * long + wide * wide < post.radius * post.radius) return false;
    }
    return !(near & KEEP) || !this.boxes.at(x, y).some((box) => overlaps(box, x, y, ux, uy, hl, hw));
  }

  // A last look at this part of the plan. A panel goes with its post.
  *sweep(water = null) {
    const { pieces, fronts } = this;
    // (and a fence or hedge behind the houses with the rest of it, where what is left would be a stub)
    const standing = new Map(),
      short = new Set();
    let judged = 0;
    for (const { panels, min } of this.runs ?? []) {
      let length = 0,
        part = [];
      const end = () => {
        if (length < min) for (const panel of part) short.add(panel);
        length = 0;
        part = [];
      };
      for (const panel of panels) {
        const ok = this.stands(panel, water);
        standing.set(panel, ok);
        if (!ok) end();
        else {
          part.push(panel);
          length += 2 * PIECES[panel.kind].hl * panel.sx;
        }
        if (++judged % SWEEP_STEP === 0) yield;
      }
      end();
    }
    this.runs = null;
    yield;
    const kept = [],
      gone = new Set();
    for (let k = 0; k < pieces.length; k++) {
      const piece = pieces[k];
      if (
        !gone.has(fronts.get(piece)) &&
        !short.has(piece) &&
        (standing.size && standing.has(piece) ? standing.get(piece) : this.stands(piece, water))
      )
        kept.push(piece);
      else {
        gone.add(pieces[k]);
        const post = postOf(pieces[k].kind);
        if (post && pieces[k + 1]?.kind === post) k++;
      }
      if (++judged % SWEEP_STEP === 0) yield;
    }
    this.pieces = kept;
  }

  // --- placing ---

  // Whether a piece of this size may stand at (x, y), and if only a low one may, how far to shrink it.
  // `clear` is what it has to stay off.
  fit(kind, x, y, h, sx = 1, size = 1, clear = BLOCKED) {
    const { hl, hw, top } = PIECES[kind];
    const ux = Math.cos(h),
      uy = Math.sin(h);
    if (this.grid.hits(x, y, ux, uy, hl * sx * size, hw * size, clear)) return 0;
    if (top * size > YARD_TOP_M && this.front.hits(x, y, ux, uy, hl * sx * size, hw * size, 1)) return 0;
    if (top * size <= TALL_M || !this.low.hits(x, y, ux, uy, hl * sx * size + BESIDE_M, hw * size + BESIDE_M, 1))
      return size;
    return -1;
  }

  place(kind, x, y, h, { v = 0, tint = null, sx = 1, size = 1, shrink = false, clear } = {}) {
    const fit = this.fit(kind, x, y, h, sx, size, clear);
    if (!fit) return null;
    if (fit < 0) {
      if (!shrink) return null;
      size = 0.5 / PIECES[kind].top;
    }
    const piece = { kind, x, y, h, v, tint, sx: sx * size, size };
    this.pieces.push(piece);
    return piece;
  }

  // A shade either side of plain for each plant, so no two in a row match.
  shade(key, spread = 0.16) {
    const k = 1 - spread / 2 + spread * hash01(key, 71);
    return [k * (0.96 + 0.08 * hash01(key, 72)), k, k * (0.94 + 0.1 * hash01(key, 73))];
  }

  plant(kind, side, s, d, key, options = {}) {
    const at = side.at(s, d);
    const turn = (hash01(key, 74) < 0.5 ? Math.PI : 0) + (hash01(key, 75) - 0.5) * 0.35;
    const size = options.size ?? (0.9 + 0.2 * hash01(key, 77) > 1 ? 1 : 0.9 + 0.1 * hash01(key, 78));
    const piece = this.place(kind, at[0], at[1], side.heading(s) + turn, { ...options, size });
    if (!piece) return false;
    piece.v = Math.floor(hash01(key, 76) * 12);
    if (options.tint === undefined) piece.tint = this.shade(key);
    return true;
  }

  // Whether a fence or wall already runs beside a line that goes from (x, y) towards `ahead()`.
  // `wide`: how far aside another one is too near, `past`: how far beyond its end, where it is not in line.
  fenced(x, y, ahead, wide = TWIN_M, past = 0) {
    const near = this.fences.at(x, y);
    if (!near.length) return false;
    const next = ahead();
    const L = Math.hypot(next[0] - x, next[1] - y) || 1;
    const ux = (next[0] - x) / L,
      uy = (next[1] - y) / L;
    return near.some((f) => {
      if (Math.abs(f.ux * uy - f.uy * ux) > 0.25) return false;
      const dx = x - f.x,
        dy = y - f.y;
      const aside = Math.abs(dy * f.ux - dx * f.uy);
      return aside < wide && Math.abs(dx * f.ux + dy * f.uy) < f.hl + (aside > 0.25 ? past : 0);
    });
  }

  // Panels along a line, broken wherever something is in the way, with a post at every loose end.
  // `at(t)` gives the point at `t` metres, and `turn` is half a turn where the street is on the other hand
  // (a fence shows it its good side). An `attached` line starts at `from` and ends at the first gap. Returns
  // the stretches it built, from `a` to `b`, with their first and last panels.
  // `runs`, if given, gets each stretch laid ({ panels, min }), for the sweep. An `even` line also breaks where it
  // bunches up or doubles back, as one far behind a bend in the street does, and keeps further from the others.
  line(
    kind,
    at,
    from,
    to,
    { tint = null, key = "", min = 0.8, turn = 0, attached = false, step = 0.25, runs = null, even = false } = {},
  ) {
    const spec = PIECES[kind];
    const tall = spec.top > TALL_M,
      high = spec.top > YARD_TOP_M;
    const thick = spec.hw > 0.2 ? spec.hw : 0;
    // (and why it would not stand where only a lower or thinner one might: FRONT_WHY, SIGHT_WHY, THICK_WHY)
    let why = 0;
    const ok = (t, point) => {
      const x = point[0],
        y = point[1];
      if (this.grid.at(x, y) & BLOCKED) return false;
      // (an even one keeps a little off the ways in and the paving, which the cells only nearly cover)
      if (even && (this.grid.hitsSquare(x, y, EVEN_OFF_M, KEEP | PAVED | STOP) || this.water(x, y))) return false;
      if (high && this.front.at(x, y)) {
        why |= FRONT_WHY;
        return false;
      }
      if (tall && this.low.hitsSquare(x, y, BESIDE_M, 1)) {
        why |= SIGHT_WHY;
        return false;
      }
      if (thick && this.grid.hitsSquare(x, y, thick, KEEP | USED)) {
        why |= THICK_WHY;
        return false;
      }
      if (even ? this.fenced(x, y, () => at(t + 0.1), EVEN_TWIN_M, EVEN_PAST_M) : this.fenced(x, y, () => at(t + 0.1)))
        return false;
      if (!this.grid.hitsSquare(x, y, 0.5, BUILT)) return true;
      for (const dx of BRUSH) for (const dy of BRUSH) if (this.inWall(x + dx, y + dy)) return false;
      return true;
    };
    const built = [],
      laid = [];
    let start = null;
    const close = (end) => {
      const a = start + 0.08,
        b = end - 0.08;
      start = null;
      if (b - a < min) return;
      const first = this.pieces.length;
      const n = Math.max(1, Math.round((b - a) / 2));
      let p = at(a);
      for (let k = 1; k <= n; k++) {
        const q = at(a + ((b - a) * k) / n);
        const h = Math.atan2(q[1] - p[1], q[0] - p[0]);
        const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
        this.pieces.push({
          kind,
          x: (p[0] + q[0]) / 2,
          y: (p[1] + q[1]) / 2,
          h: h + turn,
          v: Math.floor(hash01(`${key}:${k}`, 79) * 4),
          tint,
          sx: long / 2,
          size: 1,
        });
        laid.push({
          x: (p[0] + q[0]) / 2,
          y: (p[1] + q[1]) / 2,
          ux: Math.cos(h),
          uy: Math.sin(h),
          hl: long / 2,
          hw: spec.hw,
        });
        // (each panel brings the post at its own start)
        if (k === (turn ? 1 : n) && postOf(kind)) {
          const [x, y] = turn ? p : q;
          this.pieces.push({ kind: postOf(kind), x, y, h, v: FENCES[kind] ?? TALL_FENCES[kind], tint, sx: 1, size: 1 });
        }
        p = q;
      }
      const own = this.pieces.slice(first).filter((piece) => piece.kind === kind);
      built.push({ a, b, first: own[0], last: own.at(-1) });
      runs?.push({ panels: own, min });
    };
    let last = null,
      way = null;
    for (let t = from; t <= to + 1e-6; t += step) {
      // (a line along a wall breaks where the wall jogs, rather than cutting the corner)
      const here = at(t);
      if (start !== null && Math.hypot(here[0] - last[0], here[1] - last[1]) > 3 * step) close(t - step);
      else if (start !== null && even && bunched(here, last, way, step)) close(t - step);
      if (even && last) way = [here[0] - last[0], here[1] - last[1]];
      last = here;
      if (ok(t, here)) start ??= t;
      else if (start !== null) close(t - step);
      if (attached && start === null) break;
    }
    if (start !== null) close(to);
    // (hedges may stand in rows)
    if (kind !== "box") for (const f of laid) this.fences.add(f, [[f.x, f.y]], f.hl + EVEN_TWIN_M + EVEN_PAST_M);
    built.why = why;
    return built;
  }

  // --- ground ---

  // Everything laid since the last `stand` belongs together, so later sheets always cover earlier ones.
  stand(side, s) {
    const [x, y] = side.at(s, 4);
    this.anchor = { x, y };
  }

  sheet(surface, color, quads) {
    if (quads.length) this.ground.push({ surface, color, quads, ...this.anchor });
  }

  // A strip along the street between two depths (functions of the station), in short pieces so that its
  // edges can wave. `d0`, `d1` return NaN where the strip stops. It also stops at ground marked `off`, which a bed
  // beside the curb turns off: the grid marks a street's whole width as paved, and vergeBed has checked its own.
  strip(side, surface, color, from, to, d0, d1, step = 1, off = PAVED, water = null) {
    const quads = [];
    const pavedAt = (s, d) => {
      const at = side.at(s, d);
      return (this.grid.at(at[0], at[1]) & off) !== 0;
    };
    const n = Math.max(1, Math.ceil((to - from) / step));
    let run = [];
    const close = () => {
      const rows = straightened(run);
      for (let k = 1; k < rows.length; k++) quads.push([rows[k - 1][0], rows[k][0], rows[k][1], rows[k - 1][1]]);
      run = [];
    };
    for (let k = 0; k <= n; k++) {
      const s = from + ((to - from) * k) / n;
      const a = d0(s),
        b = d1(s);
      // (at a corner the other street's sidewalk comes first)
      const blocked = (at) =>
        pavedAt(at, Math.min(b, a + 0.6)) ||
        pavedAt(at, (a + b) / 2) ||
        pavedAt(at, Math.max(a, b - 0.4)) ||
        (water && (water(...side.at(at, a)) || water(...side.at(at, (a + b) / 2)) || water(...side.at(at, b))));
      if (k && blocked(s - (to - from) / n / 2)) close();
      if (b - a > 0.04 && !blocked(s)) run.push([corner(side, s, a), corner(side, s, b)]);
      else close();
    }
    close();
    this.sheet(surface, color, quads);
    return quads;
  }

  flatStrip(side, surface, color, from, to, d0, d1, step, off, water) {
    return this.strip(side, surface, color, from, to, constant(d0), constant(d1), step, off, water);
  }

  // An island bed: a rounded, slightly uneven outline with a stone or turf edge.
  island(side, s, d, along, deep, key, lines, surface = "mulch", color = MULCH) {
    const n = 14;
    const ring = (grow) => {
      const pts = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const r = 0.88 + 0.2 * hash01(`${key}:${k >> 1}`, 81);
        pts.push(corner(side, s + Math.cos(a) * (along * r + grow), d + Math.sin(a) * (deep * r + grow)));
      }
      return pts;
    };
    const fan = (pts) => {
      const middle = corner(side, s, d);
      return pts.map((p, k) => [middle, p, pts[(k + 1) % n], pts[(k + 1) % n]]);
    };
    const rim = ring(0.12);
    if (lines?.crosses(rim)) return null;
    // A gravel bed can span the gap right up to a neighbour's fence.
    if (
      surface === "gravel" &&
      this.fences.someIn(bounds(rim), ({ x, y, ux, uy, hl, hw }) =>
        obbPolygonOverlap({ center: [x, y], heading: Math.atan2(uy, ux), halfLength: hl, halfWidth: hw }, rim),
      )
    )
      return null;
    this.sheet("stone", this.style.stone, fan(rim));
    this.sheet(surface, color, fan(ring(0)));
    return rim;
  }

  clearArea(side, s0, s1, d0, d1) {
    const s = (s0 + s1) / 2,
      at = side.at(s, (d0 + d1) / 2),
      h = side.heading(s);
    return !this.grid.hits(at[0], at[1], Math.cos(h), Math.sin(h), (s1 - s0) / 2, (d1 - d0) / 2, BLOCKED);
  }

  use(side, s0, s1, depth) {
    const n = Math.max(1, Math.ceil((s1 - s0) / 6));
    for (let k = 0; k < n; k++) {
      const a = s0 + ((s1 - s0) * k) / n,
        b = s0 + ((s1 - s0) * (k + 1)) / n;
      this.grid.polygon(
        [side.at(a, 0.2), side.at(b, 0.2), side.at(b, depth((a + b) / 2)), side.at(a, depth((a + b) / 2))],
        USED,
      );
    }
  }

  // --- yards in front of buildings ---

  frontsAlong(side, lines) {
    const { who, wall, n } = side;
    const fronts = [];
    for (let k = 0; k < n; k++) {
      if (who[k] < 0 || wall[k] > 24) continue;
      const last = fronts.at(-1);
      if (last && last.b === who[k] && k - last.k1 <= 3) last.k1 = k;
      else fronts.push({ b: who[k], k0: k, k1: k });
    }
    const real = fronts.filter((f) => f.k1 - f.k0 >= 2);
    side.fronts = real; // (for the yards behind them)
    for (const [i, f] of real.entries()) {
      const before = real[i - 1],
        after = real[i + 1];
      // A lot runs to halfway between neighbours, or a few metres past the last house of a row.
      f.s0 = before && f.k0 - before.k1 < 12 ? (before.k1 + f.k0) / 2 : f.k0 - 4;
      f.s1 = after && after.k0 - f.k1 < 12 ? (f.k1 + after.k0) / 2 : f.k1 + 4;
      while (f.s0 < f.k0 && who[Math.max(0, Math.floor(f.s0))] === -2) f.s0 += 1;
      while (f.s1 > f.k1 && who[Math.min(n - 1, Math.ceil(f.s1))] === -2) f.s1 -= 1;
      f.s0 = Math.max(0, f.s0);
      f.s1 = Math.min(side.length, f.s1);
      f.before = before;
      f.after = after;
    }
    if (this.parcels) matchLots(this.parcels, side, real, this.shapes, lines);
    for (const f of real) {
      const b = this.shapes[f.b];
      const depths = [];
      for (let k = f.k0; k <= f.k1; k++) if (who[k] === f.b) depths.push(wall[k]);
      depths.sort((a, c) => a - c);
      f.near = depths[0];
      f.depth = depths[depths.length >> 1];
      f.wall = (s) => {
        const k = Math.max(f.k0, Math.min(f.k1, s));
        const a = Math.floor(k),
          c = Math.min(f.k1, a + 1);
        const w0 = who[a] === f.b ? wall[a] : f.depth,
          w1 = who[c] === f.b ? wall[c] : f.depth;
        // (a jog in the wall belongs to its nearer part, so nothing is planted inside the building)
        return Math.abs(w0 - w1) > 0.7 ? Math.min(w0, w1) : w0 + (w1 - w0) * (k - a);
      };
      if (f.near < 0.3) continue;
      this.stand(side, (f.k0 + f.k1) / 2);
      if (b.kind === "house") this.house(side, f, b, f.after);
      else this.block(side, f, b);
    }
  }

  recipe(b) {
    const { style } = this;
    const key = `yard:${b.i}`;
    return {
      key,
      edge: pick(style.edges, hash01(key, 1)),
      cover: pick(style.cover, hash01(key, 2)),
      paint: style.paint[Math.floor(hash01(key, 3) * style.paint.length)],
      veg: hash01(key, 4) < style.veg,
      feature: hash01(key, 5) < 0.75,
      lush: hash01(key, 6),
    };
  }

  coverColor(cover, key) {
    const { style } = this;
    const k = 0.92 + 0.16 * hash01(key, 8);
    if (cover === "gravel") return shadeHex(mixHex(style.stone, 0xb8ab97, 0.5), k);
    if (cover === "paver") return shadeHex(style.paving, k);
    if (cover === "ivy") return shadeHex(style.greens[Math.floor(hash01(key, 9) * style.greens.length)], 0.8 * k);
    return shadeHex(MULCH, k);
  }

  house(street, f, b, next) {
    const r = this.recipe(b);
    const { s0, s1 } = f;
    const key = `${r.key}:${street.id}`;
    const { style } = this;
    this.counts.yards++;
    // Leave the strip between sidewalk and parcel public. The soil, planting and fence
    // start together, even when the property begins several metres behind the walk.
    const side = f.lot ?? street;
    const start = f.lot ? Math.max(f.lot.front, f.lot.skew) : 0;
    const room = f.lot ? f.near - start : f.depth;
    if (room < 2.1) {
      if (room > 0) this.tight(side, f, key, start, room);
      this.use(street, f.k0, f.k1, () => f.depth);
      return;
    }
    const low = this.low.hits(...mid(side, (s0 + s1) / 2, start + 1.4), (s1 - s0) / 2, 1.2, 1);
    const edge = low ? (LOW_EDGE[r.edge] ?? r.edge) : r.edge;
    const back = (s) => (s < f.k0 || s > f.k1 ? Math.min(f.depth, f.wall(s)) : f.wall(s)) - 0.03;
    const deep = Math.min(room, 9);

    if (r.cover !== "lawn") {
      const surface = r.cover === "garden" ? "mulch" : r.cover;
      const color = this.coverColor(r.cover, key);
      this.strip(
        side,
        "stone",
        style.stone,
        s0 + 0.12,
        s1 - 0.12,
        () => start + 0.05,
        (s) => Math.min(back(s), start + 9.1),
        1.5,
      );
      this.strip(
        side,
        surface,
        color,
        s0 + 0.24,
        s1 - 0.24,
        () => start + 0.18,
        (s) => Math.min(back(s), start + 8.98),
        1.5,
      );
    }
    this.frontEdge(side, f, r, edge, key, low, start);

    // beds against the house, either side of the steps and the walk
    if (room > 2.6) {
      // (room for flowers before the shrubs, and a household that keeps some)
      const front = room > 4.2 && hash01(key, 24) < 0.42;
      const wide = (s) => (front ? 1.75 : 1.05) + 0.2 * Math.sin(s * 1.1 + hash01(key, 21) * 6);
      if (r.cover === "lawn") {
        for (const [a, c] of this.gaps(side, f.k0, f.k1, (s) => back(s) - 0.55)) {
          const ease = (s) => Math.min(1, (s - a) / 0.6 + 0.35, (c - s) / 0.6 + 0.35);
          this.strip(side, "stone", style.stone, a, c, (s) => back(s) - wide(s) * ease(s) - 0.1, back, 0.7);
          this.strip(side, "mulch", MULCH, a, c, (s) => back(s) - wide(s) * ease(s), back, 0.7);
        }
      }
      let n = 0;
      for (let s = f.k0 + 0.8; s < f.k1 - 0.5; n++) {
        const id = `${key}:f${n}`;
        const roll = hash01(id, 22);
        const kind = roll < 0.46 ? "bush" : roll < 0.68 ? "ball" : roll < 0.86 ? "grass" : "border";
        const d = back(s) - (kind === "bush" ? 0.68 : 0.55);
        if (!this.plant(kind, side, s, d, id, { shrink: true })) this.plant("low", side, s, d, id);
        // (in groups, with a stretch of bare mulch between them)
        s += (kind === "border" ? 1.3 : 1.1) + (hash01(id, 25) < 0.34 ? 0.9 + hash01(id, 26) : 0);
      }
      if (front)
        for (let s = f.k0 + 1; s < f.k1 - 0.7; s += 1.45)
          this.plant("low", side, s, back(s) - 1.45, `${key}:w${Math.round(s * 4)}`, { size: 0.85 });
    }
    // the yard itself
    if (r.cover === "garden" || r.cover === "gravel") {
      const rows = Math.floor((deep - 2.3) / 1.15);
      for (let j = 0; j < rows; j++)
        for (
          let s = s0 + 0.9 + hash01(`${key}:${j}`, 31);
          s < s1 - 0.8;
          s += 1.3 + 0.7 * hash01(`${key}:${j}:${s}`, 32)
        ) {
          const id = `${key}:g${j}:${Math.round(s * 4)}`;
          const roll = hash01(id, 33);
          const gravel = r.cover === "gravel";
          if (roll > (gravel ? 0.44 : 0.7)) continue;
          const kind = gravel
            ? roll < 0.12
              ? "rock"
              : roll < 0.29
                ? "grass"
                : "wild"
            : roll < 0.2
              ? "bush"
              : roll < 0.34
                ? "grass"
                : roll < 0.5
                  ? "border"
                  : "low";
          this.plant(kind, side, s, start + 1.7 + j * 1.15, id, { shrink: true });
        }
    } else {
      if (r.cover === "ivy")
        // clumps of broader leaves in the ground cover
        for (let d = 1.6; d < deep - 1.3; d += 1.5)
          for (
            let s = s0 + 0.9 + 1.6 * hash01(`${key}:${d}`, 34);
            s < s1 - 0.8;
            s += 1.7 + 2.2 * hash01(`${key}:${d}:${s}`, 35)
          )
            this.plant("low", side, s, start + d, `${key}:c${Math.round(d * 10)}:${Math.round(s * 4)}`);
      if (room > 4.4) this.lawnFeature(side, f, r, key, start + Math.min(room * 0.48, 4.6));
    }
    this.gate(street, f, next, key);
    // (not quite to the line it shares with the yard next door, which may start with a fence)
    this.use(street, s0 + 0.35, s1 - 0.35, (s) => Math.min(back(s), f.depth));
  }

  // Runs of the lines d(s) between two stations with nothing in the way of any of them.
  gaps(side, from, to, ...lines) {
    const out = [];
    let start = null;
    const free = (s) =>
      lines.every((d) => {
        const at = side.at(s, d(s));
        return !(this.grid.at(at[0], at[1]) & BLOCKED);
      });
    for (let s = from; s <= to + 1e-6; s += 0.25) {
      if (free(s)) start ??= s;
      else if (start !== null) {
        if (s - 0.25 - start > 0.9) out.push([start, s - 0.25]);
        start = null;
      }
    }
    if (start !== null && to - start > 0.9) out.push([start, to]);
    return out;
  }

  frontEdge(side, f, r, edge, key, low, start) {
    const { style } = this;
    // (on a line two yards share, the first of them to have a side fence builds it on the line itself)
    const from = f.s0 + (f.before?.s1 === f.s0 && !f.before.turned ? 0.12 : 0),
      to = f.s1 - (f.after?.s0 === f.s1 ? 0 : 0.12);
    const bed = (d0, d1, kinds, skip) => {
      for (const [a, b] of this.gaps(side, from, to, () => (d0 + d1) / 2)) {
        const wave = (s) => d1 + 0.14 * Math.sin(s * 1.3 + hash01(key, 41) * 6);
        if (r.cover === "lawn") {
          this.strip(
            side,
            "stone",
            style.stone,
            a,
            b,
            () => d0 - 0.1,
            (s) => wave(s) + 0.08,
            0.9,
          );
          this.strip(side, "mulch", MULCH, a + 0.08, b - 0.08, () => d0, wave, 0.9);
        }
        let n = 0;
        for (let s = a + 0.75; s < b - 0.6; s += 1.32, n++) {
          const id = `${key}:e${n}:${Math.round(a)}`;
          if (hash01(id, 42) < skip) continue;
          this.plant(kinds[Math.floor(hash01(id, 43) * kinds.length)], side, s, (d0 + d1) / 2, id);
        }
      }
    };
    if (edge === "none") return;
    if (edge === "border") return bed(start + 0.16, start + 1.02, ["border", "low"], 0.2);
    if (edge === "rocks") {
      bed(start + 0.2, start + 1.3, ["low", "wild"], 0.4);
      for (let s = from + 0.6 + hash01(key, 44); s < to - 0.5; s += 1.6 + 1.8 * hash01(`${key}:${s}`, 45))
        this.plant("rock", side, s, start + 0.62 + 0.6 * hash01(`${key}:${s}`, 46), `${key}:r${Math.round(s * 2)}`);
      return;
    }
    const tint =
      edge === "granite"
        ? style.stone
        : edge === "brick"
          ? style.brick
          : edge === "timber"
            ? 0x8a6644
            : edge === "box"
              ? this.shade(key, 0.2)
              : edge === "chain"
                ? 0xa9b0b4
                : edge === "iron"
                  ? style.paint[0]
                  : r.paint;
    const clearance = edge === "box" ? 0.42 : edge === "granite" ? 0.34 : 0.28;
    const setback = Math.max(start, clearance + (f.lot?.skew ?? 0));
    const turn = side.sign > 0 ? 0 : Math.PI;
    const built = this.line(edge, (s) => side.at(s, setback), from, to, { tint, key, turn });
    if (!built.length) return;
    if (edge === "brick" && !low)
      for (const s of [from, to]) this.place("pier", ...side.at(s, setback), side.heading(s), { tint });
    // A fence or wall that reaches the corner turns it and runs back to the house line.
    if (edge !== "box") {
      const back = edge in FENCES ? f.depth : Math.min(f.depth, start + 2.4);
      for (const s of [from, to]) {
        const front = built.find(({ a, b }) => Math.abs((s === from ? a : b) - s) < CORNER_M);
        if (!front) continue;
        const first = this.pieces.length;
        this.line(edge, (d) => side.at(s, d), setback + 0.1, back - 0.1, {
          tint,
          key: `${key}:${s}`,
          attached: true,
        });
        for (const piece of this.pieces.slice(first)) this.fronts.set(piece, s === from ? front.first : front.last);
        if (s === to) f.turned = this.pieces.length > first;
      }
    }
    if (r.lush < 0.38)
      bed(setback + 0.3, setback + 1.1, edge === "timber" ? ["border", "wild"] : ["border", "low"], 0.16);
  }

  // Something in the middle of a lawn: raised vegetable beds, or an island of shrubs and flowers.
  lawnFeature(side, f, r, key, middle) {
    if (r.veg) {
      const n = 1 + Math.floor(hash01(key, 51) * 3);
      for (let k = 0, s = f.s0 + 1.8 + hash01(key, 52) * 1.5; k < n && s < f.s1 - 1.4; k++, s += 3)
        this.plant("veg", side, s, middle, `${key}:v${k}`, { size: 1 });
      return;
    }
    if (!r.feature) return;
    const span = f.s1 - f.s0;
    const cell = 7.5;
    for (let k = 0; k < Math.max(1, Math.round(span / cell)); k++) {
      // A surveyed side can cut the last stretch short. Keep the whole bed inside it.
      const room = f.lot || f.after?.lot ? span - k * cell : span;
      this.lawnBed(side, f.s0 + k * cell, Math.min(room, cell), middle, `${key}:i${k}`);
    }
  }

  // One island bed somewhere in a stretch of lawn, smaller where a walk or a porch leaves less room.
  lawnBed(side, from, span, middle, id) {
    for (const scale of [1, 0.7]) {
      const along = (1.5 + hash01(id, 53) * 0.9) * scale,
        deep = (0.85 + hash01(id, 54) * 0.4) * scale;
      const room = span - 2 * along - 0.8;
      if (room < 0) continue;
      for (let n = 0; n < 5; n++) {
        const s = from + 0.4 + along + room * ((hash01(id, 55) + n * 0.382) % 1);
        if (!this.clearArea(side, s - along - 0.3, s + along + 0.3, middle - deep - 0.3, middle + deep + 0.3)) continue;
        this.islandBed(side, s, middle, along, deep, id);
        return;
      }
    }
  }

  islandBed(side, s, d, along, deep, id, lines) {
    const rim = this.island(side, s, d, along, deep, id, lines);
    if (!rim) return null;
    const roll = hash01(id, 56);
    this.plant(roll < 0.5 ? "bush" : roll < 0.75 ? "grass" : "ball", side, s, d, `${id}:c`, { shrink: true });
    for (const t of [-1, 1]) {
      const out = along > 2.1 ? "bush" : "border";
      if (along > 1.35)
        this.plant(out, side, s + t * (along - 0.72), d + 0.1, `${id}:${t}`, { size: 0.85, shrink: true });
      for (const u of along > 1.7 ? [0.22, 0.62] : [0.3])
        this.plant("low", side, s + t * along * u, d - deep * 0.56, `${id}:l${t}:${u}`, { size: 0.75 });
    }
    return rim;
  }

  // A fence across the side yard from one house to the next, level with their fronts.
  gate(side, f, next, key) {
    if (!next || next.k0 - f.k1 > 8 || next.k0 - f.k1 < 1 || hash01(key, 61) < 0.35) return;
    if (this.shapes[next.b].kind !== "house") return;
    const d = Math.max(f.wall(f.k1), side.wall[next.k0]) + 0.5;
    if (!(d < 22)) return;
    const paints = this.style.paint;
    const built = this.line(
      hash01(key, 62) < 0.6 ? "slat" : "picket",
      (s) => side.at(s, d),
      f.k1 - 0.6,
      next.k0 + 0.6,
      {
        tint: paints[Math.floor(hash01(key, 63) * paints.length)],
        key: `${key}:gate`,
        min: 0.6,
      },
    );
    if (built.length) f.gate = d;
  }

  // The strip between a sidewalk and a wall too close for a garden.
  tight(side, f, key, start = 0, room = f.depth) {
    const { style } = this;
    const cover = room < 0.7 ? "paver" : style.tight;
    const back = (s) => f.wall(s) - 0.02;
    this.strip(
      side,
      cover === "garden" ? "mulch" : cover,
      this.coverColor(cover, key),
      f.k0,
      f.k1,
      () => start + 0.02,
      back,
      2,
    );
    if (room < 1 || cover === "paver") return;
    if (style.edges.iron > 30 && room > 1.35 && hash01(key, 64) < 0.6)
      this.line("iron", (s) => side.at(s, start + 0.2), f.k0 + 0.1, f.k1 - 0.1, { tint: style.paint[0], key });
    for (let s = f.k0 + 0.8, n = 0; s < f.k1 - 0.6; s += 1.35, n++) {
      const id = `${key}:t${n}`;
      if (hash01(id, 65) < 0.2) continue;
      const small = room < 1.5;
      this.plant(small || hash01(id, 66) < 0.4 ? "low" : "border", side, s, Math.max(start + 0.5, back(s) - 0.5), id, {
        size: small ? 0.85 : 1,
      });
    }
  }

  // Shops and larger buildings: paving and planters before shop windows, clipped planting elsewhere.
  block(side, f, b) {
    const key = `yard:${b.i}:${side.id}`;
    const { style } = this;
    const back = (s) => f.wall(s) - 0.02;
    this.counts.forecourts++;
    const shop = this.shops.has(b.i) && this.shopFront(side, f);
    if (shop && f.depth > 5) return this.forecourt(side, f, key);
    if (shop || (side.commercial && f.depth < 5 && hash01(key, 1) < 0.75)) {
      const out = (s) => Math.min(back(s), 8);
      this.strip(side, "paver", shadeHex(style.paving, 0.94 + 0.12 * hash01(key, 2)), f.k0, f.k1, () => 0.02, out, 3);
      if (f.depth > 1.9)
        for (let s = f.k0 + 2 + 3 * hash01(key, 3), n = 0; s < f.k1 - 1; n++) {
          const id = `${key}:p${n}`;
          const kind = hash01(id, 4) < 0.28 && f.depth > 2.6 ? "bench" : "planter";
          this.plant(kind, side, s, f.depth > 2.6 ? 0.75 : 0.55, id, {
            size: 1,
            tint: kind === "bench" ? null : this.shade(id, 0.1),
          });
          s += 5 + 4 * hash01(id, 5);
        }
      this.use(side, f.k0, f.k1, out);
      return;
    }
    if (f.depth < 2.1) {
      this.tight(side, f, key);
      this.use(side, f.k0, f.k1, () => f.depth);
      return;
    }
    const clipped = hash01(key, 6) < 0.6;
    const band = 1.5;
    for (const [a, c] of this.gaps(side, f.k0, f.k1, (s) => back(s) - 0.7)) {
      const rim = this.strip(side, "stone", style.stone, a, c, (s) => back(s) - band - 0.1, back, 2);
      this.strip(side, "mulch", MULCH, a, c, (s) => back(s) - band, back, 2);
      if (clipped) this.line("box", (s) => side.at(s, back(s) - band + 0.3), a, c, { tint: this.shade(key, 0.2), key });
      for (let s = a + 0.8, n = 0; s < c - 0.6; n++) {
        const id = `${key}:b${n}:${Math.round(a)}`;
        const roll = hash01(id, 7);
        const kind = roll < 0.45 ? "bush" : roll < 0.75 ? "ball" : roll < 0.9 ? "grass" : "border";
        this.plant(kind, side, s, back(s) - 0.62, id, { shrink: true });
        s += clipped ? 2.1 : 1.25;
      }
      // A hedge against the wall can be well beyond the lawn reserved below.
      if (clipped) for (const quad of rim) if (quad.some((p) => p[3] > BLOCK_LAWN_M)) this.grid.polygon(quad, KEEP);
    }
    // and on the lawn before them, either long clipped beds by the sidewalk or islands
    if (f.depth > 6.8 && hash01(key, 15) < 0.6)
      for (const [from, to] of this.gaps(
        side,
        f.k0 + 0.3,
        f.k1 - 0.3,
        () => 0.8,
        () => 2,
        () => 3.2,
      )) {
        const n = Math.max(1, Math.round((to - from) / 10));
        const span = (to - from) / n;
        for (let k = 0; k < n; k++)
          this.raisedBed(
            side,
            from + span * k + 0.4,
            from + span * (k + 1) - 0.9,
            0.75,
            3.2,
            `${key}:l${Math.round(from)}:${k}`,
          );
      }
    else if (f.depth > 5.2)
      for (let s = f.k0 + 3.5, n = 0; s < f.k1 - 2.5; n++) {
        const id = `${key}:i${n}`;
        const along = 1.6 + hash01(id, 8) * 0.9,
          deep = 0.8 + hash01(id, 9) * 0.4;
        const d = Math.min(f.depth * 0.42, 5) + (hash01(id, 10) - 0.5) * 0.8;
        if (this.clearArea(side, s - along - 0.3, s + along + 0.3, d - deep - 0.3, d + deep + 0.3))
          this.islandBed(side, s, d, along, deep, id);
        s += 8.5 + 5 * hash01(id, 11);
      }
    this.use(side, f.k0, f.k1, (s) => Math.min(back(s), BLOCK_LAWN_M));
  }

  // Whether a building's shop doors are on this side of it.
  shopFront(side, f) {
    let doors = 0;
    for (let s = f.k0; s <= f.k1; s++) {
      const [x, y] = side.at(s, f.wall(s) - 0.8);
      if (this.grid.at(x, y) & KEEP) doors++;
    }
    return doors > 0.25 * (f.k1 - f.k0);
  }

  // The deep ground before a row of shops: paved, with planted beds and benches between the approaches.
  forecourt(side, f, key) {
    const { style } = this;
    const far = (s) => Math.min(f.wall(s) - 0.02, 24);
    this.strip(side, "paver", shadeHex(style.paving, 0.94 + 0.12 * hash01(key, 2)), f.k0, f.k1, () => 0.02, far, 4);
    const deep = Math.min(f.near - 2.2, 12); // (the doors keep their own approaches)
    if (deep < 2.4) return this.use(side, f.k0, f.k1, far);
    const runs = this.gaps(
      side,
      f.k0 + 0.3,
      f.k1 - 0.3,
      () => 0.9,
      () => deep / 2,
      () => deep - 0.2,
    );
    for (const [from, to] of runs) {
      const n = Math.max(1, Math.round((to - from) / 8.5));
      const span = (to - from) / n;
      if (span < 2.4) continue;
      for (let k = 0; k < n; k++) {
        const id = `${key}:q${Math.round(from)}:${k}`;
        const a = from + span * k + (k ? 1 : 0.3),
          b = from + span * (k + 1) - (k < n - 1 ? 1 : 0.3);
        // beds in rows with a path between them
        for (let d = 0.75, row = 0; d + 1.5 < deep + 0.2; row++) {
          const end = Math.min(deep, d + 2.4 + 1.4 * hash01(`${id}:${row}`, 12));
          this.raisedBed(side, a, b, d, end, `${id}:${row}`);
          const bench = end + 0.5;
          if (bench < deep - 0.4)
            this.plant("bench", side, (a + b) / 2, bench, `${id}:b${row}`, { size: 1, tint: null });
          d = end + 1.7;
        }
      }
    }
    // tubs and benches on the paving that was there already, clear of the doors
    const clear = BLOCKED & ~WALK;
    for (let d = 1.1, row = 0; d < f.near - 2.2; d += 4.4, row++)
      for (let s = f.k0 + 1.2 + (row & 1) * 2.6, n = 0; s < f.k1 - 1; s += 5.2, n++) {
        const id = `${key}:o${row}:${n}`;
        const [x, y] = side.at(s, d);
        if (!(this.grid.at(x, y) & WALK) || hash01(id, 17) < 0.3) continue;
        if (hash01(id, 16) < 0.3) this.plant("bench", side, s, d, id, { size: 1, tint: null, clear });
        else
          for (const t of [-0.5, 0.5])
            this.plant("planter", side, s + t, d, `${id}:${t}`, { size: 1, tint: this.shade(id, 0.1), clear });
      }
    this.use(side, f.k0, f.k1, far);
  }

  // A rectangle of planting in a clipped or stone edge.
  raisedBed(side, a, b, d0, d1, key) {
    if (b - a < 1.6 || !this.clearArea(side, a, b, d0, d1)) return;
    const { style } = this;
    this.flatStrip(side, "stone", style.stone, a, b, d0, d1, 3);
    this.flatStrip(side, "mulch", MULCH, a + 0.14, b - 0.14, d0 + 0.14, d1 - 0.14, 3);
    const boxed = hash01(key, 13) < 0.6;
    if (boxed) {
      const tint = this.shade(key, 0.2);
      for (const d of [d0 + 0.42, d1 - 0.42]) this.line("box", (s) => side.at(s, d), a + 0.2, b - 0.2, { tint, key });
    }
    const first = d0 + (boxed ? 1.1 : 0.65),
      last = d1 - (boxed ? 1.1 : 0.65);
    for (let d = first, row = 0; d <= last + 0.02; d += 1, row++)
      for (let s = a + 0.85, n = 0; s < b - 0.7; n++) {
        const id = `${key}:${row}:${n}`;
        const roll = hash01(id, 14);
        const middle = d > first && d < last;
        const kind =
          roll < (middle ? 0.4 : 0.16)
            ? "bush"
            : roll < (middle ? 0.6 : 0.26)
              ? "grass"
              : roll < 0.72
                ? "border"
                : "low";
        this.plant(kind, side, s, d, id, { shrink: true });
        s += 1.3;
      }
  }

  // --- beds in the boulevard ---

  // Planted squares round the street trees and short beds between them, in the grass between the curb and
  // the sidewalk. Everything in them is knee-high and well away from corners, crossings, driveways, bus
  // stops, signs and street furniture.
  *verges() {
    const { map, style } = this;
    const { nodeR, legs } = this.roads;
    const keep = new GroundGrid(1);
    const trees = new Map();
    for (const c of sceneryFor(map).circles) {
      if (c.kind !== "tree") keep.disc(c.x, c.y, c.kind === "lamp_post" ? 1.3 : 4.5, 1);
      else {
        const [edge, sign] = c.id.slice(5).split(":");
        const at = `${edge}:${sign}`;
        if (!trees.has(at)) trees.set(at, []);
        trees.get(at).push(c);
      }
    }
    this.keepCurbClear(keep);
    for (const rb of map.roundabouts?.values?.() ?? []) keep.disc(rb.x, rb.y, rb.outer_r, 1);
    const openings = this.openings ?? streetOpenings(map, this.roads.streets);
    yield;
    for (const { edge: e } of this.roads.streets) {
      const [verge, walk] = streetOf(e);
      if (verge < 1.15) continue;
      const L = e.cum.at(-1);
      const from = trimAt(nodeR, legs, e.from) + 9,
        to = L - trimAt(nodeR, legs, e.to) - 9;
      for (const sign of [1, -1]) {
        const side = new Side(e, sign);
        const d = -walk - verge / 2 + 0.06;
        const half = verge / 2 - 0.24;
        // (where the street is drawn askew, a trunk stands `off` the middle of the grass at its station, which
        // moves along until it no longer does)
        const planted = (trees.get(side.id) ?? [])
          .map(({ x, y }) => {
            let s = stationOf(e, x, y);
            for (let k = 0; ; k++) {
              const [px, py] = side.at(s, d);
              const off = Math.hypot(x - px, y - py);
              if (off < TRUNK_OFF_M || k === 3) return { s, off };
              const h = side.heading(s);
              s += sign * ((x - px) * Math.cos(h) + (y - py) * Math.sin(h));
            }
          })
          .sort((a, b) => a.s - b.s);
        const beds = [];
        // where driveways, curb ramps and the entrances to lots cross the grass
        const cuts = [...openings.get(e.id)[sign], ...(this.entrances.get(e.id)?.[sign] ?? [])];
        // (a bed in the open keeps clear of every trunk, planted round or not)
        const room = (at, along, trunk) =>
          at - along >= from &&
          at + along <= to &&
          cuts.every((cut) => Math.abs(at - cut.s) > along + cut.half + 1) &&
          beds.every((bed) => Math.abs(at - bed.at) > along + bed.along + 1) &&
          (trunk || planted.every((tree) => Math.abs(at - tree.s) > along + tree.off + 1));
        // (as long as the two or three plants either side of the middle need)
        const add = (at, share, trunk) => {
          const key = `verge:${side.id}:${Math.round(at)}`;
          const along = (trunk ? TRUNK_M : 0.4) + VERGE_GAP_M * (hash01(key, 2) < 0.6 ? 1 : 2) + 0.75;
          if (hash01(key, 3) < share && room(at, along, trunk)) beds.push({ at, along, key, trunk });
        };
        for (const tree of planted) if (tree.off < TRUNK_OFF_M) add(tree.s, style.verge * VERGE_SHARE, true);
        for (let s = from; s < to; s += 8)
          add(s + 4 * hash01(`verge:${side.id}`, Math.round(s)), style.verge * VERGE_SHARE * 0.4, false);
        for (const { at, along, key, trunk } of beds) {
          // (where houses crowd the sidewalk, a narrower bed beside the curb)
          if (!this.vergeBed(side, at, along, d, half, keep, key, trunk))
            this.vergeBed(side, at, along, d - half * 0.36, half * 0.64, keep, key, trunk);
        }
        yield;
      }
    }
  }

  vergeBed(side, s, along, d, half, keep, key, tree) {
    const [x, y] = side.at(s, d);
    const h = side.heading(s);
    const at = [x, y, Math.cos(h), Math.sin(h)];
    const reach = [along + 0.3, half + 0.2];
    if (keep.hits(...at, ...reach, 1) || this.grid.hits(...at, along + 3, half, DRIVE)) return false;
    if (this.grid.hits(...at, ...reach, STOP | BUILT)) return false;
    // (where another street runs close by, the grass is not this bed's alone)
    for (let a = -1; a <= 1; a += 0.25)
      for (const b of [-1, 1])
        if (
          this.across(...side.at(s + a * along, d + b * half)) !== VERGE ||
          this.afloat(side, s + a * along, d + b * half)
        )
          return false;
    // two rows of small plants from the middle out, leaving the trunk clear
    const plants = [];
    const clear = tree ? TRUNK_M : 0.4;
    for (const row of half > 0.5 ? [-1, 1] : [0])
      for (const hand of [-1, 1])
        for (let out = clear + (row === hand ? 0.25 : 0), n = 0; out <= along - 0.49; out += VERGE_GAP_M, n++) {
          const id = `${key}:${row}:${hand}:${n}`;
          const roll = hash01(id, 4);
          const kind = roll < 0.6 ? "low" : roll < 0.75 ? "border" : "grass";
          const size = Math.min(0.85, VERGE_TOP_M / PIECES[kind].top);
          const a = s + hand * out;
          const [px, py] = side.at(a, d + row * 0.27);
          const turn = hash01(id, 6) < 0.5 ? Math.PI : 0;
          const v = Math.floor(hash01(id, 5) * 12);
          plants.push({ kind, x: px, y: py, h: side.heading(a) + turn, v, tint: this.shade(id), sx: size, size });
        }
    // (a bed that would stay mostly bare is not laid)
    const standing = plants.filter((plant) => this.stands(plant));
    if (standing.length < Math.max(2, plants.length / 2)) return false;
    this.pieces.push(...standing);
    this.stand(side, s);
    this.counts.verges++;
    this.flatStrip(side, "stone", this.style.stone, s - along, s + along, d - half, d + half, 3, 0);
    this.flatStrip(side, "mulch", MULCH, s - along + 0.1, s + along - 0.1, d - half + 0.1, d + half - 0.1, 3, 0);
    return true;
  }

  // --- beside and behind the houses ---

  // Fences, gates and hedges along the lot lines and across the back, the bins beside each house, and a shed,
  // a patio, beds or a swing behind it. Whatever stands taller than YARD_TOP_M keeps behind every street's front
  // line and off the sight lines; where it cannot, a low fence or hedge takes its place. After the front yards,
  // so that their plans stay as they were.
  *backs() {
    this.runs = [];
    yield* this.frontLines();
    // A corner house's porch can face the cross street. Use the surveyed lot
    // first, then the porch or distance to break ties between frontages.
    const facing = new Map();
    for (const side of this.sides) {
      for (const f of side.fronts ?? []) {
        const b = this.shapes[f.b];
        if (b.kind !== "house") continue;
        const surveyed = !!f.lot;
        const eligible = f.near >= 0.3 && f.depth <= 16;
        // An unsuitable mapped side still rules out guessing a yard across its property line.
        if (!eligible && !surveyed) continue;
        const score = eligible ? facingScore(side, f, b) : -Infinity;
        const best = facing.get(f.b);
        if (!best || (surveyed !== best.surveyed ? surveyed : score > best.score))
          facing.set(f.b, { f, score, surveyed });
      }
      yield;
    }
    const chosen = new Set([...facing.values()].filter(({ score }) => score > -Infinity).map(({ f }) => f));
    yield;
    for (const side of this.sides) {
      if (side.fronts?.some((f) => chosen.has(f))) this.backsAlong(side, chosen);
      yield;
    }
  }

  // The ground before the front line of each side of each street, FRONT_M deep behind it. A gap between two
  // houses takes the deeper of their fronts, and open ground the side's usual setback; each station takes the
  // deepest line of the FRONT_SPREAD either side of it, so that a lot line between a house near the street and
  // one set far back is behind both. It runs on round the end of a dead end (frontEnds). A street too short to
  // measure (under 8 m) takes the least setback there is.
  *frontLines() {
    const { front } = this;
    for (const side of this.sides) {
      const { n, who, wall } = side;
      const line = new Float32Array(n).fill(Number.NaN);
      const walls = [];
      for (let k = 0; k < n; k++)
        if (who[k] >= 0 && wall[k] <= FRONT_DEEP_M) {
          line[k] = wall[k];
          walls.push(wall[k]);
        } else if (who[k] === -2) line[k] = this.wallPast(side, k);
      walls.sort((a, b) => a - b);
      const open = Math.max(FRONT_OPEN_M, walls[walls.length >> 1] ?? 0);
      // (a house's nearest station may only graze its corner, so a gap takes the deeper of its last two)
      const edge = (at, step) => {
        const next = line[at + step];
        return !Number.isNaN(next) && next > line[at] ? next : line[at];
      };
      const before = new Float32Array(n);
      for (let k = 0, at = -1; k < n; k++) {
        if (!Number.isNaN(line[k])) at = k;
        before[k] = at >= 0 && k - at <= FRONT_REACH ? edge(at, -1) : Number.NaN;
      }
      const F = new Float32Array(n).fill(Number.NaN);
      for (let k = n - 1, at = -1; k >= 0; k--) {
        if (!Number.isNaN(line[k])) at = k;
        if (who[k] === -2) continue;
        const a = before[k],
          b = at >= 0 && at - k <= FRONT_REACH ? edge(at, 1) : Number.NaN;
        F[k] = !Number.isNaN(line[k])
          ? line[k]
          : !Number.isNaN(a)
            ? !Number.isNaN(b)
              ? Math.max(a, b)
              : a
            : !Number.isNaN(b)
              ? b
              : open;
      }
      const deep = new Float32Array(n).fill(Number.NaN);
      for (let k = 0; k < n; k++) {
        if (Number.isNaN(F[k])) continue;
        let most = F[k];
        for (let j = Math.max(0, k - FRONT_SPREAD); j <= Math.min(n - 1, k + FRONT_SPREAD); j++)
          if (F[j] > most) most = F[j];
        deep[k] = most + FRONT_M;
      }
      // (in runs of about the same depth)
      for (let k = 0; k < n; ) {
        if (Number.isNaN(deep[k])) {
          k++;
          continue;
        }
        let j = k,
          most = deep[k],
          least = deep[k];
        while (j + 1 < n && j - k < 8 && !Number.isNaN(deep[j + 1])) {
          const d = deep[j + 1];
          if (Math.max(most, d) - Math.min(least, d) > 0.5) break;
          most = Math.max(most, d);
          least = Math.min(least, d);
          j++;
        }
        const a = Math.max(0, k - 0.5),
          b = Math.min(side.length, j + 0.5);
        // (and every cell any of it touches)
        front.polygon([side.at(a, -1), side.at(b, -1), side.at(b, most), side.at(a, most)], 1, FRONT_EDGE_M);
        k = j + 1;
      }
      this.frontEnds(side, open + FRONT_M, deep[0], deep[n - 1]);
      yield;
    }
    for (const { edge: e } of this.roads.streets) {
      if (e.cum.at(-1) >= 8) continue;
      const reach = FRONT_OPEN_M + FRONT_M;
      for (const sign of [1, -1]) {
        const side = new Side(e, sign);
        for (let k = 1; k < side.rows.length; k++) {
          const a = side.rows[k - 1].s,
            b = side.rows[k].s;
          front.polygon([side.at(a, -1), side.at(b, -1), side.at(b, reach), side.at(a, reach)], 1, FRONT_EDGE_M);
        }
        if (side.rows.length >= 2) this.frontEnds(side, reach, Number.NaN, Number.NaN);
      }
    }
    yield;
  }

  // Past the end of a dead end (a street that meets no other there) the ground before the front runs on round
  // it, for the yards a driver looks at down the street: from the middle of the street out to the deeper of its
  // last line (`first` or `last`, the depth of the ground at that end) and `reach`, the side's setback and
  // FRONT_M, and straight on past the end as far as `reach`.
  frontEnds(side, reach, first, last) {
    const { edge: e, rows, sign, base } = side;
    const { legs } = this.roads;
    for (const [node, row, out, deep] of [
      [e.from, rows[0], -1, first],
      [e.to, rows.at(-1), 1, last],
    ]) {
      if (legs.get(node)?.length !== 1) continue;
      const { x, y, nx, ny } = row;
      const ux = -ny * out,
        uy = nx * out;
      const wide = base + sign * Math.max(reach, Number.isNaN(deep) ? 0 : deep);
      const at = (lat, ahead) => [x + nx * lat + ux * ahead, y + ny * lat + uy * ahead];
      this.front.polygon([at(0, 0), at(wide, 0), at(wide, reach), at(0, reach)], 1, FRONT_EDGE_M);
    }
  }

  // Where a station has no yard, as across a forecourt or a drive, the front of the building past it, if one
  // stands within FRONT_DEEP_M on this side of any other street.
  wallPast(side, k) {
    const { x: x0, y: y0, ux, uy } = this.ray(side, k);
    if (this.across(x0 + ux * 0.7, y0 + uy * 0.7) !== CLEAR) return Number.NaN;
    for (let d = 1; d < FRONT_DEEP_M; d += 0.5) {
      const who = this.owner.at(x0 + ux * d, y0 + uy * d);
      if (!who) continue;
      for (let t = 2; t < d; t += 2) if (this.across(x0 + ux * t, y0 + uy * t) !== CLEAR) return Number.NaN;
      const wall = hitWall(this.shapes[who - 1].pts, x0, y0, ux, uy);
      return wall <= FRONT_DEEP_M ? wall : Number.NaN;
    }
    return Number.NaN;
  }

  backsAlong(side, chosen) {
    const fronts = side.fronts;
    const plans = fronts.map((f) => (chosen.has(f) ? this.backOf(side, f) : null));
    for (const [i, plan] of plans.entries()) {
      if (!plan) continue;
      const next = plans[i + 1]?.f.s0 === plan.f.s1 ? plans[i + 1] : null,
        last = plans[i - 1]?.f.s1 === plan.f.s0 ? plans[i - 1] : null;
      this.backYard(side, plan, last, next);
    }
  }

  // Where the house's back wall is, and how far its lot runs on behind it: to halfway to the next building,
  // short of a street, a park, water or a yard laid out already. Null where there is no room for a yard.
  backOf(side, f) {
    const b = this.shapes[f.b];
    let rear = 0;
    for (const s of [f.k0 + 0.5, (f.k0 + f.k1) / 2, f.k1 - 0.5]) {
      const r = this.ray(side, s);
      rear = Math.max(rear, hitWall(b.pts, r.x, r.y, r.ux, r.uy, true));
    }
    if (!(rear > f.near && rear < f.depth + 30)) return null;
    const reach = [f.s0 + 1, (f.s0 + f.s1) / 2, f.s1 - 1].map((s) => this.backReach(side, s, rear, f.b));
    reach.sort((a, c) => a - c);
    const back = Math.min(rear + 22, reach[1], f.lot?.back ?? Infinity);
    if (back - rear < 3) return null;
    return { f, b, rear, back, key: `back:${b.i}:${side.id}` };
  }

  // From the back of the sidewalk at station `s`, straight away from the street.
  ray(side, s) {
    const f = side.frame(s);
    return { x: f.x + f.nx * side.base, y: f.y + f.ny * side.base, ux: side.sign * f.nx, uy: side.sign * f.ny };
  }

  backReach(side, s, rear, own) {
    const { x, y, ux, uy } = this.ray(side, s);
    const { grid, owner } = this;
    for (let d = rear + 0.5, k = 0; d < rear + 26; d += 0.5, k++) {
      const px = x + ux * d,
        py = y + uy * d;
      const flags = grid.at(px, py);
      if (flags & BUILT) {
        if (owner.at(px, py) === own + 1) continue;
        return (rear + d) / 2;
      }
      if (flags & PAVED) return d - 1.5;
      if (flags & STOP) return d - 0.6;
      if (flags & USED) return d - 0.35;
      if (!(k & 3) && this.water(px, py)) return d - 1;
    }
    return rear + 14;
  }

  backYard(street, p, last, next) {
    const { f, rear, back, key } = p;
    const side = f.lot ?? street;
    const look = this.style.backs;
    const turn = side.sign > 0 ? 0 : Math.PI;
    this.counts.backs++;
    const mid = (f.s0 + f.s1) / 2;
    const [ax, ay] = side.at(mid, (rear + back) / 2);
    this.anchor = { x: ax, y: ay };
    const fence = pick(look.fences, hash01(key, 1));
    const wood = look.wood[Math.floor(hash01(key, 2) * look.wood.length)];
    const tint =
      fence === "cedar"
        ? this.shade(key, 0.2)
        : fence === "mesh"
          ? 0xa9b0b4
          : shadeHex(wood, 0.9 + 0.2 * hash01(key, 3));
    const tall = { tint, key, min: 3, step: 0.5 };
    // each side passage: a gate a little behind the front of the house, unless the front yard has one (gate),
    // and a fence or hedge on the lot line from there to the back
    const sides = [];
    // The first plan owns the divider. Most of the passage can be on the side
    // of a house that has no room behind it for a back yard.
    const before = f.before?.s1 === f.s0 ? f.before : null;
    const after = f.after?.s0 === f.s1 ? f.after : null;
    if (f.s1 - f.k1 > 0.5 || (after && after.k0 - f.s1 > 0.5)) {
      const front = Math.max(f.wall(f.k1), next ? street.wall[next.f.k0] : 0);
      sides.push({
        s: f.s1,
        wall: f.k1,
        from: f.k1 - 0.6,
        to: next ? next.f.k0 + 0.6 : f.s1 + 0.1,
        front,
        low: f.gate,
      });
    }
    if (!last && (f.k0 - f.s0 > 0.5 || (before && f.s0 - before.k1 > 0.5))) {
      sides.push({ s: f.s0, wall: f.k0, from: f.s0 - 0.1, to: f.k0 + 0.6, front: f.wall(f.k0), low: before?.gate });
    }
    const leftLot = before?.lot;
    const rightLot = after?.lot;
    for (const lane of sides) {
      const { s, from, to } = lane;
      lane.gate = lane.low === undefined ? lane.front + 0.9 + 1.4 * hash01(key, 4) : lane.low + 0.3;
      if (lane.low === undefined && to - from < 9.5 && hash01(`${key}:${s}`, 5) < look.gates)
        this.backLine("gate", (t) => street.at(t, lane.gate), from, to, {
          ...tall,
          tint: shadeHex(wood, 0.85),
          min: 0.6,
          step: 0.25,
          turn,
        });
      // One fence serves both yards. Follow the longer mapped edge even when only
      // one house had room behind it for a back-yard plan.
      const right = s === f.s1;
      const shared = right ? rightLot : leftLot;
      const lot = shared && (!f.lot || shared.back > f.lot.back) ? shared : f.lot;
      const end = Math.max(f.lot?.back ?? back, shared?.back ?? (right && next ? next.back : 0));
      this.backLine(fence, (d) => (lot ?? street).at(s, d), lane.gate, end, tall);
    }
    // The furniture needs open ground behind the house. Its fence can run behind a garage.
    // An estimated back joins the actual side boundaries of neighbouring lots.
    // Otherwise a sloping divider can miss it at the corner.
    let across = (s) => side.at(s, f.lot?.back ?? back);
    if (!f.lot && (leftLot || rightLot)) {
      const a = (leftLot ?? street).at(f.s0, back);
      const b = (rightLot ?? street).at(f.s1, back);
      across = (s) => {
        const t = (s - f.s0) / (f.s1 - f.s0);
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      };
    }
    this.backLine(fence, across, f.s0, f.s1, { ...tall, turn });
    // the bins beside the house, before the gate
    // (against the side wall, which is somewhere in the metre past the house's last station)
    if (hash01(key, 6) < look.binShare)
      placing: for (const { s, wall, gate } of sides)
        for (const off of [0.85, 1.15, 1.45]) {
          if (Math.abs(s - wall) - off < 0.4) break;
          const along = wall + Math.sign(s - wall) * off;
          const [x, y] = side.at(along, gate - 1.15);
          if (this.place("bins", x, y, side.heading(along) + Math.PI / 2, { v: Math.floor(hash01(key, 7) * 3) }))
            break placing;
        }
    // and something in the yard behind it
    const item = pick(look.items, hash01(key, 8));
    const room = back - rear;
    const near = rear + 0.6;
    const from = f.s0 + 0.6,
      to = f.s1 - 0.6;
    if (item === "patio" && room > 4.2) {
      const deep = Math.min(room - 1.4, 2.6 + 1.2 * hash01(key, 9));
      const a = Math.max(from, f.k0 + 0.2),
        c = Math.min(to, f.k1 - 0.2);
      if (c - a > 2.4) {
        const off = PAVED | BUILT | STOP | USED | KEEP;
        const color = shadeHex(this.style.paving, 0.9 + 0.16 * hash01(key, 10));
        const patio = this.flatStrip(side, "paver", color, a, c, rear + 0.06, rear + deep, 2, off, this.water);
        const s = (a + c) / 2 + (hash01(key, 11) - 0.5) * (c - a - 2.2);
        const [x, y] = side.at(s, rear + deep / 2 + 0.1);
        if (patio.some((quad) => inside(quad, x, y)))
          this.place("table", x, y, side.heading(s), { v: Math.floor(hash01(key, 12) * 2) });
      }
    } else if (item === "shed" && room > 3.6) {
      const ends = hash01(key, 13) < 0.5 ? [from + 1.3, to - 1.3] : [to - 1.3, from + 1.3];
      const v = Math.floor(hash01(key, 14) * 4);
      for (const s of ends) if (this.place("shed", ...side.at(s, back - 1.35), side.heading(s), { v })) break;
    } else if (item === "veg" && room > 3.4) {
      const n = 1 + Math.floor(hash01(key, 15) * 3);
      for (let k = 0, s = from + 1.4 + hash01(key, 16); k < n && s < to - 1.2; k++, s += 2.9)
        this.plant("veg", side, s, back - 1.25, `${key}:v${k}`, { size: 1 });
    } else if (item === "play" && room > 4.6) {
      const kind = hash01(key, 17) < 0.6 ? "swing" : "climber";
      const s = mid + (hash01(key, 18) - 0.5) * Math.max(0, to - from - 3.4);
      this.place(kind, ...side.at(s, near + (room - 0.6) * 0.55), side.heading(s), {
        v: Math.floor(hash01(key, 19) * 3),
      });
    } else if (item === "garden" && room > 3.2) this.backBed(side, from, to, back, key);
    if (item !== "garden" && room > 6 && hash01(key, 20) < 0.3) this.backBed(side, from, to, back, key);
    this.grid.polygon(
      [
        side.at(f.s0 + 0.35, rear),
        side.at(f.s1 - 0.35, rear),
        side.at(f.s1 - 0.35, back - 0.1),
        side.at(f.s0 + 0.35, back - 0.1),
      ],
      USED,
    );
  }

  // A bed of shrubs and flowers along the back fence.
  backBed(side, from, to, back, key) {
    for (const [a, c] of this.gaps(side, from, to, () => back - 0.9)) {
      this.flatStrip(side, "stone", this.style.stone, a, c, back - 1.7, back - 0.12, 1.5, PAVED | BUILT, this.water);
      this.flatStrip(side, "mulch", MULCH, a + 0.1, c - 0.1, back - 1.6, back - 0.2, 1.5, PAVED | BUILT, this.water);
      for (let s = a + 0.8, n = 0; s < c - 0.6; s += 1.25, n++) {
        const id = `${key}:b${n}:${Math.round(a)}`;
        const roll = hash01(id, 21);
        const kind = roll < 0.4 ? "bush" : roll < 0.55 ? "grass" : roll < 0.8 ? "border" : "low";
        this.plant(kind, side, s, back - 0.85, id, { shrink: true });
      }
    }
  }

  // A tall fence or hedge, and where it may not stand (before a front line, or across a sight line) the low
  // one that takes its place.
  backLine(kind, at, from, to, options) {
    options = { ...options, runs: this.runs, even: true };
    const built = this.line(kind, at, from, to, options);
    const low = LOW_BACK[kind];
    // (nowhere the low one could stand that the tall one could not: the usual case, deep in a back yard)
    if (!(built.why & (low === "box" ? FRONT_WHY | SIGHT_WHY | THICK_WHY : FRONT_WHY))) return built;
    let t = from;
    for (const { a, b } of [...built, { a: to + 0.08, b: to }]) {
      if (a - 0.08 - t > Math.max(1.2, options.min)) this.line(low, at, t, a - 0.08, { ...options, step: 0.25 });
      t = b + 0.08;
    }
    return built;
  }

  // --- parking lots ---

  lotsAlong(side) {
    const { open, who, n } = side;
    for (const need of [20.6, 14.8]) {
      let from = null;
      for (let k = 0; k <= n; k++) {
        if (k < n && who[k] !== -2 && open[k] >= need && !this.taken(side, k)) from ??= k;
        else if (from !== null) {
          this.lotRun(side, from, k - 1, need);
          from = null;
        }
      }
    }
  }

  taken(side, k) {
    const [x, y] = side.at(k, 4);
    return (this.grid.at(x, y) & USED) !== 0;
  }

  // Whether shops or larger buildings stand along or behind a stretch of open ground.
  amongBlocks(side, from, to) {
    for (let k = Math.max(0, from - 32); k <= Math.min(side.n - 1, to + 32); k += 2)
      if (side.who[k] >= 0 && this.shapes[side.who[k]].kind !== "house") return true;
    return false;
  }

  lotRun(side, from, to, need) {
    const blocks = this.amongBlocks(side, from, to);
    for (let a = from + 1; to - a >= 18; ) {
      const key = `lot:${side.id}:${Math.round(a)}`;
      const W = Math.min(to - a - 1, 24 + 22 * hash01(key, 1));
      const chance = this.style.lots * (side.commercial ? (blocks ? 1 : 0.7) : blocks ? 0.62 : 0.06);
      if (hash01(key, 2) < chance && this.lot(side, a, a + W, need, key)) a += W + 4 + 10 * hash01(key, 3);
      else a += 6;
    }
  }

  lot(side, s0, s1, need, key) {
    // A straight frame, u along the street and v away from it, u to the left seen from the lot.
    const [A, B] = side.sign > 0 ? [side.at(s0, 0), side.at(s1, 0)] : [side.at(s1, 0), side.at(s0, 0)];
    const W = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const ux = (B[0] - A[0]) / W,
      uy = (B[1] - A[1]) / W;
    const vx = uy,
      vy = -ux;
    // (on a bend the sidewalk bulges over the straight edge or falls away from it)
    for (let s = s0; s <= s1; s += 2) {
      const [x, y] = side.at(s, 0);
      if (Math.abs((x - A[0]) * vx + (y - A[1]) * vy) > 0.5) return false;
    }
    const P = (u, v) => [A[0] + ux * u + vx * v, A[1] + uy * u + vy * v, u, v];
    const heading = Math.atan2(uy, ux);
    const double = need > 20;
    const front = double ? 3.6 : 2.6,
      back = double ? 20 : 14.2,
      stall = 5.2;
    let drive = null;
    // (a cell at a time, so that nothing already there slips between two samples; but first every fourth,
    // which finds most of what is in the way sooner)
    const { cell } = this.grid;
    const flagsAt = (u, v) => this.grid.at(A[0] + ux * u + vx * v, A[1] + uy * u + vy * v);
    for (let u = -cell; u <= W + cell; u += 4 * cell)
      for (let v = 2 * cell; v <= back + cell; v += 4 * cell) {
        const flags = flagsAt(u, v);
        if (flags & BLOCKED && !(flags & DRIVE)) return false;
      }
    for (let u = -cell; u <= W + cell; u += cell)
      for (let v = 2 * cell; v <= back + cell; v += cell) {
        const flags = flagsAt(u, v);
        if (flags & DRIVE) {
          if (v < 2) drive = drive ? [drive[0], u] : [u, u];
        } else if (flags & BLOCKED) return false;
      }
    const surveyed = drive !== null;
    if (surveyed && drive[1] - drive[0] > 6.5) return false; // (two driveways: they are somebody's)
    let gate = surveyed ? (drive[0] + drive[1]) / 2 : hash01(key, 4) < 0.5 ? 4.4 : W - 4.4;
    const opens = (at) =>
      at >= GATE_M &&
      at <= W - GATE_M &&
      [at - 3, at, at + 3].every((u) => this.across(...P(u, -0.5).slice(0, 2)) === SIDEWALK);
    // An entrance the map has no driveway for crosses the curb where nothing stands in the grass, at the other
    // end of the lot if need be, and roads.js lowers the curb there.
    let entrance = null;
    if (surveyed) {
      if (!opens(gate)) return false;
    } else {
      const cut = (at) => (opens(at) ? this.entranceAt(side, at, s0, s1, W) : null);
      entrance = cut(gate);
      if (!entrance) {
        gate = W - gate;
        entrance = cut(gate);
        if (!entrance) return false;
      }
      // Where the drives park cars across it, it moves along the lot to where the fewest can stand, and of those
      // places the nearest.
      let over = this.baysOver(side, entrance.s);
      const first = gate;
      for (let k = 1; over && k * GATE_STEP < W; k++)
        for (const at of [first - k * GATE_STEP, first + k * GATE_STEP]) {
          if (at < GATE_M || at > W - GATE_M) continue;
          const fewer = this.baysOver(side, this.stationOf(side, at, s0, s1, W));
          const moved = fewer < over ? cut(at) : null;
          if (moved) [gate, entrance, over] = [at, moved, fewer];
        }
    }
    const { style } = this;
    this.stand(side, (s0 + s1) / 2);
    const rect = (u0, v0, u1, v1) => [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
    const asphalt = shadeHex(0x5b5853, 0.92 + 0.16 * hash01(key, 5));
    // planting along the sidewalk, a kerb round the asphalt, then the paint
    const beds = [
      [0, gate - 3.6],
      [gate + 3.6, W],
    ].filter(([a, b]) => b - a > 1);
    for (const [a, b] of beds) this.sheet("mulch", MULCH, [rect(a, 0.12, b, front - 0.15)]);
    // (the lot's front is straight: on the inside of a bend its entrance runs on to the sidewalk, which curves away)
    const mouth = (half, v, to) => {
      const quads = this.toWalk(side, P, gate - half, gate + half, v, s0, s1, W);
      return [rect(gate - half, v, gate + half, to), ...quads];
    };
    this.sheet("stone", 0xb9b6ae, [rect(-0.15, front - 0.15, W + 0.15, back + 0.15), ...mouth(3.25, 0, front)]);
    this.sheet("asphalt", asphalt, [rect(0, front, W, back), ...mouth(3.1, -0.03, front + 0.02)]);
    const stalls = Math.floor((W - 0.6) / LOT_STALL_M);
    const margin = (W - stalls * LOT_STALL_M) / 2;
    const paint = [];
    const rows = [{ v: back - 0.12, dir: 1, share: 0.5 }];
    if (double) rows.push({ v: front + 0.12, dir: -1, share: 0.3 });
    const number = this.lots.length,
      parked = this.cars.length;
    for (const { v, dir, share } of rows) {
      const blockedRow = (u) => dir < 0 && Math.abs(u - gate) < (surveyed ? 5.2 : 4.6);
      for (let k = 0; k <= stalls; k++) {
        const u = margin + k * LOT_STALL_M;
        if (blockedRow(u)) continue;
        paint.push(rect(u - 0.05, Math.min(v, v - dir * stall), u + 0.05, Math.max(v, v - dir * stall)));
      }
      for (let k = 0; k < stalls; k++) {
        const u = margin + (k + 0.5) * LOT_STALL_M;
        if (blockedRow(u) || blockedRow(u - 1.35) || blockedRow(u + 1.35)) continue;
        const id = `${key}:${dir}:${k}`;
        const [sx, sy] = P(u, v - dir * 0.5);
        if (this.grid.hits(...P(u, v - dir * 2.6).slice(0, 2), ux, uy, 1.2, 2.6, DRIVE)) continue; // (somebody's driveway)
        this.pieces.push({ kind: "stop", x: sx, y: sy, h: heading, v: 0, tint: null, sx: 1, size: 1 });
        if (hash01(id, 6) > share) continue;
        // nose in, or backed in
        const nose = hash01(id, 7) < 0.72 ? dir : -dir;
        const [cx, cy] = P(u + (hash01(id, 8) - 0.5) * 0.24, v - dir * (0.95 + CAR.length / 2 + 0.25 * hash01(id, 9)));
        if (this.low.hits(cx, cy, ux, uy, CAR.width / 2 + BESIDE_M, CAR.length / 2 + BESIDE_M, 1)) continue;
        const off = nose * (CAR.length / 2 - CAR.rearOverhang);
        this.cars.push({
          id: `yard-lot-${number}-${dir > 0 ? "b" : "a"}${k}`,
          x: cx - vx * off,
          y: cy - vy * off,
          psi: Math.atan2(nose * vy, nose * vx) + (hash01(id, 10) - 0.5) * 0.05,
          color: LOT_CAR_COLORS[Math.floor(hash01(id, 11) * LOT_CAR_COLORS.length)],
          style: Math.floor(hash01(id, 12) * 12),
          curb: null,
        });
      }
    }
    this.sheet("paint", 0xe4e3dc, paint);
    // what stands in the planting
    const railed = style.edges.rail || style.edges.chain;
    for (const [a, b] of beds) {
      const at = (v) => (u) => P(u, v).slice(0, 2);
      if (railed) this.line("rail", at(0.5), a + 0.15, b - 0.15, { tint: style.edges.rail ? 0x86684a : 0x9aa3a8, key });
      else this.line("box", at(0.55), a + 0.1, b - 0.1, { tint: this.shade(key, 0.2), key });
      for (let u = a + 1, n = 0; u < b - 0.8; u += 1.45, n++) {
        const id = `${key}:s${n}:${Math.round(a)}`;
        const roll = hash01(id, 13);
        if (roll > 0.86) continue;
        const kind = roll < 0.2 ? "grass" : roll < 0.4 ? "wild" : roll < 0.62 ? "low" : "border";
        const [x, y] = P(u, 1.5);
        this.place(kind, x, y, heading + (hash01(id, 14) < 0.5 ? Math.PI : 0), {
          v: Math.floor(hash01(id, 15) * 12),
          tint: this.shade(id),
          shrink: true,
        });
      }
    }
    const [x, y] = P(W / 2, back / 2);
    const record = {
      x,
      y,
      u: [ux, uy],
      v: [vx, vy],
      at: [A[0], A[1]],
      W,
      front,
      back,
      gate,
      surveyed,
      side: side.id,
      cars: this.cars.slice(parked),
    };
    this.lots.push(record);
    this.counts.lots++;
    this.grid.polygon([P(-0.4, 0.1), P(W + 0.4, 0.1), P(W + 0.4, back + 0.5), P(-0.4, back + 0.5)], USED);
    const { id } = side.edge;
    if (!this.entrances.has(id)) this.entrances.set(id, { 1: [], [-1]: [], paving: [] });
    const street = this.entrances.get(id);
    if (entrance) {
      street[side.sign].push(entrance);
      record.entrance = entrance.s;
    }
    // (for the lawn, which wears along it. It starts well behind the sidewalk: between two edges nearer than two of
    // the field's texels the grass would read as worn from side to side)
    const v0 = Math.max(front - 0.15, PAVED_FROM_M);
    const [cx, cy] = P(W / 2, (v0 + back + 0.15) / 2);
    street.paving.push({ cx, cy, ux, uy, hl: W / 2 + 0.15, hw: (back + 0.15 - v0) / 2 });
    return true;
  }

  // The ground between a lot's straight front, `v` along it from `u0` to `u1`, and the sidewalk where that curves
  // away from it: strips as wide as the walk's own steps along the street, or none where the two already meet.
  toWalk(side, P, u0, u1, v, s0, s1, W) {
    const [ox, oy] = P(0, 0),
      [ex, ey] = P(1, 0);
    const [ux, uy] = [ex - ox, ey - oy];
    const strips = [];
    let last = null,
      apart = false;
    const n = Math.ceil((u1 - u0) / GATE_STEP);
    for (let k = 0; k <= n; k++) {
      const u = u0 + ((u1 - u0) * k) / n;
      // (straight out from the front, to a hand's breadth under the walk, which is drawn over it)
      let s = this.stationOf(side, u, s0, s1, W),
        x,
        y,
        along;
      for (let tries = 0; tries < 6; tries++) {
        [x, y] = side.at(s, -0.1);
        along = (x - ox) * ux + (y - oy) * uy;
        if (Math.abs(u - along) < 1e-3) break;
        s += side.sign * (u - along);
      }
      const off = (x - ox) * uy - (y - oy) * ux;
      const here = [P(u, v), [x, y, along, off]];
      apart ||= off < v - 0.1 - JOIN_M;
      if (last) strips.push([last[1], here[1], here[0], last[0]]);
      last = here;
    }
    return apart ? strips : [];
  }

  // How many of the curb parking spaces the drives use could have a car across an entrance at station `s`. The
  // spaces come from the map (sim/parking.js), the same for every drive: which of them are taken does not.
  baysOver(side, s) {
    let near = 0;
    for (const at of this.bays.get(side.id) ?? NO_BAYS) if (Math.abs(at - s) < BAY_REACH_M) near++;
    return near;
  }

  // The stretch of curb before a lot's entrance `u` metres along it, if the curb can be lowered there: clear of
  // the junctions, the driveways and crossings, and of every trunk, post, hydrant and bus stop in the grass.
  entranceAt(side, u, s0, s1, W) {
    const e = side.edge;
    const s = this.stationOf(side, u, s0, s1, W);
    const { nodeR, legs } = this.roads;
    const half = ENTRY_M + CURB_TAPER_M;
    if (s - half < trimAt(nodeR, legs, e.from) + 6 || s + half > e.cum.at(-1) - trimAt(nodeR, legs, e.to) - 6)
      return null;
    this.openings ??= streetOpenings(this.map, this.roads.streets);
    const cuts = this.openings.get(e.id)?.[side.sign] ?? [];
    if (cuts.some((cut) => Math.abs(cut.s - s) < half + cut.half + CURB_TAPER_M + 1)) return null;
    // (the grass across from it, straight out from the street, as the curb runs)
    const [verge, walk] = streetOf(e);
    const [cx, cy] = pointAt(e.pts, e.cum, s),
      h = headingAt(e.pts, e.cum, s);
    const lat = side.base - side.sign * (walk + verge / 2);
    const x = cx + Math.sin(h) * lat,
      y = cy - Math.cos(h) * lat;
    if (this.curbKeep().hits(x, y, Math.cos(h), Math.sin(h), half, verge / 2 + 0.3, 1)) return null;
    return { s, half: ENTRY_M };
  }

  // The station of the street straight across from `u` metres along a lot's straight front from s0 to s1, `W`
  // long (lot), where its curb is cut: on a bend, not quite in proportion.
  stationOf(side, u, s0, s1, W) {
    const [A, B] = side.sign > 0 ? [side.at(s0, 0), side.at(s1, 0)] : [side.at(s1, 0), side.at(s0, 0)];
    const { pts, cum } = side.edge;
    const foot = projectPoint(pts, cum, [A[0] + ((B[0] - A[0]) * u) / W, A[1] + ((B[1] - A[1]) * u) / W]);
    return Math.max(s0, Math.min(s1, foot?.s ?? (s0 + s1) / 2));
  }

  // What stands in the grass between the curbs and the sidewalks, or near a crossing.
  curbKeep() {
    if (this.kept) return this.kept;
    const { map } = this;
    const keep = (this.kept = new GroundGrid(1));
    for (const c of sceneryFor(map).circles) keep.disc(c.x, c.y, c.radius + 0.8, 1);
    this.keepCurbClear(keep);
    for (const rb of map.roundabouts?.values?.() ?? []) keep.disc(rb.x, rb.y, rb.outer_r + 6, 1);
    return keep;
  }

  keepCurbClear(keep) {
    const { map } = this;
    for (const item of this.furniture) keep.disc(item.x, item.y, 1.5, 1);
    for (const stop of map.transit?.stops ?? []) keep.disc(stop.x, stop.y, 16, 1);
    for (const c of map.crosswalks ?? []) {
      const e = map.edges.get(c.edge);
      for (const sign of e ? [-1, 1] : []) keep.disc(...new Side(e, sign).at(c.s, -streetOf(e)[1]), 9, 1);
    }
  }

  // --- open ground ---

  openAlong(side, lines) {
    const { who, wall, open, n } = side;
    let from = null;
    for (let k = 0; k <= n; k++) {
      const free = k < n && who[k] !== -2 && open[k] > 5 && (who[k] === -1 || wall[k] > 16) && !this.taken(side, k);
      if (free) from ??= k;
      else if (from !== null) {
        for (let a = from; k - 1 - a >= 7; ) {
          const key = `open:${side.id}:${a}`;
          const len = Math.min(k - 1 - a, 13 + 8 * hash01(key, 1));
          this.openGround(side, a + 0.5, a + len - 0.5, key, lines);
          a += len;
        }
        if (k - from < 8) this.pocket(side, from, k);
        from = null;
      }
    }
  }

  // A bed across the lawn between two shops or larger buildings too close together for anything else.
  pocket(side, from, to) {
    const beside = [side.who[from - 1], side.who[to]];
    if (to - from < 3 || !beside.every((i) => i >= 0 && this.shapes[i].kind !== "house")) return;
    const key = `pocket:${side.id}:${from}`;
    this.stand(side, (from + to) / 2);
    this.raisedBed(side, from + 0.1, to - 0.9, 0.5, 2.8, key);
    this.use(side, from, to - 1, () => 3);
  }

  openGround(side, s0, s1, key, lines) {
    const { style } = this;
    const room = Math.min(...[s0, (s0 + s1) / 2, s1].map((s) => side.open[Math.round(s)] ?? 0));
    const picked = pick(style.open, hash01(key, 2));
    // (vegetable beds are too tall for a corner or a crossing, and their gravel would stand empty)
    const low = this.low.hits(...mid(side, (s0 + s1) / 2, 2.6), (s1 - s0) / 2, 2.6, 1);
    const kind = picked === "plots" && low ? "beds" : picked;
    this.counts.open++;
    this.stand(side, (s0 + s1) / 2);
    const phase = hash01(key, 3) * 6;
    if (kind === "meadow") {
      const deep = Math.min(room - 1, 3 + 1.6 * hash01(key, 4));
      const ends = (s) => Math.sqrt(Math.max(0, 1 - ((2 * (s - s0)) / (s1 - s0) - 1) ** 4));
      const far = (s) => 0.5 + (deep + 0.5 * Math.sin(s * 0.7 + phase)) * ends(s);
      this.strip(side, "meadow", shadeHex(style.greens[2], 0.95), s0, s1, () => 0.5, far, 1);
      for (let d = 1; d < deep; d += 1.05)
        for (
          let s = s0 + 0.9 + hash01(`${key}:${d}`, 5);
          s < s1 - 0.8;
          s += 1.5 + 0.6 * hash01(`${key}:${d}:${s}`, 6)
        ) {
          const id = `${key}:${Math.round(d * 10)}:${Math.round(s * 4)}`;
          if (d > far(s) - 0.4 || hash01(id, 7) < 0.2) continue;
          this.plant(hash01(id, 8) < 0.16 ? "grass" : "wild", side, s, d, id, { shrink: true });
        }
      if (style.edges.rail && hash01(key, 9) < 0.5)
        this.line("rail", (s) => side.at(s, 0.36), s0, s1, { tint: 0x8b6c4d, key });
    } else if (kind === "plots" && room > 5) {
      const rows = room > 7.8 ? 2 : 1;
      const deep = 1 + rows * 2.2;
      if (!this.clearArea(side, s0, s1, 0.7, deep + 0.4)) return;
      this.flatStrip(side, "stone", style.stone, s0 + 0.2, s1 - 0.2, 0.5, deep + 0.1, 2);
      this.flatStrip(side, "gravel", this.coverColor("gravel", key), s0 + 0.35, s1 - 0.35, 0.62, deep, 2);
      for (let j = 0; j < rows; j++)
        for (let s = s0 + 1.9; s < s1 - 1.6; s += 3.15)
          this.plant("veg", side, s, 1.65 + j * 2.1, `${key}:${j}:${Math.round(s)}`, { size: 1 });
    } else if (kind === "box") {
      this.line("box", (s) => side.at(s, 0.6), s0, s1, { tint: this.shade(key, 0.2), key });
      for (let s = s0 + 1.5, n = 0; s < s1 - 1; s += 3.2, n++)
        this.plant("ball", side, s, 1.6, `${key}:${n}`, { shrink: true });
    } else if (kind === "rocks") {
      const deep = Math.min(room - 1, 2.4);
      const s = (s0 + s1) / 2;
      const placed = this.island(
        side,
        s,
        0.7 + deep / 2,
        (s1 - s0) / 2 - 1,
        deep / 2,
        key,
        lines,
        "gravel",
        this.coverColor("gravel", key),
      );
      for (let a = s0 + 1.8, n = 0; placed && a < s1 - 1.5; a += 1.2 + 0.8 * hash01(`${key}:${n}`, 11), n++) {
        const id = `${key}:${n}`;
        const roll = hash01(id, 12);
        this.plant(
          roll < 0.36 ? "rock" : roll < 0.6 ? "grass" : "wild",
          side,
          a,
          1 + hash01(id, 13) * (deep - 0.8),
          id,
          {
            shrink: true,
          },
        );
      }
    } else {
      const border = hash01(key, 14) < 0.45;
      if (border) {
        this.strip(
          side,
          "stone",
          style.stone,
          s0,
          s1,
          () => 0.14,
          (s) => 1.24 + 0.16 * Math.sin(s * 1.2 + phase),
          1,
        );
        this.strip(
          side,
          "mulch",
          MULCH,
          s0 + 0.1,
          s1 - 0.1,
          () => 0.22,
          (s) => 1.14 + 0.16 * Math.sin(s * 1.2 + phase),
          1,
        );
        for (let s = s0 + 0.9, n = 0; s < s1 - 0.7; s += 1.35, n++)
          if (hash01(`${key}:${n}`, 15) > 0.1)
            this.plant(hash01(`${key}:${n}`, 16) < 0.65 ? "border" : "low", side, s, 0.7, `${key}:${n}`);
      }
      const along = Math.min(2.6, (s1 - s0) / 2 - 1),
        deep = 1.05;
      const d = Math.min(room - 1.8, 3.6 + hash01(key, 17) * 1.4);
      const s = (s0 + s1) / 2 + (hash01(key, 18) - 0.5) * 3;
      if (
        d > (border ? 2.7 : 1.8) &&
        this.clearArea(side, s - along - 0.3, s + along + 0.3, d - deep - 0.3, d + deep + 0.3)
      )
        this.islandBed(side, s, d, along, deep, key, lines);
    }
    // and further back, shrubs in groups
    for (let d = 9, row = 0; d < Math.min(room - 2, 24); d += 6.5, row++) {
      const id = `${key}:far${row}`;
      if (hash01(id, 19) < 0.4) continue;
      const along = Math.min(2.5, (s1 - s0) / 2 - 1.2),
        at = (s0 + s1) / 2 + (hash01(id, 20) - 0.5) * 4,
        away = d + (hash01(id, 21) - 0.5) * 2;
      if (along > 1.2 && this.clearArea(side, at - along - 0.3, at + along + 0.3, away - 1.5, away + 1.5)) {
        const rim = this.islandBed(side, at, away, along, 1.15, id, lines);
        // These beds reach beyond the six metres reserved below. Let their own
        // shrubs in first, then mark the stone edge for later fences and patios.
        if (rim) this.grid.polygon(rim, KEEP, BED_GAP_M);
      }
    }
    this.use(side, s0, s1, () => Math.min(room, 6));
  }
}

const MULCH = 0x4c3524;
const constant = (depth) => () => depth;
// The post a fence ends on, if any.
const postOf = (kind) => (kind in FENCES ? "post" : kind in TALL_FENCES ? "tallpost" : null);
// The low fence or hedge in place of a tall one.
const LOW_BACK = { board: "slat", gate: "slat", mesh: "chain", cedar: "box" };

// How surely a house faces this side's street: its porch, else how near the street its middle is.
function facingScore(side, f, b) {
  const porch = b.boxes?.find((box) => box.part === "porch");
  const s = (f.k0 + f.k1) / 2;
  const frame = side.frame(s);
  if (porch) return 2 - (porch.ux * side.sign * frame.nx + porch.uy * side.sign * frame.ny);
  const [x, y] = side.at(s, 0);
  return 1 / (1 + Math.hypot(b.cx - x, b.cy - y));
}

const BRUSH = [-0.12, 0.12]; // how far apart a wall and the middle of a fence stay

const corner = (side, s, d) => {
  const at = side.at(s, d);
  return [at[0], at[1], s, d];
};

// The inside of a convex polygon less SLAB_M, as half planes: nx x + ny y >= c. Null for any other polygon.
function slabOf(pts) {
  let turn = 0;
  for (let k = 0, p = pts.length - 1; k < pts.length; p = k++) turn += pts[p][0] * pts[k][1] - pts[k][0] * pts[p][1];
  const planes = pts.map((b, k) => {
    const a = pts.at(k - 1);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.sign(turn) || Infinity;
    const nx = (a[1] - b[1]) / L,
      ny = (b[0] - a[0]) / L;
    return { nx, ny, c: nx * a[0] + ny * a[1] };
  });
  if (planes.some(({ nx, ny, c }) => pts.some(([x, y]) => nx * x + ny * y < c - 1e-6))) return null;
  return planes.map(({ nx, ny, c }) => ({ nx, ny, c: c + SLAB_M }));
}

// How much of the way from (x, y) inside a slab to (x + dx, y + dy) lies in it.
function shareOn(slab, x, y, dx, dy) {
  let share = 1;
  for (let k = 0; k < slab.length; k++) {
    const { nx, ny, c } = slab[k];
    const out = -(nx * dx + ny * dy);
    if (out > 0) share = Math.min(share, (nx * x + ny * y - c) / out);
  }
  return share;
}

// The rows of a strip without those that lie on the straight line between their neighbours.
function straightened(rows) {
  const onLine = (a, b, p) => {
    const t = (p[2] - a[2]) / (b[2] - a[2]);
    return Math.abs(a[0] + (b[0] - a[0]) * t - p[0]) < 0.03 && Math.abs(a[1] + (b[1] - a[1]) * t - p[1]) < 0.03;
  };
  const kept = rows.slice(0, 1);
  for (let from = 0; from < rows.length - 1; ) {
    let to = from + 1;
    const fits = (k) => {
      for (let m = from + 1; m < k; m++)
        for (const edge of [0, 1]) if (!onLine(rows[from][edge], rows[k][edge], rows[m][edge])) return false;
      return true;
    };
    while (to + 1 < rows.length && fits(to + 1)) to++;
    kept.push(rows[to]);
    from = to;
  }
  return kept;
}

// Whether a piece reaches into a porch, step or hedge.
function overlaps(box, x, y, ux, uy, hl, hw) {
  const dx = box.cx - x,
    dy = box.cy - y;
  const c = Math.abs(box.ux * ux + box.uy * uy),
    s = Math.abs(box.ux * uy - box.uy * ux);
  return (
    Math.abs(dx * ux + dy * uy) < hl + box.hl * c + box.hw * s &&
    Math.abs(dy * ux - dx * uy) < hw + box.hl * s + box.hw * c &&
    Math.abs(dx * box.ux + dy * box.uy) < box.hl + hl * c + hw * s &&
    Math.abs(dy * box.ux - dx * box.uy) < box.hw + hl * s + hw * c
  );
}

// Every curb parking space of a map, as the stations of their middles by the side of the street they are on. A drive
// makes these same spaces and fills some (nearly none here), leaving out those at its bus stops.
function curbBays(map, streets) {
  const sides = new Map();
  const { slots } = new ParkedCars(map, { density: Number.MIN_VALUE });
  const back = CAR.length / 2 - CAR.rearOverhang; // (a space is kept as its car's rear axle)
  const owner = new Map();
  for (const { edge, twin } of streets) {
    owner.set(edge.id, { edge, sign: 1 });
    if (twin) owner.set(twin.id, { edge, sign: -1 });
  }
  for (const { edge: id, curb, x, y, psi } of slots) {
    const street = owner.get(id);
    if (!street) continue;
    const { edge } = street;
    const at = projectPoint(edge.pts, edge.cum, [x + Math.cos(psi) * back, y + Math.sin(psi) * back]);
    const key = `${edge.id}:${curb === "right" ? street.sign : -street.sign}`;
    if (!sides.has(key)) sides.set(key, []);
    sides.get(key).push(at.s);
  }
  return sides;
}

// The arguments GroundGrid.hits takes for a box centred at (s, d) along a side.
function mid(side, s, d) {
  const h = side.heading(s);
  return [...side.at(s, d), Math.cos(h), Math.sin(h)];
}

// How far along a street the point nearest (x, y) is.
function stationOf(e, x, y) {
  let best = Infinity,
    at = 0;
  for (let k = 1; k < e.pts.length; k++) {
    const [ax, ay] = e.pts[k - 1],
      dx = e.pts[k][0] - ax,
      dy = e.pts[k][1] - ay,
      l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    const away = (x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2;
    if (away < best) {
      best = away;
      at = e.cum[k - 1] + Math.sqrt(l2) * t;
    }
  }
  return at;
}

// Whether a line's step to `here` from `last` is much shorter than `step`, or turns more than 60 degrees from the
// one before (`way`).
function bunched(here, last, way, step) {
  const dx = here[0] - last[0],
    dy = here[1] - last[1];
  const gap = Math.hypot(dx, dy);
  if (gap < step / 3) return true;
  return way !== null && dx * way[0] + dy * way[1] < 0.5 * gap * Math.hypot(way[0], way[1]);
}

// Distance along a ray to the nearest edge of a footprint, or its farthest for a back wall.
function hitWall(pts, x, y, ux, uy, farthest = false) {
  let best = farthest ? 0 : Infinity;
  for (let k = 0, p = pts.length - 1; k < pts.length; p = k++) {
    const ax = pts[p][0] - x,
      ay = pts[p][1] - y,
      ex = pts[k][0] - pts[p][0],
      ey = pts[k][1] - pts[p][1];
    const den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (ax * ey - ay * ex) / den,
      w = (ax * uy - ay * ux) / den;
    if (t > 0 && w >= 0 && w <= 1 && (farthest ? t > best : t < best)) best = t;
  }
  return best;
}

const parts = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const join = (c) => c.reduce((n, v) => (n << 8) | Math.max(0, Math.min(255, Math.round(v))), 0);
const shadeHex = (hex, k) => join(parts(hex).map((v) => v * k));
const mixHex = (a, b, t) => join(parts(a).map((v, i) => v + (parts(b)[i] - v) * t));

// The whole plan in steps (slices.js), the side and back yards included (`later`: the pieces they add).
export function* yardPlanSteps(map, options) {
  const planner = new YardPlanner(map, options);
  const plan = yield* planner.steps();
  const later = yield* planner.laterSteps();
  return {
    ...plan,
    pieces: plan.pieces.concat(later.pieces),
    ground: plan.ground.concat(later.ground),
    later: later.pieces,
  };
}
