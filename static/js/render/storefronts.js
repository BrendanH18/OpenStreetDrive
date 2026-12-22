// A shop spans whole three-metre window bays. The wall still supplies the
// glass, including its interior and reflections. Signs share the lit trim draw.
import * as THREE from "three";
import { hash01 } from "./geo.js";
import { frameOn } from "./house-fronts.js";
import { walkToSidewalk } from "./street-fronts.js";

const SHOPS = [
  ["BOOKS", "#973f31"],
  ["TEA", "#265d4c"],
  ["FLOWERS", "#8b4763"],
  ["CAFÉ", "#266878"],
  ["VINYL", "#373853"],
  ["BAKERY", "#a2592b"],
  ["CYCLES", "#294569"],
  ["MARKET", "#52714a"],
];
const STEEL = new THREE.Color(0x363636);
const CREAM = new THREE.Color(0xffefd3);
const PAVING = new THREE.Color(0xd2c6b4);
const TILE = new THREE.Color(0x967360);
const DISPLAY = new THREE.Color(0xd1d5dc);
const PAPER = "#fff3d4";

// Shop names over the other shops, all invented, in English and in French (house-looks.js `signs`), each with
// the emblem of SHOPS that suits it (-1 for none).
export const NAMES = {
  en: [
    ["Larkspur Books", 0],
    ["Paper Crane", 0],
    ["Quill & Inkwell", 0],
    ["Kettle & Loom", 1],
    ["Moon Tea House", 1],
    ["Green Door Florist", 2],
    ["Fern & Thistle", 2],
    ["Little Otter Café", 3],
    ["Northlight Café", 3],
    ["Tin Cup Coffee", 3],
    ["Nimbus Records", 4],
    ["Velvet Crumb", 5],
    ["Millwheel Bakery", 5],
    ["Copper Whisk", 5],
    ["Tandem Cycles", 6],
    ["Pear Tree Grocer", 7],
    ["Sunday Pantry", 7],
    ["Riverbend Foods", 7],
    ["Wren & Daughter Tailors", -1],
    ["Silver Birch Barbers", -1],
    ["Bright Leaf Pharmacy", -1],
    ["Fox Den Vintage", -1],
    ["Golden Hour Photo", -1],
    ["Clearwater Optical", -1],
  ],
  fr: [
    ["Librairie L’Encrier", 0],
    ["La Plume bleue", 0],
    ["Papier & Merle", 0],
    ["La Théière d’étain", 1],
    ["Thé des bois", 1],
    ["Fleuriste Colibri", 2],
    ["Au Jardin vert", 2],
    ["Café du Merle", 3],
    ["Café Boréal", 3],
    ["La Tasse ronde", 3],
    ["Disques Nimbus", 4],
    ["Boulangerie Soleil", 5],
    ["Au Vieux Pétrin", 5],
    ["Pâtisserie Lune", 5],
    ["Vélos Tandem", 6],
    ["Épicerie du Poirier", 7],
    ["Dépanneur Érable", 7],
    ["Marché Belle-Rive", 7],
    ["Tailleur Roitelet", -1],
    ["Barbier Bouleau", -1],
    ["Pharmacie Verdure", -1],
    ["Friperie Renard", -1],
    ["Photo Crépuscule", -1],
    ["Lunetterie Claire", -1],
  ],
};
// Each sign's board and its lettering, painted or in relief.
const BOARDS = [
  ["#22384a", "#f3e6c8"],
  ["#6e2a2a", "#f6e2bd"],
  ["#23483a", "#f2dfae"],
  ["#e9dfc7", "#3a2c22"],
  ["#2b2b2d", "#f4efe2"],
  ["#8a5a2c", "#fff0d0"],
  ["#3d4a66", "#f1ead8"],
  ["#efe9dc", "#7a2b26"],
  ["#5c3350", "#f3dfe4"],
  ["#2f5a5a", "#f6eccf"],
  ["#c79a3a", "#2c241a"],
  ["#40312a", "#e7c98d"],
];
const FACES = [
  (px) => `bold ${px}px sans-serif`,
  (px) => `italic bold ${px}px serif`,
  (px) => `bold ${px}px serif`,
  (px) => `${px}px sans-serif`,
];
const ACCENTS = ["#edac48", "#dc6e51", "#87bb86", "#82b6d7"];

