// A person's body and clothes as one skinned skin, built from their traits and outfit (person-look.js).
//
// Everything is lofted from rings in the bind pose: standing at the origin facing +x, 1.82 m to the crown,
// arms straight down (y up, +z the right-hand side). A vertex follows one bone or shares two, so knees,
// elbows, hips and coats bend instead of sliding apart. The vertex colour carries the cloth's colour, darker
// where the body shades itself, and in its alpha what it is made of (KIND, read by person-material.js).
//
// Three runs of triangles follow one another in the index: the figure seen near, the open umbrella, and a
// plain figure for the distance. A draw range picks any of the four that can be asked for.
import * as THREE from "three";
import { BALL, HIP, HIP_OUT } from "./walk-cycle.js";
export { BALL, HIP_OUT };

export const WAIST = 1.1;
export const NECK = 1.6;
export const SHOULDER = 1.48;
export const UPPER_ARM = 0.29;
export const ELBOW_TO_PALM = 0.28;
// Where the right palm holds an umbrella's shaft (ahead of the shoulder, and its height).
export const SHAFT = [0.2115, 1.282];

// Bones, in the order the rig (people.js) makes them.
export const BONE = { body: 0, chest: 1, neck: 2, left: 3, right: 9 };
const limb = (side) => {
  const first = side < 0 ? BONE.left : BONE.right;
  return { hip: first, knee: first + 1, ankle: first + 2, toe: first + 3, shoulder: first + 4, elbow: first + 5 };
};
export const limbBones = limb;

// What a surface is made of, in steps of 20 in the colour's alpha.
export const KIND = {
  glow: 20,
  eye: 40,
  reflect: 60,
  rubber: 80,
  leather: 100,
  hair: 120,
  skin: 140,
  puffer: 160,
  knit: 180,
  denim: 200,
  stripe: 220,
  plaid: 240,
  cloth: 255,
};

const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const bump = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));

const linear = new Map();
const scratch = new THREE.Color();
function rgb(hex) {
  let c = linear.get(hex);
  if (!c) linear.set(hex, (c = scratch.setHex(hex).toArray()));
  return c;
}
export const mixHex = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
const luma = (hex) => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// Collects vertices and triangles; the buffers are reused from one person to the next.
class Skin {
  constructor() {
    this.position = new Float32Array(3 * 6000);
    this.normal = new Float32Array(3 * 6000);
    this.color = new Uint16Array(4 * 6000);
    this.bones = new Uint8Array(4 * 6000);
    this.weights = new Uint8Array(4 * 6000);
    this.index = new Uint16Array(3 * 12000);
    this.reset();
  }

  reset() {
    this.vertices = this.corners = 0;
    this.partVertex = this.partCorner = 0;
    this.paint(0xffffff);
    this.on(BONE.body);
    this.move = null;
    this.dust = 0;
  }

  paint(hex, kind = KIND.cloth) {
    this.ink = rgb(hex);
    this.kind = kind;
    return this;
  }

  on(a, b = a, share = 0) {
    this.a = a;
    this.b = b;
    this.share = share;
    return this;
  }

  vertex(x, y, z, shade = 1) {
    const v = this.vertices++;
    if (this.move) [x, y, z] = this.move(x, y, z);
    this.position[v * 3] = x;
    this.position[v * 3 + 1] = y;
    this.position[v * 3 + 2] = z;
    for (let i = 0; i < 3; i++) this.color[v * 4 + i] = Math.min(65535, this.ink[i] * shade * 65535);
    this.color[v * 4 + 3] = this.kind * 257;
    const share = Math.round(clamp(this.share) * 255);
    this.bones[v * 4] = this.a;
    this.bones[v * 4 + 1] = this.b;
    this.bones[v * 4 + 2] = this.bones[v * 4 + 3] = 0;
    this.weights[v * 4] = 255 - share;
    this.weights[v * 4 + 1] = share;
    this.weights[v * 4 + 2] = this.weights[v * 4 + 3] = 0;
    return v;
  }

  tri(a, b, c) {
    this.index[this.corners++] = a;
    this.index[this.corners++] = b;
    this.index[this.corners++] = c;
  }

  quad(a, b, c, d) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  // Finish a part: one smooth surface over the vertices added since the last.
  done() {
    const { position: p, normal: n, index } = this;
    n.fill(0, this.partVertex * 3, this.vertices * 3);
    for (let i = this.partCorner; i < this.corners; i += 3) {
      const a = index[i] * 3,
        b = index[i + 1] * 3,
        c = index[i + 2] * 3;
      const ux = p[b] - p[a],
        uy = p[b + 1] - p[a + 1],
        uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a],
        vy = p[c + 1] - p[a + 1],
        vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      for (const k of [a, b, c]) {
        n[k] += x;
        n[k + 1] += y;
        n[k + 2] += z;
      }
    }
    for (let v = this.partVertex * 3; v < this.vertices * 3; v += 3) {
      const l = Math.hypot(n[v], n[v + 1], n[v + 2]);
      if (l > 0) {
        n[v] /= l;
        n[v + 1] /= l;
        n[v + 2] /= l;
      } else n[v + 1] = 1;
    }
    if (this.dust > 0) this.settle();
    this.partVertex = this.vertices;
    this.partCorner = this.corners;
    return this;
  }

  // Snow lying on shoulders, hats and bags: the colour of what faces up goes to white.
  settle() {
    for (let v = this.partVertex; v < this.vertices; v++) {
      const kind = this.color[v * 4 + 3] / 257;
      if (kind === KIND.skin || kind === KIND.eye || kind === KIND.glow) continue;
      const x = this.position[v * 3],
        z = this.position[v * 3 + 2];
      const patchy = 0.75 + 0.25 * Math.sin(x * 61 + z * 47);
      const cover = this.dust * smooth(0.5, 0.95, this.normal[v * 3 + 1]) * patchy;
      for (let i = 0; i < 3; i++)
        this.color[v * 4 + i] = lerp(this.color[v * 4 + i], [0.8, 0.84, 0.9][i] * 65535, cover);
    }
  }

  // A skin through `rings`, each { y, x, z, f, b, s, n, bones, shade }: its centre, how far it reaches
  // forward, back and sideways, how square it is, [bone, bone, share], and how light. `turns` are the angles
  // round it (0 ahead, a quarter-turn to the right); an open arc leaves a gap between the last and first.
  loft(rings, turns, { open = false, top = false, bottom = false, inside = false, shade = null, bones = null } = {}) {
    const count = turns.length;
    const up = rings.at(-1).y > rings[0].y !== inside;
    const first = this.vertices;
    for (const ring of rings) {
      if (ring.bones) this.on(...ring.bones);
      const n = ring.n ?? 2.2;
      for (const t of turns) {
        const c = Math.cos(t),
          s = Math.sin(t);
        const k = (Math.abs(c) ** n + Math.abs(s) ** n) ** (-1 / n);
        if (bones) this.on(...bones(t, ring));
        this.vertex(
          (ring.x ?? 0) + c * k * (c > 0 ? ring.f : (ring.b ?? ring.f)),
          ring.y + (ring.tilt ?? 0) * c * k * ring.f,
          (ring.z ?? 0) + s * k * (ring.s ?? ring.f),
          (ring.shade ?? 1) * (shade ? shade(t, ring) : 1),
        );
      }
    }
    const spans = open ? count - 1 : count;
    for (let i = 0; i + 1 < rings.length; i++)
      for (let j = 0; j < spans; j++) {
        const a = first + i * count + j,
          b = first + i * count + ((j + 1) % count),
          c = a + count,
          d = b + count;
        if (up) {
          this.tri(a, c, b);
          this.tri(b, c, d);
        } else {
          this.tri(a, b, c);
          this.tri(b, d, c);
        }
      }
    for (const [close, i, facing] of [
      [bottom, 0, up],
      [top, rings.length - 1, !up],
    ]) {
      if (close === false) continue;
      const ring = rings[i];
      if (ring.bones) this.on(...ring.bones);
      const middle = this.vertex(ring.x ?? 0, ring.y + (close === true ? 0 : close), ring.z ?? 0, ring.shade ?? 1);
      for (let j = 0; j < spans; j++) {
        const a = first + i * count + j,
          b = first + i * count + ((j + 1) % count);
        if (facing) this.tri(middle, a, b);
        else this.tri(middle, b, a);
      }
    }
    return this;
  }

  // A round rod through `points` [x, y, z, radius], `sides` round.
  rod(points, sides = 5) {
    const first = this.vertices;
    const at = new THREE.Vector3(),
      along = new THREE.Vector3(),
      across = new THREE.Vector3(),
      other = new THREE.Vector3();
    points.forEach(([x, y, z, r], i) => {
      const [ax, ay, az] = points[Math.max(0, i - 1)],
        [bx, by, bz] = points[Math.min(points.length - 1, i + 1)];
      along.set(bx - ax, by - ay, bz - az).normalize();
      across
        .set(Math.abs(along.y) > 0.9 ? 1 : 0, Math.abs(along.y) > 0.9 ? 0 : 1, 0)
        .cross(along)
        .normalize();
      other.crossVectors(along, across);
      for (let j = 0; j < sides; j++) {
        const t = (j / sides) * TAU;
        at.set(x, y, z)
          .addScaledVector(across, Math.cos(t) * r)
          .addScaledVector(other, Math.sin(t) * r);
        this.vertex(at.x, at.y, at.z);
      }
    });
    for (let i = 0; i + 1 < points.length; i++)
      for (let j = 0; j < sides; j++) {
        const a = first + i * sides + j,
          b = first + i * sides + ((j + 1) % sides);
        this.quad(a, b, b + sides, a + sides);
      }
    return this;
  }

  // A round-cornered box: its middle, half sizes and how square.
  pad(x, y, z, hx, hy, hz, sides = 10, n = 3.4) {
    const ring = (dy, k) => ({ x, y: y + dy * hy, z, f: hx * k, s: hz * k, n });
    return this.loft([ring(-1, 0.72), ring(-0.86, 0.96), ring(0, 1), ring(0.82, 0.97), ring(1, 0.74)], round(sides), {
      top: true,
      bottom: true,
    });
  }

  // A ball squashed to half sizes (rx, ry, rz).
  ball(x, y, z, rx, ry = rx, rz = rx, sides = 8, rows = 5) {
    const rings = [];
    for (let i = 1; i < rows; i++) {
      const a = (i / rows) * Math.PI - Math.PI / 2;
      rings.push({ x, y: y + ry * Math.sin(a), z, f: rx * Math.cos(a), s: rz * Math.cos(a), n: 2 });
    }
    return this.loft(rings, round(sides), {
      bottom: -ry * (1 - Math.sin(Math.PI / 2 - Math.PI / rows)),
      top: ry * (1 - Math.sin(Math.PI / 2 - Math.PI / rows)),
    });
  }

  // A strip of cloth through rows of two or more points (a number at the end of a row is its shade), facing
  // out from the middle of the body, or toward `facing`.
  strip(rows, facing = null) {
    const wide = rows[0].filter(Array.isArray).length;
    const middle = Math.max(0, Math.floor(rows.length / 2) - 1);
    const p = rows[middle][0],
      q = rows[middle][wide - 1],
      r = rows[middle + 1][0];
    const u = q.map((v, i) => v - p[i]),
      w = r.map((v, i) => v - p[i]);
    const [x, y, z] = facing ?? [p[0] + q[0], 0, p[2] + q[2]];
    const out = x * (u[1] * w[2] - u[2] * w[1]) + y * (u[2] * w[0] - u[0] * w[2]) + z * (u[0] * w[1] - u[1] * w[0]);
    const first = this.vertices;
    for (const row of rows) {
      if (row.bones) this.on(...row.bones);
      for (let k = 0; k < wide; k++) this.vertex(...row[out < 0 ? wide - 1 - k : k], row[wide]);
    }
    for (let i = 0; i + 1 < rows.length; i++)
      for (let k = 0; k + 1 < wide; k++) {
        const a = first + i * wide + k;
        this.quad(a, a + 1, a + wide + 1, a + wide);
      }
    return this;
  }

  geometry(ranges) {
    const g = new THREE.BufferGeometry();
    const n = this.vertices;
    g.setIndex(new THREE.BufferAttribute(this.index.slice(0, this.corners), 1));
    g.setAttribute("position", new THREE.BufferAttribute(this.position.slice(0, n * 3), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(this.normal.slice(0, n * 3), 3));
    g.setAttribute("color", new THREE.BufferAttribute(this.color.slice(0, n * 4), 4, true));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(this.bones.slice(0, n * 4), 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(this.weights.slice(0, n * 4), 4, true));
    g.userData.ranges = ranges;
    return g;
  }
}

