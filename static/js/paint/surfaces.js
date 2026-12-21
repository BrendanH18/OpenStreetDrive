// The pictures of the ground, roofs, hedges, trees and water, worked out from numbers alone: the colour maps the
// textures put on a canvas, the surfaces' normal and occlusion/roughness maps (ROADMAP R1.1), the road's crack
// sealing, the water's ripples and the conifers' needles. The page's textures (render/textures.js) and its paint
// worker (render/paint-worker.js) both paint them from here, to the byte alike. Like noise.js this needs no
// Three.js, no canvas, no document and no random numbers.
import { cutoutLevels, LEAF_CUTOFF } from "./cutout.js";
import {
  clamp255,
  fbm,
  hash,
  normalMapData,
  paintPixels,
  smoothstep,
  tileNoise,
  tileValues,
  valueNoise,
} from "./noise.js";

// ---- Colour maps: each a square of RGBA bytes (paintPixels), which the page puts on a canvas as it is ----

export function asphaltPixels() {
  const noise = tileNoise(512, 8, 4, 1);
  return paintPixels(512, (x, y) => {
    const n = noise(x, y);
    const grain = hash(x, y, 9);
    let v = 86 + (n - 0.5) * 24 + (grain - 0.5) * 18;
    if (grain > 0.985)
      v += 40; // light aggregate
    else if (grain < 0.01) v -= 18; // dark pits
    return [clamp255(v), clamp255(v + 1), clamp255(v + 4)];
  });
}

// Shaded leaf clusters and small highlights where the clipped twigs catch
// light. Both noise scales wrap around the hedge without a visible join.
export function hedgePixels() {
  const clumps = tileNoise(256, 9, 4, 206),
    leaves = tileNoise(256, 48, 2, 207);
  return paintPixels(256, (x, y) => {
    const clump = clumps(x, y);
    const leaf = leaves(x, y);
    const v = 116 + clump * 95 + 32 * smoothstep(0.48, 0.79, leaf) + (hash(x, y, 208) - 0.5) * 26;
    return [v, v + 10, v - 15];
  });
}

// One disc per boulevard tree. Bark chips lie in the open and darken around the foot. The edge, broken
// where the grass grows back over it, is clear (alpha), so the lawn under the disc shows there.
export function mulchPixels() {
  return paintPixels(128, (x, y) => {
    const drift = fbm(x, y, 128, 6, 3, 211);
    const chip = fbm(x + y * 0.5, y, 128, 32, 2, 212);
    const r = Math.hypot(x - 63.5, y - 63.5) / 64;
    const edge = smoothstep(0.72, 0.95, r + 0.52 * Math.max(0, drift - 0.35));
    const bark = (74 + 46 * drift + 54 * (chip - 0.5)) * (0.57 + 0.43 * smoothstep(0.26, 0.76, r));
    return [bark, bark * 0.72, bark * 0.53, 255 * (1 - edge)];
  });
}

// Sidewalk concrete; u runs along the sidewalk, one tile per 1.5 m slab (the joint at u = 0 is drawn on the
// canvas: render/textures.js concreteTexture).
export function concretePixels() {
  const noise = tileNoise(256, 6, 4, 21);
  return paintPixels(256, (x, y) => {
    const n = noise(x, y);
    const g = hash(x, y, 4);
    const v = 176 + (n - 0.5) * 26 + (g - 0.5) * 12;
    return [clamp255(v), clamp255(v - 1), clamp255(v - 4)];
  });
}

// Curb concrete over a CURB_TILE (3 m) length, with a darker control joint at u = 0.
export function curbPixels() {
  return paintPixels(128, (x, y) => {
    const v = (196 + (fbm(x, y, 128, 4, 3, 17) - 0.5) * 24) * (x < 2 ? 0.62 : 1);
    return [v, v, v - 3];
  });
}

// Asphalt shingles: rows every 1/16 of the tile with staggered tab gaps and per-tab shade.
export function shinglePixels() {
  const rows = 16,
    tabs = 8,
    size = 512;
  const rowH = size / rows,
    tabW = size / tabs;
  return paintPixels(size, (x, y) => {
    const row = Math.floor(y / rowH);
    const off = ((row % 2) * tabW) / 2;
    const tab = Math.floor(((x + off) % size) / tabW);
    const inRow = (y % rowH) / rowH;
    const gap = (x + off) % tabW < 2;
    let v = 200 + (hash(tab, row, 3) - 0.5) * 50 + (hash(x, y, 8) - 0.5) * 30;
    v *= 0.72 + 0.28 * inRow; // shadow under the row above
    if (gap || inRow < 0.08) v *= 0.45;
    return [clamp255(v), clamp255(v), clamp255(v)];
  });
}