export function shopSign(key, n) {
  const step = hash01(key, 220) < 0.5 ? 3 : 5;
  return (Math.floor(hash01(key, 210) * SHOPS.length) + n * step) % SHOPS.length;
}

// Little pictograms repeat on the projecting sign and the display shelf, and `k` times as large on an emblem.
function goods(ctx, label, x, y, n, k = 1) {
  const ink = ACCENTS[n % ACCENTS.length];
  const disc = (dx, dy, r, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x + dx * k, y + dy * k, r * k, 0, Math.PI * 2);
    ctx.fill();
  };
  const bar = (dx, dy, w, h, fill) => {
    ctx.fillStyle = fill;
    ctx.fillRect(x + dx * k, y + dy * k, w * k, h * k);
  };
  if (label === "BOOKS") {
    for (let j = 0; j < 4; j++) {
      const height = 19 + (((n + j) * 7) % 14);
      bar(j * 9 - 17, 15 - height, 8, height, ACCENTS[(j + n) % 4]);
      bar(j * 9 - 16, 18 - height, 6, 2, PAPER);
    }
  } else if (label === "CAFÉ" || label === "TEA") {
    disc(12, 1, 8, PAPER);
    disc(12, 1, 5, "#313032");
    bar(-13, -7, 24, 18, PAPER);
    bar(-16, 13, 30, 3, ink);
    for (const dx of [-8, -2, 4]) bar(dx, -17, 3, 7, PAPER);
  } else if (label === "VINYL") {
    disc(0, 0, 18, ink);
    disc(0, 0, 15, "#11151c");
    disc(0, 0, 7, ink);
    disc(0, 0, 2, PAPER);
  } else if (label === "CYCLES") {
    for (const dx of [-12, 12]) {
      disc(dx, 6, 10, PAPER);
      disc(dx, 6, 7, "#253341");
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3 * k;
    ctx.beginPath();
    ctx.moveTo(x - 12 * k, y + 6 * k);
    for (const [a, b] of [
      [-6, -6],
      [8, -6],
      [12, 6],
      [6, -12],
      [11, -12],
    ])
      ctx.lineTo(x + a * k, y + b * k);
    ctx.stroke();
  } else if (label === "FLOWERS") {
    for (const dx of [-10, 0, 10]) {
      const h = dx ? 7 : 13;
      bar(dx - 1, -h, 2, 5 + h, "#9cc394");
      disc(dx, -h, 6, dx ? "#f98481" : "#ffd36d");
    }
    bar(-13, 4, 26, 12, ink);
  } else {
    for (let j = 0; j < 3; j++) {
      const dx = 12 * (j - 1),
        dy = j === 1 ? -4 : 5;
      disc(dx, dy, 8, label === "BAKERY" ? "#d69049" : ACCENTS[(j + n) % 3]);
      bar(dx - 5, dy - 4, 5, 2, PAPER);
    }
    bar(-20, 12, 40, 5, "#bc895b");
  }
}

