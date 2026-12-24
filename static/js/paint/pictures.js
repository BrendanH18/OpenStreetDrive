// The pictures a worker paints while the page fetches the map and sets up its graphics (render/paint-worker.js,
// render/paint-ahead.js): pixels from arithmetic alone, the same to the byte wherever they are worked out, so a
// texture can take the worker's copy or paint its own (render/textures.js). Like noise.js this needs no Three.js,
// no canvas and no document. This file holds the walls' finish, the lawn's blades and the garden grass, and lists
// every picture the worker paints (PAINTERS); surfaces.js holds the ground's, the roofs', the trees' and the water's.
import { atOnce } from "../slices.js";
import { LEAF_CUTOFF, cutoutLevels } from "./cutout.js";
import { FACADE_STYLES, facadeFields } from "./facades.js";
import { clamp255, hash, normalMapData, paintPixels, smoothstep, tileNoise, tileValues } from "./noise.js";
import {
  asphaltPixels,
  asphaltSurfaceData,
  barkPixels,
  concretePixels,
  concreteSurfaceData,
  crackSealMask,
  curbPixels,
  curbSurfaceData,
  flatRoofPixels,
  flatRoofSurfaceData,
  hedgePixels,
  mulchPixels,
  shinglePixels,
  shingleSurfaceData,
  waterNormalData,
} from "./surfaces.js";
import { treeAtlasLevels } from "./tree-atlas.js";
import { atlasSteps } from "./yard-atlas.js";

// Grass for the garden beds (render/parks.js): patches of greener and drier blades, 512 px square.
export function grassPixels() {
  const patches = tileNoise(512, 6, 4, 3),
    dryness = tileNoise(512, 3, 2, 7);
  return paintPixels(512, (x, y) => {
    const patch = patches(x, y);
    const blade = hash(x, y, 5);
    const dry = dryness(x, y);
    const t = patch * 0.8 + blade * 0.35;
    let r = 62 + t * 34,
      g = 96 + t * 40,
      b = 40 + t * 16;
    if (dry > 0.62) {
      const k = (dry - 0.62) * 2.2;
      r += 40 * k;
      g += 16 * k;
    }
    return [clamp255(r), clamp255(g), clamp255(b)];
  });
}

// Low-frequency variation, sampled at a large scale on grass and asphalt. Red is the broad drift every
// surface reads; green (patches 8 to a tile) and blue (clumps 24 to a tile) are two more fields of their
// own that the lawns (render/lawn.js) and sidewalks read from the same sample.
export function macroPixels() {
  const noise = tileNoise(256, 4, 5, 13),
    patches = tileNoise(256, 8, 3, 41),
    clumps = tileNoise(256, 24, 2, 57);
  return paintPixels(256, (x, y) => {
    const v = noise(x, y) * 255;
    return [v, patches(x, y) * 255, clumps(x, y) * 255];
  });
}

// Lawn blades seen from above, LAWN_TILE metres square in 512 px (4.5 mm a pixel): thin blades leaning
// every way over dark gaps, denser in clumps. One linear RGBA texel holds the brightness over two (red,
// averaging exactly 1 over the tile, so the far lawn keeps its colour), a value per blade (green: the
// lawn shader turns blades straw from the lowest values up), and the tangent-space normal's x and y
// (blue and alpha) from the blades' height, softened a pixel. Rows are in upload order.
export const LAWN_TILE = 2.3;
export function lawnBladeData(size = 512) {
  const n = size * size;
  const lum = new Float32Array(n).fill(0.42),
    id = new Float32Array(n).fill(0.5),
    height = new Float32Array(n);
  const clump = tileNoise(size, 24, 2, 701);
  const blades = Math.round((70000 * n) / (512 * 512)),
    scale = size / 512;
  const wrap = (v) => ((Math.round(v) % size) + size) % size;
  for (let k = 0; k < blades; k++) {
    const x = hash(k, 0, 702) * size,
      y = hash(k, 1, 702) * size;
    const c = clump(Math.floor(x), Math.floor(y));
    if (hash(k, 2, 702) > 0.5 + 0.5 * c) continue; // the gaps between clumps
    const angle = hash(k, 3, 702) * Math.PI * 2,
      length = (3 + hash(k, 4, 702) * 8) * scale,
      tone = 0.78 + 0.42 * hash(k, 5, 702),
      value = hash(k, 6, 702),
      top = 0.55 + 0.45 * hash(k, 7, 702);
    const dx = Math.cos(angle),
      dy = Math.sin(angle);
    for (let t = 0; t <= 1; t += 0.5 / length) {
      const i = wrap(y + dy * t * length) * size + wrap(x + dx * t * length);
      const h = top * (0.35 + 0.65 * t);
      if (h <= height[i]) continue;
      height[i] = h;
      lum[i] = tone * (0.72 + 0.5 * t) * (0.92 + 0.16 * c);
      id[i] = value;
    }
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += lum[i];
  mean /= n;
  // a blade is a rounded ridge, not a step: soften the height a pixel before taking its slopes
  const soft = new Float32Array(n);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) sum += height[((y + v + size) % size) * size + ((x + u + size) % size)];
      soft[y * size + x] = sum / 9;
    }
  const normals = normalMapData(soft, size, size, 1.6);
  const out = new Uint8Array(n * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const from = y * size + x,
        to = ((size - 1 - y) * size + x) * 4;
      out[to] = Math.round(Math.min(1, (lum[from] / mean) * 0.5) * 255);
      out[to + 1] = Math.round(id[from] * 255);
      out[to + 2] = normals[to];
      out[to + 3] = normals[to + 1];
    }
  return out;
}

