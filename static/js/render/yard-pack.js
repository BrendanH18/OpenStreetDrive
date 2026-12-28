// A map's yards planned (yard-plan.js) and laid out in flat arrays for yards.js to draw: the ground as the vertex
// buffers the shader reads, the pieces as tables of numbers. A street has some 100,000 pieces and as many quads of
// ground, so as objects they would cost the page more to take from a worker (yard-worker.js) than to plan itself.
// It loads no Three.js. Everything here works in steps (slices.js), for the page that plans its own.
import { outskirtsOf } from "./outskirts.js";
import { SURFACES, YardPlanner } from "./yard-plan.js";

// Pieces change shape together in groups this wide.
export const GROUP_M = 12;
// The ground is drawn in squares this wide, or without multi-draw in wider ones.
export const GROUND_M = 60;
export const WIDE_M = GROUND_M * 3;

// Ground vertices are kept to 16 bytes: half-centimetre steps from the middle of the chunk (which reach 163 m;
// a wider one takes longer steps), and two-centimetre steps along and across the street, which start again
// every PAVING_M (whole pavers).
const STEP_M = 0.005;
const STEPS = 32767;
export const PAVING_STEP_M = 0.02;
const PAVING_M = 40;
// How many quads of ground go into buffers, and how many pieces into tables, between steps: well under a
// millisecond's worth.
const GROUND_STEP = 4096;
const PIECE_STEP = 8192;

// A colour's byte as light (sRGB to linear), as Three.js has it.
const LIGHT = Float64Array.from({ length: 256 }, (_, byte) => {
  const c = byte / 255;
  return c < 0.04045 ? c * 0.0773993808 : (c * 0.9478672986 + 0.0521327014) ** 2.4;
});
// (the ground's colours are kept as the square root of their light, which the shader squares)
const ROOTS = Uint8Array.from(LIGHT, (light) => Math.round(255 * Math.sqrt(light)));

const square = (item, size) => Math.floor(item.x / size) * 65536 + Math.floor(item.y / size);
// The middle of an item's square, in Three.js's ground plane.
export const middleOf = ({ x, y }, size) => ({
  x: (Math.floor(x / size) + 0.5) * size,
  z: -(Math.floor(y / size) + 0.5) * size,
});

// Items by the square they stand in, in the order the squares are first met.
function group(items, size) {
  const cells = new Map();
  for (const item of items) {
    const key = square(item, size);
    const cell = cells.get(key);
    if (cell) cell.push(item);
    else cells.set(key, [item]);
  }
  return cells;
}

// The middle of a chunk's corners (a long walk reaches far past the middles of its neighbours), how far from it
// they reach, and the steps that reach all of them.
function frameOf(sheets) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const { quads } of sheets)
    for (const quad of quads)
      for (let k = 0; k < quad.length; k++) {
        const x = quad[k][0],
          y = quad[k][1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    radius: Math.hypot(x1 - x0, y1 - y0) / 2,
    step: Math.max(STEP_M, Math.max(x1 - x0, y1 - y0) / 2 / STEPS),
  };
}

// One buffer of flat quads in steps of `step` metres from (cx, cy): position, the station and depth along the
// street, and the colour with the surface's number as its fourth byte. (The shader knows which way is up, so
// there are no normals.) A wide square without multi-draw holds a great many.
function* groundBuffers(sheets, cx, cy, step) {
  let quads = 0;
  for (const sheet of sheets) quads += sheet.quads.length;
  const position = new Int16Array(quads * 16),
    uv = new Int16Array(quads * 8),
    color = new Uint8Array(quads * 16);
  const index = new Uint32Array(quads * 6);
  let v = 0,
    i = 0,
    laid = 0;
  for (const { surface, color: hex, quads: list } of sheets) {
    const red = ROOTS[(hex >> 16) & 255],
      green = ROOTS[(hex >> 8) & 255],
      blue = ROOTS[hex & 255];
    const kind = SURFACES.indexOf(surface);
    // (neighbouring quads of a strip share their corners)
    const shared = new Map();
    const start = Math.floor((list[0]?.[0][2] ?? 0) / PAVING_M) * PAVING_M;
    const vertex = (corner) => {
      const known = shared.get(corner);
      if (known !== undefined) return known;
      const at = v * 4;
      position[at] = Math.round((corner[0] - cx) / step);
      position[at + 2] = Math.round((cy - corner[1]) / step);
      uv[v * 2] = Math.round((corner[2] - start) / PAVING_STEP_M);
      uv[v * 2 + 1] = Math.round(corner[3] / PAVING_STEP_M);
      color[at] = red;
      color[at + 1] = green;
      color[at + 2] = blue;
      color[at + 3] = kind;
      shared.set(corner, v);
      return v++;
    };
    const face = (a, b, c) => {
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      index[i++] = vertex(a); // (facing up)
      index[i++] = vertex(ccw ? b : c);
      index[i++] = vertex(ccw ? c : b);
    };
    for (let k = 0; k < list.length; k++) {
      const quad = list[k];
      face(quad[0], quad[1], quad[2]);
      if (quad[3] !== quad[2]) face(quad[0], quad[2], quad[3]);
      if (++laid % GROUND_STEP === 0) yield;
    }
  }
  yield;
  const size = v < 65536 ? Uint16Array : Uint32Array;
  return {
    position: position.slice(0, v * 4),
    uv: uv.slice(0, v * 2),
    color: color.slice(0, v * 4),
    index: size.from(index.subarray(0, i)),
  };
}