const turnsOf = new Map();
function round(count, offset = 0) {
  const key = count * 100 + offset;
  if (!turnsOf.has(key))
    turnsOf.set(
      key,
      Array.from({ length: count }, (_, i) => ((i + offset) / count) * TAU),
    );
  return turnsOf.get(key);
}
const arcs = new Map();
// Angles from `from` round the back to its mirror image.
function round_back(from, count) {
  const key = `${from}:${count}`;
  if (!arcs.has(key))
    arcs.set(
      key,
      Array.from({ length: count }, (_, i) => from + ((TAU - 2 * from) * i) / (count - 1)),
    );
  return arcs.get(key);
}

// The trunk without clothes: height, then how far it reaches forward, back and sideways, for a square
// build and for a waisted one.
const TRUNK = [
  [0.8, 0.07, 0.085, 0.12, 0.072, 0.095, 0.132],
  [0.86, 0.09, 0.106, 0.152, 0.092, 0.118, 0.168],
  [0.93, 0.094, 0.109, 0.158, 0.096, 0.121, 0.175],
  [1.0, 0.092, 0.099, 0.152, 0.092, 0.104, 0.163],
  [1.07, 0.091, 0.087, 0.145, 0.083, 0.084, 0.139],
  [1.14, 0.094, 0.085, 0.144, 0.079, 0.078, 0.126],
  [1.22, 0.101, 0.09, 0.151, 0.088, 0.081, 0.131],
  [1.3, 0.109, 0.096, 0.162, 0.108, 0.086, 0.142],
  [1.36, 0.111, 0.1, 0.176, 0.113, 0.09, 0.152],
  [1.42, 0.103, 0.1, 0.188, 0.095, 0.09, 0.16],
  [1.465, 0.086, 0.093, 0.193, 0.076, 0.085, 0.165],
  [1.495, 0.07, 0.083, 0.17, 0.063, 0.075, 0.146],
  [1.52, 0.06, 0.072, 0.127, 0.055, 0.066, 0.11],
  [1.545, 0.054, 0.063, 0.086, 0.049, 0.057, 0.076],
  [1.575, 0.05, 0.057, 0.062, 0.045, 0.051, 0.055],
];
const LEG = [
  // height, forward, back, sideways
  [0.9, 0.082, 0.094, 0.072],
  [0.82, 0.084, 0.092, 0.075],
  [0.72, 0.075, 0.077, 0.07],
  [0.6, 0.064, 0.065, 0.06],
  [0.53, 0.057, 0.058, 0.054],
  [0.49, 0.056, 0.05, 0.051],
  [0.44, 0.05, 0.054, 0.048],
  [0.36, 0.044, 0.061, 0.048],
  [0.27, 0.039, 0.054, 0.042],
  [0.17, 0.034, 0.04, 0.034],
  [0.08, 0.033, 0.036, 0.032],
];
const ARM = [
  // below the shoulder, radius
  [-0.03, 0.02],
  [-0.017, 0.037],
  [0.012, 0.05],
  [0.06, 0.053],
  [0.13, 0.047],
  [0.21, 0.042],
  [0.29, 0.039],
  [0.35, 0.039],
  [0.42, 0.034],
  [0.51, 0.026],
];
// The head: height, forward, back, sideways, from under the chin to near the crown.
const HEAD = [
  [1.6, 0.058, 0.012, 0.024],
  [1.611, 0.079, 0.032, 0.04],
  [1.632, 0.09, 0.052, 0.053],
  [1.655, 0.092, 0.07, 0.062],
  [1.68, 0.093, 0.086, 0.069],
  [1.703, 0.091, 0.096, 0.073],
  [1.726, 0.0905, 0.101, 0.0755],
  [1.75, 0.094, 0.103, 0.0765],
  [1.775, 0.091, 0.1, 0.075],
  [1.798, 0.079, 0.088, 0.066],
  [1.816, 0.056, 0.063, 0.048],
  [1.827, 0.028, 0.032, 0.025],
];
const CROWN = 1.831;
const HEAD_X = 0.008;
const HEAD_N = 2.25;

function sample(table, y, columns) {
  const down = table[0][0] > table.at(-1)[0];
  let i = 0;
  while (i < table.length - 2 && (down ? y < table[i + 1][0] : y > table[i + 1][0])) i++;
  const a = table[i],
    b = table[i + 1];
  const t = clamp((y - a[0]) / (b[0] - a[0]));
  const out = [];
  for (let c = 1; c <= columns; c++) out.push(lerp(a[c], b[c], t));
  return out;
}

export const shoulderOut = (traits) =>
  (traits.child ? 0.156 : lerp(0.192, 0.16, traits.femme)) * (0.6 + 0.4 * traits.build);

// Half sizes of the clothed trunk at a height: [forward, back, sideways].
function trunk(t, y, loose = 0) {
  const [f0, b0, s0, f1, b1, s1] = sample(TRUNK, y, 6);
  const wide = t.build,
    paunch = t.belly * bump(y, 1.09, 0.13);
  return [
    lerp(f0, f1, t.femme) * wide + 0.052 * paunch + loose,
    lerp(b0, b1, t.femme) * wide + loose,
    lerp(s0, s1, t.femme) * wide + 0.022 * paunch + loose,
  ];
}

const spine = (y) => (y < 1.0 ? [BONE.body] : y > 1.2 ? [BONE.chest] : [BONE.body, BONE.chest, (y - 1.0) / 0.2]);

// The hem of a coat or a skirt follows the thigh on its side, more the lower it hangs.
function swingWith() {
  return (turn, ring) => {
    if (ring.y > HIP) return ring.bones ?? [BONE.body];
    const right = Math.sin(turn) > 0;
    const middle = 1 - Math.abs(Math.sin(turn)) ** 0.4;
    const low = smooth(-0.04, 0.12, HIP - ring.y);
    return [BONE.body, limb(right ? 1 : -1).hip, low * 0.94 * (1 - middle)];
  };
}

// The surface a run of rings makes, for what lies on it: fronts, straps and reflective tape. Its rows are the
// heights at which the cloth below bends, so nothing laid over it is cut by it.
function surfaceOf(rings, bones = null) {
  const at = (y) => {
    let i = 0;
    while (i < rings.length - 2 && y > rings[i + 1].y) i++;
    const a = rings[i],
      b = rings[i + 1],
      t = clamp((y - a.y) / (b.y - a.y));
    const ring = { y, bones: spine(y) };
    for (const key of ["f", "b", "s", "n"]) ring[key] = lerp(a[key], b[key], t);
    return ring;
  };
  return {
    at,
    rows: (from, to) => [from, ...rings.map((ring) => ring.y).filter((y) => y > from + 0.004 && y < to - 0.004), to],
    // a point on it: its height, how far to the right, how proud, and on the front (1) or the back (-1)
    point(y, z, out = 0, way = 1) {
      const ring = at(y);
      const side = clamp(Math.abs(z) / ring.s, 0, 0.98);
      return [way * ((way > 0 ? ring.f : ring.b) * (1 - side ** ring.n) ** (1 / ring.n) + out), y, z];
    },
    // the height at which it slopes in to `z` across: the top of the shoulder there
    top(z) {
      let y = rings.at(-1).y;
      while (y > 1.4 && at(y).s < z) y -= 0.004;
      return y;
    },
    bones: (y, z) => (bones ? bones(Math.asin(clamp(z / at(y).s, -1, 1)), { y, bones: spine(y) }) : spine(y)),
  };
}

function trunkRings(t, ys, loose, { flare = 0, n = 2.45 } = {}) {
  return ys.map((y) => {
    const [f, b, s] = trunk(t, Math.max(y, 0.86), typeof loose === "function" ? loose(y) : loose);
    const below = Math.max(0, HIP - y) * flare;
    return { y, f: f + below, b: b + below, s: s + below * 0.8, n: y > 1.5 ? 2.1 : n, bones: spine(y) };
  });
}

// Lighter on the shoulders and chest, darker under the arms and at the hem.
const bodyShade = (turn, ring) =>
  1 - 0.24 * Math.abs(Math.sin(turn)) ** 6 * (1 - smooth(1.36, 1.46, ring.y)) * smooth(0.95, 1.15, ring.y);

const steps = (from, to, count) => Array.from({ length: count }, (_, i) => lerp(from, to, i / (count - 1)));