// The fine wall finish for each style, tiled every 1.2 m and sampled ten times per facade tile:
// RGBA = normal x, normal y, colour multiplier / 2, roughness. Lap siding boards thicken to a
// shadowed lower edge, each course a shade apart; cedar shakes of random widths with thick butts and
// open joints; stucco with a coarse dash over its trowelled grain; render; running-bond brick with
// recessed mortar and odd darker bricks; roughly coursed stone; smooth spandrel glass on a curtain wall. In sunlight the
// facade shader adds the shadow each course's butt casts on the one below (COURSES).
export const DETAIL_TILE = 1.2;
// The courses of a finish whose butts stand proud of the course below: [course height, butt] in metres.
export const COURSES = { siding: [0.2, 0.018], shakes: [0.3, 0.022] };
// One row of cedar shakes: which shake each pixel column falls on, how far it is from a joint, and the
// row's own grain. Six shakes of random width, starting at a random point so the joints stagger.
function shakeRow(row, size) {
  const w = Array.from({ length: 6 }, (_, k) => 0.5 + hash(k, row, 93));
  const total = w.reduce((a, b) => a + b);
  const shake = new Int8Array(size).fill(-1),
    joint = new Float64Array(size).fill(Infinity);
  for (let x = 0; x < size; x++) {
    const um = ((x + 0.5) / size) * DETAIL_TILE;
    let edge = hash(row, 0, 94) * DETAIL_TILE;
    for (let k = 0; k < 6; k++) {
      const span = (w[k] / total) * DETAIL_TILE,
        rel = (((um - edge) % DETAIL_TILE) + DETAIL_TILE) % DETAIL_TILE;
      joint[x] = Math.min(joint[x], rel, DETAIL_TILE - rel);
      if (rel < span && shake[x] < 0) shake[x] = k;
      edge += span;
    }
  }
  return { row, shake, joint, grain: tileValues(size, 48, 3, 96 + row) };
}
// Roughly squared stone in five courses: which stone each pixel falls on, and how far it is from a joint (m).
const STONE_COURSES = [0, 0.27, 0.47, 0.75, 0.97, DETAIL_TILE];
// (each course: its foot and top, how far along it starts, and the length and shade of its four stones)
const stoneRows = () =>
  STONE_COURSES.slice(1).map((top, row) => {
    const lengths = Array.from({ length: 4 }, (_, k) => 0.6 + 0.9 * hash(k, row, 111));
    const total = lengths.reduce((a, b) => a + b);
    return {
      foot: STONE_COURSES[row],
      top,
      start: hash(row, 0, 112) * DETAIL_TILE,
      lengths: lengths.map((l) => (l / total) * DETAIL_TILE),
      tones: lengths.map((_, k) => hash(k, row, 113)),
    };
  });
