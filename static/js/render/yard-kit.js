// The plants, fences, walls and parking hardware that yards.js stands on the plan of yard-plan.js. Every
// piece is a small shape in one picture atlas with one material, so a whole neighbourhood is a single draw.
// Shapes are in metres: x along the street, y up, +z away from the street, at the sizes PIECES gives.
import * as THREE from "three";
import { PIECES } from "./yard-plan.js";
import { LEAF_CUTOFF, cutoutTexture } from "./textures.js";
import { snowable } from "./weather.js";
import { facadeLit } from "./night-lights.js";

const CELL = 128,
  ATLAS = 512;
// [column, row, columns] of each picture, rows counted from the bottom.
const PICTURES = {
  plain: [0, 0, 1],
  wood: [1, 0, 1],
  stone: [2, 0, 2],
  brick: [0, 1, 2],
  leafy: [2, 1, 1],
  blades: [3, 1, 1],
  sprig: [0, 2, 1],
  bloom: [1, 2, 1],
  spike: [2, 2, 1],
  broad: [3, 2, 1],
  pickets: [0, 3, 1],
  bars: [1, 3, 1],
  link: [2, 3, 1],
  daisy: [3, 3, 1],
};

const hash = (x, y, seed) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const noise = (x, y, seed) => {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = smooth(0, 1, x - i),
    v = smooth(0, 1, y - j);
  const a = hash(i, j, seed) * (1 - u) + hash(i + 1, j, seed) * u;
  const b = hash(i, j + 1, seed) * (1 - u) + hash(i + 1, j + 1, seed) * u;
  return a * (1 - v) + b * v;
};
// A repeatable sequence for laying out leaves and petals.
function sequence(seed) {
  let n = 0;
  return () => hash(++n, seed, 977);
}

// The atlas as plain pixels, greys that the shapes tint, so it needs no canvas. In steps (slices.js).
export function* atlasSteps() {
  const data = new Uint8ClampedArray(ATLAS * ATLAS * 4);
  const at = (name) => PICTURES[name];
  const put = (px, py, red, green, blue, a) => {
    const i = (py * ATLAS + px) * 4;
    const k = a / 255;
    data[i] = data[i] * (1 - k) + red * k;
    data[i + 1] = data[i + 1] * (1 - k) + green * k;
    data[i + 2] = data[i + 2] * (1 - k) + blue * k;
    data[i + 3] = Math.max(data[i + 3], a);
  };
  const solid = (name, fn) => {
    const [col, row, cols] = at(name);
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL * cols; x++) {
        const v = fn(x, y);
        if (typeof v === "number") put(col * CELL + x, row * CELL + y, v, v, v, 255);
        else put(col * CELL + x, row * CELL + y, v[0], v[1], v[2], 255);
      }
  };
  // An ellipse (a leaf or petal) with a vein of shade, kept inside its own picture.
  const leaf = (name, cx, cy, angle, long, wide, color, shade = 0.25) => {
    const [col, row] = at(name);
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const r = Math.ceil(long + 1);
    for (let y = Math.max(1, Math.floor(cy - r)); y <= Math.min(CELL - 2, cy + r); y++)
      for (let x = Math.max(1, Math.floor(cx - r)); x <= Math.min(CELL - 2, cx + r); x++) {
        const u = ((x - cx) * c + (y - cy) * s) / long,
          v = ((y - cy) * c - (x - cx) * s) / wide;
        // (pointed at both ends)
        if (Math.abs(u) >= 1 || Math.abs(v) >= 1) continue;
        const a = smooth(0, 0.28, 1 - Math.abs(u) ** 2.2 - Math.abs(v) ** 1.6);
        if (a <= 0) continue;
        const k = 1 - shade * Math.max(0, v) - 0.12 * (1 - smooth(0, 0.3, Math.abs(v)));
        put(col * CELL + x, row * CELL + y, color[0] * k, color[1] * k, color[2] * k, a * 255);
      }
  };

  solid("plain", (x, y) => 236 + 12 * (noise(x / 9, y / 9, 1) - 0.5) + 8 * (hash(x, y, 2) - 0.5));
  yield;
  solid("wood", (x, y) => 222 + 22 * (noise(x / 40, y / 2.6, 3) - 0.5) + 12 * (noise(x / 9, y / 1.4, 4) - 0.5));
  yield;
  // rubble: each pixel belongs to the nearest of a jittered grid of stones, dark in the joints
  solid("stone", (x, y) => {
    const gx = x / 32,
      gy = y / 25.6;
    let first = 9,
      second = 9,
      tone = 0;
    for (let j = Math.floor(gy) - 1; j <= Math.floor(gy) + 1; j++)
      for (let i = Math.floor(gx) - 1; i <= Math.floor(gx) + 1; i++) {
        const wi = ((i % 8) + 8) % 8;
        const dx = i + 0.5 + (hash(wi, j, 5) - 0.5) * 0.7 + (j & 1) * 0.4 - gx,
          dy = (j + 0.5 + (hash(wi, j, 6) - 0.5) * 0.45 - gy) * 1.25;
        const d = Math.max(Math.abs(dx), Math.abs(dy)) * 0.6 + Math.hypot(dx, dy) * 0.4;
        if (d < first) {
          second = first;
          first = d;
          tone = hash(wi, j, 7);
        } else if (d < second) second = d;
      }
    const joint = smooth(0.02, 0.13, second - first);
    return (92 + joint * (112 + 46 * tone)) * (0.94 + 0.12 * noise(x / 4, y / 4, 8));
  });
  yield;
  solid("brick", (x, y) => {
    const course = Math.floor(y / 16),
      along = x + (course & 1) * 13;
    const inX = ((along % 25.6) + 25.6) % 25.6,
      inY = y % 16;
    const joint = Math.min(smooth(0.6, 2, inX), smooth(0.6, 2, inY));
    const tone = hash(Math.floor(along / 25.6), course, 9);
    const v = 190 + 52 * tone + 14 * (hash(x, y, 10) - 0.5);
    return 214 * (1 - joint) + v * joint;
  });
  yield;
  solid("leafy", (x, y) => {
    const clump = noise(x / 13, y / 13, 11),
      leaves = noise(x / 4.2, y / 4.2, 12);
    const v = 108 + 88 * clump + 74 * smooth(0.4, 0.8, leaves);
    return [v, v + 6, v - 8];
  });
  yield;
  {
    const next = sequence(21);
    for (let k = 0; k < 34; k++) {
      const lean = (k / 33 - 0.5) * 1.9 + (next() - 0.5) * 0.3;
      const tall = 78 + 42 * next() * (1 - Math.abs(lean) * 0.35);
      const shade = 150 + 95 * next();
      for (let t = 0; t <= 1; t += 0.035) {
        const bend = lean * (t * 0.45 + t * t * 0.55);
        const x = 64 + (k / 33 - 0.5) * 22 + Math.sin(bend) * tall * t,
          y = 2 + Math.cos(bend) * tall * t;
        const v = shade * (0.5 + 0.5 * t);
        leaf("blades", x, y, Math.PI / 2 - bend, 5.5, 2.9 - 1.9 * t, [v, v, v * 0.94], 0);
      }
    }
  }
  yield;
  {
    const next = sequence(22);
    for (let k = 0; k < 74; k++) {
      const a = next() * Math.PI * 2,
        r = 54 * Math.sqrt(next());
      const x = 64 + Math.cos(a) * r,
        y = 60 + Math.sin(a) * r;
      const v = 118 + 60 * (k / 74) + 62 * next() * (0.5 + y / 160);
      leaf("sprig", x, y, a + (next() - 0.5) * 1.3, 12 + 5 * next(), 5.4 + 2 * next(), [v, v + 8, v - 10]);
    }
  }
  yield;
  {
    const next = sequence(23);
    for (let k = 0; k < 15; k++) {
      const lean = (next() - 0.5) * 2.5;
      const long = 36 + 14 * next();
      const v = 150 + 90 * next();
      const x = 64 + Math.sin(lean) * long * 0.85,
        y = 14 + Math.cos(lean) * long * 0.95;
      leaf("broad", x, y, Math.PI / 2 - lean, long, 14 + 5 * next(), [v, v + 4, v - 12], 0.4);
    }
  }
  // Blossoms: five petals round a darker eye, or a ring of thin ones round a yellow one.
  const flowers = (name, count, seed, petals, size, eye) => {
    const next = sequence(seed);
    for (let k = 0; k < count; k++) {
      const a = k * 2.4,
        r = 50 * Math.sqrt((k + 0.6) / count);
      const x = 64 + Math.cos(a) * r + (next() - 0.5) * 8,
        y = 64 + Math.sin(a) * r + (next() - 0.5) * 8;
      const big = size * (0.8 + 0.4 * next()),
        turn = next() * 6;
      const v = 214 + 40 * next();
      for (let p = 0; p < petals; p++) {
        const b = turn + (p / petals) * Math.PI * 2;
        leaf(
          name,
          x + Math.cos(b) * big * 0.6,
          y + Math.sin(b) * big * 0.6,
          b,
          big * 0.72,
          big * (1.9 / petals + 0.12),
          [v, v, v],
          0.1,
        );
      }
      leaf(name, x, y, 0, big * 0.34, big * 0.34, eye, 0);
    }
  };
  yield;
  flowers("bloom", 17, 24, 5, 12.5, [196, 176, 120]);
  yield;
  flowers("daisy", 13, 25, 9, 14, [96, 62, 30]);
  yield;
  {
    const next = sequence(26);
    for (let k = 0; k < 11; k++) {
      const lean = (k / 10 - 0.5) * 1.1 + (next() - 0.5) * 0.12;
      const tall = 92 + 26 * next();
      for (let t = 0.02; t < 1; t += 0.024) {
        const x = 64 + (k / 10 - 0.5) * 40 + Math.sin(lean) * tall * t,
          y = 2 + Math.cos(lean) * tall * t;
        if (t < 0.46) leaf("spike", x, y, Math.PI / 2 - lean, 4, 1.5, [104, 112, 96], 0);
        else {
          const v = 168 + 82 * next();
          const side = (next() - 0.5) * 9 * (1.25 - t);
          leaf("spike", x + side, y, next() * 3, 4.6, 3.4, [v, v, v], 0.1);
        }
      }
    }
  }
  yield;
  // Fence pictures are 1 m wide and repeat across it.
  const openwork = (name, fn) => {
    const [col, row] = at(name);
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const [v, a] = fn(x, y);
        if (a > 0) put(col * CELL + x, row * CELL + y, v, v, v, a * 255);
      }
  };
  openwork("pickets", (x, y) => {
    const along = (x % 16) - 7.5,
      off = Math.abs(along);
    const tip = 127 - off * 1.5;
    const a = Math.min(smooth(6, 5, off), smooth(tip, tip - 1.5, y), y < 5 ? 0 : 1);
    return [(off > 4.2 ? 206 : 240) + 10 * (hash(x >> 4, 1, 27) - 0.5) - (y < 22 ? (22 - y) * 1.6 : 0), a];
  });
  openwork("bars", (x, y) => {
    const along = (x % 16) - 7.5,
      off = Math.abs(along);
    const bar = y < 112 ? smooth(2.3, 1.3, off) : 0;
    const spear = y >= 106 ? smooth(1, 0.7, off / 4.2 + Math.abs(y - 115) / 11) : 0;
    const collar = Math.abs(y - 92) < 2.2 || Math.abs(y - 16) < 2.2 ? 1 : 0;
    return [along < 0 ? 246 : 206, Math.max(bar, spear, collar)];
  });
  yield;
  openwork("link", (x, y) => {
    const a = Math.abs(((((x + y) % 16) + 16) % 16) - 8),
      b = Math.abs(((((x - y) % 16) + 16) % 16) - 8);
    return [a > b ? 244 : 210, y < 4 ? 0 : smooth(6.3, 7.1, Math.max(a, b))];
  });
  return { data, width: ATLAS, height: ATLAS };
}