function addTop(skin, t, outfit, fine) {
  const { top } = outfit;
  const kind =
    top.cut === "puffer"
      ? KIND.puffer
      : top.cut === "knit"
        ? KIND.knit
        : top.cut === "raincoat"
          ? KIND.rubber
          : top.cut === "shirt" && t.build * 100 - Math.floor(t.build * 100) < 0.45
            ? KIND.plaid
            : top.stripe
              ? KIND.stripe
              : KIND.cloth;
  const loose = { tee: 0.009, shirt: 0.01, knit: 0.015, hoodie: 0.018, jacket: 0.021, vest: 0.02 }[top.cut] ?? 0.026;
  const extra = top.cut === "puffer" ? 0.016 : 0;
  const { hem } = top;
  const long = hem < 0.82;
  const flare = long ? 0.13 : 0.05;
  const around = fine ? round(18) : round(8);
  const ys = fine
    ? [...(long ? steps(hem, 0.8, 4) : [hem]), 0.93, 1.01, 1.08, 1.15, 1.22, 1.3, 1.37, 1.43, 1.475, 1.51, 1.54]
    : [hem, 0.95, 1.12, 1.32, 1.45, 1.53];
  const ease = (y) => loose + extra * (1 - smooth(1.4, 1.52, y)) + 0.008 * (1 - smooth(0.9, 1.02, y));
  const rings = trunkRings(
    t,
    [...new Set(ys)].sort((a, b) => a - b),
    ease,
    { flare },
  );
  const bones = long ? swingWith() : null;
  skin.paint(top.color, kind);
  // (the hem turns in, so the cloth has a thickness from below)
  const first = rings[0];
  const lip = { ...first, f: first.f - 0.022, b: first.b - 0.022, s: first.s - 0.022, shade: 0.45, y: first.y + 0.012 };
  skin.loft([lip, { ...first, shade: 0.8 }, ...rings.slice(1)], around, { shade: bodyShade, bones, top: 0.004 }).done();
  const on = surfaceOf(rings, bones);
  const cloth = { kind, loose: loose + extra, on };
  if (!fine) {
    if (top.cut === "vest") addBands(skin, on, around);
    return cloth;
  }
  const panel = (y0, y1, w0, w1, color, out, panelKind = KIND.cloth) => {
    skin.paint(color, panelKind);
    const row = (y) => {
      const w = lerp(w0, w1, (y - y0) / (y1 - y0));
      const points = [on.point(y, -w, out), on.point(y, 0, out), on.point(y, w, out), 0.95];
      return Object.assign(points, { bones: on.bones(y, 0) });
    };
    skin.strip(on.rows(y0, y1).map(row)).done();
  };
  const dark = mixHex(top.color, 0x000000, 0.45);
  if (top.cut === "jacket" || top.cut === "coat") {
    // open at the front over what is under it, with the collar turned down
    const shirt = Math.max(hem + 0.004, 0.86);
    if (hem < 0.84) panel(hem + 0.004, shirt, 0.05, 0.034, mixHex(outfit.legs.color, 0x000000, 0.45), 0.003);
    panel(shirt, 1.51, 0.034, 0.058, top.inner ?? 0xd9dde2, 0.003);
    for (const side of [-1, 1]) {
      skin.paint(mixHex(top.color, 0x000000, 0.2), kind);
      skin
        .strip(
          on.rows(1.2, 1.515).map((y) => {
            const k = (y - 1.2) / 0.315;
            const z = lerp(0.034, 0.062, k) * side,
              w = (0.012 + 0.03 * bump(k, 0.75, 0.4)) * side;
            const [ax, ay, az] = on.point(y, z, 0.011),
              fold = on.point(y, z + w, 0.007);
            return Object.assign([[ax, ay, az], fold], { bones: spine(y) });
          }),
        )
        .done();
    }
  } else if (top.cut === "shirt") {
    panel(Math.max(hem + 0.01, 0.88), 1.5, 0.011, 0.011, mixHex(top.color, 0x000000, 0.18), 0.003);
  } else if (top.cut === "puffer" || top.cut === "raincoat" || top.cut === "hoodie") {
    panel(Math.max(hem + 0.01, 0.8), 1.51, 0.007, 0.007, dark, 0.004, KIND.leather);
  } else if (top.cut === "vest") {
    panel(0.92, 1.48, 0.006, 0.006, 0x3a3f33, 0.004, KIND.leather);
    addBands(skin, on, around);
  }
  // a collar, a hood lying on the back, or a band at the neck
  const [cf, cb, cs] = trunk(t, 1.535, loose * 0.7);
  const collar = (h, out, color, collarKind, turns, options = {}) => {
    skin.paint(color, collarKind).on(BONE.chest, BONE.neck, 0.25);
    skin
      .loft(
        [
          { y: 1.515, x: -0.004, f: cf + 0.006, b: cb + 0.004, s: cs + 0.004 },
          { y: 1.535 + h * 0.5, x: -0.004, f: cf - 0.002 + out, b: cb + out, s: cs - 0.018 + out },
          { y: 1.535 + h, x: -0.004, f: cf - 0.004 + out, b: cb - 0.004 + out, s: cs - 0.024 + out },
          { y: 1.53 + h, x: -0.004, f: cf - 0.016 + out, b: cb - 0.014 + out, s: cs - 0.036 + out, shade: 0.5 },
        ],
        turns,
        options,
      )
      .done();
  };
  if (top.cut === "tee" || top.cut === "knit") collar(0.012, 0, mixHex(top.color, 0x000000, 0.15), kind, round(12));
  else if (top.cut === "vest") collar(0.03, 0.002, outfit.top.inner, KIND.cloth, round(12));
  else if (top.cut === "shirt") collar(0.036, 0.004, top.color, kind, round_back(0.24, 12), { open: true });
  else if (top.cut === "jacket" || top.cut === "coat")
    collar(0.045, 0.008, mixHex(top.color, 0x000000, 0.12), kind, round_back(0.62, 12), { open: true });
  else if (outfit.head !== "hood") {
    collar(0.04, 0.006, top.color, kind, round_back(0.2, 12), { open: true });
    const fur = top.fur ? mixHex(0xb7a58c, top.color, 0.2) : top.color;
    skin.paint(fur, top.fur ? KIND.knit : kind).on(BONE.chest);
    skin
      .loft(
        [
          { y: 1.4, x: -0.105 - loose, f: 0.02, b: 0.02, s: 0.05, shade: 0.7 },
          { y: 1.44, x: -0.11 - loose, f: 0.045, b: 0.042, s: 0.095 },
          { y: 1.51, x: -0.085, f: 0.05, b: 0.062, s: 0.108 },
          { y: 1.555, x: -0.062, f: 0.03, b: 0.055, s: 0.092 },
          { y: 1.56, x: -0.06, f: 0.02, b: 0.03, s: 0.07, shade: 0.45 },
        ],
        round(12),
        { bottom: true, top: -0.02 },
      )
      .done();
  }
  return cloth;
}

// A worker's reflective bands: two round the body and one over each shoulder.
function addBands(skin, on, around) {
  const band = (y0, y1, color, kind, out) => {
    skin.paint(color, kind);
    const rings = on.rows(y0, y1).map((y) => {
      const ring = on.at(y);
      return { ...ring, f: ring.f + out, b: ring.b + out, s: ring.s + out };
    });
    skin.loft(rings, around).done();
  };
  for (const y of [1.0, 1.2]) {
    band(y - 0.034, y + 0.034, 0xf06a1e, KIND.cloth, 0.004);
    band(y - 0.021, y + 0.021, 0xe8ecec, KIND.reflect, 0.007);
  }
  const z = 0.088;
  for (const side of [-1, 1])
    for (const [way, w, color, kind, out] of [
      [1, 0.032, 0xf06a1e, KIND.cloth, 0.004],
      [-1, 0.032, 0xf06a1e, KIND.cloth, 0.004],
      [1, 0.019, 0xe8ecec, KIND.reflect, 0.008],
      [-1, 0.019, 0xe8ecec, KIND.reflect, 0.008],
    ])
      addRibbon(skin.paint(color, kind), on, on.rows(1.23, on.top(z - w)), () => side * z, w, out, way);
}

// A ribbon `w` metres either side of `middle(y)`, lying `out` metres proud of a surface.
function addRibbon(skin, on, ys, middle, w, out, way) {
  skin
    .strip(
      ys.map((y) => {
        // (it narrows to nothing where it goes over the shoulder)
        const z = middle(y),
          edge = on.at(y).s * 0.985;
        const ends = [z - w, z + w].map((at) => on.point(y, clamp(at, -edge, edge), out, way));
        return Object.assign(ends, { bones: spine(y) });
      }),
    )
    .done();
}

function addPelvis(skin, t, outfit, fine) {
  const { legs } = outfit;
  const kind = legs.fabric === "denim" ? KIND.denim : legs.fabric === "shell" ? KIND.puffer : KIND.cloth;
  const color = legs.cut === "bare" ? (outfit.skirt?.color ?? legs.color) : legs.color;
  // (drawn in under the hem of the top, so it never shows through)
  const hem = Math.max(0.9, outfit.top.hem);
  const under = (y) => 0.008 - 0.026 * smooth(hem, hem + 0.03, y);
  skin.paint(color, kind);
  // (and to a narrow seat between the thighs, which come out of it)
  const rings = trunkRings(
    t,
    fine ? [0.79, 0.825, 0.865, 0.9, hem + 0.03, hem + 0.09] : [0.79, 0.87, hem + 0.05],
    under,
  );
  for (const ring of rings) {
    const seat = smooth(0.9, 0.78, ring.y);
    ring.f *= 1 - 0.45 * seat;
    ring.b *= 1 - 0.4 * seat;
    ring.s *= 1 - 0.62 * seat;
    ring.shade = lerp(1, 0.6, seat);
  }
  skin.loft(rings, fine ? round(18) : round(8), { bottom: -0.012 }).done();
}

