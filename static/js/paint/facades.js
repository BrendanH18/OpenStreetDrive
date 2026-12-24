// The walls' windows by arithmetic: where each style's tile has them, and the tile's mask and relief, which the page's
// worker works out ahead (pictures.js PAINTERS). render/textures.js paints the same tile's colours on a canvas.
import { hash, normalMapData } from "./noise.js";

// The facade styles of each kind of building, in the order of their columns in its atlases (render/textures.js).
export const FACADE_STYLES = Object.freeze({
  house: Object.freeze(["siding", "shakes", "stucco", "brick", "stone"]),
  block: Object.freeze(["render", "brick", "curtain"]),
});

// One facade tile is 12 m x 12 m, 4 bays x 4 floors of 3 m, in FACADE_PX pixels a side.
export const FACADE_TILE = 12;
export const FACADE_PX = 512;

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

export const isMasonry = (style) => style === "brick" || style === "stone";

// The painted frame round each window's glass (its casing), and on a wood house (siding and shakes)
// the head board over the casing: the trim the facade shader recolours per house and, near the
// camera, stands proud of the wall (render/buildings.js wallMaterial).
export const casingWidth = (style) => (style === "curtain" ? 0.05 : 0.09);
const HEAD_BOARD = 0.06;
export const headBoard = (style) => (style === "siding" || style === "shakes" ? HEAD_BOARD : 0);

const hasSill = (style) => style !== "render" && style !== "curtain";

// Rasterise a rectangle given in meters (y up from the tile's foot) into a canvas-row field.
function fillRect(field, x, y, w, h, value) {
  const size = FACADE_PX,
    m = size / FACADE_TILE;
  const x0 = Math.max(0, Math.round(x * m)),
    x1 = Math.min(size, Math.round((x + w) * m));
  const y0 = Math.max(0, Math.round(size - (y + h) * m)),
    y1 = Math.min(size, Math.round(size - y * m));
  if (x0 < x1) for (let py = y0; py < y1; py++) field.fill(value, py * size + x0, py * size + x1);
}

// One style's tile beside its colours: { mask, normal }, RGBA bytes in upload order (row 0 at v = 0). The mask is red
// where the building's tint applies (wall), green on glass, blue on shop glass, and its alpha is painted trim (casings,
// sills and head boards, which a house can repaint).
export function facadeFields(kind, style) {
  const size = FACADE_PX,
    m = size / FACADE_TILE;
  const tint = new Float32Array(size * size).fill(1),
    glass = new Float32Array(size * size),
    shop = new Float32Array(size * size),
    trimmed = new Float32Array(size * size),
    relief = new Float32Array(size * size);
  // (floor slabs)
  if (kind === "block" && style !== "curtain")
    for (let f = 1; f <= 4; f++) fillRect(relief, 0, f * 3 - 0.06, FACADE_TILE, 0.06, -0.012);
  // (the mullions at every bay line)
  if (style === "curtain")
    for (let f = 0; f < 4; f++)
      for (let b = 0; b <= 4; b++) {
        fillRect(relief, b * 3 - 0.07, f * 3, 0.14, 3, 0.05);
        fillRect(tint, b * 3 - 0.07, f * 3, 0.14, 3, 0);
      }
  const trim = casingWidth(style) * m,
    pane = 2 / m,
    head = headBoard(style);
  for (const { x, y, w, h, store } of facadeLayout(kind, style)) {
    const casing = [x - trim / m, y - trim / m, w + (2 * trim) / m, h + (2 * trim) / m];
    fillRect(relief, ...casing, 0.02);
    fillRect(trimmed, ...casing, 1);
    if (head && !store) {
      const board = [x - trim / m - 0.03, y + h + trim / m, w + (2 * trim) / m + 0.06, head];
      fillRect(relief, ...board, 0.035);
      fillRect(tint, ...board, 0);
      fillRect(trimmed, ...board, 1);
    }
    const sill = [x - (trim * 1.6) / m, y - (trim * 2.4) / m, w + (trim * 3.2) / m, (trim * 1.4) / m];
    if (hasSill(style) && !store) {
      const lintel = isMasonry(style);
      fillRect(relief, ...sill, 0.04);
      fillRect(trimmed, ...sill, lintel ? 0 : 1);
      if (lintel) {
        const stone = [x - (trim * 2) / m, y + h + trim / m, w + (trim * 4) / m, (trim * 2) / m];
        fillRect(relief, ...stone, 0.025);
        fillRect(tint, ...stone, 0);
      }
    }
    // (the building's tint stays off the casing and the sill, and nowhere else: the wall beside them is
    // the wall's own colour)
    fillRect(tint, ...casing, 0);
    if (hasSill(style) && !store) fillRect(tint, ...sill, 0);
    fillRect(glass, x + pane, y + pane, w - 2 * pane, h - 2 * pane, 1);
    if (store) fillRect(shop, x + pane, y + pane, w - 2 * pane, h - 2 * pane, 1);
    fillRect(trimmed, x, y, w, h, 0);
    // the glass sits back in its opening
    fillRect(relief, x, y, w, h, style === "curtain" ? -0.005 : -0.03);
  }
  const mask = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const src = y * size + x,
        dst = ((size - 1 - y) * size + x) * 4;
      mask[dst] = Math.round(tint[src] * 255);
      mask[dst + 1] = Math.round(glass[src] * 255);
      mask[dst + 2] = Math.round(shop[src] * 255);
      mask[dst + 3] = Math.round(trimmed[src] * 255);
    }
  return { mask, normal: normalMapData(relief, size, size, size / FACADE_TILE) };
}