// Two columns of four shops at the top left. Each cell holds a name, a square sign and a
// display, with gutters for mipmaps. Their emblems, large, at the top right, and the names of the other
// shops across the lower half. UV (0,0) is white for porch lights.
const ATLAS_PX = 1024;
const NAME_CELL = [341, 61];
const BLADE_CELL = 124;
const atlases = new Map();
export function shopTexture(lang = "en") {
  if (atlases.has(lang)) return atlases.get(lang);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ATLAS_PX;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, ATLAS_PX, ATLAS_PX);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  SHOPS.forEach(([label, tint], i) => {
    const x = (i % 2) * 256,
      y = Math.floor(i / 2) * 128;
    ctx.fillStyle = tint;
    ctx.fillRect(x + 2, y + 2, 252, 124);
    ctx.fillStyle = PAPER;
    ctx.font = `bold 36px ${i % 2 ? "serif" : "sans-serif"}`;
    ctx.fillText(label, x + 96, y + 34, 164);
    ctx.fillRect(x + 196, y + 6, 52, 52);
    ctx.fillStyle = "#252931";
    ctx.fillRect(x + 199, y + 9, 46, 46);
    ctx.fillRect(x + 3, y + 65, 250, 60);
    goods(ctx, label, x + 222, y + 32, 0);
    for (let j = 0; j < 5; j++) goods(ctx, label, x + 32 + j * 48, y + 94, j);
    ctx.fillStyle = "#c79669";
    ctx.fillRect(x + 4, y + 111, 248, 7);
    // its emblem on a board of its own
    const bx = 512 + (i % 4) * 128 + 2,
      by = Math.floor(i / 4) * 128 + 2;
    ctx.fillStyle = tint;
    ctx.fillRect(bx, by, BLADE_CELL, BLADE_CELL);
    ctx.fillStyle = "#252931";
    ctx.fillRect(bx + 8, by + 8, BLADE_CELL - 16, BLADE_CELL - 16);
    goods(ctx, label, bx + BLADE_CELL / 2, by + BLADE_CELL / 2, i, 2.1);
  });
  NAMES[lang].forEach(([name], i) => {
    const [w, h] = NAME_CELL;
    const x = (i % 3) * w + 2,
      y = 512 + Math.floor(i / 3) * h + 2;
    const [board, ink] = BOARDS[(i * 5) % BOARDS.length];
    ctx.fillStyle = board;
    ctx.fillRect(x, y, w - 4, h - 4);
    // (a line painted round the lettering on some)
    ctx.fillStyle = ink;
    if (i % 3 !== 1) {
      ctx.fillRect(x + 5, y + 5, w - 14, h - 14);
      ctx.fillStyle = board;
      ctx.fillRect(x + 7, y + 7, w - 18, h - 18);
      ctx.fillStyle = ink;
    }
    ctx.font = FACES[i % FACES.length](i % 4 === 3 ? 34 : 36);
    ctx.fillText(i % 4 === 2 ? name.toUpperCase() : name, x + w / 2 - 2, y + h / 2 - 1, w - 40);
  });
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  atlases.set(lang, atlas);
  return atlas;
}
const uvBox = (x0, y0, x1, y1) =>
  [
    [x0, y1],
    [x1, y1],
    [x1, y0],
    [x0, y0],
  ].map(([x, y]) => [x / ATLAS_PX, 1 - y / ATLAS_PX]);
const nameUV = (n) => {
  const [w, h] = NAME_CELL;
  const x = (n % 3) * w + 2,
    y = 512 + Math.floor(n / 3) * h + 2;
  return uvBox(x, y, x + w - 4, y + h - 4);
};
const bladeUV = (i) => {
  const x = 512 + (i % 4) * 128 + 2,
    y = Math.floor(i / 4) * 128 + 2;
  return uvBox(x, y, x + BLADE_CELL, y + BLADE_CELL);
};

function printUV(i, part = "label") {
  const x = (i % 2) * 256;
  const y = Math.floor(i / 2) * 128 + (part === "shelf" || part === "item" ? 68 : 6);
  return uvBox(x + (part === "blade" ? 196 : 8), y, x + (part === "label" ? 184 : part === "item" ? 56 : 248), y + 52);
}

// The front of a shop on a block's ground storey, about the middle of its bays (`a`: shopAwnings): a painted
// fascia with its name and a cornice over it, lamps on some, and an emblem hung out over the door; and close to
// the car (`near`) the pilasters, the panel under the glass, the window bars and the glazed door.
const DARK = new THREE.Color(0x26282b),
  BRASS = new THREE.Color(0xc79a52),
  LAMP = new THREE.Color(0xffe3b0);
