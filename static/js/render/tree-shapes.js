// The shapes of the street and yard trees (trees.js draws them). Each species is a set of leafy clumps on the
// limbs that carry them, so its crown has layers, gaps and an outline of its own; in winter the same limbs
// stand bare, with finer branches and sprays of twigs. Everything is in unit space: a broadleaf crown reaches
// about 1 from its middle and forks at FORK_Y, a trunk is 1 tall, and a conifer is 1 tall and reaches 1 across.
//
// Three levels of detail and a plainer one for lighter presets. A level draws the first part of one list of
// cards, and the vertex shader (trees.js leafVertex) shrinks the others away and grows those it keeps before the
// level changes, so nothing pops. `aLeaf` tells it how: a corner's offset from the middle of its card, and a code.
import * as THREE from "three";
import { TREE_COLUMNS, TREE_PICTURES, TREE_ROWS } from "../paint/tree-atlas.js";

export const VARIANTS = 2;
export const FORK_Y = -0.64; // where the trunk forks, in crown space
export const LEAN = 0.145; // how far the fork stands from the root, for a trunk 1 wide
// How wide a conifer is to its height, on average.
export const CONIFER_SLENDER = 0.26;
const K = CONIFER_SLENDER;

// A card's code: how large it has grown (0: gone) when its level ends, plus BAND for the second switch.
export const BAND = 16;

// clumps: [ring size, distance out, height, radius, half height], ...  vase: its limbs all rise from the fork
// rather than from a stem. leaf: its picture. cards: how many near the camera, and how wide. tint: leaf colours
// in summer and as they turn. bark: its colour. spread, reach: how wide and tall it grows for its size.
export const SPECIES = {
  maple: {
    clumps: [
      [1, 0, 0.66, 0.42, 0.3],
      [5, 0.47, 0.32, 0.4, 0.32],
      [6, 0.66, -0.12, 0.36, 0.29],
      [4, 0.42, -0.5, 0.32, 0.22],
      [2, 0.86, 0.12, 0.2, 0.16],
    ],
    leaf: "broad",
    cards: 176,
    size: 0.41,
    tint: [0x668a3c, 0x5d8238, 0x729443],
    turn: [0xc4622c, 0xd08a2e, 0xb0482c],
    bark: 0x9a8c7e,
    spread: 1.02,
    reach: 0.96,
  },
  elm: {
    clumps: [
      [6, 0.66, 0.44, 0.35, 0.22],
      [4, 0.27, 0.68, 0.34, 0.24],
      [6, 0.86, 0.06, 0.24, 0.21],
      [3, 0.36, 0.08, 0.25, 0.19],
    ],
    vase: true,
    leaf: "fine",
    cards: 172,
    size: 0.4,
    tint: [0x6d8f42, 0x62863c],
    turn: [0xd8b445, 0xc9a03a],
    bark: 0x8d8378,
    spread: 1.14,
    reach: 0.94,
  },
  ash: {
    clumps: [
      [1, 0, 0.84, 0.28, 0.26],
      [4, 0.36, 0.45, 0.33, 0.27],
      [5, 0.54, 0.02, 0.33, 0.25],
      [4, 0.42, -0.46, 0.29, 0.2],
    ],
    leaf: "feather",
    cards: 160,
    size: 0.41,
    tint: [0x7a9a4e, 0x6f9146],
    turn: [0xdcb23c, 0xc98f34],
    bark: 0xa09a90,
    spread: 0.86,
    reach: 1.12,
  },
  cherry: {
    clumps: [
      [1, 0, 0.62, 0.32, 0.22],
      [4, 0.36, 0.36, 0.36, 0.26],
      [6, 0.66, -0.04, 0.34, 0.25],
      [3, 0.32, -0.34, 0.26, 0.17],
    ],
    vase: true,
    leaf: "fine",
    cards: 164,
    size: 0.42,
    tint: [0x628440, 0x6b8d45],
    turn: [0xc9763a, 0xb85a34],
    bark: 0x7d655a,
    spread: 1.06,
    reach: 0.84,
  },
  birch: {
    clumps: [
      [1, 0, 0.9, 0.21, 0.22],
      [3, 0.24, 0.62, 0.24, 0.24],
      [4, 0.38, 0.26, 0.26, 0.24],
      [4, 0.46, -0.12, 0.26, 0.23],
      [3, 0.38, -0.5, 0.23, 0.2],
    ],
    leaf: "fine",
    cards: 140,
    size: 0.36,
    tint: [0x8fab56, 0x84a24e],
    turn: [0xe0bb48, 0xd2a93c],
    bark: 0xe6e2da,
    spread: 0.82,
    reach: 1.16,
  },
  spruce: { conifer: true, tint: [0x54775a, 0x4a6e4c, 0x5c8069], bark: 0x86715f },
  // (its clumps are flat plates, their heights as shares of the tree's)
  pine: {
    conifer: true,
    clumps: [
      [1, 0, 0.98, 0.36, 0.22],
      [3, 0.34, 0.88, 0.38, 0.2],
      [4, 0.56, 0.73, 0.44, 0.19],
      [4, 0.62, 0.56, 0.42, 0.18],
      [2, 0.62, 0.4, 0.34, 0.15],
    ],
    leaf: "tuft",
    cards: 150,
    size: 0.5,
    tint: [0x6c8a50, 0x5f7f4c],
    bark: 0xa67c5e,
  },
};

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Collects the vertices of one shape. Leaves carry a shade and `aLeaf`; wood has neither.
class Mesh {
  constructor(leaves) {
    this.leaves = leaves;
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.color = [];
    this.leaf = [];
    this.index = [];
  }