export function flatRoofPixels() {
  const noise = tileNoise(256, 5, 4, 29);
  return paintPixels(256, (x, y) => {
    const n = noise(x, y);
    const g = hash(x, y, 2);
    const v = 150 + (n - 0.5) * 40 + (g - 0.5) * 30;
    return [clamp255(v), clamp255(v), clamp255(v + 2)];
  });
}

// Bark: furrows running up the trunk.
export function barkPixels() {
  const furrows = tileNoise(
    256,
    6,
    4,
    71,
    (x) => x * 3,
    (y) => y * 0.4,
  );
  return paintPixels(256, (x, y) => {
    const furrow = furrows(x, y);
    const v = 110 + (furrow - 0.5) * 140 + (hash(x, y, 72) - 0.5) * 25;
    return [clamp255(v), clamp255(v * 0.92), clamp255(v * 0.84)];
  });
}

// ---- Micro-surface maps (ROADMAP R1.1) ----
// Every surface below has a height field in meters and roughness and occlusion fields, worked out
// per pixel in canvas order (row 0 at the top, as the colour canvases are painted). The normal map
// is derived from the height with wrap-around central differences, so it tiles exactly like the
// colour map it sits on. The page makes them DataTextures (no canvas), linear, mipmapped and repeating.

// Pack per-pixel occlusion (red, as Three reads aoMap) and roughness (green, as it reads
// roughnessMap) into one RGBA buffer in upload order; fn(x, y) works in canvas rows.
export function packedSurfaceData(width, rows, fn) {
  const out = new Uint8Array(width * rows * 4);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < width; x++) {
      const [ao, rough] = fn(x, y);
      const i = ((rows - 1 - y) * width + x) * 4;
      out[i] = Math.round(Math.max(0, Math.min(1, ao)) * 255);
      out[i + 1] = Math.round(Math.max(0, Math.min(1, rough)) * 255);
      out[i + 3] = 255;
    }
  return out;
}

// A surface's normal map and its packed occlusion/roughness map, from height(x, y) in meters and
// detail(x, y) -> [ao, roughness factor], at `size` pixels over `meters`: { normal, packed }, each size × size.
function surfaceData(size, meters, height, detail) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x, y);
  return {
    normal: normalMapData(h, size, size, size / meters),
    packed: packedSurfaceData(size, size, detail),
  };
}

// Asphalt (512 px over the 7 m tile the colour map uses): the coarse aggregate stands proud of the
// binder, light stones polished smooth on top, dark pits rough and shadowed. Pixels match the
// colour map's grain, so the stones that catch the light are the pale ones.
const ASPHALT_PX = 512,
  ASPHALT_TILE = 7;
export function asphaltSurfaceData() {
  const stones = tileNoise(ASPHALT_PX, 96, 2, 101);
  return surfaceData(
    ASPHALT_PX,
    ASPHALT_TILE,
    (x, y) => {
      const g = hash(x, y, 9);
      let h = (stones(x, y) - 0.5) * 0.004 + (g - 0.5) * 0.0018;
      if (g > 0.985) h += 0.003;
      else if (g < 0.01) h -= 0.0035;
      return h;
    },
    (x, y) => {
      const g = hash(x, y, 9);
      const ao = g < 0.01 ? 0.55 : 0.92 + 0.08 * stones(x, y);
      return [ao, g > 0.985 ? 0.72 : g < 0.01 ? 1 : 0.94 + 0.06 * g];
    },
  );
}