export function shopFront({ detail, glow }, near, a, key, n, { lang = "en", floor = 3.6 } = {}) {
  const F = frameOn(a.x, a.y, a.nx, a.ny);
  const id = `${key}:shop:${n}`;
  const [, emblem] = NAMES[lang][nameOf(key, n)];
  const name = nameOf(key, n);
  const [board, ink] = BOARDS[(name * 5) % BOARDS.length];
  const paint = new THREE.Color(board),
    pale = new THREE.Color(ink);
  const W = a.half + 0.14;
  const top = Math.min(3.58, floor - 0.02),
    foot = 3.1;
  F.fixed(detail, 0, 0.04, W, 0.04, foot, top, paint, { bottom: true, top: false });
  F.fixed(detail, 0, 0.08, W + 0.04, 0.08, top, top + 0.06, paint, { bottom: true });
  // (as bright as its shop keeps it)
  const lit = CREAM.clone().multiplyScalar(0.62 + 0.38 * hash01(id, 2));
  const high = top - foot - 0.06,
    wide = Math.min(W - 0.08, (high * NAME_CELL[0]) / NAME_CELL[1] / 2);
  glow.quad(
    F.P(-wide, 0.085, foot + 0.03),
    F.P(wide, 0.085, foot + 0.03),
    F.P(wide, 0.085, top - 0.03),
    F.P(-wide, 0.085, top - 0.03),
    nameUV(name),
    lit,
    F.n,
  );
  const bays = Math.max(1, Math.round((2 * a.half + 0.3) / 3));
  const doorBay = Math.floor(hash01(id, 3) * bays);
  const doorAt = (doorBay - (bays - 1) / 2) * 3 + (hash01(id, 4) < 0.5 ? -0.75 : 0.75);
  if (emblem >= 0 && hash01(id, 5) < 0.6) {
    // (over the walk, higher than anyone on it)
    const s = -W + 0.12;
    F.box(detail, s, 0.42, 0.015, 0.42, 3.02, 3.05, DARK, { bottom: true });
    for (const side of [-1, 1])
      glow.quad(
        F.P(s + side * 0.025, 0.45 - side * 0.27, 2.44),
        F.P(s + side * 0.025, 0.45 + side * 0.27, 2.44),
        F.P(s + side * 0.025, 0.45 + side * 0.27, 2.98),
        F.P(s + side * 0.025, 0.45 - side * 0.27, 2.98),
        bladeUV(emblem),
        lit,
        [F.t[0] * side, F.t[1] * side, 0],
      );
  }
  near.push((b) => {
    // pilasters at both ends, with a foot and a cap
    for (const side of [-1, 1]) {
      F.fixed(b, side * (W - 0.02), 0.045, 0.12, 0.045, 0.2, foot, paint, { top: false });
      F.fixed(b, side * (W - 0.02), 0.06, 0.15, 0.06, 0, 0.24, paint);
      F.fixed(b, side * (W - 0.02), 0.065, 0.15, 0.065, foot - 0.14, foot, pale, { bottom: true, top: false });
    }
    for (let k = 0; k < bays; k++) {
      const c = (k - (bays - 1) / 2) * 3;
      if (k !== doorBay) {
        F.fixed(b, c, 0.025, 1.3, 0.025, 0, 0.3, paint);
        for (const s of [-0.43, 0.43]) F.fixed(b, c + s, 0.015, 0.02, 0.015, 0.3, 2.62, DARK, { top: false });
      } else {
        const other = doorAt > c ? c - 0.55 : c + 0.55;
        F.fixed(b, other, 0.025, 0.75, 0.025, 0, 0.3, paint);
        F.fixed(b, 2 * c - doorAt + (doorAt > c ? -0.05 : 0.05), 0.015, 0.02, 0.015, 0.3, 2.62, DARK, { top: false });
      }
      // the transom across the head of the glass
      F.fixed(b, c, 0.018, 1.3, 0.018, 2.14, 2.19, DARK, { bottom: true });
    }
    // the door: its frame, a kick panel and a pull
    for (const s of [-0.52, 0.52]) F.fixed(b, doorAt + s, 0.03, 0.045, 0.03, 0, 2.62, paint, { top: false });
    F.fixed(b, doorAt, 0.03, 0.5, 0.03, 2.08, 2.18, paint, { bottom: true });
    F.fixed(b, doorAt, 0.02, 0.48, 0.02, 0, 0.32, paint);
    F.fixed(b, doorAt, 0.03, 0.62, 0.05, 0, 0.03, DARK);
    F.fixed(b, doorAt + 0.36, 0.06, 0.018, 0.018, 0.9, 1.35, BRASS);
    // swan-neck lamps over the name on some
    if (hash01(id, 6) < 0.45)
      for (let s = -W + 0.5; s <= W - 0.45; s += 1.15) {
        F.fixed(b, s, 0.16, 0.012, 0.16, top + 0.12, top + 0.145, DARK, { bottom: true });
        F.fixed(b, s, 0.3, 0.075, 0.075, top + 0.02, top + 0.12, DARK);
        F.fixed(b, s, 0.3, 0.05, 0.05, top, top + 0.02, LAMP, { bottom: true });
      }
  });
  return doorAt;
}
const nameOf = (key, n) => (Math.floor(hash01(key, 210) * 24) + n * (hash01(key, 220) < 0.5 ? 7 : 11)) % 24;