// Collects the quads and triangles of one shape.
class Shape {
  constructor() {
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.color = [];
    this.soft = [];
    this.index = [];
  }

  vertex(p, n, u, v, c, soft) {
    this.position.push(...p);
    const l = Math.hypot(...n) || 1;
    this.normal.push(n[0] / l, n[1] / l, n[2] / l);
    this.uv.push(u, v);
    this.color.push(...c);
    this.soft.push(soft);
    return this.position.length / 3 - 1;
  }

  // Corners anticlockwise seen from the front, the picture's bottom left first. `shade` darkens the foot.
  quad(a, b, c, d, { picture = "plain", color = WHITE, normal = null, shade = 1, soft = 0, part = [0, 0, 1, 1] } = {}) {
    const n = normal ?? cross(a, b, c);
    const [u0, v0, u1, v1] = window(picture, part);
    const foot = color.map((k) => k * shade);
    const i = this.vertex(a, n, u0, v0, foot, soft);
    this.vertex(b, n, u1, v0, foot, soft);
    this.vertex(c, n, u1, v1, color, soft);
    this.vertex(d, n, u0, v1, color, soft);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  // A block on its own footprint: only the faces asked for ("f"ront, "b"ack, "l"eft, "r"ight, "t"op).
  block(x0, x1, y0, y1, z0, z1, { faces = "fblrt", shade = 0.8, ...look } = {}) {
    const side = { ...look, shade };
    if (faces.includes("f")) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], side);
    if (faces.includes("b")) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], side);
    if (faces.includes("l")) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], side);
    if (faces.includes("r")) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], side);
    if (faces.includes("t")) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], { ...look, shade: 1 });
    return this;
  }

  // An upright face from x0 to x1 and y0 to y1 at depth z, facing -z (or +z, `back`), with its picture turned a
  // quarter so that the grain runs up. (Its corners in the picture's order, so no foot is shaded.)
  upright(x0, x1, y0, y1, z, back, look) {
    if (back) return this.quad([x1, y0, z], [x1, y1, z], [x0, y1, z], [x0, y0, z], { ...look, shade: 1 });
    return this.quad([x0, y0, z], [x0, y1, z], [x1, y1, z], [x1, y0, z], { ...look, shade: 1 });
  }

  // An upright picture centred at (x, z), turned by `turn`, leaning back by `lean`. Plants take the light
  // of the clump they stand in (`out`), not of the flat card.
  card(x, y, z, wide, tall, turn, { lean = 0, out = null, ...look }) {
    const c = Math.cos(turn),
      s = Math.sin(turn);
    const back = [Math.sin(lean) * s * tall, Math.cos(lean) * tall, Math.sin(lean) * c * tall];
    const a = [x - (c * wide) / 2, y, z + (s * wide) / 2],
      b = [x + (c * wide) / 2, y, z - (s * wide) / 2];
    const up = (p) => [p[0] + back[0], p[1] + back[1], p[2] + back[2]];
    return this.quad(a, b, up(b), up(a), { normal: out ?? [s * 0.3, 1, c * 0.3], shade: 0.55, ...look });
  }

  // A leafy mound: `rings` bands up from the ground to a cap.
  mound(
    x,
    z,
    rx,
    rz,
    tall,
    { sides = 7, rings = 2, color = WHITE, seed = 1, foot = 0.82, soft = 0.4, y = 0, picture = "leafy" },
  ) {
    const [u0, v0, u1, v1] = window(picture, [0, 0, 1, 1]);
    const rows = [];
    for (let r = 0; r < rings; r++) {
      const t = r / rings;
      const a = t * Math.PI * 0.5;
      const wide = r === 0 ? foot : Math.cos(a) * 1.04 + 0.06,
        high = r === 0 ? 0 : Math.sin(a) * 0.98;
      const row = [];
      for (let k = 0; k <= sides; k++) {
        const b = (k / sides) * Math.PI * 2;
        const bump = 0.9 + 0.2 * hash(k % sides, r + 1, seed + 40);
        const p = [x + Math.cos(b) * rx * wide * bump, y + high * tall, z + Math.sin(b) * rz * wide * bump];
        const shade = 0.42 + 0.5 * t + 0.1 * hash(k % sides, r, seed + 41);
        row.push(
          this.vertex(
            p,
            [Math.cos(b), 0.25 + t * 1.2, Math.sin(b)],
            u0 + ((u1 - u0) * k) / sides,
            v0 + (v1 - v0) * t,
            color.map((n) => n * shade),
            soft,
          ),
        );
      }
      rows.push(row);
    }
    for (let r = 1; r < rings; r++)
      for (let k = 0; k < sides; k++) {
        const [a, b, c, d] = [rows[r - 1][k], rows[r - 1][k + 1], rows[r][k + 1], rows[r][k]];
        this.index.push(a, c, b, a, d, c);
      }
    const last = rows.at(-1);
    for (let k = 0; k < sides; k++) {
      const top = this.vertex([x, y + tall, z], [0, 1, 0], u0 + ((u1 - u0) * (k + 0.5)) / sides, v1, color, soft);
      this.index.push(last[k], top, last[k + 1]);
    }
    return this;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    g.setAttribute("soft", new THREE.Float32BufferAttribute(this.soft, 1));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}