function addLeg(skin, t, outfit, side, fine) {
  const { legs, feet } = outfit;
  const bones = limb(side);
  const thick = (0.55 + 0.45 * t.build) * lerp(1, 0.98, t.femme) * (t.child ? 0.92 : 1);
  const joint = (y) =>
    y > 0.86
      ? [bones.hip, BONE.body, 0.6]
      : y > 0.76
        ? [bones.hip, BONE.body, 0.18]
        : y > 0.56
          ? [bones.hip]
          : y > 0.42
            ? [bones.hip, bones.knee, smooth(0.56, 0.42, y)]
            : [bones.knee];
  const inside = (turn) => 1 - 0.3 * smooth(0.2, 1, -Math.sin(turn) * side);
  const around = fine ? round(12) : round(6);
  const bare = (from, to, extra, color, kind) => {
    const ys = LEG.map((row) => row[0]).filter((y) => y < from - 0.015 && y > to + 0.015);
    skin.paint(color, kind);
    skin
      .loft(
        [from, ...(fine ? ys : ys.filter((_, i) => i % 2)), to].map((y) => {
          const [f, b, s] = sample(LEG, y, 3);
          return {
            y,
            z: side * HIP_OUT,
            f: f * thick + extra,
            b: b * thick + extra,
            s: s * thick + extra,
            n: 2.1,
            bones: joint(y),
          };
        }),
        around,
        { shade: (turn, ring) => lerp(1, inside(turn), smooth(0.35, 0.8, ring.y)) },
      )
      .done();
  };
  if (legs.cut === "bare") bare(0.9, 0.05, 0, t.skin, KIND.skin);
  else if (legs.cut === "tights") bare(0.9, 0.05, 0.002, legs.color, KIND.cloth);
  else {
    const shorts = legs.cut === "shorts";
    if (shorts) bare(0.62, 0.05, 0, t.skin, KIND.skin);
    const tucked = feet.cut === "boots" && (t.child || feet.rubber || t.femme > 0.5);
    const hem = shorts ? (t.child ? 0.52 : 0.54) : tucked ? 0.2 : 0.062;
    const wide = t.femme > 0.5 ? 0.004 : 0.01;
    const kind = legs.fabric === "denim" ? KIND.denim : legs.fabric === "shell" ? KIND.puffer : KIND.cloth;
    const ys = shorts ? [0.9, 0.8, 0.68, hem] : [0.9, 0.82, 0.72, 0.61, 0.53, 0.49, 0.44, 0.35, 0.22, hem];
    skin.paint(legs.color, kind);
    const rings = (fine ? ys : ys.filter((_, i) => i % 2 === 0 || i === ys.length - 1)).map((y) => {
      const [f, b, s] = sample(LEG, y, 3);
      // the cloth hangs straight from the knee and the calf rather than following the shin
      const hang = shorts ? 0.016 * smooth(0.8, 0.54, y) : (0.012 + wide) * smooth(0.5, 0.1, y);
      const e = tucked ? lerp(0.003, 0.011, smooth(0.3, 0.5, y)) : 0.009 + hang;
      return { y, z: side * HIP_OUT, f: f * thick + e, b: b * thick + e, s: s * thick + e, n: 2.2, bones: joint(y) };
    });
    const last = rings.at(-1);
    rings.push({ ...last, y: last.y + 0.008, f: last.f - 0.014, b: last.b - 0.014, s: last.s - 0.014, shade: 0.4 });
    skin.loft(rings, around, { shade: (turn, ring) => lerp(1, inside(turn), smooth(0.35, 0.8, ring.y)) }).done();
  }
  if (feet.cut === "boots") {
    const high = feet.rubber ? 0.3 : 0.23;
    const over = feet.rubber || t.child || t.femme > 0.5;
    if (over || fine) {
      skin.paint(feet.color, feet.rubber ? KIND.rubber : KIND.leather).on(bones.knee);
      const e = over ? 0.02 : 0.004;
      skin
        .loft(
          [0.055, 0.1, over ? high : 0.14, (over ? high : 0.14) - 0.01].map((y, i) => {
            const [f, b, s] = sample(LEG, y, 3);
            const k = i === 3 ? e - 0.01 : e;
            return {
              y,
              z: side * HIP_OUT,
              f: f + k,
              b: b + k,
              s: s + k,
              shade: i === 3 ? 0.4 : 1,
              bones: i ? [bones.knee] : [bones.ankle],
            };
          }),
          around,
        )
        .done();
    }
  }
  addShoe(skin, feet, side, bones, fine);
}

// Along the foot from the heel: ahead of the ankle, half width, height of the upper.
const SHOE = [
  [-0.07, 0.024, 0.052],
  [-0.06, 0.034, 0.078],
  [-0.03, 0.038, 0.098],
  [0.01, 0.038, 0.1],
  [0.045, 0.041, 0.079],
  [BALL, 0.0455, 0.056],
  [0.135, 0.043, 0.046],
  [0.16, 0.032, 0.038],
  [0.17, 0.018, 0.03],
];
function addShoe(skin, feet, side, bones, fine) {
  const z = side * HIP_OUT;
  const rows = fine ? SHOE : SHOE.filter((_, i) => [0, 2, 5, 8].includes(i));
  const boot = feet.cut === "boots" ? 0.006 : 0;
  const bend = (x) => skin.on(...(x > BALL + 0.001 ? [bones.toe] : [bones.ankle]));
  const slab = 0.018;
  // the upper
  skin.paint(feet.color, feet.rubber ? KIND.rubber : KIND.leather);
  let first = skin.vertices;
  const across = [-1, -0.98, -0.55, 0.55, 0.98, 1];
  const high = [0, 0.55, 1, 1, 0.55, 0];
  for (const [x, w, h] of rows) {
    bend(x);
    across.forEach((k, i) =>
      skin.vertex(x, slab - 0.002 + (h + boot - slab) * high[i], z + k * (w + boot * 0.6), high[i] === 0 ? 0.8 : 1),
    );
  }
  for (let i = 0; i + 1 < rows.length; i++)
    for (let j = 0; j < 5; j++) {
      const a = first + i * 6 + j;
      skin.quad(a, a + 1, a + 7, a + 6);
    }
  skin.quad(first + 5, first + 4, first + 1, first);
  skin.tri(first + 4, first + 3, first + 1);
  skin.tri(first + 3, first + 2, first + 1);
  const end = first + (rows.length - 1) * 6;
  skin.quad(end, end + 1, end + 4, end + 5);
  skin.quad(end + 1, end + 2, end + 3, end + 4);
  skin.done();
  // the sole, flat on the ground
  skin.paint(feet.sole, KIND.leather);
  first = skin.vertices;
  for (const [x, w] of rows) {
    bend(x);
    const out = w + 0.002 + boot * 0.6;
    skin.vertex(x, 0, z - out, 0.5);
    skin.vertex(x, slab, z - out);
    skin.vertex(x, slab, z + out);
    skin.vertex(x, 0, z + out, 0.5);
  }
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = first + i * 4;
    skin.quad(a, a + 1, a + 5, a + 4);
    skin.quad(a + 2, a + 3, a + 7, a + 6);
    skin.quad(a + 3, a, a + 4, a + 7);
  }
  skin.quad(first, first + 3, first + 2, first + 1);
  const tip = first + (rows.length - 1) * 4;
  skin.quad(tip, tip + 1, tip + 2, tip + 3);
  skin.done();
}

function addArm(skin, t, outfit, side, cloth, fine, holds) {
  const bones = limb(side);
  const { top } = outfit;
  const out = shoulderOut(t) * side;
  const thin = (0.62 + 0.38 * t.build) * lerp(1, 0.87, t.femme) * (t.child ? 0.86 : 1);
  const joint = (d) =>
    d < -0.01
      ? [bones.shoulder, BONE.chest, 0.45]
      : d < 0.03
        ? [bones.shoulder, BONE.chest, 0.15]
        : d < 0.22
          ? [bones.shoulder]
          : d < 0.36
            ? [bones.shoulder, bones.elbow, smooth(0.22, 0.36, d)]
            : [bones.elbow];
  const inside = (turn) => 1 - 0.28 * smooth(0.3, 1, -Math.sin(turn) * side);
  const around = fine ? round(9) : round(5);
  const tube = (from, to, extra, color, kind, cuff) => {
    const ds = ARM.map((row) => row[0]).filter((d) => d > from + 0.02 && d < to - 0.015);
    skin.paint(color, kind);
    const rings = [from, ...(fine ? ds : ds.filter((_, i) => i % 2 === 0)), to].map((d) => {
      const [r] = sample(
        ARM.map(([a, b]) => [-a, b]),
        -d,
        1,
      );
      const loose = extra * (1 - 0.35 * smooth(0.35, 0.51, d)) * smooth(-0.07, 0.06, d);
      const e = r * thin + loose;
      // (the top of a sleeve leans in to meet the slope of the shoulder)
      const lean = side * 0.75 * Math.max(0, 0.035 - d);
      return { y: SHOULDER - d, z: out - lean, f: e * 1.04, s: e * 0.96, n: 2, bones: joint(d) };
    });
    if (cuff) {
      const last = rings.at(-1);
      rings.push({ ...last, y: last.y + 0.01, f: last.f - 0.012, s: last.s - 0.012, shade: 0.4 });
    }
    skin.loft(rings, around, { bottom: from < 0 ? 0.006 : false, shade: inside }).done();
  };
  const short = top.cut === "tee";
  const sleeve = top.cut === "vest" ? top.inner : top.color;
  const kind = top.cut === "vest" ? KIND.cloth : cloth.kind;
  if (short) tube(0.12, 0.515, 0, t.skin, KIND.skin, false);
  tube(-0.03, short ? 0.17 : 0.5, cloth.loose * 0.75 + 0.002, sleeve, kind, true);
  if (top.cut === "vest" && fine) {
    skin.paint(0xe8ecec, KIND.reflect);
    skin
      .loft(
        [0.4, 0.44].map((d) => ({ y: SHOULDER - d, z: out, f: 0.036 * thin + 0.019, bones: [bones.elbow], n: 2 })),
        around,
      )
      .done();
  }
  addHand(skin, t, outfit, side, out, bones, fine, holds);
}

function addHand(skin, t, outfit, side, z, bones, fine, holds) {
  const glove = outfit.gloves;
  const k = (t.child ? 0.86 : lerp(1, 0.9, t.femme)) * (glove ? 1.12 : 1);
  skin.paint(glove ?? t.skin, glove ? KIND.knit : KIND.skin).on(bones.elbow);
  const wrist = SHOULDER - UPPER_ARM - 0.2;
  const palm = SHOULDER - UPPER_ARM - ELBOW_TO_PALM;
  if (!fine) {
    skin
      .loft(
        [
          { y: palm - 0.06, f: 0.03, s: 0.018, z },
          { y: wrist, f: 0.024, s: 0.02, z },
        ],
        round(5),
        { bottom: -0.01 },
      )
      .done();
    return;
  }
  // a relaxed hand with the fingers a little curled, or a fist round whatever it holds
  const rows = holds
    ? [
        [palm - 0.043, 0.012, 0.03, 0.02],
        [palm - 0.026, 0.008, 0.04, 0.03],
        [palm + 0.002, 0.004, 0.043, 0.032],
        [palm + 0.03, 0.001, 0.036, 0.025],
        [wrist, 0, 0.024, 0.02],
      ]
    : [
        [palm - 0.095, 0.021, 0.021, 0.009],
        [palm - 0.075, 0.017, 0.03, 0.012],
        [palm - 0.04, 0.009, 0.037, 0.015],
        [palm + 0.005, 0.003, 0.041, 0.018],
        [palm + 0.04, 0, 0.033, 0.02],
        [wrist, 0, 0.024, 0.021],
      ];
  skin
    .loft(
      rows.map(([y, x, f, s]) => ({ y, x, z, f: f * k, s: s * k, n: 2.4 })),
      round(8),
      { bottom: -0.006 },
    )
    .done();
  skin
    .rod(
      [
        [0.022, palm + 0.034, z - side * 0.008, 0.011 * k],
        [0.042, palm + 0.004, z - side * 0.016, 0.0115 * k],
        [holds ? 0.03 : 0.048, palm - 0.026, z - side * (holds ? 0.03 : 0.018), 0.008 * k],
      ],
      5,
    )
    .done();
}