// The entrance of a block of flats or offices: a surround standing out of the wall, two glazed leaves between
// sidelights with the lit lobby behind them, a canopy with lamps under it and a planter at each side.
const LOBBY_BACK = [new THREE.Color(0xf2d9ab), new THREE.Color(0x8d6a45)];
const LEAF = new THREE.Color(0x5d7d4a),
  POT = new THREE.Color(0x6d6a64);
// `clear(x, y)`: whether a planter may stand at a point.
export function lobbyFront({ detail, glow }, near, { x, y, nx, ny }, key, clear = () => true) {
  const F = frameOn(x, y, nx, ny);
  const stone = new THREE.Color([0xb9b1a2, 0x4a4d50, 0x8f8a80, 0x6d4a3c][Math.floor(hash01(key, 131) * 4)]);
  const half = 1.42;
  for (const s of [-1, 1]) F.fixed(detail, s * (half + 0.14), 0.14, 0.16, 0.14, 0, 2.86, stone, { top: false });
  F.fixed(detail, 0, 0.14, half + 0.3, 0.14, 2.62, 2.86, stone, { bottom: true });
  // the lobby through the glass: bright at the ceiling, darker down to the floor, with its desk
  const [hi, lo] = LOBBY_BACK;
  const rows = [
    [0.04, 0.9, lo.clone().multiplyScalar(0.42)],
    [0.9, 1.7, lo.clone().multiplyScalar(0.8)],
    [1.7, 2.35, lo.clone().lerp(hi, 0.55)],
    [2.35, 2.62, hi],
  ];
  for (const [z0, z1, colour] of rows)
    glow.quad(F.P(-half, 0.02, z0), F.P(half, 0.02, z0), F.P(half, 0.02, z1), F.P(-half, 0.02, z1), null, colour, F.n);
  F.fixed(detail, 0, 0.7, half + 0.45, 0.7, 2.86, 2.98, DARK, { bottom: true });
  for (const s of [-0.75, 0.75])
    glow.quad(
      F.P(s - 0.12, 0.75, 2.855),
      F.P(s + 0.12, 0.75, 2.855),
      F.P(s + 0.12, 0.99, 2.855),
      F.P(s - 0.12, 0.99, 2.855),
      null,
      LAMP,
      [0, 0, -1],
    );
  for (const s of [-half, -0.72, 0, 0.72, half])
    F.fixed(detail, s, 0.05, 0.035, 0.03, 0.02, 2.62, DARK, { top: false });
  F.fixed(detail, 0, 0.05, half, 0.03, 2.1, 2.17, DARK, { bottom: true });
  const planters = [-1, 1].filter((s) => [-0.22, 0.22].every((off) => clear(...F.at(s * (half + 0.62) + off, 0.54))));
  near.push((b) => {
    F.box(b, 0, 0.05, half, 0.035, 0.02, 0.16, DARK);
    for (const s of [-0.09, 0.09]) F.box(b, s, 0.11, 0.014, 0.014, 0.85, 1.4, BRASS);
    // the desk and a picture on the lobby's wall
    F.box(b, 1.02, 0.028, 0.24, 0.004, 0.16, 1.02, DARK, { top: false });
    for (const s of planters) {
      F.box(b, s * (half + 0.62), 0.32, 0.22, 0.22, 0, 0.5, POT);
      F.box(b, s * (half + 0.62), 0.32, 0.17, 0.17, 0.5, 0.95 + 0.25 * hash01(key, 132), LEAF);
    }
  });
}