const WHITE = [1, 1, 1];
function cross(a, b, c) {
  const u = b.map((n, i) => n - a[i]),
    v = c.map((n, i) => n - a[i]);
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}
// Texture coordinates of part of a picture, a pixel and a half inside its border.
function window(name, [a, b, c, d]) {
  const [col, row, cols] = PICTURES[name];
  const inset = 1.5 / ATLAS;
  const u = (t) => (col * CELL) / ATLAS + inset + t * ((cols * CELL) / ATLAS - 2 * inset),
    v = (t) => (row * CELL) / ATLAS + inset + t * (CELL / ATLAS - 2 * inset);
  return [u(a), v(b), u(c), v(d)];
}

const linear = (hex, k = 1) => {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
};
const SOIL = linear(0x3a281b);
const VARIANTS = {
  border: 8,
  low: 6,
  wild: 6,
  bush: 6,
  ball: 3,
  grass: 3,
  rock: 3,
  veg: 3,
  planter: 4,
  board: 4,
  cedar: 3,
  gate: 2,
  tallpost: 2,
  bins: 3,
  shed: 4,
  swing: 3,
  climber: 3,
  table: 2,
};
const POSTS = 5;
const ROOF = linear(0x3c3d3f);
const PLAY = [linear(0x2f6b3a), linear(0x2d4f8a), linear(0x9a3a2e)];
const BACKS = { bins: [0x2b2e30, 0x2f5f9e, 0x3b7c46], sheds: [0x8a8f8c, 0xb2a690, 0x6a5040, 0x5d6b73] };

// The shapes of one city: kind -> variant -> [near, middle, far], in its own flower and leaf colours.
export class YardKit {
  constructor(style) {
    this.blooms = style.blooms.map((c) => linear(c));
    this.greens = style.greens.map((c) => linear(c, 1.5));
    this.stone = linear(style.stone);
    this.carts = (style.backs?.bins ?? BACKS.bins).map((c) => linear(c));
    this.sheds = (style.backs?.sheds ?? BACKS.sheds).map((c) => linear(c));
    this.shapes = new Map();
  }

  variant(kind, v) {
    if (kind === "post") return v;
    return v % (VARIANTS[kind] ?? 1);
  }

  // How many shapes of a kind there are (a post's is the fence it ends).
  variants(kind) {
    return kind === "post" ? POSTS : (VARIANTS[kind] ?? 1);
  }

  levels(kind, v) {
    const key = `${kind}:${this.variant(kind, v)}`;
    if (!this.shapes.has(key)) {
      const draw = this[kind];
      const levels = [0, 1, 2].map((level) => {
        const shape = new Shape();
        draw.call(this, shape, level, this.variant(kind, v));
        return shape.index.length ? shape.geometry() : null;
      });
      this.shapes.set(key, levels);
    }
    return this.shapes.get(key);
  }

  // --- fences and walls: two metres long, centred, a post at the left end ---

  openwork(s, level, picture, top, color = WHITE) {
    const look = { picture, color, normal: [0, 0.35, -1], shade: 0.8 };
    if (level === 2) s.quad([1, 0, 0], [-1, 0, 0], [-1, top, 0], [1, top, 0], look);
    else for (const x of [0, 1]) s.quad([x, 0, 0], [x - 1, 0, 0], [x - 1, top, 0], [x, top, 0], look);
  }

  picket(s, level) {
    this.openwork(s, level, "pickets", 0.88);
    if (level) return;
    for (const y of [0.2, 0.64]) s.block(-1, 1, y, y + 0.07, 0.012, 0.05, { faces: "fbt", picture: "wood" });
    this.post(s, 0, 0, -1);
  }

  iron(s, level) {
    this.openwork(s, level, "bars", 0.93);
    if (level) return;
    for (const y of [0.1, 0.65]) s.block(-1, 1, y, y + 0.035, -0.018, 0.018, { faces: "fbt" });
    this.post(s, 0, 1, -1);
  }

  slat(s, level) {
    if (level) {
      s.block(-1, 1, 0.06, 0.88, -0.02, 0.02, { faces: level === 1 ? "fbt" : "fb", picture: "wood" });
      return;
    }
    for (let k = 0; k < 5; k++) {
      const y = 0.06 + k * 0.166;
      s.block(-1, 1, y, y + 0.138, -0.016, 0.016, {
        faces: "fbt",
        picture: "wood",
        part: [0, k * 0.18, 1, k * 0.18 + 0.2],
        color: WHITE.map((c) => c * (0.9 + 0.2 * hash(k, 3, 50))),
      });
    }
    this.post(s, 0, 2, -1);
  }