const FACE_TURNS = [
  0,
  0.17,
  0.34,
  0.52,
  0.74,
  1.02,
  1.4,
  1.85,
  2.3,
  2.75,
  Math.PI,
  3.533,
  3.983,
  4.433,
  4.883,
  5.263,
  5.543,
  5.763,
  5.943,
  6.113,
];

// The height of the hairline at an angle from straight ahead (0 to pi).
const hairline = (front, side, back) => (turn) => {
  const a = Math.min(turn, TAU - turn);
  if (a < 0.75) return front - 0.006 * (a / 0.75);
  if (a < 1.25) return lerp(front - 0.006, side, smooth(0.75, 1.15, a));
  if (a < 1.75) return side;
  return lerp(side, back, smooth(1.75, 2.35, a));
};

function addHead(skin, t, outfit, fine) {
  const grow = t.child ? 1.2 : 1;
  // a child's head is large for their height, and rounder
  skin.move = (x, y, z) => [
    (x - 0) * grow * (t.child ? 0.98 : 1),
    1.6 + (y - 1.6) * grow * (t.child ? 0.97 : 1),
    z * grow * (t.child ? 1.03 : 1),
  ];
  skin.on(BONE.neck);
  const turns = fine ? FACE_TURNS : round(8);
  const jaw = lerp(1.03, 0.92, t.femme);
  const headAt = (y) => {
    const [f, b, s] = sample(HEAD, y, 3);
    const low = 1 - smooth(1.62, 1.69, y);
    return [f, b, s * lerp(1, jaw, low)];
  };
  const socket = (turn, y) => {
    const a = Math.min(turn, TAU - turn);
    return bump(a, 0.36, 0.17) * bump(y, 1.714, 0.016);
  };
  // skin, and under hair a scalp of its colour: short hair is little more, and thicker hair never shows a gap
  skin.paint(t.skin, KIND.skin);
  const bare = skin.ink,
    scalp = rgb(mixHex(t.skin, t.hair, 0.8));
  const roots = t.cut === "receding" ? hairline(1.84, 1.71, 1.64) : hairline(1.785, 1.715, 1.65);
  const tint = [0, 0, 0];
  const rows = fine ? HEAD.map((row) => row[0]) : [1.605, 1.65, 1.71, 1.775, 1.815];
  const first = skin.vertices;
  for (const y of rows) {
    const [f, b, s] = headAt(y);
    for (const turn of turns) {
      const c = Math.cos(turn),
        q = Math.sin(turn);
      const k = (Math.abs(c) ** HEAD_N + Math.abs(q) ** HEAD_N) ** (-1 / HEAD_N);
      const eye = fine ? socket(turn, y) : 0;
      const under = 1 - 0.35 * (1 - smooth(1.6, 1.632, y));
      const line = roots(turn);
      const hair = smooth(line - 0.004, line + 0.012, y);
      skin.ink = hair > 0 ? tint.map((_, i) => lerp(bare[i], scalp[i], hair)) : bare;
      skin.vertex(HEAD_X + c * k * (c > 0 ? f : b) - 0.0065 * eye, y, q * k * s, under * (1 - 0.2 * eye));
    }
  }
  const n = turns.length;
  for (let i = 0; i + 1 < rows.length; i++)
    for (let j = 0; j < n; j++) {
      const a = first + i * n + j,
        b = first + i * n + ((j + 1) % n);
      skin.tri(a, a + n, b);
      skin.tri(b, a + n, b + n);
    }
  skin.ink = t.cut === "receding" ? bare : scalp;
  const crown = skin.vertex(HEAD_X, CROWN, 0);
  skin.ink = bare;
  const chin = skin.vertex(HEAD_X + 0.02, rows[0] - 0.003, 0, 0.6);
  for (let j = 0; j < n; j++) {
    const top = first + (rows.length - 1) * n;
    skin.tri(top + j, crown, top + ((j + 1) % n));
    skin.tri(chin, first + j, first + ((j + 1) % n));
  }
  skin.done();
  // neck
  const [, , ns] = trunk(t, 1.56, 0);
  skin.on(BONE.chest);
  skin
    .loft(
      [
        { y: 1.5, x: -0.012, f: 0.054, b: 0.058, s: ns, bones: [BONE.chest], shade: 0.8 },
        { y: 1.56, x: -0.008, f: 0.047, b: 0.053, s: ns * 0.92, bones: [BONE.chest, BONE.neck, 0.4], shade: 0.78 },
        { y: 1.64, x: 0.0, f: 0.046, b: 0.055, s: ns * 0.9, bones: [BONE.neck], shade: 0.6 },
      ],
      fine ? round(10) : round(6),
    )
    .done();
  skin.on(BONE.neck);
  // where the face's surface is, at a height and a distance to one side
  const face = (y, z, out = 0) => {
    const [f, , s] = headAt(y);
    return HEAD_X + f * (1 - clamp(Math.abs(z) / s, 0, 0.98) ** HEAD_N) ** (1 / HEAD_N) + out;
  };
  if (fine) addFace(skin, t, face);
  if (outfit.head === "hood") addHood(skin, t, outfit, headAt, fine);
  else {
    if (t.cover === "headscarf") addHeadscarf(skin, t, headAt, fine);
    else addHair(skin, t, outfit, headAt, turns, fine);
    addHat(skin, t, outfit, headAt, turns, fine);
  }
  if (t.beard && fine) addBeard(skin, t, headAt);
  if (t.helmet && fine) {
    skin.paint(0x17181b, KIND.leather);
    for (const side of [-1, 1])
      for (const ear of [-0.03, 0.03])
        skin
          .rod(
            [
              [ear, 1.735, side * 0.0815, 0.0035],
              [0.004, 1.655, side * 0.071, 0.0035],
              [0.03, 1.607, side * 0.028, 0.0035],
            ],
            3,
          )
          .done();
  }
  skin.move = null;
}

function addFace(skin, t, face) {
  const dot = (y, z, w, h, out, sides = 6) => {
    const middle = skin.vertex(face(y, z, out + 0.0008), y, z);
    const first = skin.vertices;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU;
      const at = z + Math.cos(a) * w;
      skin.vertex(face(y, at, out), y + Math.sin(a) * h, at);
    }
    for (let i = 0; i < sides; i++) skin.tri(middle, first + ((i + 1) % sides), first + i);
  };
  const big = t.child ? 1.16 : 1;
  // nose
  const nose = t.child ? 0.013 : lerp(0.021, 0.017, t.femme);
  skin.paint(t.skin, KIND.skin);
  {
    const bridge = skin.vertex(face(1.722, 0, 0.0005), 1.722, 0),
      tip = skin.vertex(face(1.688, 0, nose), 1.687, 0, 1.04),
      left = skin.vertex(face(1.68, 0.0145, -0.002), 1.68, -0.0145, 0.9),
      right = skin.vertex(face(1.68, 0.0145, -0.002), 1.68, 0.0145, 0.9),
      base = skin.vertex(face(1.674, 0, 0.001), 1.6755, 0, 0.55);
    skin.tri(bridge, tip, left);
    skin.tri(bridge, right, tip);
    skin.tri(tip, base, left);
    skin.tri(tip, right, base);
    skin.done();
  }
  for (const side of [-1, 1]) {
    skin.paint(mixHex(0xc9c3ba, t.skin, 0.25), KIND.skin);
    dot(1.7125, side * 0.0305, 0.0112 * big, 0.0048 * big, -0.0005, 8);
    skin.done();
    skin.paint(t.tone < 3 && t.build > 1.02 ? 0x3e5a6b : 0x21150f, KIND.eye);
    dot(1.7125, side * 0.0305, 0.0058 * big, 0.0052 * big, 0.0012);
    skin.done();
    // lid and brow
    const line = (y, h, z0, z1, rise, out) => {
      const pairs = [z0, (z0 + z1) / 2, z1].map((z, i) => {
        const up = y + rise * (1 - (i - 1) ** 2) - (i === 2 ? 0.0025 : 0);
        const a = [face(up, z, out), up - h, side * z],
          b = [face(up, z, out), up + h, side * z];
        return side > 0 ? [b, a] : [a, b];
      });
      skin.strip(pairs).done();
    };
    skin.paint(mixHex(t.hair, 0x15100d, 0.65), KIND.hair);
    line(1.7178, 0.0017, 0.0185, 0.043, 0.0018, 0.0006);
    skin.paint(mixHex(t.hair, 0x1a1411, t.old ? 0.1 : 0.4), KIND.hair);
    line(1.732, t.woman ? 0.0018 : 0.0029, 0.0165, 0.0465, 0.0035, 0.0012);
    // ear
    skin.paint(t.skin, KIND.skin);
    skin.ball(HEAD_X - 0.008, 1.699, side * 0.077, 0.0165, 0.029, 0.0085, 7, 5).done();
  }
  // mouth
  const lips = mixHex(mixHex(t.skin, 0x8e3b3a, t.woman ? 0.5 : 0.3), 0x000000, 0.08);
  const width = 0.0225;
  for (const [y0, y1, color] of [
    [1.6555, 1.6612, lips],
    [1.654, 1.6557, mixHex(lips, 0x1c0b0a, 0.72)],
    [1.6475, 1.6542, mixHex(lips, 0xffffff, 0.06)],
  ]) {
    skin.paint(color, KIND.skin);
    skin
      .strip(
        [-1, -0.45, 0, 0.45, 1].map((k) => {
          const z = k * width,
            fade = 1 - Math.abs(k) ** 2.5;
          const middle = 1.6548;
          return [
            [face(1.655, z, 0.0008 + 0.0028 * fade), lerp(middle, y1, fade), z],
            [face(1.655, z, 0.0008 + 0.0028 * fade), lerp(middle, y0, fade), z],
          ];
        }),
      )
      .done();
  }
  if (t.glasses) {
    skin.paint(0x1d1f24, KIND.eye);
    for (const side of [-1, 1]) {
      const first = skin.vertices;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU;
        for (const r of [1, 0.83]) {
          const z = side * 0.0315 + Math.cos(a) * 0.0205 * r;
          skin.vertex(face(1.7125, 0.03, 0.0085), 1.7125 + Math.sin(a) * 0.0155 * r, z);
        }
      }
      for (let i = 0; i < 10; i++) {
        const a = first + i * 2,
          b = first + ((i + 1) % 10) * 2;
        skin.quad(a, a + 1, b + 1, b);
      }
      skin.done();
      const x = face(1.7125, 0.03, 0.0085);
      skin
        .strip(
          [
            [
              [x, 1.7155, side * 0.051],
              [x, 1.7175, side * 0.051],
            ],
            [
              [HEAD_X - 0.005, 1.7155, side * 0.0795],
              [HEAD_X - 0.005, 1.7185, side * 0.0795],
            ],
          ].map(([a, b]) => (side > 0 ? [a, b] : [b, a])),
        )
        .done();
    }
  }
}