  vertex(p, n, u, v, shade = 1, offset = null, code = 1) {
    this.position.push(p[0], p[1], p[2]);
    this.normal.push(...unit(n));
    this.uv.push(u, v);
    if (this.leaves) {
      const c = Array.isArray(shade) ? shade : [shade, shade, shade];
      this.color.push(c[0], c[1], c[2]);
      this.leaf.push(offset?.[0] ?? 0, offset?.[1] ?? 0, offset?.[2] ?? 0, code);
    }
    return this.position.length / 3 - 1;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.leaves) {
      g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
      g.setAttribute("aLeaf", new THREE.Float32BufferAttribute(this.leaf, 4));
    }
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }

  // A round, tapering limb through `points` ([x, y, z, radius]), its bark running along it.
  tube(points, sides, tile = 2) {
    const rows = [];
    let along = 0;
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)],
        b = points[Math.min(points.length - 1, i + 1)];
      const d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const side = unit(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])),
        over = cross(side, d);
      if (i) along += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1], p[2] - points[i - 1][2]);
      const row = [];
      for (let k = 0; k <= sides; k++) {
        const t = (k / sides) * TAU,
          c = Math.cos(t),
          s = Math.sin(t);
        const n = [side[0] * c + over[0] * s, side[1] * c + over[1] * s, side[2] * c + over[2] * s];
        row.push(this.vertex(add(p, n, p[3]), n, k / sides, along * tile));
      }
      rows.push(row);
    });
    for (let i = 1; i < rows.length; i++)
      for (let k = 0; k < sides; k++) {
        const [a, b, c, d] = [rows[i - 1][k], rows[i - 1][k + 1], rows[i][k + 1], rows[i][k]];
        this.index.push(a, b, c, a, c, d);
      }
    return this;
  }
}

// A place in one picture of the atlas.
const at = ([col, row], u, v) => [(col + 0.012 + 0.976 * u) / TREE_COLUMNS, (row + 0.012 + 0.976 * v) / TREE_ROWS];

// --- broadleaf trees ---