  chain(s, level) {
    this.openwork(s, level, "link", 0.95);
    if (level === 2) return;
    s.block(-1, 1, 0.93, 0.97, -0.02, 0.02, { faces: level ? "ft" : "fbt" });
    if (!level) this.post(s, 0, 3, -1);
  }

  rail(s, level) {
    for (const y of [0.3, 0.62])
      s.block(-1, 1, y, y + 0.12, -0.035, 0.035, { faces: level ? "fbt" : "fbt", picture: "wood", shade: 0.66 });
    if (!level) this.post(s, 0, 4, -1);
  }

  post(s, level, v, x = 0) {
    const [half, top, picture] = [
      [0.05, 0.95, "wood"],
      [0.026, 1, "plain"],
      [0.05, 0.94, "wood"],
      [0.032, 1, "plain"],
      [0.07, 0.85, "wood"],
    ][v];
    if (level === 2) return;
    s.block(x - half, x + half, 0, top - 0.03, -half, half, { picture, shade: 0.7 });
    if (!level) s.block(x - half * 1.25, x + half * 1.25, top - 0.03, top, -half * 1.25, half * 1.25, { picture });
  }

  wall(s, level, picture, half, body, top, cap) {
    s.block(-1, 1, 0, body, -half, half, { faces: level ? "fbt" : "fblrt", picture, shade: 0.72 });
    if (level === 2 || !cap) return;
    const out = half + 0.035;
    s.block(-1, 1, body, top, -out, out, { faces: level ? "ft" : "fblrt", color: cap, shade: 0.8 });
  }

  granite(s, level) {
    this.wall(s, level, "stone", 0.15, 0.38, 0.45, [1.12, 1.1, 1.06]);
  }

  brick(s, level) {
    this.wall(s, level, "brick", 0.105, 0.42, 0.48, [1.75, 1.95, 2.1]);
  }

  timber(s, level) {
    s.block(-1, 1, 0, 0.15, -0.1, 0.08, { faces: level ? "ft" : "fblrt", picture: "wood", shade: 0.7 });
    s.block(-0.98, 1, 0.155, 0.3, -0.085, 0.09, { faces: level ? "fbt" : "fblrt", picture: "wood", shade: 0.85 });
  }

  pier(s, level) {
    s.block(-0.17, 0.17, 0, 0.85, -0.17, 0.17, { picture: "brick", part: [0, 0, 0.2, 1], shade: 0.75 });
    if (level < 2) s.block(-0.2, 0.2, 0.85, 0.95, -0.2, 0.2, { color: [1.75, 1.95, 2.1] });
  }

  // A clipped hedge: sides that lean in to a rounded top, with leaves breaking the edge.
  box(s, level) {
    const green = this.greens[0];
    const half = 0.22,
      top = 0.42;
    const look = { picture: "leafy", color: green, soft: 0 };
    if (level) {
      s.block(-1, 1, 0, top, -half + 0.03, half - 0.03, { ...look, faces: "fbt", shade: 0.5 });
      return;
    }
    const low = top - 0.09,
      inner = half - 0.08;
    const bright = green.map((c) => c * 1.12);
    s.quad([1, 0, -half], [-1, 0, -half], [-1, low, -half], [1, low, -half], { ...look, shade: 0.45 });
    s.quad([-1, 0, half], [1, 0, half], [1, low, half], [-1, low, half], { ...look, shade: 0.45 });
    s.quad([1, low, -half], [-1, low, -half], [-1, top, -inner], [1, top, -inner], {
      ...look,
      color: bright,
      shade: 0.9,
      part: [0, 0, 1, 0.3],
    });
    s.quad([-1, low, half], [1, low, half], [1, top, inner], [-1, top, inner], {
      ...look,
      color: bright,
      shade: 0.9,
      part: [0, 0, 1, 0.3],
    });
    s.quad([-1, top, inner], [1, top, inner], [1, top, -inner], [-1, top, -inner], { ...look, color: bright });
    for (const x of [-1, 1]) {
      const e = x * 0.999;
      s.quad([e, 0, -x * -half], [e, 0, -x * half], [e, low, -x * half], [e, low, -x * -half], {
        ...look,
        normal: [x, 0.2, 0],
        shade: 0.45,
      });
    }
    for (let k = 0; k < 7; k++) {
      const x = -0.86 + k * 0.287;
      s.card(x, 0.24, (k & 1 ? 1 : -1) * 0.14, 0.36, 0.22, (hash(k, 4, 51) - 0.5) * 0.8, {
        picture: "sprig",
        color: bright,
        out: [0, 1, k & 1 ? 0.6 : -0.6],
      });
    }
  }

  // --- beside and behind the houses: fences 1.5 to 1.8 m high, and what stands in a back yard ---

  // Upright boards, each a shade of its own, rails and a post on the back, and a cap.
  board(s, level, v) {
    const top = 1.78;
    const look = { picture: "wood", soft: 0 };
    if (level === 2) {
      s.upright(-1, 1, 0, top, 0, false, { ...look, normal: [0, 0.3, -1] });
      return;
    }
    if (level === 1) {
      s.upright(-1, 1, 0.03, top, -0.025, false, look);
      s.upright(-1, 1, 0.03, top, 0, true, look);
      s.block(-1, 1, top - 0.03, top, -0.04, 0.05, { faces: "t", picture: "wood" });
      return;
    }
    for (let k = 0; k < 8; k++) {
      const x0 = -1 + k * 0.25,
        x1 = x0 + 0.238;
      const color = WHITE.map((c) => c * (0.86 + 0.24 * hash(k, v, 61)));
      const part = [0, (k % 4) * 0.25, 1, (k % 4) * 0.25 + 0.25];
      s.upright(x0, x1, 0.03, top - 0.03, -0.025, false, { ...look, color, part });
      s.upright(x0, x1, 0.03, top - 0.03, 0, true, { ...look, color, part });
    }
    for (const y of [0.3, 1.38]) s.block(-1, 1, y, y + 0.09, 0, 0.055, { faces: "bt", picture: "wood", shade: 0.7 });
    s.block(-1, 1, top - 0.03, top, -0.04, 0.05, { faces: "fbt", picture: "wood", shade: 0.8 });
    s.block(-1.045, -0.955, 0, top, 0, 0.09, { faces: "blr", picture: "wood", shade: 0.7 });
  }

  // Chain link with a top rail, on round posts.
  mesh(s, level) {
    this.openwork(s, level, "link", 1.45);
    if (level === 2) return;
    s.block(-1, 1, 1.44, 1.48, -0.02, 0.02, { faces: level ? "ft" : "fbt" });
    if (!level) s.block(-1.025, -0.975, 0, 1.48, -0.025, 0.025, { faces: "fblr", shade: 0.8 });
  }