// Crack sealing over a 48 m tile, sampled by the road shader at world scale: thin meandering bands
// of shiny black sealant, one or two per lane width, periodic so the tile repeats seamlessly.
export const CRACK_TILE = 48;
const CRACKS = [
  { across: false, at: 0.17, a: 22, k: 1, p: 0.7, a2: 7, k2: 5, p2: 2.1 },
  { across: false, at: 0.64, a: 15, k: 2, p: 4.1, a2: 5, k2: 7, p2: 0.3 },
  { across: true, at: 0.41, a: 26, k: 1, p: 1.9, a2: 9, k2: 4, p2: 5.2 },
  { across: true, at: 0.88, a: 12, k: 3, p: 3.3, a2: 4, k2: 9, p2: 1.2 },
];
export function crackSealMask(size = 1024) {
  const out = new Uint8Array(size * size * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const s = size / 1024;
  for (const c of CRACKS)
    for (let t = 0; t < size; t++) {
      const mid =
        c.at * size +
        s * c.a * Math.sin((2 * Math.PI * c.k * t) / size + c.p) +
        s * c.a2 * Math.sin((2 * Math.PI * c.k2 * t) / size + c.p2);
      // the band breaks off now and then, as sealing crews only follow the open cracks
      const open = smoothstep(0.35, 0.5, valueNoise((t / size) * 9, c.at * 7, 9, 211 + c.k));
      // (only the pixels the band can reach, and where two cross, the stronger)
      for (let near = Math.floor(mid - 1.6 * s); near <= Math.ceil(mid + 1.6 * s); near++) {
        const q = ((near % size) + size) % size;
        let d = Math.abs(q - mid) % size;
        d = Math.min(d, size - d);
        const m = Math.round((1 - smoothstep(0.6 * s, 1.6 * s, d)) * open * 255);
        const i = ((size - 1 - (c.across ? t : q)) * size + (c.across ? q : t)) * 4;
        if (m > out[i]) out[i] = out[i + 1] = out[i + 2] = m;
      }
    }
  return out;
}

// Sidewalk concrete (256 px over one 1.5 m slab, u along the walk): a recessed tooled joint at
// u = 0, the broom finish dragged across the walk, and a rougher, darker joint.
export function concreteSurfaceData() {
  const bristles = tileValues(256, 128, 6, 23);
  return surfaceData(
    256,
    1.5,
    (x, y) => {
      const joint = x < 3 ? -0.006 : x === 3 || x === 255 ? -0.0025 : 0;
      const broom = (bristles(x, y) - 0.5) * 0.0007;
      return joint + broom + (hash(x, y, 4) - 0.5) * 0.0004;
    },
    (x, y) => [x < 3 ? 0.6 : x === 3 || x === 255 ? 0.85 : 1, x < 3 ? 1 : 0.9 + 0.1 * hash(x, y, 4)],
  );
}

// Curbs: one tile is 3 m of curb with a control joint at u = 0 and pitted, weathered concrete.
export const CURB_TILE = 3;
export function curbSurfaceData() {
  const pits = tileNoise(128, 16, 3, 17);
  return surfaceData(
    128,
    CURB_TILE,
    (x, y) => (x < 2 ? -0.008 : 0) + (pits(x, y) - 0.5) * 0.003 + (hash(x, y, 18) < 0.03 ? -0.002 : 0),
    (x, y) => [x < 2 ? 0.55 : hash(x, y, 18) < 0.03 ? 0.8 : 1, 0.9 + 0.1 * hash(x, y, 19)],
  );
}

// Shingle courses (the colour map's layout): each course thickens toward its butt edge, which
// drops onto the course below; the slots between tabs are recessed and shadowed.
function shingleAt(x, y, size = 512) {
  const rows = 16,
    tabs = 8,
    rowH = size / rows,
    tabW = size / tabs;
  const row = Math.floor(y / rowH);
  const off = ((row % 2) * tabW) / 2;
  return {
    row,
    tab: Math.floor(((x + off) % size) / tabW),
    inRow: (y % rowH) / rowH,
    gap: (x + off) % tabW < 2,
  };
}
export function shingleSurfaceData() {
  return surfaceData(
    512,
    4,
    (x, y) => {
      const s = shingleAt(x, y);
      return s.inRow * 0.006 + (hash(s.tab, s.row, 5) - 0.5) * 0.0015 - (s.gap ? 0.004 : 0);
    },
    (x, y) => {
      const s = shingleAt(x, y);
      return [s.gap || s.inRow < 0.08 ? 0.55 : 0.8 + 0.2 * s.inRow, 0.9 + 0.1 * hash(x, y, 8)];
    },
  );
}

// Flat roofs (256 px over 9 m): torch-on membrane laid in 1 m rolls, each lap a raised seam,
// with mineral granules.
export function flatRoofSurfaceData() {
  const granules = tileNoise(256, 32, 2, 29);
  return surfaceData(
    256,
    9,
    (x, y) => {
      const t = ((x * 9) / 256) % 1;
      return (t < 0.05 ? 0.004 : 0) + (granules(x, y) - 0.5) * 0.004 + (hash(x, y, 2) - 0.5) * 0.001;
    },
    (x, y) => {
      const t = ((x * 9) / 256) % 1;
      return [t > 0.05 && t < 0.09 ? 0.7 : 1, 0.92 + 0.08 * hash(x, y, 2)];
    },
  );
}

// Wind ripples on open water: a tileable field of short crossing wavelets over WATER_TILE meters,
// as a tangent-space normal map the water shader samples twice, scrolling two ways (water.js).
export const WATER_TILE = 9;
export function waterRippleHeight(size = 256) {
  const h = new Float32Array(size * size);
  const bend = tileNoise(size, 4, 2, 211),
    sway = tileNoise(size, 4, 2, 223),
    chops = tileNoise(size, 16, 3, 227);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      // two crossing trains of wavelets broken up by noise, and a fine chop on top
      const a = Math.sin((u * 7 + v * 3) * Math.PI * 2 + bend(x, y) * 5);
      const b = Math.sin((u * -2 + v * 9) * Math.PI * 2 + sway(x, y) * 5);
      const chop = chops(x, y) - 0.5;
      h[y * size + x] = (a * 0.5 + b * 0.35) * 0.012 + chop * 0.02;
    }
  return h;
}
// The ripples' normal map, size × size.
export const waterNormalData = (size = 256) => normalMapData(waterRippleHeight(size), size, size, size / WATER_TILE);