// Make the glass door, transom and kick plate part of the existing wall.
// The shop name faces across the street and its emblem reads in both directions.
export function dressShop(chunk, paths, a, map, sites, awning) {
  const { x, y, ux, uy, nx, ny, half, sign, canopy } = a;
  const { detail, glow } = chunk;
  const P = (s, d, z) => [x + ux * s + nx * d, y + uy * s + ny * d, z];
  const tint = new THREE.Color(SHOPS[sign][1]);
  const panel = (c, w, d, z, h, colour) =>
    detail.quad(P(c - w, d, z), P(c + w, d, z), P(c + w, d, z + h), P(c - w, d, z + h), null, colour);
  const door = -half + 1.35;
  panel(0, half, 0.025, 0.01, 0.28, tint);
  panel(door, 0.66, 0.04, 0.01, 2.29, tint);
  panel(door, 0.54, 0.055, 0.31, 1.86, STEEL);
  panel(door, 0.53, 0.06, 1.89, 0.04, CREAM);
  panel(door + 0.41, 0.035, 0.075, 0.86, 0.52, CREAM);
  const shelf = (s, w, print) =>
    glow.quad(
      P(s - w, 0.04, 0.39),
      P(s + w, 0.04, 0.39),
      P(s + w, 0.04, 1.1),
      P(s - w, 0.04, 1.1),
      printUV(sign, print),
      DISPLAY,
    );
  // In a single bay there's room for one item on each side of the door.
  if (door === 0) for (const side of [-1, 1]) shelf(side * 0.94, 0.25, "item");
  else for (let s = door + 3; s < half; s += 3) shelf(s, 1.18, "shelf");
  const path = walkToSidewalk(map, x, y, nx, ny, half, sites);
  if (path) {
    const angle = Math.atan2(ny, nx);
    const { length } = path;
    for (const side of [-1, 1]) {
      const [px, py] = P(side * (half - 0.1), length / 2, 0);
      paths.rect(px, py, angle, length, 0.2, 0, TILE, 1.5);
    }
    paths.rect(x + (nx * length) / 2, y + (ny * length) / 2, angle, length, half * 2 - 0.4, 0, PAVING, 1.5);
  }
  const flat = canopy === 0;
  if (flat) detail.box(x + nx * 0.63, y + ny * 0.63, ux, uy, half, 0.63, 2.37, 2.81, tint, { bottom: true });
  else awning(detail, a, tint, canopy === 1);
  const w = Math.min(half - 0.06, 1.34);
  const d = flat ? 1.28 : 1.12,
    z = flat ? 2.39 : 2.19;
  glow.quad(P(-w, d, z), P(w, d, z), P(w, d, z + 0.4), P(-w, d, z + 0.4), printUV(sign), CREAM);
  // Keep the end sign above the door, even under a low balcony.
  const end = -half;
  const [px, py] = P(end, 0.94, 0);
  detail.box(px, py, nx, ny, 0.94, 0.045, 2.76, 2.82, STEEL, { bottom: true });
  for (const side of [-1, 1]) {
    const s = end + side * 0.04;
    const left = 1.56 + side * 0.31,
      right = 1.56 - side * 0.31;
    glow.quad(P(s, left, 2.14), P(s, right, 2.14), P(s, right, 2.76), P(s, left, 2.76), printUV(sign, "blade"), CREAM);
  }
}

const STALLS = [
  [5, 7, 2],
  [7, 0, 3],
  [2, 1, 7],
  [3, 7, 5],
  [5, 2, 7],
];
const WOOD = new THREE.Color(0xba7b4a);
const FRUIT = [0xffb52c, 0xde4231, 0x95c54a].map((c) => new THREE.Color(c));

