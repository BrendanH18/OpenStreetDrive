// Procedural textures drawn on canvases at startup: no image assets to download or license.
// Noise is tileable so surfaces repeat without seams; a second low-frequency "macro" texture is
// sampled at a much larger scale to break up the visible repetition on big surfaces.

import * as THREE from "three";
import { clamp255, hash, normalMapData, paintPixels, tileNoise } from "../paint/noise.js";
import { FACADE_STYLES, facadeDetailAtlas, grassPixels, lawnBladeData } from "../paint/pictures.js";
import { LEAF_CUTOFF, cutoutLevels } from "../paint/cutout.js";
import {
  asphaltPixels,
  asphaltSurfaceData,
  barkPixels,
  concretePixels,
  concreteSurfaceData,
  coniferLevels,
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
} from "../paint/surfaces.js";
import { painted, paintedLater } from "./paint-ahead.js";
export { normalMapData } from "../paint/noise.js";
export { COURSES, DETAIL_TILE, FACADE_STYLES, LAWN_TILE, facadeDetailData, lawnBladeData } from "../paint/pictures.js";
export { LEAF_CUTOFF } from "../paint/cutout.js";
export {
  CONIFER_FRINGE,
  CRACK_TILE,
  CURB_TILE,
  WATER_TILE,
  coniferNeedleData,
  crackSealMask,
  packedSurfaceData,
  waterRippleHeight,
} from "../paint/surfaces.js";

let maxAnisotropy = 8;
// The anisotropic filtering every generated texture takes (setMaxAnisotropy sets it from the GPU).
export const textureAnisotropy = () => maxAnisotropy;
export function setMaxAnisotropy(n) {
  maxAnisotropy = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
}

// High and Ultra trace the relief of the facades near the camera (buildings.js wallMaterial:
// FACADE_TRACE); Low draws them as their textures paint them, with a smaller program. The scene sets
// it from the preset before it precompiles (scene.js setQuality), as it does the lawn's detail.
let facadeRelief = true;
const reliefMaterials = new Set();
const markRelief = (material) => {
  if (facadeRelief) material.defines = { ...material.defines, FACADE_TRACE: "" };
  else if (material.defines) delete material.defines.FACADE_TRACE;
  material.needsUpdate = true;
};
export function setFacadeRelief(quality) {
  const next = quality !== "low";
  if (next === facadeRelief) return;
  facadeRelief = next;
  for (const m of reliefMaterials) markRelief(m);
}
export function facadeReliefMaterial(material) {
  reliefMaterials.add(material);
  material.addEventListener("dispose", () => reliefMaterials.delete(material));
  markRelief(material);
  return material;
}

function canvas(size) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return c;
}