// The ground of some sheets as chunks to draw: { key, x, y, radius, step, cell, position, uv, color, index }, `cell`
// the middle of its square. Without multi-draw `known` keeps each wide square's sheets, so a later call makes the squares its own sheets fall in
// again, with these after theirs (later sheets cover earlier ones).
export function* groundChunks(sheets, multiDraw, known = null) {
  const chunks = [];
  const size = multiDraw ? GROUND_M : WIDE_M;
  for (const [key, own] of group(sheets, size)) {
    const list = known?.has(key) ? [...known.get(key), ...own] : own;
    known?.set(key, list);
    const { x, y, radius, step } = frameOf(list);
    const buffers = yield* groundBuffers(list, x, y, step);
    chunks.push({ key, x, y, radius, step, cell: middleOf(list[0], size), ...buffers });
    yield;
  }
  return chunks;
}

// The pieces as tables, those of a square `size` metres wide together: `looks` are the kinds and variants there
// are, `look` which of them each piece has, `place` its [x, y, h, sx, size] and `tint` its colour as light (white
// for none). `starts` is where each square's pieces begin, `keys` its number and `middles` the middle of what
// stands in it, in Three.js's ground plane. `box` holds them all, in the same plane.
export function* packPieces(pieces, size = GROUP_M) {
  const squares = group(pieces, size);
  yield;
  const n = pieces.length;
  const look = new Uint16Array(n),
    place = new Float64Array(n * 5),
    tint = new Float32Array(n * 3);
  const starts = new Uint32Array(squares.size + 1),
    keys = new Float64Array(squares.size),
    middles = new Float64Array(squares.size * 2);
  const looks = [],
    known = Object.create(null);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  let k = 0,
    s = 0;
  for (const [key, list] of squares) {
    let x = 0,
      z = 0;
    for (const piece of list) {
      // Each kind has a handful of numbered variants. Write straight to the tables so packing a
      // neighbourhood needs no string key or temporary array for each of its tens of thousands of pieces.
      const variants = (known[piece.kind] ??= []);
      if (variants[piece.v] === undefined) {
        variants[piece.v] = looks.length;
        looks.push({ kind: piece.kind, v: piece.v });
      }
      look[k] = variants[piece.v];
      place[k * 5] = piece.x;
      place[k * 5 + 1] = piece.y;
      place[k * 5 + 2] = piece.h;
      place[k * 5 + 3] = piece.sx;
      place[k * 5 + 4] = piece.size;
      const color = piece.tint;
      if (typeof color === "number") {
        tint[k * 3] = LIGHT[(color >> 16) & 255];
        tint[k * 3 + 1] = LIGHT[(color >> 8) & 255];
        tint[k * 3 + 2] = LIGHT[color & 255];
      } else tint.set(color ?? WHITE, k * 3);
      x += piece.x / list.length;
      z -= piece.y / list.length;
      box[0] = Math.min(box[0], piece.x);
      box[1] = Math.min(box[1], -piece.y);
      box[2] = Math.max(box[2], piece.x);
      box[3] = Math.max(box[3], -piece.y);
      if (++k % PIECE_STEP === 0) yield;
    }
    keys[s] = key;
    middles[s * 2] = x;
    middles[s * 2 + 1] = z;
    starts[++s] = k;
  }
  return { count: n, size, looks, look, place, tint, starts, keys, middles, box };
}

const WHITE = [1, 1, 1];

// Plans and packs one map's yards. The page has the inputs at the start. A worker gets them after it has
// prepared the streets and sight lines, while the page was drawing the buildings.
export class YardWork {
  constructor(map, inputs = null) {
    this.planner = new YardPlanner(map);
    this.water = outskirtsOf(map).water;
    if (inputs) this.setInputs(inputs);
  }

  setInputs({ multiDraw, ...given }) {
    this.multiDraw = multiDraw;
    this.planner.setInputs({ ...given, water: this.water });
    this.sheets = multiDraw ? null : new Map();
  }

  // The front yards, verges and lots. `entrances(map)` is told where the lots' entrances cross the curbs as soon
  // as they are known, for the roads (roads.js).
  *front(entrances = () => {}) {
    const plan = yield* this.planner.steps(entrances);
    return { ...(yield* this.pack(plan)), cars: plan.cars, lots: plan.lots, entrances: plan.entrances };
  }

  // Then the side and back yards: only what they add.
  *back() {
    return yield* this.pack(yield* this.planner.laterSteps());
  }

  *pack({ ground, pieces, counts }) {
    return {
      ground: yield* groundChunks(ground, this.multiDraw, this.sheets),
      pieces: yield* packPieces(pieces, this.multiDraw ? GROUP_M : GROUND_M),
      counts: { ...counts },
    };
  }
}

// The buffers of a packed plan, for a worker to hand over instead of copying.
export function buffersOf({ ground, pieces }) {
  const { look, place, tint, starts, keys, middles } = pieces;
  return [
    ...ground.flatMap(({ position, uv, color, index }) => [position, uv, color, index]),
    ...[look, place, tint, starts, keys, middles],
  ].map(({ buffer }) => buffer);
}