const skeletons = new Map();
// The clumps of one tree, the limb to each, and its cards in the order the levels take them.
function skeleton(name, variant) {
  const key = `${name}:${variant}`;
  if (skeletons.has(key)) return skeletons.get(key);
  const spec = SPECIES[name];
  const rnd = mulberry(variant * 7919 + 131 * Object.keys(SPECIES).indexOf(name) + 13);
  const clumps = [];
  const tall = spec.conifer ? 1 / K : 1; // (a pine's heights: see squeezed)
  for (const [n, out, height, r, h] of spec.clumps) {
    const y = height * tall;
    const turn = rnd() * TAU;
    for (let k = 0; k < n; k++) {
      const a = turn + ((k + 0.35 * (rnd() - 0.5)) / n) * TAU,
        d = out * (0.88 + 0.24 * rnd());
      clumps.push({
        at: [Math.cos(a) * d, y + (rnd() - 0.5) * (spec.conifer ? 0.34 : 0.16), Math.sin(a) * d],
        r: r * (0.88 + 0.24 * rnd()),
        h: h * (0.88 + 0.24 * rnd()),
      });
    }
  }
  const crownTop = Math.max(...clumps.map((c) => c.at[1]));
  // Each limb leaves the stem below its clump and bends up into it; a vase's all leave the fork.
  for (const c of clumps) {
    const [x, y, z] = c.at;
    const out = Math.hypot(x, z);
    const from = spec.vase
      ? FORK_Y
      : Math.max(spec.conifer ? 0.3 : FORK_Y, y - 0.3 - (spec.conifer ? 0.2 : 0.55) * out);
    c.root = [x * 0.02, from, z * 0.02];
    const bow = spec.vase ? 0.34 : 0.62;
    c.bow = [x * bow, lerp(from, y, spec.vase ? 0.62 : 0.34) + (rnd() - 0.5) * 0.05, z * bow];
    c.thick = spec.conifer ? 0.034 : 0.017 + 0.045 * c.r;
  }
  // Cards on each clump by its surface, dealt in turn so every level keeps a share of every clump.
  const area = clumps.reduce((sum, c) => sum + c.r * (c.r + c.h), 0);
  const cards = [];
  for (const c of clumps) {
    const n = Math.max(3, Math.round((spec.cards * c.r * (c.r + c.h)) / area));
    const outward = unit([c.at[0], c.at[1] * 0.6 + 0.1, c.at[2]]);
    for (let k = 0; k < n; k++) {
      let d = unit([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]);
      d = unit([d[0] + outward[0] * 0.5, d[1] + outward[1] * 0.5 + 0.18, d[2] + outward[2] * 0.5]);
      const deep = 0.6 + 0.4 * Math.sqrt(rnd());
      const middle = [c.at[0] + d[0] * c.r * deep, c.at[1] + d[1] * c.h * deep, c.at[2] + d[2] * c.r * deep];
      const lift = spec.conifer ? 1.1 : 0.35; // (a pine's plates lie flatter)
      const facing = unit([
        d[0] * 0.7 + rnd() * 1.7 - 0.85,
        d[1] * 0.7 + rnd() * 1.5 - 0.75 + lift,
        d[2] * 0.7 + rnd() * 1.7 - 0.85,
      ]);
      const right = unit(cross(facing, unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5])));
      cards.push({
        c,
        middle,
        facing,
        right,
        up: cross(facing, right),
        size: spec.size * (0.84 + 0.32 * rnd()),
        tone: 0.92 + 0.16 * rnd(),
        warm: rnd(),
        rank: (k + 0.5) / n + 1e-4 * rnd(),
      });
    }
  }
  cards.sort((a, b) => a.rank - b.rank);
  const made = { spec, clumps, cards, crownTop };
  skeletons.set(key, made);
  return made;
}

// The share of the cards each level keeps, and how much larger they are drawn there.
const KEEP = [1, 0.42, 0.16, 0.03];
const GROW = [1, 1.34, 1.95, 3];

// How light a leaf is by where it hangs: shaded low and deep in the crown and under its own clump.
function shadeOf(p, c, tall) {
  const up = (p[1] - c.at[1]) / c.h,
    out = tall ? 0.5 + Math.hypot(p[0], p[2]) : Math.hypot(p[0], p[1] * 0.9, p[2]);
  return (0.68 + 0.32 * smooth(-0.9, 0.5, up)) * (0.74 + 0.26 * smooth(0.25, 0.85, out));
}