export function facadeDetailData(style, size = 256) {
  const m = size / DETAIL_TILE;
  const height = new Float32Array(size * size),
    shade = new Float32Array(size * size).fill(1),
    rough = new Float32Array(size * size).fill(0.9);
  // the noise each finish samples
  const grain = style === "siding" && tileValues(size, 64, 4, 91),
    weather = style === "siding" && tileValues(size, 24, 6, 92),
    render = style === "stucco" ? tileNoise(size, 24, 4, 97) : tileNoise(size, 32, 3, 101),
    dash = style === "stucco" && tileNoise(size, 96, 2, 103);
  const stones = style === "stone" ? stoneRows() : null;
  let shakes = null;
  for (let y = 0; y < size; y++) {
    const vm = ((size - 1 - y + 0.5) / size) * DETAIL_TILE; // meters up the tile
    const stone = stones?.find((s) => vm < s.top);
    for (let x = 0; x < size; x++) {
      const um = ((x + 0.5) / size) * DETAIL_TILE,
        i = y * size + x;
      if (style === "siding") {
        const [course, butt] = COURSES.siding;
        const row = Math.floor(vm / course),
          t = (vm / course) % 1;
        // (the top of each board is shaded by the butt of the one above, darkest in the lap itself)
        height[i] = (1 - t) * butt + (grain(x, y) - 0.5) * 0.0006;
        shade[i] =
          (t > 0.9 ? 0.72 : 1 - 0.08 * smoothstep(0.72, 0.9, t)) *
          (0.97 + 0.04 * hash(row, 0, 90)) *
          (0.97 + 0.06 * weather(x, y));
        rough[i] = 0.8;
      } else if (style === "shakes") {
        const [course, butt] = COURSES.shakes;
        const row = Math.floor(vm / course),
          t = (vm / course) % 1;
        if (shakes?.row !== row) shakes = shakeRow(row, size);
        const shake = shakes.shake[x],
          joint = shakes.joint[x];
        const tone = hash(shake, row, 95),
          open = joint * m < 1.4;
        height[i] = (1 - t) * butt + (tone - 0.5) * 0.004 - (open ? 0.006 : 0);
        shade[i] =
          (0.78 + 0.36 * tone) *
          (hash(shake, row, 89) < 0.08 ? 0.78 : 1) *
          (open ? 0.5 : 1) *
          (t > 0.9 ? 0.7 : 1 - 0.08 * smoothstep(0.7, 0.9, t)) *
          (0.92 + 0.16 * shakes.grain(x, y));
        rough[i] = 0.95;
      } else if (style === "stucco") {
        const n = render(x, y),
          k = dash(x, y);
        // the trowelled base and, over it, the coarse dash thrown on: proud lumps with darker hollows
        const lump = smoothstep(0.52, 0.72, k);
        height[i] = (n - 0.5) * 0.004 + lump * 0.0025 + (hash(x, y, 98) - 0.5) * 0.001;
        shade[i] = (0.94 + 0.1 * n) * (0.93 + 0.1 * lump) * (0.97 + 0.06 * hash(x, y, 102));
        rough[i] = 1;
      } else if (style === "brick") {
        const course = Math.floor(vm / 0.075),
          tv = vm % 0.075;
        const along = um + (course % 2) * 0.1;
        const brick = Math.floor(along / 0.2) % 6,
          tu = along % 0.2;
        const mortar = tu < 0.01 || tv < 0.01;
        const tone = hash(brick, course, 99);
        const edge = Math.min(tu - 0.01, 0.2 - tu, tv - 0.01, 0.075 - tv);
        // (recessed mortar, its top in the shadow of the brick above)
        height[i] = mortar ? -0.007 : -0.0018 * (1 - smoothstep(0, 0.02, edge));
        shade[i] = mortar
          ? tv < 0.01 && tv > 0.0075
            ? 1.05
            : 1.35
          : (tone < 0.08 ? 0.6 : 0.74 + 0.42 * tone) * (0.93 + 0.14 * hash(x, y, 100));
        rough[i] = mortar ? 1 : 0.86;
      } else if (style === "stone") {
        const n = render(x, y);
        // (its joints wander, and are pointed in pale mortar)
        const bend = 0.012 * (n - 0.5);
        let at = (um + bend - stone.start + 2 * DETAIL_TILE) % DETAIL_TILE,
          k = 0;
        while (k < 3 && at > stone.lengths[k]) at -= stone.lengths[k++];
        const edge = Math.min(at, stone.lengths[k] - at, vm - stone.foot, stone.top - vm) + bend;
        const mortar = edge < 0.009;
        const tone = stone.tones[k];
        height[i] = mortar ? -0.009 : 0.004 * smoothstep(0.009, 0.04, edge) + (n - 0.5) * 0.006;
        shade[i] = mortar ? 1.18 : (0.72 + 0.44 * tone) * (0.86 + 0.24 * n) * (0.95 + 0.1 * hash(x, y, 114));
        rough[i] = mortar ? 1 : 0.94;
      } else if (style === "curtain") {
        height[i] = 0;
        shade[i] = 1;
        rough[i] = 0.3;
      } else {
        const n = render(x, y);
        height[i] = (n - 0.5) * 0.0015;
        shade[i] = 0.97 + 0.06 * n;
        rough[i] = 0.92;
      }
    }
  }
  const out = normalMapData(height, size, size, m);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const src = y * size + x,
        dst = ((size - 1 - y) * size + x) * 4;
      out[dst + 2] = Math.round(Math.max(0, Math.min(2, shade[src])) * 127.5);
      out[dst + 3] = Math.round(Math.max(0, Math.min(1, rough[src])) * 255);
    }
  return out;
}