function toTexture(c, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAnisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// Fill every pixel from fn(px, py) -> [r, g, b] or [r, g, b, a] (0..255).
function paint(size, fn) {
  return putPixels(size, paintPixels(size, fn));
}

// A canvas holding the pixels of a size × size picture (paint/noise.js paintPixels).
function putPixels(size, pixels) {
  const c = canvas(size);
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(size, size);
  img.data.set(pixels);
  ctx.putImageData(img, 0, 0);
  return c;
}

const cache = new Map();
const once = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

export const asphaltTexture = () => once("asphalt", () => toTexture(putPixels(512, painted("asphalt", asphaltPixels))));

// (its pixels: paint/pictures.js, which the page's worker may have painted already: paint-ahead.js)
export const grassTexture = () => once("grass", () => toTexture(putPixels(512, painted("grass", grassPixels))));

// (hedges, and the mulch under boulevard trees: paint/surfaces.js)
export const hedgeTexture = () => once("hedge", () => toTexture(putPixels(256, painted("hedge", hedgePixels))));
export const mulchTexture = () =>
  once("mulch", () => toTexture(putPixels(128, painted("mulch", mulchPixels)), { repeat: false }));

// Low-frequency variation, sampled at a large scale on grass and asphalt. Red is the broad drift every
// surface reads; green (patches 8 to a tile) and blue (clumps 24 to a tile) are two more fields of their
// own that the lawns (lawn.js) and sidewalks read from the same sample.
export const macroTexture = () =>
  once("macro", () => {
    const noise = tileNoise(256, 4, 5, 13),
      patches = tileNoise(256, 8, 3, 41),
      clumps = tileNoise(256, 24, 2, 57);
    return toTexture(
      paint(256, (x, y) => {
        const v = noise(x, y) * 255;
        return [v, patches(x, y) * 255, clumps(x, y) * 255];
      }),
      { srgb: false },
    );
  });

// (the scene makes it before the page's worker can have painted it: its pixels may come later, before the
// first frame, paint-ahead.js)
export const lawnBladeTexture = () =>
  once("lawnBlades", () => {
    const t = dataTexture(null, 512, 512);
    t.name = "Lawn blades";
    paintedLater(
      "lawnBlades",
      () => lawnBladeData(512),
      (data) => {
        t.image.data = data;
        t.needsUpdate = true;
      },
    );
    return t;
  });

// Sidewalk concrete; u runs along the sidewalk, one tile per 1.5 m slab, with the joint at u = 0.
export const concreteTexture = () =>
  once("concrete", () => {
    const c = putPixels(256, painted("concrete", concretePixels));
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgba(60,60,60,0.55)";
    ctx.fillRect(0, 0, 3, 256);
    return toTexture(c);
  });

// (curbs, shingles and flat roofs: paint/surfaces.js)
export const curbTexture = () => once("curb", () => toTexture(putPixels(128, painted("curb", curbPixels))));
export const shingleTexture = () => once("shingle", () => toTexture(putPixels(512, painted("shingle", shinglePixels))));
export const flatRoofTexture = () =>
  once("flatroof", () => toTexture(putPixels(256, painted("flatRoof", flatRoofPixels))));

// ---- Micro-surface maps (ROADMAP R1.1): paint/surfaces.js works them out; here they become DataTextures
// (no canvas), linear, mipmapped and repeating. ----

export function dataTexture(data, width, rows, { srgb = false, repeat = true } = {}) {
  const t = new THREE.DataTexture(data, width, rows);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAnisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// A surface's normal map and its packed occlusion/roughness map, from its { normal, packed } (each size × size:
// paint/surfaces.js), the worker's if it has painted them (paint-ahead.js).
function surfaceMaps(size, { normal, packed }) {
  return { normalMap: dataTexture(normal, size, size), roughnessMap: dataTexture(packed, size, size) };
}
export const asphaltSurface = () =>
  once("asphaltSurface", () => surfaceMaps(512, painted("asphaltSurface", asphaltSurfaceData)));
export const crackSealTexture = () =>
  once("cracks", () =>
    dataTexture(
      painted("cracks", () => crackSealMask(1024)),
      1024,
      1024,
    ),
  );
export const concreteSurface = () =>
  once("concreteSurface", () => surfaceMaps(256, painted("concreteSurface", concreteSurfaceData)));
export const curbSurface = () => once("curbSurface", () => surfaceMaps(128, painted("curbSurface", curbSurfaceData)));
export const shingleSurface = () =>
  once("shingleSurface", () => surfaceMaps(512, painted("shingleSurface", shingleSurfaceData)));
export const flatRoofSurface = () =>
  once("flatRoofSurface", () => surfaceMaps(256, painted("flatRoofSurface", flatRoofSurfaceData)));

// ---- Facades (ROADMAP R1.5) ----
// One facade tile is 12 m x 12 m: 4 bays x 4 floors of 3 m. Each kind of building has three styles,
// laid side by side in one atlas so a whole chunk of buildings stays one draw: the building's style
// picks its column per vertex. Houses: lap siding, cedar shakes or stucco. Apartment and shop
// blocks: painted render, brick with stone lintels, or a glass curtain wall.
export const FACADE_TILE = 12;
const FACADE_PX = 512;

// How a kind's tile is laid up a wall, in meters: below `from` the tile as painted, and from there
// up its rows from `from` repeating every `span`. A house repeats the whole tile. A block shows the
// tile's ground floor, with its shop fronts, on the ground storey only; every storey above it shows
// the tile's three upper floors in turn, so a tower has no shop windows above its foot.
export function facadeRepeat(kind) {
  return kind === "block" ? { from: 3, span: FACADE_TILE - 3 } : { from: 0, span: FACADE_TILE };
}

// The windows of one facade tile, in meters from its bottom-left corner. Ground-floor shop fronts
// (`store`) run the width of the bay.
export function facadeLayout(kind, style) {
  const styles = FACADE_STYLES[kind] ?? FACADE_STYLES.block;
  const si = Math.max(0, styles.indexOf(style));
  const name = styles[si];
  const house = kind === "house";
  const windows = [];
  for (let floor = 0; floor < 4; floor++)
    for (let bay = 0; bay < 4; bay++) {
      const r = hash(bay, floor, (house ? 41 : 43) + si * 7);
      if (house && r < (name === "stucco" ? 0.1 : 0.18)) continue; // blank wall
      const store = !house && floor === 0;
      let w = 1.8,
        h = 1.6,
        sill = 0.95;
      if (store) [w, h, sill] = [name === "curtain" ? 2.84 : 2.6, 2.4, 0.25];
      else if (name === "siding") [w, h, sill] = [r > 0.8 ? 1.9 : 1.1, 1.35, 0.95];
      else if (name === "shakes") [w, h, sill] = [r > 0.75 ? 1.6 : 0.95, 1.4, 0.9];
      else if (name === "stucco") [w, h, sill] = [r > 0.6 ? 2.2 : 1.5, 1.25, 1.0];
      else if (name === "brick") [w, h, sill] = [1.2, 1.8, 0.8];
      else if (name === "curtain") [w, h, sill] = [2.84, 2.1, 0.6];
      windows.push({
        bay,
        floor,
        x: bay * 3 + (3 - w) / 2,
        y: floor * 3 + sill,
        w,
        h,
        store,
        lite: hash(bay, floor, 77),
      });
    }
  return windows;
}

// Rasterise a rectangle given in meters (y up from the tile's foot) into a canvas-row field.
function fillRect(field, size, m, x, y, w, h, value) {
  const x0 = Math.max(0, Math.round(x * m)),
    x1 = Math.min(size, Math.round((x + w) * m));
  const y0 = Math.max(0, Math.round(size - (y + h) * m)),
    y1 = Math.min(size, Math.round(size - y * m));
  if (x0 < x1) for (let py = y0; py < y1; py++) field.fill(value, py * size + x0, py * size + x1);
}

const FACADE_LOOKS = {
  siding: { wall: "#f4f2ee", trim: "#fbfbf8", mullion: "#fbfbf8", sill: "#e9e7e1", grid: false },
  shakes: { wall: "#efe9df", trim: "#f6f3ec", mullion: "#f6f3ec", sill: "#e4ded2", grid: true },
  stucco: { wall: "#f1eee8", trim: "#3d3a36", mullion: "#3d3a36", sill: "#d9d4ca", grid: false },
  render: { wall: "#efece6", trim: "#6b6e72", mullion: "#50545a", sill: null, grid: false },
  brick: { wall: "#efe9e4", trim: "#2f3236", mullion: "#2f3236", sill: "#d8d2c4", grid: false },
  curtain: { wall: "#c9d2d8", trim: "#5d666d", mullion: "#4b545b", sill: null, grid: false },
};

// The painted frame round each window's glass (its casing), and on a wood house (siding and shakes)
// the head board over the casing: the trim the facade shader recolours per house and, near the
// camera, stands proud of the wall (buildings.js wallMaterial).
export const casingWidth = (style) => (style === "curtain" ? 0.05 : 0.09);
export const HEAD_BOARD = 0.06;
export const headBoard = (style) => (style === "siding" || style === "shakes" ? HEAD_BOARD : 0);

// Paint one style's tile into the atlas canvas at column offset `ox`, and return its tint/glass/shop/
// trim mask and relief fields. The foot of the wall is left plain: the shader lays each building's
// own foundation there.
function facadeTile(kind, style, c, ox) {
  const size = FACADE_PX,
    m = size / FACADE_TILE;
  const look = FACADE_LOOKS[style];
  const Y = (h) => size - h * m; // canvas y of a height (v = 0 is the ground)
  // mask channels: red where the building's tint applies (wall), green on glass, blue on shop glass,
  // alpha on painted trim (casings, sills and head boards, which a house can repaint)
  const tint = new Float32Array(size * size).fill(1),
    glass = new Float32Array(size * size),
    shop = new Float32Array(size * size),
    trimmed = new Float32Array(size * size),
    relief = new Float32Array(size * size);
  c.save();
  c.translate(ox, 0);
  c.fillStyle = look.wall;
  c.fillRect(0, 0, size, size);
  if (style === "render") {
    const img = c.getImageData(ox, 0, size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      const d = (hash(i >> 2, 0, 55) - 0.5) * 14;
      img.data[i] += d;
      img.data[i + 1] += d;
      img.data[i + 2] += d;
    }
    c.putImageData(img, ox, 0); // (putImageData ignores the transform)
  }
  if (kind === "block" && style !== "curtain")
    // (the line at the tile's top joins the one over its ground floor: storeys above the ground
    // repeat the tile's upper floors, facadeRepeat)
    for (let f = 1; f <= 4; f++) {
      // floor slabs: a shadowed band (render) or a soldier course of brick
      c.fillStyle = style === "brick" ? "rgba(0,0,0,0.18)" : "rgba(0,0,0,0.12)";
      c.fillRect(0, Y(f * 3) - 3, size, style === "brick" ? 5 : 3);
      fillRect(relief, size, m, 0, f * 3 - 0.06, FACADE_TILE, 0.06, -0.012);
    }
  if (style === "curtain")
    for (let f = 0; f < 4; f++) {
      // spandrel panels between the ribbon windows, and the mullion at every bay line
      c.fillStyle = "rgba(40,52,62,0.35)";
      c.fillRect(0, Y(f * 3 + 3), size, 0.6 * m);
      for (let b = 0; b <= 4; b++) {
        c.fillStyle = look.mullion;
        // (the outer mullions are halved at the tile edges, where the next tile completes them)
        c.fillRect(Math.max(0, b * 3 * m - 3), Y(f * 3 + 3), b === 0 || b === 4 ? 3 : 6, 3 * m);
        fillRect(relief, size, m, b * 3 - 0.07, f * 3, 0.14, 3, 0.05);
        fillRect(tint, size, m, b * 3 - 0.07, f * 3, 0.14, 3, 0);
      }
    }
  for (const win of facadeLayout(kind, style)) {
    const { x, y, w, h, store, lite } = win;
    const x0 = x * m,
      y0 = Y(y + h),
      pw = w * m,
      ph = h * m;
    const trim = casingWidth(style) * m;
    c.fillStyle = look.trim;
    c.fillRect(x0 - trim, y0 - trim, pw + 2 * trim, ph + 2 * trim);
    fillRect(relief, size, m, x - trim / m, y - trim / m, w + (2 * trim) / m, h + (2 * trim) / m, 0.02);
    fillRect(trimmed, size, m, x - trim / m, y - trim / m, w + (2 * trim) / m, h + (2 * trim) / m, 1);
    const head = headBoard(style);
    if (head && !store) {
      // a head board over the casing, a little wider than it
      const hx = x - trim / m - 0.03,
        hy = y + h + trim / m,
        hw = w + (2 * trim) / m + 0.06;
      c.fillRect(hx * m, Y(hy + head), hw * m, head * m);
      fillRect(relief, size, m, hx, hy, hw, head, 0.035);
      fillRect(tint, size, m, hx, hy, hw, head, 0);
      fillRect(trimmed, size, m, hx, hy, hw, head, 1);
    }
    if (look.sill && !store) {
      // a sill under the window, and over it a stone lintel on brick
      c.fillStyle = look.sill;
      c.fillRect(x0 - trim * 1.6, y0 + ph + trim, pw + trim * 3.2, trim * 1.4);
      fillRect(
        relief,
        size,
        m,
        x - (trim * 1.6) / m,
        y - (trim * 2.4) / m,
        w + (trim * 3.2) / m,
        (trim * 1.4) / m,
        0.04,
      );
      fillRect(trimmed, size, m, x - (trim * 1.6) / m, y - (trim * 2.4) / m, w + (trim * 3.2) / m, (trim * 1.4) / m, 1);
      if (style === "brick") {
        c.fillRect(x0 - trim * 2, y0 - trim * 3, pw + trim * 4, trim * 2);
        fillRect(relief, size, m, x - (trim * 2) / m, y + h + trim / m, w + (trim * 4) / m, (trim * 2) / m, 0.025);
        fillRect(tint, size, m, x - (trim * 2) / m, y + h + trim / m, w + (trim * 4) / m, (trim * 2) / m, 0);
      }
    }
    const g = c.createLinearGradient(0, y0, 0, y0 + ph);
    g.addColorStop(0, lite > 0.5 ? "#8fa4b8" : "#7890a6");
    g.addColorStop(0.45, "#3b4a58");
    g.addColorStop(1, "#1f2a33");
    c.fillStyle = g;
    c.fillRect(x0, y0, pw, ph);
    if (lite > 0.7 && !store) {
      c.fillStyle = "rgba(226,214,188,0.55)";
      c.fillRect(x0 + pw * 0.06, y0 + ph * 0.1, pw * 0.26, ph * 0.85);
    }
    // sky reflection streak
    c.fillStyle = "rgba(255,255,255,0.10)";
    c.beginPath();
    c.moveTo(x0 + pw * 0.55, y0);
    c.lineTo(x0 + pw * 0.8, y0);
    c.lineTo(x0 + pw * 0.4, y0 + ph);
    c.lineTo(x0 + pw * 0.15, y0 + ph);
    c.fill();
    // mullions, and on shakes a divided-light grid
    c.fillStyle = look.mullion;
    c.fillRect(x0 + pw / 2 - 1.5, y0, 3, ph);
    if (!store) c.fillRect(x0, y0 + ph * 0.42, pw, 3);
    if (look.grid && !store)
      for (const k of [0.25, 0.75]) {
        c.fillRect(x0 + pw * k - 1, y0, 2, ph * 0.42);
        c.fillRect(x0, y0 + ph * 0.21, pw, 2);
      }
    const pane = 2 / m;
    // (the building's tint stays off the casing and the sill, and nowhere else: the wall beside them is
    // the wall's own colour)
    fillRect(tint, size, m, x - trim / m, y - trim / m, w + (2 * trim) / m, h + (2 * trim) / m, 0);
    if (look.sill && !store)
      fillRect(tint, size, m, x - (trim * 1.6) / m, y - (trim * 2.4) / m, w + (trim * 3.2) / m, (trim * 1.4) / m, 0);
    fillRect(glass, size, m, x + pane, y + pane, w - 2 * pane, h - 2 * pane, 1);
    if (store) fillRect(shop, size, m, x + pane, y + pane, w - 2 * pane, h - 2 * pane, 1);
    fillRect(trimmed, size, m, x, y, w, h, 0);
    // the glass sits back in its opening
    fillRect(relief, size, m, x, y, w, h, style === "curtain" ? -0.005 : -0.03);
  }
  c.restore();
  return { tint, glass, shop, trimmed, relief };
}

// The atlas for one kind: { map, mask, normalMap, detailMap, columns, styles }.
export function facadeTextures(kind) {
  return once(`facade:${kind}`, () => {
    const styles = FACADE_STYLES[kind] ?? FACADE_STYLES.block;
    const n = styles.length,
      size = FACADE_PX;
    const atlas = canvas(size * n);
    atlas.height = size; // a row of square tiles, not a square
    // (its pixels are read back, which waits for the GPU unless the canvas is kept in memory)
    const ctx = atlas.getContext("2d", { willReadFrequently: true });
    const mask = new Uint8Array(size * n * size * 4),
      normal = new Uint8Array(size * n * size * 4);
    styles.forEach((style, col) => {
      const tile = facadeTile(kind, style, ctx, col * size);
      const nrm = normalMapData(tile.relief, size, size, size / FACADE_TILE);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const src = y * size + x,
            dst = ((size - 1 - y) * size * n + col * size + x) * 4;
          mask[dst] = Math.round(tile.tint[src] * 255);
          mask[dst + 1] = Math.round(tile.glass[src] * 255);
          mask[dst + 2] = Math.round(tile.shop[src] * 255);
          mask[dst + 3] = Math.round(tile.trimmed[src] * 255);
        }
      for (let r = 0; r < size; r++)
        normal.set(nrm.subarray(r * size * 4, (r + 1) * size * 4), (r * size * n + col * size) * 4);
    });
    const textures = {
      map: toTexture(atlas),
      mask: dataTexture(mask, size * n, size),
      normalMap: dataTexture(normal, size * n, size),
    };
    // A block samples within the tile (facadeRepeat), so filtering at its top must not reach the
    // foundation band at its foot.
    if (facadeRepeat(kind).from > 0) for (const t of Object.values(textures)) t.wrapT = THREE.ClampToEdgeWrapping;
    return { ...textures, detailMap: facadeDetailTexture(kind), columns: n, styles };
  });
}

// The fine wall finish of each style of a kind (paint/pictures.js facadeDetailData), which the page's worker may
// have painted already (paint-ahead.js).
function facadeDetailTexture(kind) {
  return once(`facadeDetail:${kind}`, () => {
    const n = (FACADE_STYLES[kind] ?? FACADE_STYLES.block).length,
      size = 256;
    return dataTexture(
      painted(`facadeDetail:${kind}`, () => facadeDetailAtlas(kind, size)),
      size * n,
      size,
    );
  });
}

// A cluster of leaves on a transparent card: pale, so the per-tree tint sets the hue, with lighter
// tops, darker undersides, and a midrib on each leaf.
export const leafTexture = () =>
  once("leaf", () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d", { willReadFrequently: true });
    let seed = 11;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 70; i++) {
      const a = rnd() * Math.PI * 2,
        d = rnd() ** 0.6 * size * 0.4;
      const x = size / 2 + Math.cos(a) * d,
        y = size / 2 + Math.sin(a) * d;
      const len = size * (0.07 + rnd() * 0.05),
        w = len * (0.42 + rnd() * 0.15);
      const rot = rnd() * Math.PI * 2;
      const shade = 150 + rnd() * 105;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -w * 1.2, len, 0);
      ctx.quadraticCurveTo(0, w * 1.2, -len, 0);
      ctx.fillStyle = `rgb(${(shade * 0.86) | 0},${shade | 0},${(shade * 0.72) | 0})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(40,50,30,${0.25 + rnd() * 0.2})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-len * 0.9, 0);
      ctx.lineTo(len * 0.9, 0);
      ctx.stroke();
      ctx.restore();
    }
    // a few twigs holding the cluster together, short enough not to read as straight scratches
    // across the crown where cards overlap
    ctx.strokeStyle = "rgba(70,55,40,0.9)";
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 4; i++) {
      const a = rnd() * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(size / 2, size / 2);
      ctx.lineTo(size / 2 + Math.cos(a) * size * 0.16, size / 2 + Math.sin(a) * size * 0.16);
      ctx.stroke();
    }
    return cutoutTexture(ctx.getImageData(0, 0, size, size), LEAF_CUTOFF);
  });

// An alpha-tested texture with its own mip chain (paint/cutout.js cutoutLevels), from `image`'s pixels.
export function cutoutTexture(image, cutoff) {
  return levelsTexture(cutoutLevels(image, cutoff));
}
// The texture of a mip chain made by hand: [{ data, width, height }] from the full size down.
export function levelsTexture(levels) {
  const t = new THREE.DataTexture(levels[0].data, levels[0].width, levels[0].height);
  t.mipmaps = levels;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAnisotropy;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// A conifer tier's needles (paint/surfaces.js coniferNeedleData), wrapped around the tier.
export const coniferTexture = () =>
  once("conifer", () => {
    const t = levelsTexture(painted("conifer", coniferLevels));
    t.wrapS = THREE.RepeatWrapping;
    return t;
  });

// Bark: furrows running up the trunk (paint/surfaces.js).
export const barkTexture = () => once("bark", () => toTexture(putPixels(256, painted("bark", barkPixels))));

// Pedestrian signal faces: a walking figure and a raised hand, lit on black.
export const walkSignalTexture = () =>
  once("walksig", () => {
    const size = 64,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = ctx.fillStyle = "#fff";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(34, 12, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(32, 20);
    ctx.lineTo(29, 38);
    ctx.lineTo(38, 54); // body and front leg
    ctx.moveTo(29, 38);
    ctx.lineTo(22, 54); // back leg
    ctx.moveTo(31, 24);
    ctx.lineTo(40, 34);
    ctx.moveTo(31, 24);
    ctx.lineTo(23, 32); // arms
    ctx.stroke();
    return toTexture(c, { repeat: false });
  });

export const handSignalTexture = () =>
  once("handsig", () => {
    const size = 64,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.roundRect(20, 28, 26, 26, 6);
    ctx.fill(); // palm
    for (const [x, h] of [
      [21, 20],
      [28, 24],
      [35, 23],
      [42, 18],
    ]) {
      ctx.beginPath();
      ctx.roundRect(x - 3, 30 - h, 6, h + 4, 3);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.roundRect(12, 36, 12, 6, 3);
    ctx.fill(); // thumb
    return toTexture(c, { repeat: false });
  });

// A left-turn arrow lens, lit on black (tinted green or yellow by its lamp's colour).
export const leftArrowTexture = () =>
  once("leftarrow", () => {
    const size = 64,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(10, 32);
    ctx.lineTo(30, 14);
    ctx.lineTo(30, 25);
    ctx.lineTo(52, 25);
    ctx.lineTo(52, 39);
    ctx.lineTo(30, 39);
    ctx.lineTo(30, 50);
    ctx.closePath();
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

// A crosswalk sign (TAC RA-4): a black walking figure over crosswalk bars on a white square, on the
// fluorescent yellow-green board BC puts behind them.
export const crosswalkSignTexture = () =>
  once("crosswalk", () => {
    const size = 128,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#c8e62a";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(14, 14, size - 28, size - 28);
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 3;
    ctx.strokeRect(17, 17, size - 34, size - 34);
    ctx.fillStyle = ctx.strokeStyle = "#111";
    ctx.lineWidth = 10;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(68, 32, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(65, 43);
    ctx.lineTo(60, 66);
    ctx.lineTo(72, 86); // body and front leg
    ctx.moveTo(60, 66);
    ctx.lineTo(48, 84); // back leg
    ctx.moveTo(64, 48);
    ctx.lineTo(76, 60);
    ctx.moveTo(64, 48);
    ctx.lineTo(51, 58); // arms
    ctx.stroke();
    for (let x = 28; x < 100; x += 16) ctx.fillRect(x, 94, 9, 14); // the crosswalk
    return toTexture(c, { repeat: false });
  });

// School and playground zone signs as BC posts them, in fluorescent yellow-green: a school pentagon
// with two children walking, or a playground diamond with a child running after a ball, and under it
// a white tab with the limit and when it holds; or, where the zone ends, an "END ZONE" tab. Square,
// to go on a square face; outside the sign's shape the canvas is transparent.
export const zoneSignTexture = (kind, end = false) =>
  once(`zone:${kind}:${end}`, () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    const tab = (y, h, lines) => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(40, y, 176, h);
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 5;
      ctx.strokeRect(43, y + 3, 170, h - 6);
      ctx.fillStyle = "#111";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      lines.forEach(([text, px], i) => {
        ctx.font = `bold ${px}px Helvetica, Arial, sans-serif`;
        ctx.fillText(text, 128, y + (h * (i + 0.5)) / lines.length + 2);
      });
    };
    if (end) {
      ctx.fillStyle = "#d4ec2c";
      ctx.fillRect(30, 48, 196, 160);
      tab(64, 128, [
        ["END", 46],
        [kind === "school" ? "SCHOOL" : "PLAYGROUND", kind === "school" ? 34 : 27],
        ["ZONE", 34],
      ]);
      return toTexture(c, { repeat: false });
    }
    ctx.fillStyle = "#d4ec2c";
    ctx.beginPath();
    if (kind === "school") {
      ctx.moveTo(128, 6);
      ctx.lineTo(214, 62);
      ctx.lineTo(214, 150);
      ctx.lineTo(42, 150);
      ctx.lineTo(42, 62);
    } else {
      ctx.moveTo(128, 4);
      ctx.lineTo(206, 80);
      ctx.lineTo(128, 156);
      ctx.lineTo(50, 80);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle = "#111";
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    const child = (x, y, k) => {
      ctx.beginPath();
      ctx.arc(x, y, 8 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 1 * k, y + 12 * k);
      ctx.lineTo(x - 5 * k, y + 38 * k);
      ctx.lineTo(x + 8 * k, y + 60 * k); // body and front leg
      ctx.moveTo(x - 5 * k, y + 38 * k);
      ctx.lineTo(x - 18 * k, y + 58 * k); // back leg
      ctx.moveTo(x - 2 * k, y + 18 * k);
      ctx.lineTo(x + 12 * k, y + 30 * k);
      ctx.moveTo(x - 2 * k, y + 18 * k);
      ctx.lineTo(x - 16 * k, y + 28 * k); // arms
      ctx.stroke();
    };
    if (kind === "school") {
      child(104, 58, 1);
      child(152, 72, 0.8);
    } else {
      child(116, 44, 1);
      ctx.beginPath();
      ctx.arc(156, 110, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    tab(160, 92, [
      ["30 km/h", 38],
      [kind === "school" ? "8AM-5PM SCHOOL DAYS" : "DAWN TO DUSK", kind === "school" ? 16 : 20],
    ]);
    return toTexture(c, { repeat: false });
  });

// A stop sign face. Québec's signs read ARRÊT; the legend shrinks to fit inside the white border.
export const stopSignTexture = (text = "STOP") =>
  once(`stop:${text}`, () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d");
    const oct = (r) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i * Math.PI) / 4;
        const x = size / 2 + Math.cos(a) * r,
          y = size / 2 - Math.sin(a) * r;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
    };
    ctx.fillStyle = "#ffffff";
    oct(size / 2);
    ctx.fill();
    ctx.fillStyle = "#c8161d";
    oct(size / 2 - 12);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let px = 78;
    ctx.font = `bold ${px}px Helvetica, Arial, sans-serif`;
    while (px > 40 && ctx.measureText(text).width > size * 0.8) {
      px -= 2;
      ctx.font = `bold ${px}px Helvetica, Arial, sans-serif`;
    }
    ctx.fillText(text, size / 2, size / 2 + 4, size * 0.78);
    return toTexture(c, { repeat: false });
  });

// A yield sign face: a red inverted triangle with a white inset, drawn on a red ground so filtering at
// the face's edges stays red. YIELD_FACE places it: its circumcentre and circumradius in texture units.
export const YIELD_FACE = { u: 0.5, v: 0.6, r: 0.56, inset: 2 / 3 };
export const yieldSignTexture = () =>
  once("yield", () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d");
    const tri = (r) => {
      const x = YIELD_FACE.u * size,
        y = (1 - YIELD_FACE.v) * size,
        R = r * size;
      ctx.beginPath();
      ctx.moveTo(x, y + R);
      ctx.lineTo(x + 0.866 * R, y - R / 2);
      ctx.lineTo(x - 0.866 * R, y - R / 2);
      ctx.closePath();
    };
    ctx.fillStyle = "#c8102e";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#f2f2f2";
    tri(YIELD_FACE.r * YIELD_FACE.inset);
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

// Cast-iron street furniture set in the road: a storm-drain grate on the left half (bars across the
// flow, in a frame) and a manhole lid on the right half (concentric rings and a cross-hatch).
export const utilityCoverTexture = () =>
  once("utility", () => {
    const c = canvas(256),
      ctx = c.getContext("2d");
    c.height = 128;
    ctx.fillStyle = "#3a3c3e";
    ctx.fillRect(0, 0, 256, 128);
    // grate: frame, then dark slots between iron bars
    ctx.fillStyle = "#55595c";
    ctx.fillRect(4, 6, 120, 116);
    ctx.fillStyle = "#0d0e0f";
    for (let x = 14; x < 116; x += 11) ctx.fillRect(x, 16, 6, 96);
    ctx.fillStyle = "#4a4e51";
    ctx.fillRect(8, 62, 112, 4);
    // lid
    ctx.fillStyle = "#4c5053";
    ctx.beginPath();
    ctx.arc(192, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#2b2d2f";
    ctx.lineWidth = 3;
    for (const r of [56, 44, 30]) {
      ctx.beginPath();
      ctx.arc(192, 64, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    for (let k = -40; k <= 40; k += 10) {
      ctx.beginPath();
      ctx.moveTo(192 + k, 30);
      ctx.lineTo(192 + k, 98);
      ctx.moveTo(158, 64 + k);
      ctx.lineTo(226, 64 + k);
      ctx.stroke();
    }
    ctx.fillStyle = "#5c6064";
    ctx.beginPath();
    ctx.arc(192, 64, 10, 0, Math.PI * 2);
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

export const glowTexture = () =>
  once("glow", () => {
    const size = 128,
      c = canvas(size),
      ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.18, "rgba(255,255,255,0.75)");
    g.addColorStop(0.45, "rgba(255,255,255,0.16)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return toTexture(c, { repeat: false });
  });

// One small pool behind each rear lens, strongest just behind the bumper.
// One shared texture keeps both spots on one quad and out of the centreline.
export const rearSpillTexture = () =>
  once("rear-spill", () => {
    const size = 128,
      c = canvas(size),
      ctx = c.getContext("2d");
    for (const y of [37, 91]) {
      const g = ctx.createRadialGradient(75, y, 0, 62, y, 34);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.42, "rgba(255,255,255,0.4)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    return toTexture(c, { repeat: false });
  });

// A snowflake: a solid disc with a soft rim.
export const flakeTexture = () =>
  once("flake", () => {
    const size = 32,
      c = canvas(size),
      ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.45, "rgba(255,255,255,0.95)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return toTexture(c, { repeat: false });
  });

// Soft dark ellipse for contact shadows under cars.
export const blobTexture = () =>
  once("blob", () => {
    const size = 128,
      c = canvas(size),
      ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(0,0,0,0.75)");
    g.addColorStop(0.55, "rgba(0,0,0,0.45)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return toTexture(c, { repeat: false, srgb: false });
  });

// Headlight throw on the road, seen from above: u runs away from the car, v across it. Brightest a
// few meters ahead, widening and fading with distance.
export const poolTexture = () =>
  once("pool", () => {
    const c = paint(128, (x, y) => {
      const u = x / 127,
        v = y / 127;
      const spread = 0.1 + 0.28 * u;
      const across = Math.exp(-((v - 0.5) ** 2) / (2 * spread * spread));
      const along = Math.min(1, u / 0.08) * (1 - u) ** 1.6;
      const k = across * along * 255;
      return [k, k, k];
    });
    return toTexture(c, { repeat: false, srgb: false });
  });

// A soft round pool of light for a street lamp.
export const lampPoolTexture = () =>
  once("lamppool", () => {
    const c = paint(128, (x, y) => {
      const d = Math.hypot(x - 63.5, y - 63.5) / 63.5;
      const k = Math.max(0, 1 - d) ** 2.2 * 255;
      return [k, k, k];
    });
    return toTexture(c, { repeat: false, srgb: false });
  });

export const destinationPinTexture = () =>
  once("destinationPin", () => {
    const c = canvas(128),
      ctx = c.getContext("2d");
    ctx.beginPath();
    ctx.arc(64, 43, 36, (5 * Math.PI) / 6, Math.PI / 6);
    ctx.lineTo(64, 124);
    ctx.closePath();
    ctx.fillStyle = "#57d27f";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#173e32";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(64, 43, 13, 0, Math.PI * 2);
    ctx.fillStyle = "#ecfff2";
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

// Blend the material's map with a large-scale macro texture to hide tiling. `macroScale` is how many
// map tiles one macro tile spans (inverse); `strength` is the brightness swing.
export function withMacroVariation(material, macroScale, strength = 0.35) {
  const macro = macroTexture();
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.macroMap = { value: macro };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <map_pars_fragment>", "#include <map_pars_fragment>\nuniform sampler2D macroMap;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float macroV = texture2D( macroMap, vMapUv * ${macroScale.toFixed(5)} ).r * 0.6 + texture2D( macroMap, vMapUv * ${(macroScale * 3.7).toFixed(5)} + 0.31 ).r * 0.4;
        diffuseColor.rgb *= 1.0 + (macroV - 0.5) * ${(strength * 2).toFixed(3)};`,
      );
  };
  material.customProgramCacheKey = () => `macro${macroScale}:${strength}-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

// Wind ripples on open water (paint/surfaces.js), as a tangent-space normal map the water shader samples twice,
// scrolling two ways (water.js).
export const waterSurface = () => once("waterSurface", () => dataTexture(painted("water", waterNormalData), 256, 256));

// A tactile warning plate at a crosswalk's kerb: safety yellow with rows of truncated domes, each
// lit from above and shadowed below. The whole plate is one texture (u along the crossing).
export const tactileTexture = () =>
  once("tactile", () => {
    const w = 256,
      h = 64;
    const c = canvas(w);
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#c99b1c";
    ctx.fillRect(0, 0, w, h);
    for (let y = 8; y < h; y += 16)
      for (let x = 8 + ((y / 16) % 2) * 0; x < w; x += 16) {
        ctx.fillStyle = "#7d5f12";
        ctx.beginPath();
        ctx.arc(x + 1, y + 1.5, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#e9bd3a";
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    return toTexture(c, { repeat: false });
  });

// One solar module per texture repeat (1 x 1.65 m): dark blue cells in a silver frame, with the
// thin busbars across each cell.
export const solarTexture = () =>
  once("solar", () =>
    toTexture(
      paint(64, (x, y) => {
        if (x < 2 || y < 2 || x > 61 || y > 61) return [170, 174, 178]; // the frame
        const cx = (x - 2) % 10,
          cy = (y - 2) % 6;
        if (cx === 0 || cy === 0) return [52, 58, 74]; // gaps between cells
        const bus = (x - 2) % 10 === 5 ? 18 : 0;
        const v = hash(x, y, 61) * 8;
        return [clamp255(20 + v + bus), clamp255(30 + v + bus), clamp255(62 + v + bus)];
      }),
    ),
  );