// Shading follows the clump, and the crown as a whole.
function leafNormal(p, c, tall) {
  const own = unit([(p[0] - c.at[0]) / c.r, (p[1] - c.at[1]) / c.h + 0.25, (p[2] - c.at[2]) / c.r]),
    whole = unit([p[0], tall ? 0.6 : p[1] + 0.15, p[2]]);
  return add([own[0] * 0.62, own[1] * 0.62, own[2] * 0.62], whole, 0.5);
}

// The lowest a crown's leaves hang: trees.js broadleafForm keeps 1.24 clear.
const LOWEST = -1.2;

function crown(name, variant, level) {
  const { spec, clumps, cards } = skeleton(name, variant);
  const m = new Mesh(true);
  const picture = TREE_PICTURES[spec.leaf],
    tall = !!spec.conifer;
  // (a card's rank says which level is its last)
  const count = (share) => Math.max(5, Math.round(cards.length * share));
  const kept = cards.slice(0, count(KEEP[level]));
  const largest = (i) => GROW[KEEP.findLastIndex((share) => i < count(share))];
  const next = level < 2 ? count(KEEP[level + 1]) : Infinity;
  kept.forEach((card, i) => {
    const half = (card.size * GROW[level]) / 2;
    // (which switch it changes for, and how far it grows by then)
    const grows = level >= 2 ? 1 : i < next ? GROW[level + 1] / GROW[level] : 0;
    const code = level >= 2 ? 1 : level * BAND + grows;
    const first = m.position.length / 3;
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].forEach(([a, b]) => {
      // (folded along a diagonal, so a card has some depth from every side)
      let offset = add([0, 0, 0], card.right, a * half);
      offset = add(offset, card.up, b * half);
      offset = add(offset, card.facing, a * b * half * 0.22);
      // (clear of LOWEST at its largest, and in proportion before)
      if (!tall) offset[1] = Math.max(offset[1], ((LOWEST - card.middle[1]) * GROW[level]) / largest(i));
      const p = add(card.middle, offset);
      const s = shadeOf(p, card.c, tall) * card.tone;
      m.vertex(
        p,
        leafNormal(p, card.c, tall),
        ...at(picture, (a + 1) / 2, (b + 1) / 2),
        [s * (1 + 0.07 * card.warm), s, s * (1 - 0.12 * card.warm)],
        offset,
        code,
      );
    });
    m.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  });
  // Deep shade inside the larger clumps, cut by the leaves' own gaps so some sky still shows through. From afar
  // too few cards are left to hide a solid's straight edges, so crossed pictures of leaves fill the middle.
  if (level >= 2 && !tall) {
    const c = { at: [0, 0.1, 0], r: 0.84, h: 0.76 };
    for (let k = 0; k < 4; k++) {
      const turn = 0.4 + (k * Math.PI) / 3;
      const across = k < 3 ? [Math.cos(turn), 0, Math.sin(turn)] : [1, 0, 0],
        up = k < 3 ? [0, 1, 0] : [0, 0, 1];
      const first = m.position.length / 3;
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const p = c.at.map((v, i) => v + a * across[i] * c.r + b * up[i] * (i === 1 ? c.h : c.r));
        m.vertex(p, leafNormal(p, c, tall), ...at(picture, (a + 1) / 2, (b + 1) / 2), shadeOf(p, c, tall) * 0.82);
      }
      m.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  }
  for (const c of level < 2 ? clumps.filter((c) => c.r > 0.3) : []) {
    const k = 0.66;
    const points = [
      [1, 0, 0],
      [0, 0, 1],
      [-1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
      [0, -1, 0],
    ];
    const first = m.position.length / 3;
    points.forEach((d, i) => {
      const p = [c.at[0] + d[0] * c.r * k, c.at[1] + d[1] * c.h * k, c.at[2] + d[2] * c.r * k];
      const uv = i < 4 ? [0.24 + 0.17 * i, 0.5] : [0.5, i === 4 ? 0.78 : 0.22];
      m.vertex(p, leafNormal(p, c, tall), ...at(picture, ...uv), shadeOf(p, c, tall) * 0.74);
    });
    for (let i = 0; i < 4; i++) {
      const [a, b] = [first + i, first + ((i + 1) % 4)];
      m.index.push(a, first + 4, b, b, first + 5, a);
    }
  }
  return tall ? squeezed(m) : m.geometry();
}

