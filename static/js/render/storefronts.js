// A shop spans whole three-metre window bays. The wall still supplies the
// glass, including its interior and reflections. Signs share the lit trim draw.
import * as THREE from "three";
import { hash01 } from "./geo.js";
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
const ACCENTS = ["#edac48", "#dc6e51", "#87bb86", "#82b6d7"];

export function shopSign(key, n) {
  const step = hash01(key, 220) < 0.5 ? 3 : 5;
  return (Math.floor(hash01(key, 210) * SHOPS.length) + n * step) % SHOPS.length;
}

// Little pictograms repeat on the projecting sign and the display shelf.
function goods(ctx, label, x, y, n) {
  const ink = ACCENTS[n % ACCENTS.length];
  const disc = (dx, dy, r, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const bar = (dx, dy, w, h, fill) => {
    ctx.fillStyle = fill;
    ctx.fillRect(x + dx, y + dy, w, h);
  };
  if (label === "BOOKS") {
    for (let k = 0; k < 4; k++) {
      const height = 19 + (((n + k) * 7) % 14);
      bar(k * 9 - 17, 15 - height, 8, height, ACCENTS[(k + n) % 4]);
      bar(k * 9 - 16, 18 - height, 6, 2, PAPER);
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
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - 12, y + 6);
    for (const [a, b] of [
      [-6, -6],
      [8, -6],
      [12, 6],
      [6, -12],
      [11, -12],
    ])
      ctx.lineTo(x + a, y + b);
    ctx.stroke();
  } else if (label === "FLOWERS") {
    for (const dx of [-10, 0, 10]) {
      const h = dx ? 7 : 13;
      bar(dx - 1, -h, 2, 5 + h, "#9cc394");
      disc(dx, -h, 6, dx ? "#f98481" : "#ffd36d");
    }
    bar(-13, 4, 26, 12, ink);
  } else {
    for (let k = 0; k < 3; k++) {
      const dx = 12 * (k - 1),
        dy = k === 1 ? -4 : 5;
      disc(dx, dy, 8, label === "BAKERY" ? "#d69049" : ACCENTS[(k + n) % 3]);
      bar(dx - 5, dy - 4, 5, 2, PAPER);
    }
    bar(-20, 12, 40, 5, "#bc895b");
  }
}

// Two columns of four shops. Each cell holds a name, a square sign and a
// display, with gutters for mipmaps. UV (0,0) is white for porch lights.
let atlas;
export function shopTexture() {
  if (atlas) return atlas;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 512, 512);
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
  });
  atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}

function printUV(i, part = "label") {
  const x = (i % 2) * 256;
  const left = (x + (part === "blade" ? 196 : 8)) / 512,
    right = (x + (part === "label" ? 184 : part === "item" ? 56 : 248)) / 512;
  const top = 1 - (Math.floor(i / 2) * 128 + (part === "shelf" || part === "item" ? 68 : 6)) / 512,
    bottom = top - 52 / 512;
  return [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top],
  ];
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
