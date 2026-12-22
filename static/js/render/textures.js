// Procedural textures drawn on canvases at startup: no image assets to download or license.
// Noise is tileable so surfaces repeat without seams; a second low-frequency "macro" texture is
// sampled at a much larger scale to break up the visible repetition on big surfaces.

import * as THREE from "three";
import { clamp255, hash, normalMapData, paintPixels, tileNoise } from "../paint/noise.js";
import { FACADE_STYLES, facadeDetailAtlas, grassPixels, lawnBladeData } from "../paint/pictures.js";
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
  seamPixels,
  seamSurfaceData,
  shinglePixels,
  shingleSurfaceData,
  waterNormalData,
} from "../paint/surfaces.js";
import { treeAtlasLevels } from "../paint/tree-atlas.js";
import { painted, paintedLater } from "./paint-ahead.js";
export { normalMapData } from "../paint/noise.js";
export { COURSES, DETAIL_TILE, FACADE_STYLES, LAWN_TILE, facadeDetailData, lawnBladeData } from "../paint/pictures.js";
export { LEAF_CUTOFF } from "../paint/cutout.js";
export {
  ASPHALT_TILE,
  CRACK_TILE,
  CURB_TILE,
  WATER_TILE,
  WEAR_TILE,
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
    ctx.fillStyle = "rgba(70,66,60,0.42)";
    ctx.fillRect(0, 0, 2, 256);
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
export const seamedMetal = () =>
  once("seamedMetal", () => ({ map: toTexture(putPixels(128, seamPixels())), ...surfaceMaps(128, seamSurfaceData()) }));
export const flatRoofSurface = () =>
  once("flatRoofSurface", () => surfaceMaps(256, painted("flatRoofSurface", flatRoofSurfaceData)));

// ---- Facades (ROADMAP R1.5) ----
// One facade tile is 12 m x 12 m: 4 bays x 4 floors of 3 m. The styles of a kind of building are laid
// side by side in one atlas so a whole chunk of buildings stays one draw: the building's style picks its
// column per vertex. Houses: lap siding, cedar shakes, stucco, brick or stone, of which an atlas holds the
// ones its city builds in (facadeTextures). Apartment and shop blocks: painted render, brick with stone
// lintels, or a glass curtain wall.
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
// (`store`) run the width of the bay. Worked out once a style: not to be changed.
const layouts = new Map();
export function facadeLayout(kind, style) {
  const id = `${kind}:${style}`;
  if (!layouts.has(id)) layouts.set(id, layFacade(kind, style));
  return layouts.get(id);
}
function layFacade(kind, style) {
  const styles = FACADE_STYLES[kind] ?? FACADE_STYLES.block;
  const si = Math.max(0, styles.indexOf(style));
  const name = styles[si];
  const house = kind === "house";
  const windows = [];
  for (let floor = 0; floor < 4; floor++)
    for (let bay = 0; bay < 4; bay++) {
      const r = hash(bay, floor, (house ? 41 : 43) + si * 7);
      if (house && r < (name === "stucco" || isMasonry(name) ? 0.1 : 0.18)) continue; // blank wall
      const store = !house && floor === 0;
      let w = 1.8,
        h = 1.6,
        sill = 0.95;
      if (store) [w, h, sill] = [name === "curtain" ? 2.84 : 2.6, 2.4, 0.25];
      else if (name === "siding") [w, h, sill] = [r > 0.8 ? 1.9 : 1.1, 1.35, 0.95];
      else if (name === "shakes") [w, h, sill] = [r > 0.75 ? 1.6 : 0.95, 1.4, 0.9];
      else if (name === "stucco") [w, h, sill] = [r > 0.6 ? 2.2 : 1.5, 1.25, 1.0];
      else if (house && isMasonry(name)) [w, h, sill] = [r > 0.82 ? 1.7 : 1.05, name === "brick" ? 1.68 : 1.55, 0.85];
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
  // (a brick or stone house has painted window frames and stone sills and lintels)
  brickHouse: { wall: "#efe9e4", trim: "#f6f3ec", mullion: "#f6f3ec", sill: "#cfc8b8", grid: false },
  stone: { wall: "#efeae2", trim: "#f6f3ec", mullion: "#f6f3ec", sill: "#d6d0c2", grid: true },
};
export const isMasonry = (style) => style === "brick" || style === "stone";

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
  const look = FACADE_LOOKS[kind === "house" && style === "brick" ? "brickHouse" : style];
  const lintel = isMasonry(style);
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
      // a sill under the window, and over it a stone lintel on brick and stone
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
      fillRect(
        trimmed,
        size,
        m,
        x - (trim * 1.6) / m,
        y - (trim * 2.4) / m,
        w + (trim * 3.2) / m,
        (trim * 1.4) / m,
        lintel ? 0 : 1,
      );
      if (lintel) {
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

// The atlas for one kind: { map, mask, normalMap, detailMap, columns, columnOf, styles }. `used`: the styles
// its city builds in, which are all the atlas holds (each is 4 MB); `columnOf` gives every style of the kind its
// column, the first for one left out (whose plain wall another's stands in for: its finish is in detailMap,
// which holds them all).
export function facadeTextures(kind, used = null) {
  const all = FACADE_STYLES[kind] ?? FACADE_STYLES.block;
  const styles = used ? all.filter((style) => used.includes(style)) : all;
  return once(`facade:${kind}:${styles.join("+")}`, () => {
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
    const columnOf = all.map((style) => Math.max(0, styles.indexOf(style)));
    return { ...textures, detailMap: facadeDetailTexture(kind), columns: n, columnOf, styles };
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

// The texture of a mip chain made by hand (paint/cutout.js cutoutLevels): [{ data, width, height }] from the full
// size down.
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

// The trees' leaves, twigs and boughs (paint/tree-atlas.js).
export const treeTexture = () => once("treeAtlas", () => levelsTexture(painted("treeAtlas", treeAtlasLevels)));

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

// Street ironwork, one texture for the map: a storm drain's grate on the left half, a manhole lid on the
// right. Each is set in what holds it (the grate in its cast frame, the lid in its ring and a collar of
// newer asphalt), and the picture is clear round about, so the road shows up to the collar's ragged edge.
// The lid is LID_SHARE of the way from its middle to the edge of the half.
export const LID_SHARE = 0.74;
export const utilityCoverTexture = () =>
  once("utility", () => {
    const c = canvas(512),
      ctx = c.getContext("2d");
    c.height = 256;
    ctx.clearRect(0, 0, 512, 256);
    // grate: its frame, the dark drop, and bars across the way the wheels run
    ctx.fillStyle = "#4b4c4b";
    ctx.beginPath();
    ctx.roundRect?.(4, 8, 248, 240, 6);
    ctx.fill();
    ctx.fillStyle = "#66686a";
    ctx.fillRect(12, 17, 232, 222);
    ctx.fillStyle = "#0b0c0d";
    ctx.fillRect(24, 30, 208, 196);
    for (let x = 24; x < 232; x += 19) {
      const worn = 92 + 26 * hash(x, 1, 71);
      ctx.fillStyle = `rgb(${worn}, ${worn + 1}, ${worn + 1})`;
      ctx.fillRect(x, 30, 9, 196);
      ctx.fillStyle = "rgba(255, 255, 255, 0.13)";
      ctx.fillRect(x, 30, 2, 196);
    }
    ctx.fillStyle = "#5a5c5e";
    ctx.fillRect(24, 120, 208, 12);
    // (leaves and silt caught along the low side)
    for (let k = 0; k < 46; k++) {
      ctx.fillStyle = ["#6a5a3a", "#54452c", "#7a6a48"][k % 3];
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.arc(18 + 220 * hash(k, 1, 72), 246 - 46 * hash(k, 2, 72) ** 2, 2.2 + 2 * hash(k, 3, 72), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // lid: the collar of asphalt laid round it, the ring it sits in, and the lid's own cast pattern
    const cx = 384,
      cy = 128,
      R = 126,
      lid = R * LID_SHARE;
    ctx.fillStyle = "#3f3f3e";
    ctx.beginPath();
    for (let k = 0; k <= 72; k++) {
      const a = (k / 72) * Math.PI * 2,
        q = R * (0.93 + 0.055 * hash(k % 72, 1, 73));
      ctx.lineTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q);
    }
    ctx.closePath();
    ctx.fill();
    const circle = (radius, width, style) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
    };
    ctx.fillStyle = "#5d5f60";
    ctx.beginPath();
    ctx.arc(cx, cy, lid + 5, 0, Math.PI * 2);
    ctx.fill();
    circle(lid - 1, 3.5, "#1b1c1c");
    ctx.fillStyle = "#454748";
    ctx.beginPath();
    ctx.arc(cx, cy, lid - 3, 0, Math.PI * 2);
    ctx.fill();
    // (raised studs, polished by the traffic, between the rings)
    for (let y = -9; y <= 9; y++)
      for (let x = -9; x <= 9; x++) {
        const px = cx + x * 10.4 + (y % 2 ? 5.2 : 0),
          py = cy + y * 9;
        const d = Math.hypot(px - cx, py - cy);
        if (d > lid - 20 || d < 17) continue;
        const v = 104 + 34 * hash(x + 20, y + 20, 74);
        ctx.fillStyle = `rgb(${v}, ${v + 1}, ${v + 2})`;
        ctx.fillRect(px - 3.2, py - 2.4, 6.4, 4.8);
      }
    circle(lid - 14, 3, "#6d6f71");
    circle(lid - 9, 2, "#2b2d2e");
    circle(13, 3, "#6d6f71");
    ctx.fillStyle = "#141515";
    for (const side of [-1, 1]) ctx.fillRect(cx + side * (lid - 24) - 5, cy - 3, 10, 6); // the pick holes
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

// The destination's pin, in the colours of the route that leads to it (overlays.js): a slim drop with a
// light eye and a dark rim that holds it apart from the sky.
export const destinationPinTexture = () =>
  once("destinationPin", () => {
    const c = canvas(128),
      ctx = c.getContext("2d");
    const drop = () => {
      ctx.beginPath();
      ctx.arc(64, 44, 34, (5 * Math.PI) / 6, Math.PI / 6);
      // (the sides hollow slightly on their way to the point)
      for (let k = 1; k <= 8; k++) ctx.lineTo(64 + 29.4 * (1 - k / 8) ** 1.12, 61 + (63 * k) / 8);
      for (let k = 7; k >= 0; k--) ctx.lineTo(64 - 29.4 * (1 - k / 8) ** 1.12, 61 + (63 * k) / 8);
      ctx.closePath();
    };
    drop();
    ctx.lineWidth = 7;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(8, 24, 38, 0.9)";
    ctx.stroke();
    const fill = ctx.createLinearGradient(0, 8, 0, 124);
    fill.addColorStop(0, "#74d0ff");
    fill.addColorStop(1, "#2ea6e6");
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(64, 44, 13, 0, Math.PI * 2);
    ctx.fillStyle = "#f2faff";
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
    const w = 512,
      h = 128;
    const c = canvas(w);
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#c2951f";
    ctx.fillRect(0, 0, w, h);
    // (a plate is cast in four sections)
    ctx.fillStyle = "rgba(60, 44, 10, 0.55)";
    for (let x = 0; x < w; x += 128) ctx.fillRect(x, 0, 2, h);
    ctx.fillRect(0, 0, w, 2);
    ctx.fillRect(0, h - 2, w, 2);
    for (let y = 11; y < h; y += 21)
      for (let x = 11; x < w; x += 21.33) {
        // a truncated dome: its shadow, its lit flank and its flat, worn top
        const dome = (dx, dy, r, style) => {
          ctx.fillStyle = style;
          ctx.beginPath();
          ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
          ctx.fill();
        };
        dome(1.6, 2.2, 7, "rgba(70, 50, 10, 0.6)");
        dome(0, 0, 6.2, "#dcae32");
        dome(0.3, 0.4, 3.6, hash(x | 0, y, 77) < 0.25 ? "#b08a2c" : "#c99d2a");
      }
    // grit in the hollows
    for (let k = 0; k < 240; k++) {
      ctx.fillStyle = "rgba(52, 44, 30, 0.22)";
      ctx.fillRect(hash(k, 1, 78) * w, hash(k, 2, 78) * h, 1 + 5 * hash(k, 3, 78), 1 + 2 * hash(k, 4, 78));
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