// The sprays of twigs a bare crown ends in: upright fans round the end of each limb and partway along it.
function twigs(name, variant, level) {
  const { spec, clumps } = skeleton(name, variant);
  const rnd = mulberry(variant * 104729 + 7);
  const m = new Mesh(true);
  const picture = TREE_PICTURES.twigs;
  const fans = [];
  if (level < 2) {
    for (const c of clumps) {
      const along = unit([c.at[0] - c.bow[0], c.at[1] - c.bow[1], c.at[2] - c.bow[2]]);
      const n = 3;
      for (let k = 0; k < n; k++) {
        const back = k === n - 1 ? 0.75 : 0.18 * k;
        const turn = rnd() * TAU;
        fans.push({
          foot: add(c.at, along, -c.r * (0.45 + back)),
          up: unit([
            along[0] * 0.75 + Math.cos(turn) * 0.55,
            along[1] * 0.75 + 0.5,
            along[2] * 0.75 + Math.sin(turn) * 0.55,
          ]),
          turn: turn + 1.1,
          long: c.r * (1.75 + 0.5 * rnd()) * (spec.leaf === "broad" ? 1 : 1.08),
          late: k % 2 === 1,
        });
      }
    }
  } else {
    // from afar, a few fans of the whole crown
    for (let k = 0; k < (level === 2 ? 5 : 3); k++) {
      const a = (k / (level === 2 ? 5 : 3)) * Math.PI + rnd();
      fans.push({ foot: [0, FORK_Y, 0], up: [Math.cos(a * 2) * 0.12, 1, Math.sin(a * 2) * 0.12], turn: a, long: 1.62 });
    }
  }
  const next = level === 0 ? GROW[1] * 0.94 : 1;
  for (const { foot, up, turn, long, late } of fans) {
    if (level === 1 && late) continue;
    const scale = level === 1 ? next : 1;
    const across = unit(cross(up, [Math.cos(turn), 0.1, Math.sin(turn)]));
    const wide = long * (level < 2 ? 0.96 : 1.12) * scale,
      tall = long * scale;
    const middle = add(foot, up, long / 2);
    const code = level === 0 ? (late ? 0 : next) : 1;
    const first = m.position.length / 3;
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].forEach(([a, b]) => {
      const offset = add(
        [across[0] * a * wide * 0.5, across[1] * a * wide * 0.5, across[2] * a * wide * 0.5],
        up,
        b * tall * 0.5,
      );
      const p = add(middle, offset);
      m.vertex(p, [p[0], p[1] + 0.7, p[2]], ...at(picture, (a + 1) / 2, (b + 1) / 2), 1, offset, code);
    });
    m.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return m.geometry();
}