// ---- Conifers ----

// A conifer tier's needles, wrapped around the tier (u, repeating) from its rim (v = 0) to the trunk
// (v = 1). The outer CONIFER_FRINGE of v is a fringe of hanging, pointed sprays cut out by the alpha
// test, so a tier's rim reads as soft, rounded needle tufts rather than a polygon edge. Each spray is a little
// lighter along its axis and the gaps between them darker. Pale, so the tree's tint sets the hue.
export const CONIFER_FRINGE = 0.14;
export function coniferNeedleData(size = 256) {
  let seed = 23;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const band = CONIFER_FRINGE * size;
  const sprays = Array.from({ length: 12 }, () => ({
    x: rnd() * size,
    w: size * (0.045 + rnd() * 0.035),
    reach: 0.75 + rnd() * 0.4, // (over 1: the tip runs to the rim)
  }));
  const data = new Uint8ClampedArray(size * size * 4);
  const streaks = tileNoise(
    size,
    8,
    3,
    61,
    (x) => x * 4,
    (y) => y * 0.35,
  );
  for (let x = 0; x < size; x++) {
    // how far down the fringe this column hangs (1 at a spray's tip), and how close it is to an axis
    let hang = 0,
      axis = 0;
    for (const s of sprays) {
      const dx = Math.abs(((x - s.x + size * 1.5) % size) - size / 2);
      const k = Math.max(0, 1 - dx / s.w);
      hang = Math.max(hang, s.reach * Math.sqrt(1 - (1 - k) ** 2)); // a rounded tuft
      axis = Math.max(axis, k);
    }
    // single needles poke out of the spray edges
    if (hash(x, 0, 64) > 0.72) hang = Math.min(1, hang + 0.18 * hash(x, 1, 65));
    const edge = band * (1 - hang);
    for (let y = 0; y < size; y++) {
      const i = (y * size + x) * 4;
      const streak = streaks(x, y);
      const grain = hash(x, y, 62);
      const inFringe = y < band ? 1 - y / band : 0;
      const v =
        (178 + (streak - 0.5) * 70 + (grain - 0.5) * 44) * (1 - 0.22 * inFringe * (1 - axis)) + 22 * axis * inFringe;
      data[i] = v * 0.88;
      data[i + 1] = v;
      data[i + 2] = v * 0.8;
      // a soft step a pixel wide, so the coverage mips have an edge to keep
      data[i + 3] = Math.max(0, Math.min(1, y - edge + 0.5)) * 255;
    }
  }
  return { width: size, height: size, data };
}
// The needles' alpha-tested mip chain (cutout.js).
export const coniferLevels = () => cutoutLevels(coniferNeedleData(), LEAF_CUTOFF);