  // A cedar hedge on a lot line: tall, narrow and dark, its top uneven.
  cedar(s, level, v) {
    const green = this.green(v, 2).map((c) => c * 0.78);
    const half = 0.36,
      top = 1.62 + 0.06 * hash(v, 1, 62);
    const look = { picture: "leafy", color: green, soft: 0 };
    if (level) {
      s.block(-1, 1, 0, top, -half + 0.04, half - 0.04, { ...look, faces: level === 1 ? "fbt" : "fb", shade: 0.55 });
      return;
    }
    const inner = half - 0.13,
      low = top - 0.3;
    const bright = green.map((c) => c * 1.15);
    s.quad([1, 0, -half], [-1, 0, -half], [-1, low, -half], [1, low, -half], { ...look, shade: 0.5 });
    s.quad([-1, 0, half], [1, 0, half], [1, low, half], [-1, low, half], { ...look, shade: 0.5 });
    const upper = { ...look, color: bright, shade: 0.85, part: [0, 0, 1, 0.4] };
    s.quad([1, low, -half], [-1, low, -half], [-1, top, -inner], [1, top, -inner], upper);
    s.quad([-1, low, half], [1, low, half], [1, top, inner], [-1, top, inner], upper);
    s.quad([-1, top, inner], [1, top, inner], [1, top, -inner], [-1, top, -inner], { ...look, color: bright });
    for (const x of [-1, 1]) {
      const e = x * 0.999;
      s.quad([e, 0, x * half], [e, 0, -x * half], [e, top, -x * inner], [e, top, x * inner], {
        ...look,
        normal: [x, 0.2, 0],
        shade: 0.5,
      });
    }
    for (let k = 0; k < 8; k++)
      s.card(-0.88 + k * 0.25, top - 0.34, (k & 1 ? 1 : -1) * 0.2, 0.4, 0.34, (hash(k, v, 63) - 0.5) * 0.9, {
        picture: "sprig",
        color: bright,
        out: [0, 1, k & 1 ? 0.6 : -0.6],
      });
  }

  // A board gate in a frame, braced on the back, with a latch on the street side.
  gate(s, level) {
    const top = 1.74;
    const look = { picture: "wood", soft: 0 };
    if (level === 2) {
      s.upright(-1, 1, 0.05, top, 0, false, { ...look, normal: [0, 0.3, -1] });
      return;
    }
    if (level === 1) {
      s.upright(-1, 1, 0.05, top, -0.02, false, look);
      s.upright(-1, 1, 0.05, top, 0.005, true, look);
      return;
    }
    for (let k = 0; k < 6; k++) {
      const x0 = -1 + k * 0.3333,
        x1 = x0 + 0.32;
      const color = WHITE.map((c) => c * (0.9 + 0.16 * hash(k, 2, 64)));
      const part = [0, (k % 3) * 0.3, 1, (k % 3) * 0.3 + 0.3];
      s.upright(x0, x1, 0.05, top, -0.02, false, { ...look, color, part });
      s.upright(x0, x1, 0.05, top, 0.005, true, { ...look, color, part });
    }
    const frame = { picture: "wood", shade: 0.7, color: [0.82, 0.82, 0.82] };
    for (const y of [0.22, 1.46]) s.block(-0.98, 0.98, y, y + 0.1, 0.005, 0.05, { ...frame, faces: "bt" });
    s.quad([0.9, 0.32, 0.05], [0.72, 0.32, 0.05], [-0.9, 1.36, 0.05], [-0.72, 1.36, 0.05], {
      ...frame,
      normal: [0, 0, 1],
    });
    s.block(0.78, 0.9, 1.02, 1.07, -0.06, -0.02, { faces: "flrt", color: [0.35, 0.35, 0.36] });
  }

  // The post at the end of a tall fence: a cedar four-by-four, or a steel tube for chain link.
  tallpost(s, level, v) {
    if (level === 2) return;
    if (v === 1) {
      s.block(-0.03, 0.03, 0, 1.5, -0.03, 0.03, { faces: level ? "fl" : "fblrt", shade: 0.75 });
      return;
    }
    s.block(-0.045, 0.045, 0, 1.8, -0.045, 0.045, { picture: "wood", shade: 0.7, faces: level ? "fl" : "fblr" });
    if (!level) s.block(-0.06, 0.06, 1.8, 1.86, -0.06, 0.06, { picture: "wood" });
  }

  // Three carts for garbage, recycling and organics, in the city's colours.
  bins(s, level, v) {
    if (level === 2) return;
    const order = [
      [0, 1, 2],
      [1, 0, 2],
      [2, 0, 1],
    ][v % 3];
    for (let k = 0; k < 3; k++) {
      const x = -0.62 + k * 0.62;
      const color = this.carts[order[k] % this.carts.length];
      const look = { color, shade: 0.7 };
      const ring = [
        [1, -1],
        [-1, -1],
        [-1, 1],
        [1, 1],
      ];
      for (let j = 0; j < 4; j++) {
        const [a0, b0] = ring[j],
          [a1, b1] = ring[(j + 1) % 4];
        s.quad(
          [x + a0 * 0.26, 0, b0 * 0.31],
          [x + a1 * 0.26, 0, b1 * 0.31],
          [x + a1 * 0.29, 0.93, b1 * 0.34],
          [x + a0 * 0.29, 0.93, b0 * 0.34],
          look,
        );
      }
      s.block(x - 0.3, x + 0.3, 0.93, 0.98, -0.36, 0.35, { color, faces: level ? "t" : "fblrt", shade: 0.85 });
      if (!level)
        for (const w of [-1, 1])
          s.quad(
            [x + w * 0.22 + 0.07, 0, 0.32],
            [x + w * 0.22 - 0.07, 0, 0.32],
            [x + w * 0.22 - 0.07, 0.14, 0.32],
            [x + w * 0.22 + 0.07, 0.14, 0.32],
            {
              color: [0.03, 0.03, 0.03],
              normal: [0, 0, 1],
            },
          );
    }
  }

  // A garden shed: siding, a door to the house, and a dark shingled roof along its length.
  shed(s, level, v) {
    const paint = this.sheds[v % this.sheds.length];
    const w = 1.15,
      d = 0.85,
      wall = 1.85,
      eave = 1.8,
      ridge = 2.22,
      o = 0.08;
    s.block(-w, w, 0, wall, -d, d, { faces: "fblr", picture: "wood", color: paint, shade: 0.72 });
    const roof = { color: ROOF, shade: 0.9 };
    s.quad([w + o, eave, -d - 0.12], [-w - o, eave, -d - 0.12], [-w - o, ridge, 0], [w + o, ridge, 0], roof);
    s.quad([-w - o, eave, d + 0.12], [w + o, eave, d + 0.12], [w + o, ridge, 0], [-w - o, ridge, 0], roof);
    if (level === 2) return;
    const gable = { picture: "wood", color: paint, shade: 1 };
    s.quad([-w, wall, -d], [-w, wall, d], [-w, ridge - 0.04, 0], [-w, ridge - 0.04, 0], gable);
    s.quad([w, wall, d], [w, wall, -d], [w, ridge - 0.04, 0], [w, ridge - 0.04, 0], gable);
    if (!level)
      s.quad([0.42, 0, -d - 0.012], [-0.42, 0, -d - 0.012], [-0.42, 1.68, -d - 0.012], [0.42, 1.68, -d - 0.012], {
        picture: "wood",
        color: paint.map((c) => c * 0.62),
        shade: 0.8,
      });
  }