// The limbs from the fork into the crown. Summer hides most of them; winter shows the finer branches too.
function limbs(name, variant, level, winter) {
  if (level === 3 && !winter) return null;
  const { spec, clumps, crownTop } = skeleton(name, variant);
  const rnd = mulberry(variant * 15485863 + 3);
  const m = new Mesh(false);
  const sides = level === 0 ? 4 : 3;
  const lead = level >= 2 ? 0.03 : 0.052;
  if (!spec.vase && !spec.conifer) {
    const top = crownTop - 0.05;
    const stem = [
      [0, FORK_Y - 0.06, 0, lead],
      [0.015, lerp(FORK_Y, top, 0.45), -0.012, lead * 0.62],
      [0, top, 0, 0.007],
    ];
    m.tube(level >= 2 ? [stem[0], stem[2]] : stem, sides + (level === 0 ? 1 : 0));
  }
  const share = winter ? [1, 0.75, 0.34, 0.15][level] : spec.conifer ? [1, 0.8, 0, 0][level] : [0.62, 0.4, 0, 0][level];
  const own = [...clumps].sort((a, b) => b.r - a.r).slice(0, Math.round(clumps.length * share));
  for (const c of own) {
    const start = [c.root[0], c.root[1] - 0.03, c.root[2], c.thick];
    const bow = [...c.bow, c.thick * 0.66],
      end = [...c.at, 0.007];
    m.tube(level >= 2 ? [start, end] : [start, bow, end], sides);
    if (!winter || level > 0) continue;
    // two finer branches off the outer half
    for (const s of [-1, 1]) {
      const from = [lerp(bow[0], end[0], 0.25), lerp(bow[1], end[1], 0.25), lerp(bow[2], end[2], 0.25)];
      const d = unit([end[0] - bow[0], 0, end[2] - bow[2]]);
      const side = [-d[2] * s, 0.5 + 0.4 * rnd(), d[0] * s];
      const tip = add(add(from, side, c.r * (0.62 + 0.25 * rnd())), d, c.r * 0.5);
      m.tube(
        [
          [...from, c.thick * 0.42],
          [...tip, 0.005],
        ],
        3,
      );
    }
  }
  if (!m.index.length) return null;
  return spec.conifer ? squeezed(m) : m.geometry();
}

// --- trunks, 1 tall from the root to the fork, roots flaring at its foot ---

function trunk(level) {
  const m = new Mesh(false);
  // [height, radius]: past the fork it closes to a blunt shoulder between the limbs
  const rings = [
    [
      [0, 0.232],
      [0.035, 0.188],
      [0.13, 0.162],
      [0.55, 0.135],
      [1, 0.118],
      [1.06, 0.07],
    ],
    [
      [0, 0.215],
      [0.1, 0.165],
      [1.03, 0.115],
    ],
    [
      [0, 0.18],
      [1.05, 0.11],
    ],
  ][level];
  const sides = [9, 5, 3][level];
  const slope = 0.05; // (its sides lean in a little, so its normals look up a little)
  const rows = rings.map(([y, r], i) =>
    Array.from({ length: sides + 1 }, (_, k) => {
      const a = (k / sides) * TAU,
        c = Math.cos(a),
        s = Math.sin(a);
      const lobe = i === 0 && level === 0 ? 1 + 0.16 * Math.sin(a * 4 + 0.6) : 1;
      return m.vertex([c * r * lobe + LEAN * y, y, s * r * lobe], [c, slope, s], k / sides, y * 2.6);
    }),
  );
  for (let i = 1; i < rows.length; i++)
    for (let k = 0; k < sides; k++) {
      const [a, b, c, d] = [rows[i - 1][k], rows[i - 1][k + 1], rows[i][k + 1], rows[i][k]];
      m.index.push(a, c, b, a, d, c);
    }
  return m.geometry();
}

// A conifer's: one straight stem nearly to the top.
function mast(level) {
  const m = new Mesh(false);
  const points = [
    [0, 0, 0, 0.21],
    [0, 0.05, 0, 0.165],
    [0, 1, 0, 0.03],
  ];
  return m
    .tube(level === 0 ? points : [points[1], points[2]].map((p, i) => (i ? p : [0, 0, 0, 0.17])), [7, 5, 3][level])
    .geometry();
}

// --- conifers ---

// Conifers are laid out as wide as they are tall in metres (y runs to 1 / K), then squeezed to unit height, so
// that the tree's own scale turns their normals back into these.
function squeezed(m) {
  for (let i = 0; i < m.position.length; i += 3) {
    m.position[i + 1] *= K;
    const n = unit([m.normal[i] * K, m.normal[i + 1], m.normal[i + 2] * K]);
    [m.normal[i], m.normal[i + 1], m.normal[i + 2]] = n;
    if (m.leaves) m.leaf[(i / 3) * 4 + 1] *= K;
  }
  return m.geometry();
}