// A cap of hair (or cloth) over the skull, from the crown down to `line(turn)`, `thick(turn, down)` metres
// proud of it, with its edge tucked in.
function shell(skin, headAt, turns, line, thick, rows, { lift = 0, tuck = true } = {}) {
  const first = skin.vertices;
  const n = turns.length;
  const crown = skin.vertex(HEAD_X - 0.004, CROWN + thick(0, 0) + lift, 0);
  for (let i = 1; i <= rows + (tuck ? 1 : 0); i++) {
    const last = i > rows;
    const down = Math.min(1, i / rows);
    for (const turn of turns) {
      const end = line(turn);
      const y = end + (CROWN - end) * Math.cos((down * Math.PI) / 2);
      const [f, b, s] = headAt(Math.min(y, 1.8265));
      const c = Math.cos(turn),
        q = Math.sin(turn);
      const k = (Math.abs(c) ** HEAD_N + Math.abs(q) ** HEAD_N) ** (-1 / HEAD_N);
      const e = last ? -0.004 : thick(turn, down);
      skin.vertex(
        HEAD_X + c * k * ((c > 0 ? f : b) + e),
        y + (last ? -0.001 : e * 0.75 * (1 - down) + lift * (1 - down)),
        q * k * (s + e),
        last ? 0.5 : 1 - 0.18 * down,
      );
    }
  }
  for (let j = 0; j < n; j++) skin.tri(first + 1 + j, crown, first + 1 + ((j + 1) % n));
  for (let i = 0; i < rows - (tuck ? 0 : 1); i++)
    for (let j = 0; j < n; j++) {
      const a = first + 1 + i * n + j,
        b = first + 1 + i * n + ((j + 1) % n);
      skin.tri(a, b, a + n);
      skin.tri(b, b + n, a + n);
    }
  return skin.done();
}

// Hair or cloth hanging round the back of the head, open in front of the ears.
function drape(skin, rings, from, count) {
  const turns = round_back(from, count);
  skin.loft(rings, turns, { open: true }).done();
  const inner = rings.map((ring) => ({
    ...ring,
    f: ring.f - 0.012,
    b: ring.b - 0.012,
    s: ring.s - 0.012,
    shade: 0.45,
  }));
  skin.loft(inner, turns, { open: true, inside: true }).done();
}

function addHair(skin, t, outfit, headAt, turns, fine) {
  const { cut } = t;
  skin.paint(t.hair, KIND.hair);
  const under = outfit.head === "toque" || outfit.head === "cap" || outfit.head === "hardhat" || t.helmet;
  if (t.cover === "turban") return;
  const rows = fine ? 6 : 3;
  if (cut === "shaved") return; // (its scalp is painted: addHead)
  if (cut === "receding") {
    // round the back and sides only
    const line = hairline(1.8, 1.7, 1.63);
    if (under) shell(skin, headAt, turns, line, () => 0.005, rows);
    else
      drape(
        skin,
        [1.765, 1.74, 1.7, 1.64].map((y, i) => {
          const [f, b, s] = headAt(y);
          const e = [0.001, 0.011, 0.012, 0.006][i];
          return { y, x: HEAD_X, f: f + e, b: b + e, s: s + e, n: HEAD_N };
        }),
        1.15,
        fine ? 12 : 6,
      );
    return;
  }
  const volume = {
    short: 0.014,
    crop: 0.009,
    parted: 0.019,
    curls: 0.036,
    bob: 0.02,
    long: 0.017,
    ponytail: 0.011,
    bun: 0.011,
  }[cut];
  const line =
    cut === "short" || cut === "crop" || cut === "parted"
      ? hairline(1.779, 1.703, 1.63)
      : cut === "curls"
        ? hairline(1.783, 1.69, 1.615)
        : hairline(1.785, 1.708, 1.625);
  const thick = (turn, down) => {
    const front = 0.5 + 0.5 * Math.cos(turn);
    let e = volume;
    if (cut === "parted") e *= (0.75 + 0.55 * front) * (1 + 0.35 * Math.sin(turn + 0.6));
    if (cut === "short") e *= 0.75 + 0.5 * front * (1 - down);
    if (cut === "curls")
      e *= 0.86 + 0.16 * Math.sin(turn * 5) * Math.sin(down * 9 + 1) + 0.14 * Math.cos(turn * 3 + down * 7);
    e *= lerp(1, cut === "curls" ? 0.75 : 0.5, down ** 3);
    return under ? Math.min(e, 0.006) : e;
  };
  shell(skin, headAt, turns, line, thick, rows);
  const drop = (y, e, more = {}) => {
    const [f, b, s] = headAt(Math.max(1.64, y));
    return { y, x: HEAD_X - 0.004, f: f + e, b: b + e, s: s + e, n: HEAD_N, ...more };
  };
  const count = fine ? 13 : 6;
  if (cut === "bob")
    drape(
      skin,
      [
        drop(1.752, under ? 0.005 : 0.013),
        drop(1.71, 0.02),
        drop(1.66, 0.027),
        { ...drop(1.625, 0.03), f: 0.09, b: 0.092, s: 0.088 },
        { ...drop(1.605, 0.02), f: 0.082, b: 0.076, s: 0.078 },
      ],
      0.98,
      count,
    );
  else if (cut === "long") {
    const long = fine ? [1.752, 1.71, 1.66, 1.6, 1.53, 1.46, 1.39] : [1.752, 1.66, 1.53, 1.39];
    drape(
      skin,
      long.map((y) => {
        const low = smooth(1.64, 1.45, y);
        const ring = drop(y, under ? 0.006 : 0.016);
        return {
          ...ring,
          x: lerp(ring.x, -0.03, low),
          f: lerp(ring.f, 0.075, low),
          b: lerp(ring.b, 0.108 + 0.02 * t.build, smooth(1.62, 1.44, y)),
          s: lerp(ring.s + 0.004, y < 1.42 ? 0.075 : 0.092, low),
          bones: y > 1.58 ? [BONE.neck] : [BONE.neck, BONE.chest, smooth(1.62, 1.44, y)],
        };
      }),
      1.05,
      count,
    );
    skin.on(BONE.neck);
  } else if (cut === "ponytail") {
    skin.on(BONE.neck);
    skin
      .rod(
        [
          [-0.088, 1.775, 0, 0.012],
          [-0.125, 1.77, 0, 0.026],
          [-0.15, 1.7, 0, 0.031],
          [-0.147, 1.6, 0, 0.026],
          [-0.14, 1.51, 0, 0.008],
        ],
        fine ? 7 : 4,
      )
      .done();
  } else if (cut === "bun" && !under) skin.ball(-0.1, 1.795, 0, 0.041, 0.038, 0.041, fine ? 9 : 5, fine ? 6 : 4).done();
}

function addBeard(skin, t, headAt) {
  const full = t.beard === "full" || t.cover === "turban";
  const turns = [-1.42, -1.1, -0.78, -0.5, -0.24, 0, 0.24, 0.5, 0.78, 1.1, 1.42];
  const upper = (a) => (a > 1.0 ? 1.7 : a > 0.62 ? 1.672 : a > 0.3 ? 1.652 : 1.6445);
  skin.paint(mixHex(t.hair, 0x15100d, 0.15), KIND.hair).on(BONE.neck);
  const rows = 5,
    first = skin.vertices;
  for (let i = 0; i < rows; i++)
    for (const turn of turns) {
      const a = Math.abs(turn);
      const y = lerp(full ? 1.585 : 1.601, upper(a), i / (rows - 1));
      const [f, b, s] = headAt(Math.max(y, 1.606));
      const c = Math.cos(turn),
        q = Math.sin(turn);
      const k = (Math.abs(c) ** HEAD_N + Math.abs(q) ** HEAD_N) ** (-1 / HEAD_N);
      const e = i === rows - 1 ? 0.0005 : (full ? 0.014 : 0.006) * (1 - 0.4 * (a / 1.42) ** 2);
      skin.vertex(HEAD_X + c * k * ((c > 0 ? f : b) + e), y, q * k * (s + e), i === 0 ? 0.6 : 0.95);
    }
  const n = turns.length;
  for (let i = 0; i + 1 < rows; i++)
    for (let j = 0; j + 1 < n; j++) {
      const a = first + i * n + j;
      skin.tri(a, a + n, a + 1);
      skin.tri(a + 1, a + n, a + n + 1);
    }
  skin.done();
  // moustache
  skin
    .strip(
      [-1, -0.5, 0, 0.5, 1].map((k) => {
        const z = k * 0.029,
          drop = 0.008 * k * k;
        const [f, , s] = headAt(1.667);
        const x = HEAD_X + f * (1 - (Math.abs(z) / s) ** HEAD_N) ** (1 / HEAD_N) + 0.0045;
        return [
          [x - 0.002, 1.6725 - drop, z],
          [x + 0.0005, 1.6622 - drop, z],
        ];
      }),
    )
    .done();
}

function addHeadscarf(skin, t, headAt, fine) {
  const dark = t.coverColor;
  skin.paint(dark, KIND.cloth).on(BONE.neck);
  const turns = fine ? FACE_TURNS : round(8);
  shell(skin, headAt, turns, hairline(1.777, 1.7, 1.63), (_, down) => 0.012 + 0.004 * down, fine ? 6 : 3);
  const ring = (y, e, more) => {
    const [f, b, s] = headAt(Math.max(y, 1.625));
    return { y, x: HEAD_X, f: f + e, b: b + e, s: s + e, n: HEAD_N, ...more };
  };
  drape(skin, [ring(1.765, 0.013), ring(1.71, 0.017), ring(1.65, 0.017), ring(1.618, 0.014)], 0.78, fine ? 14 : 6);
  const [f, b, s] = trunk(t, 1.45, 0.036);
  skin
    .loft(
      [
        { y: 1.44, f, b, s: s * 0.86, bones: [BONE.chest], shade: 0.9 },
        { y: 1.5, f: f * 0.92, b: b * 0.92, s: s * 0.76, bones: [BONE.chest] },
        { y: 1.55, x: 0.004, f: 0.082, b: 0.085, s: 0.082, bones: [BONE.chest, BONE.neck, 0.5] },
        { y: 1.6, x: HEAD_X, f: 0.09, b: 0.084, s: 0.074, bones: [BONE.neck], shade: 0.92 },
        { y: 1.628, x: HEAD_X, f: 0.099, b: 0.092, s: 0.071, bones: [BONE.neck] },
        { y: 1.63, x: HEAD_X, f: 0.082, b: 0.08, s: 0.058, bones: [BONE.neck], shade: 0.5 },
      ],
      fine ? round(14) : round(7),
    )
    .done();
}