  // A swing set: an A-frame at each end, a beam and two seats on chains.
  swing(s, level, v) {
    const frame = PLAY[v % PLAY.length];
    const top = 2;
    for (const x of [-1.42, 1.42])
      for (const z of [-0.82, 0.82]) {
        s.quad([x - 0.035, 0, z], [x + 0.035, 0, z], [x + 0.035, top, 0], [x - 0.035, top, 0], {
          color: frame,
          shade: 0.8,
        });
        if (!level)
          s.quad([x, 0, z - 0.035], [x, 0, z + 0.035], [x, top, 0.035], [x, top, -0.035], { color: frame, shade: 0.8 });
      }
    s.block(-1.6, 1.6, top - 0.05, top + 0.04, -0.04, 0.04, { color: frame, faces: ["fblrt", "fbt", "fb"][level] });
    if (level === 2) return;
    const seat = { color: [0.05, 0.05, 0.05] };
    for (const x of [-0.55, 0.55]) {
      s.block(x - 0.22, x + 0.22, 0.42, 0.46, -0.09, 0.09, { ...seat, faces: level ? "t" : "fbt" });
      for (const end of [-0.2, 0.2])
        s.quad(
          [x + end - 0.008, 0.46, 0],
          [x + end + 0.008, 0.46, 0],
          [x + end + 0.008, top - 0.05, 0],
          [x + end - 0.008, top - 0.05, 0],
          {
            color: [0.55, 0.56, 0.57],
          },
        );
    }
  }

  // A wooden play fort: a deck on four posts under a roof, a ladder up and a slide down.
  climber(s, level, v) {
    const wood = { picture: "wood", color: linear(0xa47a52), shade: 0.75 };
    const roof = { color: PLAY[v % PLAY.length], shade: 0.85 };
    const deck = 1.2,
      top = 2.15;
    for (const x of [-0.6, 0.6])
      for (const z of [-0.6, 0.6])
        s.block(x - 0.05, x + 0.05, 0, 1.85, z - 0.05, z + 0.05, { ...wood, faces: ["fblr", "fb", "f"][level] });
    s.block(-0.66, 0.66, deck - 0.06, deck, -0.66, 0.66, { ...wood, faces: level ? "t" : "fblrt" });
    s.quad([0.7, 1.82, -0.7], [-0.7, 1.82, -0.7], [-0.7, top, 0], [0.7, top, 0], roof);
    s.quad([-0.7, 1.82, 0.7], [0.7, 1.82, 0.7], [0.7, top, 0], [-0.7, top, 0], roof);
    // (a slide down the right, and the ladder on the left)
    s.quad([1.6, 0.06, -0.24], [1.6, 0.06, 0.24], [0.66, deck, 0.24], [0.66, deck, -0.24], {
      color: PLAY[(v + 1) % PLAY.length],
      normal: [0.6, 1, 0],
    });
    if (level) return;
    for (const z of [-0.24, 0.24])
      s.quad([1.6, 0.06, z], [0.66, deck, z], [0.66, deck + 0.14, z], [1.6, 0.2, z], {
        color: PLAY[(v + 1) % PLAY.length],
        normal: [0, 0, z],
      });
    for (const z of [-0.22, 0.22])
      s.quad([-0.66, 0, z - 0.02], [-0.66, 0, z + 0.02], [-0.66, deck, z + 0.02], [-0.66, deck, z - 0.02], {
        ...wood,
        normal: [-1, 0, 0],
      });
    for (const y of [0.3, 0.6, 0.9]) s.block(-0.69, -0.63, y, y + 0.04, -0.22, 0.22, { ...wood, faces: "ft" });
    for (const x of [-0.7, 0.7]) {
      const gable = { ...wood, shade: 1 };
      s.quad([x, 1.82, -0.66], [x, 1.82, 0.66], [x, top - 0.03, 0], [x, top - 0.03, 0], gable);
    }
  }

  // A picnic table with its benches.
  table(s, level, v) {
    const wood = { picture: "wood", color: v % 2 ? linear(0x9c6f47) : linear(0x7d7f80), shade: 0.75 };
    s.block(-0.9, 0.9, 0.72, 0.77, -0.38, 0.38, { ...wood, faces: level ? "t" : "fblrt" });
    for (const z of [-0.7, 0.7])
      s.block(-0.9, 0.9, 0.42, 0.46, z - 0.13, z + 0.13, { ...wood, faces: level ? "t" : "fblrt" });
    if (level) return;
    for (const x of [-0.75, 0.75])
      for (const z of [-1, 1])
        s.quad([x, 0, z * 0.62], [x, 0, z * 0.5], [x, 0.72, z * 0.05], [x, 0.72, z * 0.17], {
          ...wood,
          normal: [1, 0, 0],
        });
  }

  // --- plants ---

  green(v, k = 0) {
    return this.greens[(v + k) % this.greens.length];
  }

  // A clump of one flower: leaves below, blossoms held above and tipped to the light.
  clump(s, x, z, size, v, level, seed) {
    const bloom = this.blooms[v % this.blooms.length];
    const picture = ["bloom", "spike", "daisy"][Math.floor(hash(v, 5, 52) * 3)];
    const turn = hash(seed, v, 53) * 3;
    const leaves = level ? 1 : 2;
    for (let k = 0; k < leaves; k++)
      s.card(x, 0, z, size * 1.05, size * 0.66, turn + (k * Math.PI) / 2, {
        picture: "sprig",
        color: this.green(v, seed),
        soft: 1,
      });
    if (picture === "spike") {
      for (let k = 0; k < leaves; k++)
        s.card(x, 0.02, z, size * 0.95, size, turn + 0.7 + (k * Math.PI) / 2, {
          picture,
          color: bloom,
          shade: 0.8,
          soft: 1,
        });
      return;
    }
    for (let k = 0; k < (level ? 1 : 3); k++) {
      const a = turn + (k * Math.PI * 2) / 3;
      s.card(x + Math.sin(a) * size * 0.16, size * 0.36, z + Math.cos(a) * size * 0.16, size * 0.82, size * 0.6, a, {
        picture,
        color: bloom,
        lean: level ? 0 : 0.55,
        shade: 0.92,
        soft: 1,
      });
    }
  }

  // A stretch of mixed border, 1.4 m long: a small shrub, three or four clumps and a skirt of leaves.
  border(s, level, v) {
    const r = (k) => hash(v, k, 54);
    const shrub = -0.42 + 0.84 * r(1);
    if (level === 2) {
      s.card(0, 0, 0.05, 1.4, 0.4, 0, { picture: "sprig", color: this.green(v), out: [0, 1, -0.5], soft: 1 });
      s.card(0.1, 0.16, -0.06, 1.1, 0.3, 0, {
        picture: "bloom",
        color: this.blooms[v % this.blooms.length],
        out: [0, 1, -0.5],
        soft: 1,
      });
      return;
    }
    s.mound(shrub, 0.12, 0.27, 0.24, 0.36 + 0.08 * r(2), {
      color: this.green(v),
      seed: v,
      sides: level ? 5 : 7,
      rings: level ? 1 : 2,
    });
    if (!level) {
      for (let k = 0; k < 4; k++) {
        const a = k * 1.6 + r(3) * 3;
        s.card(shrub + Math.cos(a) * 0.15, 0.08, 0.12 + Math.sin(a) * 0.13, 0.36, 0.34, a, {
          picture: "sprig",
          color: this.green(v, 1),
          out: [Math.cos(a), 1.2, Math.sin(a)],
          lean: 0.3,
          soft: 0.4,
        });
      }
      s.mound(0, 0, 0.68, 0.36, 0.1, {
        color: this.green(v, 2).map((c) => c * 0.8),
        seed: v + 9,
        sides: 8,
        rings: 1,
        foot: 1,
        soft: 1,
      });
    }
    const spots = [-0.5, -0.17, 0.17, 0.5].filter((x) => Math.abs(x - shrub) > 0.2);
    for (const [k, x] of spots.entries())
      s && this.clump(s, x, -0.1 + 0.2 * (r(10 + k) - 0.5), 0.36 + 0.1 * r(20 + k), v + (k >> 1), level, k);
  }