// Spruce: drooping boughs all round, shorter toward the leader, over a dark heart.
function spruce(variant, level) {
  const rnd = mulberry(variant * 3571 + 5);
  const m = new Mesh(true);
  const picture = TREE_PICTURES.bough;
  const H = 1 / K;
  const count = 96;
  for (let i = 0; i < count; i++) {
    const f = (i / (count - 1)) ** 1.12; // (more of them below, where they are longest)
    const reach = (1 - f) ** 0.8 * 0.92 + 0.12;
    const y = H * (0.09 + 0.86 * f) + 0.1 * (rnd() - 0.5);
    const a = i * 2.39996 + 0.5 * (rnd() - 0.5),
      long = reach * (0.8 + 0.34 * rnd()),
      sag = long * (0.26 + 0.2 * rnd()),
      tone = (0.78 + 0.22 * f) * (0.9 + 0.2 * rnd());
    if (level === 2 && i % 3) continue;
    const c = Math.cos(a),
      s = Math.sin(a);
    const wide = (level === 2 ? 1.7 : 1) * (long * 0.62 + 0.14);
    // [out, up, half width, along the picture]
    const rows = [
      [0.02, long * 0.3 + 0.08, wide * 0.42, 0.02],
      [long * 0.55, long * 0.3 - sag * 0.4, wide * 0.5, 0.5],
      [long, long * 0.24 - sag, wide * 0.44, 1],
    ];
    const own = level === 0 ? rows : [rows[0], rows[2]];
    const first = m.position.length / 3;
    for (const [out, up, half, v] of own)
      for (const side of [-1, 1]) {
        // (its sides hang below its stem)
        const p = [c * out - s * side * half, y + up - (v > 0.3 ? 0.16 * wide : 0.04), s * out + c * side * half];
        const shade = tone * lerp(0.5, 1.06, smooth(0, 0.75, v));
        m.vertex(
          p,
          [c * 0.72 - s * side * 0.2, 0.66, s * 0.72 + c * side * 0.2],
          ...at(picture, (side + 1) / 2, v),
          shade,
        );
      }
    for (let k = 0; k + 1 < own.length; k++) {
      const [p, q, r, w] = [first + k * 2, first + k * 2 + 1, first + k * 2 + 2, first + k * 2 + 3];
      m.index.push(p, q, w, p, w, r);
    }
  }
  // the leader, and the shade round the stem
  const sides = level === 0 ? 7 : 4;
  const ring = [];
  for (let k = 0; k <= sides; k++) {
    const a = (k / sides) * TAU;
    ring.push(
      m.vertex(
        [Math.cos(a) * 0.3, H * 0.1, Math.sin(a) * 0.3],
        [Math.cos(a), 0.5, Math.sin(a)],
        ...at(picture, 0.38 + (0.24 * k) / sides, 0.14),
        0.46,
      ),
    );
  }
  const top = m.vertex([0, H * 1.05, 0], [0, 1, 0], ...at(picture, 0.5, 0.6), 0.9);
  for (let k = 0; k < sides; k++) m.index.push(ring[k], top, ring[k + 1]);
  return squeezed(m);
}

// --- all of them, each made once ---

const made = new Map();
const once = (key, make) => {
  if (!made.has(key)) made.set(key, make());
  return made.get(key);
};

// The levels of a part of a tree, near to far, as geometries (or null to draw nothing), and `low`: what a
// lighter preset draws far off. `winter` gives the same part under snow; conifers and trunks keep theirs.
export function treeLevels(part, species = "", variant = 0, winter = false) {
  const conifer = !!SPECIES[species]?.conifer;
  // (all broadleaf trunks are one shape, and all conifers' another; neither they nor a conifer change with the season)
  if (part === "trunk") [species, variant, winter] = [conifer ? "spruce" : "maple", 0, false];
  if (conifer) winter = false;
  return once(`${part}:${species}:${variant}:${winter}`, () => {
    const level = {
      trunk: conifer ? mast : trunk,
      limbs: (k) => (species === "spruce" ? null : limbs(species, variant, k, winter)),
      crown: (k) => (species === "spruce" ? spruce(variant, k) : (winter ? twigs : crown)(species, variant, k)),
    }[part];
    const levels = [0, 1, 2].map(level);
    levels.low = part !== "trunk" && species !== "spruce" ? level(3) : levels[2];
    return levels;
  });
}