function addHood(skin, t, outfit, headAt, fine) {
  const { top } = outfit;
  const kind = top.cut === "raincoat" ? KIND.rubber : top.cut === "puffer" ? KIND.puffer : KIND.cloth;
  // some hair at the forehead
  skin.paint(t.hair, KIND.hair).on(BONE.neck);
  shell(skin, headAt, fine ? FACE_TURNS : round(8), hairline(1.782, 1.72, 1.66), () => 0.005, fine ? 5 : 3);
  skin.paint(top.color, kind);
  const turns = round_back(0.86, fine ? 14 : 7);
  const rings = [
    { y: 1.5, x: -0.012, f: 0.1, b: 0.106, s: 0.112, bones: [BONE.chest] },
    { y: 1.56, x: -0.006, f: 0.1, b: 0.108, s: 0.1, bones: [BONE.chest, BONE.neck, 0.5] },
    { y: 1.63, x: 0, f: 0.112, b: 0.116, s: 0.1, bones: [BONE.neck] },
    { y: 1.71, x: 0.002, f: 0.12, b: 0.126, s: 0.103, bones: [BONE.neck] },
    { y: 1.78, x: 0.004, f: 0.12, b: 0.122, s: 0.098, bones: [BONE.neck] },
    { y: 1.83, x: 0.008, f: 0.1, b: 0.096, s: 0.076, bones: [BONE.neck] },
    { y: 1.856, x: 0.012, f: 0.06, b: 0.05, s: 0.042, bones: [BONE.neck] },
  ];
  skin.loft(rings, turns, { open: true, top: 0.006 }).done();
  const inner = rings.map((ring) => ({ ...ring, f: ring.f - 0.01, b: ring.b - 0.014, s: ring.s - 0.01, shade: 0.4 }));
  skin.loft(inner, turns, { open: true, inside: true }).done();
  // the peak over the forehead, and fur or a hem round the opening
  skin
    .loft(
      [
        { y: 1.79, x: 0.012, f: 0.108, b: 0.05, s: 0.094 },
        { y: 1.825, x: 0.012, f: 0.102, b: 0.05, s: 0.08 },
        { y: 1.855, x: 0.012, f: 0.066, b: 0.04, s: 0.046 },
      ],
      fine ? [-1.2, -0.8, -0.4, 0, 0.4, 0.8, 1.2] : [-1, 0, 1],
      { open: true },
    )
    .done();
  if (!fine) return;
  skin.paint(top.fur ? 0xb7a58c : mixHex(top.color, 0x000000, 0.25), top.fur ? KIND.knit : kind);
  const r = top.fur ? 0.018 : 0.007;
  const edge = [];
  for (const side of [-1, 1]) {
    const half = [
      [0.075, 1.535, 0.058],
      [0.084, 1.6, 0.078],
      [0.087, 1.69, 0.086],
      [0.1, 1.765, 0.078],
      [0.116, 1.8, 0.048],
    ].map(([x, y, z]) => [x, y, side * z, r]);
    edge.push(...(side < 0 ? half : [[0.121, 1.808, 0, r], ...half.reverse()]));
  }
  skin.rod(edge, 5).done();
}

function addHat(skin, t, outfit, headAt, turns, fine) {
  skin.on(BONE.neck);
  if (t.cover === "turban") {
    skin.paint(t.coverColor, KIND.knit);
    shell(
      skin,
      headAt,
      turns,
      hairline(1.768, 1.728, 1.69),
      (turn, down) => 0.02 + 0.032 * Math.sin(Math.min(1, down * 1.25) * Math.PI * 0.75) + 0.006 * Math.cos(turn * 2),
      fine ? 7 : 3,
      { lift: 0.012 },
    );
    return;
  }
  const { head } = outfit;
  if (head === "toque") {
    skin.paint(outfit.hatColor, KIND.knit);
    const line = hairline(1.768, 1.725, 1.69);
    shell(skin, headAt, turns, line, (_, down) => 0.012 + 0.006 * (1 - down), fine ? 6 : 3, { lift: 0.02 });
    if (fine) {
      // the cuff, folded up
      skin.paint(mixHex(outfit.hatColor, 0xffffff, 0.12), KIND.knit);
      const first = skin.vertices,
        n = turns.length;
      for (const [dy, e, shade] of [
        [-0.004, 0.005, 0.6],
        [0, 0.018, 1],
        [0.036, 0.021, 1],
        [0.041, 0.012, 0.8],
      ])
        for (const turn of turns) {
          const y = line(turn) + dy;
          const [f, b, s] = headAt(y);
          const c = Math.cos(turn),
            q = Math.sin(turn);
          const k = (Math.abs(c) ** HEAD_N + Math.abs(q) ** HEAD_N) ** (-1 / HEAD_N);
          skin.vertex(HEAD_X + c * k * ((c > 0 ? f : b) + e), y, q * k * (s + e), shade);
        }
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < n; j++) {
          const a = first + i * n + j,
            b = first + i * n + ((j + 1) % n);
          skin.tri(a, a + n, b);
          skin.tri(b, a + n, b + n);
        }
      skin.done();
    }
    if (t.child || t.build > 0.98) {
      skin.paint(0xe9e5da, KIND.knit);
      skin.ball(HEAD_X - 0.004, 1.885, 0, 0.03, 0.028, 0.03, fine ? 8 : 5, fine ? 5 : 4).done();
    }
  } else if (head === "cap") {
    skin.paint(outfit.hatColor, KIND.cloth);
    shell(skin, headAt, turns, hairline(1.772, 1.745, 1.73), (_, down) => 0.011 + 0.003 * down, fine ? 5 : 3);
    // the brim, curved down at the sides
    const brim = (out, shade) =>
      skin.strip(
        [-1, -0.6, -0.2, 0.2, 0.6, 1].map((k) => {
          const z = k * 0.062;
          const root = HEAD_X + 0.103 * Math.sqrt(1 - (z / 0.09) ** 2) - 0.01;
          const reach = 0.068 * Math.sqrt(1 - 0.72 * k * k);
          const y = 1.7755 - 0.011 * k * k + out;
          const a = [root, y, z],
            b = [root + reach + 0.008, y - 0.009, z];
          return [a, b, shade];
        }),
        [0, out < 0 ? -1 : 1, 0],
      );
    brim(0, 1).done();
    brim(-0.004, 0.5).done();
  } else if (head === "police") {
    // a peaked cap: a band round the head, a crown wider than it, and a short black peak
    const ring = (y, e, tilt, shade) => {
      const [f, b, s] = headAt(1.77);
      return { y, x: HEAD_X, f: f + e, b: b + e, s: s + e, n: 2.1, tilt, shade };
    };
    const around = fine ? round(18) : round(8);
    skin.paint(0x9fb0c8, KIND.reflect);
    skin.loft([ring(1.766, 0.009, 0.08), ring(1.794, 0.011, 0.1)], around).done();
    skin.paint(outfit.hatColor, KIND.cloth);
    skin
      .loft(
        [ring(1.794, 0.011, 0.1, 0.8), ring(1.826, 0.034, 0.16), ring(1.838, 0.03, 0.18), ring(1.843, 0, 0.1)],
        around,
        {
          top: 0.002,
        },
      )
      .done();
    skin.paint(0x0d0e11, KIND.rubber);
    for (const out of [0, -0.004])
      skin
        .strip(
          [-1, -0.6, -0.2, 0.2, 0.6, 1].map((k) => {
            const z = k * 0.07;
            const root = HEAD_X + 0.1 * Math.sqrt(1 - (z / 0.092) ** 2);
            return [
              [root, 1.772 - 0.006 * k * k + out, z],
              [root + 0.05 * Math.sqrt(1 - 0.8 * k * k), 1.752 - 0.012 * k * k + out, z],
            ];
          }),
          [0, out < 0 ? -1 : 1, 0],
        )
        .done();
  } else if (head === "hardhat") {
    skin.paint(outfit.hardHat, KIND.rubber);
    shell(skin, headAt, turns, hairline(1.774, 1.762, 1.752), () => 0.024, fine ? 6 : 3, { lift: 0.012 });
    const first = skin.vertices,
      n = turns.length;
    for (const [e, y, shade] of [
      [0.012, 1.771, 1],
      [0.044, 1.763, 1],
      [0.044, 1.758, 0.7],
      [0.012, 1.764, 0.5],
    ])
      for (const turn of turns) {
        const c = Math.cos(turn),
          q = Math.sin(turn);
        const ahead = c > 0 ? 0.02 * c : 0;
        skin.vertex(HEAD_X + c * (0.1 + e + ahead), y - 0.006 * Math.max(0, c), q * (0.08 + e), shade);
      }
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < n; j++) {
        const a = first + i * n + j,
          b = first + i * n + ((j + 1) % n);
        skin.tri(a, b, a + n);
        skin.tri(b, b + n, a + n);
      }
    skin.done();
    if (fine) {
      skin.on(BONE.neck);
      skin
        .rod(
          [
            [0.104, 1.8, 0, 0.007],
            [0.06, 1.852, 0, 0.011],
            [0, 1.869, 0, 0.011],
            [-0.065, 1.848, 0, 0.011],
            [-0.108, 1.795, 0, 0.007],
          ],
          5,
        )
        .done();
    }
  }
}

function addSkirt(skin, t, { color, hem }, top, fine) {
  const ys = fine ? steps(hem, 0.84, 5) : [hem, 0.84];
  skin.paint(color, KIND.cloth);
  const waist = Math.max(0.9, top.hem);
  const rings = [...ys, waist - 0.012, waist + 0.012, waist + 0.08].map((y) => {
    // (its waist is under the hem of the top)
    const [f, b, s] = trunk(t, Math.max(y, 0.86), y > top.hem ? -0.012 : 0.02);
    const below = Math.max(0, 0.9 - y);
    return { y, f: f + below * 0.2, b: b + below * 0.22, s: s + below * 0.16, n: 2.2, bones: [BONE.body] };
  });
  const first = rings[0];
  const lip = { ...first, y: first.y + 0.012, f: first.f - 0.014, b: first.b - 0.014, s: first.s - 0.014, shade: 0.4 };
  const pleat = (turn, ring) => 1 - 0.12 * (0.5 + 0.5 * Math.sin(turn * 9)) * smooth(0.9, 0.5, ring.y);
  skin.loft([lip, ...rings], fine ? round(18) : round(8), { bones: swingWith(), shade: pleat }).done();
}