  // Edging plants: a low mat with one colour running through it.
  low(s, level, v) {
    const r = (k) => hash(v, k, 55);
    const leaf = this.green(v, 1);
    if (level === 2) {
      s.card(0, 0, 0, 1.35, 0.28, 0, { picture: "sprig", color: leaf, out: [0, 1, -0.5], soft: 1 });
      return;
    }
    s.mound(0, 0, 0.66, 0.36, 0.16, { color: leaf, seed: v + 20, sides: level ? 5 : 8, rings: 1, foot: 0.96, soft: 1 });
    const broad = v % 3 === 2;
    for (let k = 0; k < (level ? 2 : 5); k++) {
      const x = level ? -0.3 + k * 0.6 : -0.52 + k * 0.26;
      const z = 0.16 * (r(k) - 0.5);
      if (broad) {
        s.card(x, 0, z, 0.42, 0.32, r(k + 5) * 3, { picture: "broad", color: this.green(v, k), soft: 1 });
        if (!level)
          s.card(x, 0, z, 0.42, 0.3, r(k + 5) * 3 + 1.6, { picture: "broad", color: this.green(v, k), soft: 1 });
      } else
        s.card(x, 0.07, z, 0.4, 0.24, (r(k + 5) - 0.5) * 1.6, {
          picture: "bloom",
          color: this.blooms[(v + (k & 1)) % this.blooms.length],
          lean: 0.35,
          shade: 0.9,
          soft: 1,
        });
    }
  }

  // Prairie and seaside planting: grasses with daisies and spikes standing in them.
  wild(s, level, v) {
    const r = (k) => hash(v, k, 56);
    const straw = [this.green(v)[0] * 1.5 + 0.05, this.green(v)[1] * 1.15 + 0.03, this.green(v)[2]];
    if (level === 2) {
      s.card(0, 0, 0, 1.4, 0.44, 0, { picture: "blades", color: straw, out: [0, 1, -0.4], soft: 1 });
      return;
    }
    const n = level ? 2 : 5;
    for (let k = 0; k < n; k++) {
      const x = -0.55 + (1.1 * (k + 0.5)) / n,
        z = 0.5 * (r(k) - 0.5);
      for (let t = 0; t < (level ? 1 : 2); t++)
        s.card(x, 0, z, 0.56, 0.4 + 0.1 * r(k + 8), r(k + 4) * 3 + t * 1.5, {
          picture: "blades",
          color: k & 1 ? straw : this.green(v, 1),
          soft: 1,
        });
    }
    for (let k = 0; k < (level ? 1 : 3); k++)
      s.card(-0.36 + k * 0.36, 0.14, 0.3 * (r(k + 12) - 0.5), 0.46, 0.34, (r(k + 14) - 0.5) * 1.4, {
        picture: (v + k) % 3 ? "daisy" : "spike",
        color: this.blooms[(v + k) % this.blooms.length],
        lean: 0.18,
        shade: 0.85,
        soft: 1,
      });
  }

  bush(s, level, v) {
    const color = this.green(v);
    const tall = 0.78;
    if (level === 2) {
      s.mound(0, 0, 0.5, 0.5, tall, { color, seed: v + 30, sides: 5, rings: 1, foot: 1 });
      return;
    }
    s.mound(0, 0, 0.46, 0.46, tall, { color, seed: v + 30, sides: level ? 6 : 9, rings: level ? 2 : 3, soft: 0.1 });
    const n = level ? 4 : 13;
    for (let k = 0; k < n; k++) {
      const a = k * 2.4,
        up = level ? 0.35 : 0.08 + 0.5 * (k / n);
      const out = 0.36 * Math.cos(up * 1.5);
      s.card(Math.cos(a) * out, up * 0.8, Math.sin(a) * out, 0.5, 0.42, Math.PI / 2 - a, {
        picture: "sprig",
        color: this.green(v, k & 1).map((c) => c * (0.8 + 0.5 * (k / n))),
        lean: 0.45,
        out: [Math.cos(a), 0.6 + up * 1.4, Math.sin(a)],
        soft: 0.1,
      });
    }
    // half the shrubs are in flower
    if (v % 2 === 0)
      for (let k = 0; k < (level ? 2 : 6); k++) {
        const a = k * 2.2 + 0.6,
          up = 0.3 + 0.36 * hash(v, k, 57);
        const out = 0.45 * Math.cos(up * 1.3);
        s.card(Math.cos(a) * out, up * 0.82, Math.sin(a) * out, 0.34, 0.3, Math.PI / 2 - a, {
          picture: "bloom",
          color: this.blooms[(v >> 1) % this.blooms.length],
          lean: 0.5,
          out: [Math.cos(a), 1, Math.sin(a)],
          shade: 0.9,
          soft: 0.1,
        });
      }
  }

  ball(s, level, v) {
    const color = this.green(v, 2).map((c) => c * 0.94);
    s.mound(0, 0, 0.39, 0.39, 0.76, {
      color,
      seed: v + 60,
      sides: [10, 6, 5][level],
      rings: [4, 2, 1][level],
      foot: 0.72,
      soft: 0,
    });
  }

  grass(s, level, v) {
    const color = [this.green(v)[0] * 1.7 + 0.06, this.green(v)[1] * 1.3 + 0.05, this.green(v)[2] * 1.1 + 0.01];
    const n = [5, 2, 1][level];
    for (let k = 0; k < n; k++)
      s.card(0, 0, 0, 0.86, 0.8 + 0.08 * hash(v, k, 58), (k * Math.PI) / n + v, {
        picture: "blades",
        color,
        shade: 0.6,
        soft: 0.5,
      });
    if (!level)
      for (let k = 0; k < 3; k++)
        s.card(0, 0.3, 0, 0.5, 0.58, k * 1.05 + v, { picture: "spike", color: [0.72, 0.6, 0.42], soft: 0.5 });
  }

  rock(s, level, v) {
    const sides = [8, 6, 5][level];
    s.mound(0, 0, 0.44, 0.34, 0.36 + 0.05 * (v % 2), {
      color: this.stone.map((c) => c * 1.3),
      seed: v + 70,
      sides,
      rings: level === 2 ? 1 : 2,
      foot: 1,
      soft: 0,
      picture: "plain",
    });
    if (!level)
      s.mound(0.36, -0.2, 0.15, 0.13, 0.15, {
        color: this.stone.map((c) => c * 1.15),
        seed: v + 75,
        sides: 6,
        rings: 1,
        foot: 1,
        soft: 0,
        picture: "plain",
      });
  }