// The fine wall finish of every style of a kind, side by side in the order of FACADE_STYLES: the rows of one
// texture `size` pixels high (render/textures.js facadeTextures takes it as its detailMap).
// (Houses and blocks are both built of brick: the last brick painted is kept, so it is painted once.)
let brick = null;
export function facadeDetailAtlas(kind, size = 256) {
  const styles = FACADE_STYLES[kind] ?? FACADE_STYLES.block,
    n = styles.length;
  const data = new Uint8Array(size * n * size * 4);
  styles.forEach((style, col) => {
    const tile = style === "brick" && brick?.size === size ? brick.tile : facadeDetailData(style, size);
    if (style === "brick") brick = { size, tile };
    for (let r = 0; r < size; r++)
      data.set(tile.subarray(r * size * 4, (r + 1) * size * 4), (r * size * n + col * size) * 4);
  });
  return data;
}

// What the worker can paint, by the name a texture asks for it by (render/paint-ahead.js), in the order the page
// makes them as it builds the street (main.js asks for them in this order): the buildings' walls, roofs and
// hedges, the yards' atlas (as its mip chain), the curbs, roads and sidewalks, the trees, the garden grass, the
// water and the lawn's blades. Each gives typed arrays, or objects or arrays of them, that cross to the page whole.
export const PAINTERS = Object.freeze({
  "facadeDetail:house": () => facadeDetailAtlas("house"),
  "facadeDetail:block": () => facadeDetailAtlas("block"),
  ...Object.fromEntries(
    Object.entries(FACADE_STYLES).flatMap(([kind, styles]) =>
      styles.map((style) => [`facade:${kind}:${style}`, () => facadeFields(kind, style)]),
    ),
  ),
  shingle: shinglePixels,
  shingleSurface: shingleSurfaceData,
  flatRoof: flatRoofPixels,
  flatRoofSurface: flatRoofSurfaceData,
  hedge: hedgePixels,
  concrete: concretePixels,
  yardAtlas: () => cutoutLevels(atOnce(atlasSteps()), LEAF_CUTOFF),
  curb: curbPixels,
  curbSurface: curbSurfaceData,
  asphalt: asphaltPixels,
  asphaltSurface: asphaltSurfaceData,
  cracks: () => crackSealMask(1024),
  concreteSurface: concreteSurfaceData,
  mulch: mulchPixels,
  treeAtlas: treeAtlasLevels,
  bark: barkPixels,
  grass: grassPixels,
  water: waterNormalData,
  macro: macroPixels,
  lawnBlades: () => lawnBladeData(512),
});

// The buffers of a painted picture, or of shapes made ahead (typed arrays, or objects or arrays of them, three
// deep), to hand over rather than copy.
export function transferOf(pixels) {
  const views = [];
  const walk = (value, depth) => {
    if (ArrayBuffer.isView(value)) views.push(value);
    else if (value && typeof value === "object" && depth < 3) for (const v of Object.values(value)) walk(v, depth + 1);
  };
  walk(pixels, 0);
  return [...new Set(views.map((view) => view.buffer))];
}