function addPack(skin, t, { color, big }, outfit, { loose, on }, fine) {
  const [, b] = trunk(t, 1.3, loose);
  const deep = big ? 0.075 : 0.058,
    wide = big ? 0.142 : 0.122;
  skin.paint(color, KIND.cloth).on(BONE.chest);
  const x = -b - deep * 0.8;
  const tall = big ? 0.215 : 0.18;
  if (!fine) {
    skin.pad(x, 1.28, 0, deep, tall, wide, 6).done();
    return;
  }
  skin.pad(x, 1.28, 0, deep, tall, wide, 12).done();
  skin.pad(x - deep * 0.85, 1.2, 0, 0.032, tall * 0.5, wide * 0.78, 10).done();
  if (outfit.reflective || t.child) {
    skin.paint(0xe3e8e8, KIND.reflect);
    skin
      .strip([
        [
          [x - deep * 1.32, 1.285, -wide * 0.7],
          [x - deep * 1.32, 1.305, -wide * 0.7],
        ],
        [
          [x - deep * 1.32, 1.285, wide * 0.7],
          [x - deep * 1.32, 1.305, wide * 0.7],
        ],
      ])
      .done();
  }
  skin.paint(mixHex(color, 0x000000, 0.35), KIND.cloth);
  // the straps, up the chest and over the shoulders
  const over = on.top(0.06);
  const inward = (side) => (y) => side * lerp(0.088, 0.074, smooth(1.36, 1.5, y));
  for (const side of [-1, 1]) {
    addRibbon(skin, on, on.rows(1.14, over), inward(side), 0.021, 0.007, 1);
    addRibbon(skin, on, on.rows(1.4, over), inward(side), 0.021, 0.007, -1);
  }
}

// A strap from the right shoulder to a bag on the left hip.
function addStrap(skin, t, color, { loose, on }, fine) {
  if (fine) {
    skin.paint(mixHex(color, 0x000000, 0.25), KIND.leather);
    const over = on.top(0.07);
    const ys = steps(0.98, over, 7).concat(on.rows(0.98, over));
    const heights = [...new Set(ys)].sort((a, b) => a - b).filter((y, i, all) => !i || y - all[i - 1] > 0.012);
    for (const way of [1, -1])
      skin
        .strip(
          heights.map((y) => {
            const z = lerp(-0.15, 0.066, (y - 0.98) / (over - 0.98));
            const [ax] = on.point(y, z, 0.007, way);
            return Object.assign(
              [
                [ax, y - 0.015, z + 0.008],
                [ax, y + 0.015, z - 0.008],
              ],
              { bones: spine(y) },
            );
          }),
        )
        .done();
  }
  const [, , s] = trunk(t, 0.93, loose);
  skin.paint(color, KIND.leather).on(BONE.body, BONE.left, 0.25);
  skin.pad(-0.02, 0.9, -s - 0.036, 0.13, 0.095, 0.034, fine ? 10 : 6).done();
}

function addScarf(skin, t, color, fine) {
  skin.paint(color, KIND.knit).on(BONE.chest, BONE.neck, 0.4);
  const around = fine ? round(12) : round(7);
  skin
    .loft(
      [
        { y: 1.5, x: 0.0, f: 0.084, b: 0.082, s: 0.09, shade: 0.7 },
        { y: 1.525, x: 0.002, f: 0.1, b: 0.094, s: 0.1 },
        { y: 1.57, x: 0.004, f: 0.1, b: 0.09, s: 0.09 },
        { y: 1.602, x: 0.004, f: 0.084, b: 0.078, s: 0.072 },
        { y: 1.6, x: 0.004, f: 0.066, b: 0.064, s: 0.056, shade: 0.5 },
      ],
      around,
    )
    .done();
  if (!fine) return;
  const [f] = trunk(t, 1.35, 0.05);
  skin.on(BONE.chest);
  skin.pad(f - 0.012, 1.36, -0.035, 0.013, 0.13, 0.036, 8, 3).done();
}

function addCarried(skin, t, outfit, fine) {
  const { extras } = t;
  const z = shoulderOut(t);
  const elbow = SHOULDER - UPPER_ARM;
  if (extras.cane) {
    skin.paint(0x4a3222, KIND.leather).on(limb(1).elbow);
    skin
      .rod(
        [
          [0.03, 0.02, z, 0.011],
          [0.03, elbow - 0.25, z, 0.0125],
          [0.012, elbow - 0.225, z, 0.0125],
          [-0.05, elbow - 0.235, z, 0.012],
        ],
        fine ? 6 : 4,
      )
      .done();
  }
  if (extras.phone) {
    skin.paint(0x15171b, KIND.eye).on(limb(1).elbow);
    skin.pad(0.045, elbow - 0.31, z - 0.004, 0.037, 0.075, 0.0055, 8, 6).done();
    if (fine) {
      // (its screen faces its owner once the hand comes up: the side away from the back of the hand)
      skin.paint(0xaecbf0, KIND.glow);
      const y = elbow - 0.31;
      skin
        .strip(
          [
            [
              [0.013, y - 0.065, z - 0.0102],
              [0.077, y - 0.065, z - 0.0102],
            ],
            [
              [0.013, y + 0.065, z - 0.0102],
              [0.077, y + 0.065, z - 0.0102],
            ],
          ],
          [0, 0, -1],
        )
        .done();
    }
  }
  if (extras.bag) {
    const color = outfit.bag;
    skin.paint(color, KIND.cloth).on(limb(-1).elbow);
    skin.pad(0, elbow - 0.51, -z - 0.012, 0.145, 0.155, 0.052, fine ? 10 : 5, 5).done();
    if (fine) {
      skin.paint(mixHex(color, 0x000000, 0.4), KIND.leather);
      for (const dz of [-0.026, 0.026])
        skin
          .rod(
            [
              [0.062, elbow - 0.36, -z - 0.012 + dz, 0.005],
              [0.03, elbow - 0.295, -z + dz * 0.3, 0.005],
              [-0.03, elbow - 0.295, -z + dz * 0.3, 0.005],
              [-0.062, elbow - 0.36, -z - 0.012 + dz, 0.005],
            ],
            4,
          )
          .done();
    }
  }
}

// Open, in the right hand: eight panels between ribs, lighter at the edge, with the shaft through the palm.
function addUmbrella(skin, t, color) {
  const z = shoulderOut(t);
  // (leaning in over the head, about the palm)
  const lean = new THREE.Matrix4()
    .makeTranslation(SHAFT[0], SHAFT[1], z)
    .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.1, 0, 0.13)));
  const at = new THREE.Vector3();
  skin.move = (x, y, w) => at.set(x, y, w).applyMatrix4(lean).toArray();
  skin.on(BONE.chest);
  const R = 0.56,
    ribs = 8,
    sides = ribs * 2,
    top = 0.86;
  const two = luma(color) > 0.05 && t.build > 1.04;
  const pale = mixHex(color, 0xfff6db, 0.3);
  for (const inside of [false, true]) {
    for (let panel = 0; panel < ribs; panel++) {
      skin.paint(two && panel % 2 ? 0xe9e7e0 : color, KIND.rubber);
      const first = skin.vertices;
      const rows = 4;
      for (let i = 0; i <= rows; i++)
        for (let j = 0; j <= 2; j++) {
          const k = [0, 0.34, 0.66, 0.94, 1][i],
            turn = ((panel * 2 + j) / sides) * TAU;
          // between the ribs the cloth is flatter and its edge curves in
          const mid = j === 1 ? 1 : 0;
          const r = R * Math.sin((k * Math.PI) / 2.35) * 1.03 * (1 - 0.075 * mid * k * k);
          const y = top - 0.235 * k ** 2.1 + 0.016 * mid * k * k - (inside ? 0.004 : 0);
          if (i === rows) skin.paint(two && panel % 2 ? 0xe9e7e0 : pale, KIND.rubber);
          skin.vertex(r * Math.cos(turn), y, r * Math.sin(turn), inside ? 0.5 : 1);
        }
      for (let i = 0; i < rows; i++)
        for (let j = 0; j < 2; j++) {
          const a = first + i * 3 + j;
          if (inside) skin.quad(a, a + 3, a + 4, a + 1);
          else skin.quad(a, a + 1, a + 4, a + 3);
        }
      skin.done();
    }
  }
  skin.paint(0x5d6167, KIND.leather);
  skin
    .rod(
      [
        [0, top + 0.05, 0, 0.003],
        [0, top - 0.02, 0, 0.008],
        [0, -0.05, 0, 0.0075],
      ],
      5,
    )
    .done();
  skin.paint(0x2c2018, KIND.leather);
  skin
    .rod(
      [
        [0, -0.04, 0, 0.012],
        [0, -0.13, 0, 0.012],
        [0.02, -0.165, 0, 0.012],
        [0.05, -0.15, 0, 0.011],
      ],
      5,
    )
    .done();
  skin.move = null;
}

const skin = new Skin();

// The geometry of someone with `traits` dressed in `outfit`. `userData.ranges` says where in the index the
// near figure, the umbrella and the far figure are.
export function personGeometry(traits, outfit, { fists = false } = {}) {
  skin.reset();
  skin.dust = outfit.season === "snow" ? 0.62 : 0;
  let spread = 0;
  const figure = (fine) => {
    addPelvis(skin, traits, outfit, fine);
    for (const side of [-1, 1]) addLeg(skin, traits, outfit, side, fine);
    const cloth = addTop(skin, traits, outfit, fine);
    if (outfit.skirt) addSkirt(skin, traits, outfit.skirt, outfit.top, fine);
    // (the arms hang clear of the hips and whatever is over them)
    spread = clamp((trunk(traits, 0.95, cloth.loose)[2] + 0.055 - shoulderOut(traits)) / 0.5, 0.05, 0.3);
    const { extras } = traits;
    for (const side of [-1, 1]) {
      const holds = fists || (side > 0 ? extras.cane || (traits.carries && outfit.season === "rain") : extras.bag);
      addArm(skin, traits, outfit, side, cloth, fine, holds);
    }
    addHead(skin, traits, outfit, fine);
    if (outfit.scarf) addScarf(skin, traits, outfit.scarf, fine);
    if (outfit.pack) addPack(skin, traits, outfit.pack, outfit, cloth, fine);
    if (outfit.strap) addStrap(skin, traits, outfit.strap, cloth, fine);
    addCarried(skin, traits, outfit, fine);
  };
  figure(true);
  const umbrella = skin.corners,
    vertices = skin.vertices;
  addUmbrella(skin, traits, outfit.umbrella);
  const far = skin.corners;
  figure(false);
  const geometry = skin.geometry({ umbrella, far, end: skin.corners, vertices });
  geometry.userData.spread = spread;
  return geometry;
}