// Five pieces of fruit in each tray. Copy just the exposed facets into
// the building batch, with the last piece stacked on the four below.
function produce(detail, P, ux, uy, key) {
  const fruit = new THREE.IcosahedronGeometry(0.21, 0).attributes.position;
  for (let j = 0; j < 4; j++) {
    const s = (j - 1.5) * 0.92;
    const [trayX, trayY] = P(s, 1.55, 0);
    detail.box(trayX, trayY, -uy, ux, 0.44, 0.44, 0.95, 1.14, WOOD);
    const tint = FRUIT[(Math.floor(hash01(key, 7) * 3) + j) % 3];
    for (const [a, d] of [
      [-0.2, -0.2],
      [0.2, -0.2],
      [-0.2, 0.2],
      [0.2, 0.2],
      [0, 0],
    ]) {
      const [x, y, z] = P(s + a, 1.55 + d, a === 0 ? 1.4 : 1.14);
      const point = (k) => [x + fruit.getX(k), y + fruit.getY(k), z + fruit.getZ(k)];
      for (let k = 0; k < fruit.count; k += 3) {
        if (a && Math.max(fruit.getZ(k), fruit.getZ(k + 1), fruit.getZ(k + 2)) <= 0) continue;
        detail.tri(point(k), point(k + 1), point(k + 2), null, tint);
      }
    }
  }
}

// An open-air market occupies a single paved court, with a wide clear aisle
// at the sidewalk. Each tent has four posts, a pitched roof and a counter.
export function drawMarket({ detail, glow }, paths, { i, r, setback }) {
  const { cx, cy, ux, uy, hl, hw } = r;
  const xy = (s, d) => [cx - uy * s + ux * d, cy + ux * s + uy * d];
  const angle = Math.atan2(uy, ux);
  const length = 2 * hl + setback + 0.12;
  const [x, y] = xy(0, (setback + 0.12) / 2);
  paths.rect(x, y, angle, length, hw * 2, 0, PAVING, 1.5);
  const stalls = STALLS[Math.floor(hash01(i, 8) * STALLS.length)];
  for (let k = 0; k < 3; k++) {
    const s = (k - 1) * 5.25;
    const P = (a, d, z) => [...xy(s + a, d), z];
    const sign = stalls[k];
    const fabric = new THREE.Color(SHOPS[sign][1]);
    const peak = P(0, 0, 3.6 + 0.45 * hash01(i, k));
    const corners = [
      [-2.35, 2.2],
      [2.35, 2.2],
      [2.35, -2.2],
      [-2.35, -2.2],
    ];
    for (const [n, [a, d]] of corners.entries()) {
      const [b, f] = corners[(n + 1) % 4];
      const [x, y] = xy(s + a, d);
      detail.box(x, y, ux, uy, 0.045, 0.045, 0, 2.6, STEEL);
      const u = P(a, d, 2.6),
        v = P(b, f, 2.6);
      const strips = sign === 7 ? 1 : 5;
      const edge = (t) => P(a + (b - a) * t, d + (f - d) * t, 2.6);
      for (let j = 0; j < strips; j++)
        detail.tri(edge(j / strips), edge((j + 1) / strips), peak, null, j % 2 ? CREAM : fabric, [0, 0, 1]);
      detail.tri(u, v, peak, null, CREAM, [0, 0, -1]);
      detail.quad(P(a, d, 2.19), P(b, f, 2.19), v, u, null, fabric);
    }
    glow.quad(P(-1.1, 2.22, 2.2), P(1.1, 2.22, 2.2), P(1.1, 2.22, 2.59), P(-1.1, 2.22, 2.59), printUV(sign), CREAM);
    for (const side of [-1, 1]) {
      const signAt = (d, z) => P(side * 2.36, -d * side, z);
      glow.quad(signAt(-1.1, 2.2), signAt(1.1, 2.2), signAt(1.1, 2.59), signAt(-1.1, 2.59), printUV(sign), CREAM);
    }
    const [tx, ty] = xy(s, 1.48);
    detail.box(tx, ty, -uy, ux, 1.86, 0.55, 0.03, 0.86, fabric);
    detail.box(tx, ty, -uy, ux, 1.92, 0.6, 0.86, 0.95, CREAM);
    if (sign === 7) produce(detail, P, ux, uy, i);
    else {
      detail.box(tx, ty, -uy, ux, 1.78, 0.32, 0.95, 1.57, WOOD);
      glow.quad(
        P(-1.75, 1.81, 0.98),
        P(1.75, 1.81, 0.98),
        P(1.75, 1.81, 1.55),
        P(-1.75, 1.81, 1.55),
        printUV(sign, "shelf"),
        DISPLAY,
      );
    }
  }
}