  // A raised vegetable bed in cedar.
  veg(s, level, v) {
    const cedar = linear(0x9c6f47);
    const look = { picture: "wood", color: cedar, shade: 0.75 };
    s.block(-1.2, 1.2, 0, 0.36, -0.55, 0.55, { ...look, faces: "fblr" });
    s.quad([-1.2, 0.35, 0.55], [1.2, 0.35, 0.55], [1.2, 0.35, -0.55], [-1.2, 0.35, -0.55], { color: SOIL });
    if (!level)
      for (const [x0, x1, z0, z1] of [
        [-1.2, 1.2, -0.55, -0.47],
        [-1.2, 1.2, 0.47, 0.55],
      ])
        s.quad([x0, 0.362, z1], [x1, 0.362, z1], [x1, 0.362, z0], [x0, 0.362, z0], { ...look, shade: 1 });
    const n = [7, 4, 2][level];
    for (let k = 0; k < n; k++) {
      const x = -1 + (2 * (k + 0.5)) / n;
      const crop = (k + v) % 3;
      for (const z of level ? [0] : [-0.24, 0.24]) {
        const leaf = this.green(crop + v, 1);
        s.card(x, 0.34, z, level ? 0.7 : 0.4, 0.3 + 0.12 * hash(k, v, 59), hash(k, z > 0 ? 1 : 2, 60) * 3, {
          picture: crop === 1 ? "broad" : crop === 2 ? "blades" : "sprig",
          color: crop === 1 ? [leaf[0] * 0.8, leaf[1], leaf[2] * 1.5] : leaf,
          soft: 0.6,
        });
      }
    }
  }

  // A square planter by a shop door.
  planter(s, level, v) {
    const pot = [linear(0x6b6c6c), linear(0x8f8a80), linear(0x5a4636), linear(0x3c4144)][v % 4];
    const a = 0.27,
      b = 0.33,
      top = 0.46;
    const ring = [
      [1, -1],
      [-1, -1],
      [-1, 1],
      [1, 1],
    ];
    for (let k = 0; k < 4; k++) {
      const [x0, z0] = ring[k],
        [x1, z1] = ring[(k + 1) % 4];
      s.quad([x0 * a, 0, z0 * a], [x1 * a, 0, z1 * a], [x1 * b, top, z1 * b], [x0 * b, top, z0 * b], {
        color: pot,
        shade: 0.75,
      });
    }
    s.quad([-b, top, b], [b, top, b], [b, top, -b], [-b, top, -b], { color: SOIL });
    if (level < 2 && v % 2) {
      for (const x of [-0.14, 0.14]) this.clumpAt(s, x, top, v + (x > 0 ? 1 : 0), level);
      return;
    }
    s.mound(0, 0, 0.3, 0.3, 0.46, {
      y: top - 0.02,
      color: this.green(v, 1),
      seed: v + 80,
      sides: level ? 5 : 8,
      rings: level ? 1 : 3,
      soft: 0,
    });
  }

  clumpAt(s, x, y, v, level) {
    for (let k = 0; k < (level ? 1 : 2); k++)
      s.card(x, y - 0.02, 0, 0.5, 0.34, k * 1.57 + 0.4, { picture: "sprig", color: this.green(v), soft: 0 });
    for (let k = 0; k < (level ? 1 : 3); k++)
      s.card(x, y + 0.12, 0, 0.42, 0.32, k * 2.1, {
        picture: "bloom",
        color: this.blooms[v % this.blooms.length],
        lean: 0.45,
        shade: 0.92,
        soft: 0,
      });
  }

  bench(s, level) {
    const wood = { picture: "wood", color: linear(0xa97c50), shade: 0.8 };
    if (level === 2) return;
    s.block(-0.8, 0.8, 0.41, 0.46, -0.22, 0.2, { ...wood, faces: level ? "ft" : "fblrt" });
    s.block(-0.8, 0.8, 0.56, 0.78, 0.2, 0.24, { ...wood, faces: level ? "ft" : "fblrt" });
    if (level) return;
    const iron = linear(0x2c3033);
    for (const x of [-0.6, 0.6]) {
      s.block(x - 0.03, x + 0.03, 0, 0.41, -0.19, -0.13, { color: iron });
      s.block(x - 0.03, x + 0.03, 0, 0.6, 0.17, 0.23, { color: iron });
    }
  }

  // A concrete wheel stop.
  stop(s, level) {
    if (level === 2) return;
    const look = { color: linear(0xc4c1b8), shade: 0.85 };
    const a = 0.075,
      b = 0.05,
      top = 0.125;
    s.quad([0.9, 0, -a], [-0.9, 0, -a], [-0.88, top, -b], [0.88, top, -b], look);
    s.quad([-0.9, 0, a], [0.9, 0, a], [0.88, top, b], [-0.88, top, b], look);
    s.quad([-0.88, top, b], [0.88, top, b], [0.88, top, -b], [-0.88, top, -b], { ...look, shade: 1 });
    if (level) return;
    s.quad([-0.9, 0, -a], [-0.9, 0, a], [-0.88, top, b], [-0.88, top, -b], look);
    s.quad([0.9, 0, a], [0.9, 0, -a], [0.88, top, -b], [0.88, top, b], look);
  }
}

export const KIT_KINDS = Object.keys(PIECES);

// Replaces text in a shader. Three and the other patches own that text, so an edit that no longer finds it
// says so (and scripts/test_yards.mjs fails).
export function shaderEdits(source, edits) {
  for (const [from, to] of edits) {
    if (!source.includes(from)) console.warn(`yards: no "${from}" in the shader to edit`);
    source = source.replace(from, () => to);
  }
  return source;
}

// Snow presses soft plants down before it covers them, in the picture and in their shadows.
const pressed = (source) =>
  shaderEdits(source, [
    ["#include <common>", "#include <common>\nattribute float soft;\nuniform float uSnow;"],
    ["#include <begin_vertex>", "#include <begin_vertex>\ntransformed.y *= 1.0 - 0.95 * min( uSnow, 0.8 ) * soft;"],
  ]);

// Cut-out leaves keep the light of their clump on both faces (as the tree crowns do).
function yardShader(material, snow) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.uSnow = snow;
    shader.vertexShader = pressed(shader.vertexShader);
    shader.fragmentShader = shaderEdits(shader.fragmentShader, [
      ["#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= vColor.rgb;"],
      ["#include <color_fragment>", ""],
      [
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
          nonPerturbedNormal = normal;
        #endif`,
      ],
    ]);
  };
  material.customProgramCacheKey = () => `yard-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

// One material for every piece, and the depth material that cuts the same holes in its shadow. `pixels`: the
// atlas, if atlasSteps has painted it already.
export function* yardMaterialSteps(pixels = null) {
  if (!pixels) {
    pixels = yield* atlasSteps();
    yield;
  }
  const map = cutoutTexture(pixels, LEAF_CUTOFF);
  const cut = { map, alphaTest: LEAF_CUTOFF, side: THREE.DoubleSide };
  const material = snowable(
    new THREE.MeshStandardMaterial({
      ...cut,
      vertexColors: true,
      roughness: 0.86,
      alphaToCoverage: true,
      // (covered samples replace the colour but keep the picture opaque: see trees.js)
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    }),
    "leaf",
  );
  material.name = "Yards";
  material.userData.coverageEdges = true;
  const snow = material.userData.snow;
  yardShader(material, snow);
  // (fences, hedges, sheds and play sets take the nearest street lamps as the house fronts do: night-lights.js)
  facadeLit(material);
  const depth = new THREE.MeshDepthMaterial({ ...cut, depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uSnow = snow;
    shader.vertexShader = pressed(shader.vertexShader);
  };
  depth.customProgramCacheKey = () => "yard-depth";
  return { material, depth };
}
