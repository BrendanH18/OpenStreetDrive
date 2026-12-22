// Coachwork: the bodies of buses, vans and trucks. A `Coach` is a stack of level outlines, each with its
// front, rear, half width and corner radii, joined into one smooth skin: a raked windshield, a hood, a
// crowned roof and rounded corners all come from the same few rows. Wheel arches are cut from its foot.
// Windows, lamps, lettering and stripes are laid on the skin by their place on its front, side or rear.
//
// Local +X is forward, +Y up, +Z right, the rear axle at the origin, as for cars. Shapes carry the cars'
// vertex numbers (car-finish.js) and use the cars' paint, glass and part materials, so a truck is a few draws.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { shareActorResources } from "./actor-resources.js";
import { flatQuads } from "./car-body.js";
import { carMaterials, carPaint, finished, FINISH, packCabin } from "./car-finish.js";
import { blobTexture } from "./textures.js";

const BLACK = 0x111214,
  ARCH_STEPS = 9;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const OUT = { front: [1, 0, 0], rear: [-1, 0, 0] };

// Paint whose colour is in the vertices, so a livery is part of the one bodywork draw.
export const fleetPaint = carPaint(0xffffff);
fleetPaint.vertexColors = true;
const contact = new THREE.MeshBasicMaterial({
  map: blobTexture(),
  transparent: true,
  depthWrite: false,
  color: 0x000000,
  opacity: 0.65,
});
shareActorResources([fleetPaint, contact]);

// What can be laid on a skin, by its places: `point(face, u, y, side)`, and the heights where it bends (`rows`).
export class Surface {
  normal(face, u, y, side = 1) {
    const e = 0.004;
    const du = this.point(face, u + e, y, side).sub(this.point(face, u - e, y, side));
    const dy = this.point(face, u, y + e, side).sub(this.point(face, u, y - e, side));
    const n = du.cross(dy).normalize();
    const out = OUT[face] ?? [0, 0, side];
    if (n.x * out[0] + n.z * out[2] < 0) n.negate();
    return n;
  }

  at(face, u, y, lift = 0, side = 1) {
    return this.point(face, u, y, side).addScaledVector(this.normal(face, u, y, side), lift);
  }

  // A lens, pane or panel that follows the skin. `u0` and `u1` may be [at the bottom, at the top], `lo` and
  // `hi` functions of the way across (0 to 1). Its `uv` runs with the reading direction from u0 to u1.
  patch(face, u0, u1, lo, hi, { lift = 0.005, round = 0, cols = 1, side = 1 } = {}) {
    const U = (v, t) => (Array.isArray(v) ? lerp(v[0], v[1], t) : v);
    const Y = (v, s) => (typeof v === "function" ? v(s) : v);
    const from = U(u0, 0.5),
      width = U(u1, 0.5) - from;
    const across = [];
    for (let k = 0; k <= cols; k++) across.push(k / cols);
    if (round)
      for (const q of [0.08, 0.3, 0.62, 1])
        across.push((q * round) / Math.abs(width), 1 - (q * round) / Math.abs(width));
    if (face !== "side") {
      const middle = this.row((Y(lo, 0.5) + Y(hi, 0.5)) / 2);
      const radius = face === "front" ? middle.nose : middle.tail;
      for (const q of [0, 0.38, 0.71, 0.92, 1])
        for (const sign of [-1, 1]) across.push((sign * (middle.half - radius + radius * q) - from) / width);
      if (middle.bow && face === "front")
        for (const q of [-0.6, -0.3, 0, 0.3, 0.6]) across.push((q * middle.half - from) / width);
    }
    const s = across
      .filter((v) => v >= 0 && v <= 1)
      .sort((a, b) => a - b)
      .filter((v, i, all) => i === 0 || v === 1 || (v - all[i - 1] > 1e-3 && 1 - v > 1e-3))
      .filter((v, i, all) => i === 0 || v !== all[i - 1]);
    const bottom = Math.min(...s.map((v) => Y(lo, v))),
      height = Math.max(...s.map((v) => Y(hi, v)));
    const knots = this.rows.map((row) => row.y).filter((y) => y > bottom && y < height);
    const columns = s.map((v) => {
      const low = Y(lo, v),
        high = Y(hi, v),
        d = Math.min(v, 1 - v) * Math.abs(width);
      const inset = round && d < round ? round - Math.sqrt(round ** 2 - (round - d) ** 2) : 0;
      const a = low + inset,
        b = Math.max(a, high - inset);
      return [a, ...knots.map((y) => clamp(y, a, b)), b].map((y) => {
        const t = (y - low) / (high - low || 1),
          u = lerp(U(u0, t), U(u1, t), v);
        return { p: this.at(face, u, y, lift, side), n: this.normal(face, u, y, side), uv: [v, t] };
      });
    });
    const triangles = [];
    for (let i = 0; i + 1 < columns.length; i++)
      for (let k = 0; k + 1 < columns[i].length; k++) {
        const [a, b, c, d] = [columns[i][k], columns[i + 1][k], columns[i + 1][k + 1], columns[i][k + 1]];
        triangles.push([a, b, c], [a, c, d]);
      }
    return sheet(triangles);
  }

  // A flat shape on the skin: a polygon of [u, y], its corners rounded.
  pane(face, outline, { lift = 0.005, round = 0, side = 1 } = {}) {
    const points = round ? rounded(outline, round) : outline;
    const corners = points.map(([u, y]) => ({ p: this.at(face, u, y, lift, side), n: this.normal(face, u, y, side) }));
    const contour = points.map(([u, y]) => new THREE.Vector2(u, y));
    return sheet(THREE.ShapeUtils.triangulateShape(contour, []).map((t) => t.map((k) => corners[k])));
  }

  // A line of even width along [u, y] points: shut lines, stripes and trim.
  line(face, points, width, { lift = 0.004, closed = false, side = 1 } = {}) {
    const triangles = [];
    const all = closed ? [...points, points[0]] : points;
    for (let i = 0; i + 1 < all.length; i++) {
      const [a, b] = [all[i], all[i + 1]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [du, dy] = [((b[0] - a[0]) / length) * (width / 2), ((b[1] - a[1]) / length) * (width / 2)];
      const cuts = [-width / 2 / length, 1 + width / 2 / length];
      for (const { y } of this.rows) {
        const t = (y - a[1]) / (b[1] - a[1] || 1e-9);
        if (t > 0.001 && t < 0.999) cuts.push(t);
      }
      cuts.sort((p, q) => p - q);
      const ends = cuts.map((t) =>
        [-1, 1].map((s) => {
          const u = lerp(a[0], b[0], t) - s * dy,
            y = lerp(a[1], b[1], t) + s * du;
          return { p: this.at(face, u, y, lift, side), n: this.normal(face, u, y, side) };
        }),
      );
      for (let k = 0; k + 1 < ends.length; k++)
        triangles.push([ends[k][0], ends[k + 1][0], ends[k + 1][1]], [ends[k][0], ends[k + 1][1], ends[k][1]]);
    }
    return sheet(triangles);
  }

  // Block letters centred on `u`, their foot at `y`, reading the right way round on every face.
  letters(face, text, u, y, height, { weight = 0.17, lift = 0.007, side = 1, wide = 1 } = {}) {
    const way = face === "side" ? side : face === "rear" ? 1 : -1;
    const size = height * wide;
    const breadth = (letter) => (letter === "I" ? 0 : 0.6) * size;
    const gap = 0.26 * size + weight * height * 0.3;
    const total = [...text].reduce((sum, letter) => sum + breadth(letter) + gap, -gap);
    let at = -total / 2;
    const strokes = [];
    for (const letter of text) {
      for (const points of STROKES[letter] ?? [])
        strokes.push(
          this.line(
            face,
            points.map(([a, b]) => [u + way * (at + a * size), y + b * height]),
            weight * height,
            { lift, side },
          ),
        );
      at += breadth(letter) + gap;
    }
    return merged(strokes);
  }

  // Slanted warning stripes meeting in the middle, over [-half, half] by [lo, hi].
  chevrons(face, half, lo, hi, pitch, options = {}) {
    const out = [];
    for (const way of [-1, 1])
      for (let c = lo - half; c < hi + half; c += 2 * pitch) {
        // (y + |u| between c and c + pitch)
        let shape = [
          [0, lo],
          [half, lo],
          [half, hi],
          [0, hi],
        ];
        shape = clip(shape, ([u, y]) => y + u - c);
        shape = clip(shape, ([u, y]) => c + pitch - y - u);
        if (shape.length > 2)
          out.push(
            this.pane(
              face,
              shape.map(([u, y]) => [u * way, y]),
              options,
            ),
          );
      }
    return merged(out);
  }
}

export class Coach extends Surface {
  // rows, bottom to top: { y, front, rear, half, nose, tail, bow, color, crease }. `nose` and `tail` are the
  // corner radii, `bow` how far the middle of the front stands ahead of its corners; what a row leaves out it
  // takes from the row below. `crease` keeps a sharp edge there; `color` paints the band above.
  constructor({ rows, stations = [], arches = [] }) {
    super();
    let below = { nose: 0.1, tail: 0.1, bow: 0, color: 0xffffff };
    this.rows = rows.map((row) => (below = { ...below, crease: false, ...row }));
    this.arches = arches;
    const sill = this.rows[0].y;
    const feet = [];
    for (const { x, y, r } of arches) {
      feet.push([x + r, sill]);
      for (let k = 0; k <= ARCH_STEPS; k++) {
        const a = (k / ARCH_STEPS) * Math.PI;
        feet.push([x + r * Math.cos(a), Math.max(sill, y + r * Math.sin(a))]);
      }
      feet.push([x - r, sill]);
    }
    for (const x of stations) if (!arches.some((a) => Math.abs(a.x - x) < a.r + 0.02)) feet.push([x, sill]);
    feet.sort((a, b) => b[0] - a[0]);
    const quarter = [0, 0.25, 0.5, 0.75, 1].map((k) => (k * Math.PI) / 2);
    this.stops = [
      ...[0, 0.5].map((f) => ({ face: "front", f, foot: sill })),
      ...quarter.map((a) => ({ face: "nose", a, foot: sill })),
      ...feet.map(([x, foot]) => ({ face: "side", x, foot })),
      ...quarter.map((a) => ({ face: "tail", a, foot: sill })),
      ...[0.5, 0].map((f) => ({ face: "rear", f, foot: sill })),
    ];
  }

  // The outline at a height, between the rows either side of it.
  row(y) {
    const { rows } = this;
    let i = 0;
    while (i < rows.length - 2 && rows[i + 1].y < y) i++;
    const a = rows[i],
      b = rows[i + 1];
    const t = clamp((y - a.y) / (b.y - a.y || 1), 0, 1);
    const p = {};
    for (const key of ["front", "rear", "half", "nose", "tail", "bow"]) p[key] = lerp(a[key], b[key], t);
    p.flat = p.half - p.nose;
    p.corner = p.front - p.bow * (p.flat / p.half) ** 2 - p.nose; // where the front corner meets the side
    return p;
  }

  place(stop, p) {
    switch (stop.face) {
      case "front":
        return [p.front - p.bow * ((stop.f * p.flat) / p.half) ** 2, stop.f * p.flat];
      case "nose":
        return [p.corner + p.nose * Math.cos(stop.a), p.flat + p.nose * Math.sin(stop.a)];
      case "side":
        return [clamp(stop.x, p.rear + p.tail, p.corner), p.half];
      case "tail":
        return [p.rear + p.tail * (1 - Math.sin(stop.a)), p.half - p.tail + p.tail * Math.cos(stop.a)];
      default:
        return [p.rear, stop.f * (p.half - p.tail)];
    }
  }

  // The painted skin, both halves, closed over the top.
  skin(crown = 0.02) {
    const { rows, stops } = this;
    const grid = rows.map((row, i) =>
      stops.map((stop) => {
        const y = i === 0 ? stop.foot : Math.max(row.y, stop.foot);
        const [x, z] = this.place(stop, y === row.y ? { ...this.row(y), ...this.level(row) } : this.row(y));
        return new THREE.Vector3(x, y, z);
      }),
    );
    const top = rows[rows.length - 1];
    grid.push(grid[grid.length - 1].map((p) => new THREE.Vector3(p.x, p.y + crown, 0)));
    const above = grid.map((line) => line.map(() => new THREE.Vector3()));
    const under = grid.map((line, i) => (rows[i]?.crease ? line.map(() => new THREE.Vector3()) : above[i]));
    const [ab, ac] = [new THREE.Vector3(), new THREE.Vector3()];
    const faces = [];
    const face = (i, corners) => {
      const [a, b, c] = corners.map(([r, j]) => grid[r][j]);
      const n = new THREE.Vector3().crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
      if (n.lengthSq() < 1e-12) return;
      for (const [r, j] of corners) (r === i ? above : under)[r][j].add(n);
      faces.push([i, corners]);
    };
    for (let i = 0; i + 1 < grid.length; i++)
      for (let j = 0; j + 1 < stops.length; j++) {
        face(i, [
          [i, j],
          [i + 1, j],
          [i, j + 1],
        ]);
        face(i, [
          [i, j + 1],
          [i + 1, j],
          [i + 1, j + 1],
        ]);
      }
    const positions = [],
      normals = [],
      colors = [],
      uv = [];
    const n = new THREE.Vector3();
    for (const side of [1, -1])
      for (const [i, corners] of faces) {
        const color = new THREE.Color((rows[i] ?? top).color);
        for (const [r, j] of side > 0 ? corners : [corners[0], corners[2], corners[1]]) {
          const p = grid[r][j];
          n.copy((r === i ? above : under)[r][j]);
          if (p.z < 1e-6) n.z = 0; // (the halves meet smoothly down the middle)
          n.normalize();
          positions.push(p.x, p.y, p.z * side);
          normals.push(n.x, n.y, n.z * side);
          colors.push(color.r, color.g, color.b);
          uv.push(openness(p.y), 0);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    return g;
  }

  level(row) {
    const flat = row.half - row.nose;
    return { ...row, flat, corner: row.front - row.bow * (flat / row.half) ** 2 - row.nose };
  }

  // A band round the nose, from one front wheel arch to the other: a bumper or a stripe.
  wrap(back, lo, hi, options = {}) {
    // (they meet halfway round each corner, a little over each other)
    const z = [lo, hi].map((y) => this.row(y).flat + this.row(y).nose * Math.SQRT1_2 + 0.02),
      x = [lo, hi].map((y) => this.row(y).corner + this.row(y).nose * Math.SQRT1_2 + 0.02);
    return merged([
      this.patch(
        "front",
        z.map((v) => -v),
        z,
        lo,
        hi,
        { cols: 6, ...options },
      ),
      ...[-1, 1].map((side) => this.patch("side", [back, back], x, lo, hi, { cols: 6, ...options, side })),
    ]);
  }

  // What shows under the foot of the skin: its turned-in lower edge, and the inside of each wheel arch.
  liner(depth = 0.5) {
    const quads = [];
    const out = [];
    for (const side of [-1, 1]) {
      const inner = (stop) => {
        const [x, z] = this.place(stop, this.row(stop.foot));
        const back = stop.face === "front" || stop.face === "nose" ? 0.12 : 0;
        return [
          [x, stop.foot, z * side],
          [x - back, stop.foot, Math.max(0, z - (stop.face === "side" ? depth : 0.05)) * side],
        ];
      };
      for (let j = 0; j + 1 < this.stops.length; j++) {
        const a = this.stops[j],
          b = this.stops[j + 1];
        const [p, q] = inner(a),
          [s, t] = inner(b);
        if (Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]) < 1e-5) continue;
        const arch =
          a.face === "side" && b.face === "side" && this.arches.find((w) => Math.abs(w.x - (a.x + b.x) / 2) < w.r);
        const mid = [(p[0] + s[0]) / 2, (p[1] + s[1]) / 2];
        quads.push({ corners: [p, q, t, s], out: arch ? [arch.x - mid[0], arch.y - 0.05 - mid[1], 0] : [0, -1, 0] });
      }
      for (const { x, y, r } of this.arches) {
        const wall = new THREE.CircleGeometry(r + 0.01, 10, 0, Math.PI);
        if (side < 0) wall.rotateY(Math.PI);
        const z = this.row(y + r).half - depth;
        out.push(finished(wall.translate(x, y, side * z), BLACK, 0, 0.3));
        const low = this.rows[0].y;
        if (low < y)
          out.push(
            finished(new THREE.BoxGeometry(2 * r, y - low, 0.02).translate(x, (y + low) / 2, side * z), BLACK, 0, 0.3),
          );
      }
    }
    out.push(finished(flatQuads(quads), BLACK, 0, 0.35));
    return merged(out);
  }

  // A point of the skin: `u` is z on the front and rear (round their corners too) and x on a side.
  point(face, u, y, side = 1) {
    const p = this.row(y);
    if (face === "side") {
      const past = u - p.corner,
        before = p.rear + p.tail - u;
      let z = p.half;
      if (past > 0) z = p.flat + Math.sqrt(Math.max(0, p.nose ** 2 - past ** 2));
      else if (before > 0) z = p.half - p.tail + Math.sqrt(Math.max(0, p.tail ** 2 - before ** 2));
      return new THREE.Vector3(u, y, z * side);
    }
    const front = face === "front";
    const radius = front ? p.nose : p.tail,
      flat = p.half - radius,
      z = Math.min(Math.abs(u), p.half);
    const round = z > flat ? radius - Math.sqrt(Math.max(0, radius ** 2 - (z - flat) ** 2)) : 0;
    const x = front ? p.front - p.bow * (Math.min(z, flat) / p.half) ** 2 - round : p.rear + round;
    return new THREE.Vector3(x, y, Math.sign(u) * z);
  }
}

const openness = (y) => lerp(0.6, 1, smooth(0.25, 1.3, y));

function clip(shape, inside) {
  const out = [];
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i],
      b = shape[(i + 1) % shape.length];
    const [p, q] = [inside(a), inside(b)];
    if (p >= 0) out.push(a);
    if (p * q < 0) out.push([lerp(a[0], b[0], p / (p - q)), lerp(a[1], b[1], p / (p - q))]);
  }
  return out;
}

export function rounded(outline, radius) {
  return outline.flatMap((b, i) => {
    const a = outline[(i + outline.length - 1) % outline.length],
      c = outline[(i + 1) % outline.length];
    const toward = (p) => {
      const d = Math.hypot(p[0] - b[0], p[1] - b[1]);
      const t = Math.min(radius, d * 0.45) / d;
      return [lerp(b[0], p[0], t), lerp(b[1], p[1], t)];
    };
    const [p, q] = [toward(a), toward(c)];
    return [0, 0.33, 0.67, 1].map((t) =>
      [0, 1].map((k) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * b[k] + t * t * q[k]),
    );
  });
}

// Triangles of { p, n, uv } as a shape, each turned to face along its normals.
function sheet(triangles) {
  const positions = [],
    normals = [],
    uv = [];
  const [ab, ac, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const [a, b, c] of triangles) {
    n.crossVectors(ab.subVectors(b.p, a.p), ac.subVectors(c.p, a.p));
    if (n.lengthSq() < 1e-14) continue;
    for (const v of n.dot(a.n) < 0 ? [a, c, b] : [a, b, c]) {
      positions.push(v.p.x, v.p.y, v.p.z);
      normals.push(v.n.x, v.n.y, v.n.z);
      uv.push(...(v.uv ?? [0, 0]));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// Strokes for the letters painted on service vehicles, in a box 0.6 wide and 1 high.
const STROKES = {
  A: [
    [
      [0, 0],
      [0.3, 1],
      [0.6, 0],
    ],
    [
      [0.12, 0.34],
      [0.48, 0.34],
    ],
  ],
  B: [
    [
      [0, 0],
      [0, 1],
      [0.42, 1],
      [0.56, 0.86],
      [0.56, 0.64],
      [0.42, 0.52],
      [0, 0.52],
    ],
    [
      [0.42, 0.52],
      [0.6, 0.38],
      [0.6, 0.14],
      [0.44, 0],
      [0, 0],
    ],
  ],
  C: [
    [
      [0.6, 0.8],
      [0.42, 1],
      [0.18, 1],
      [0, 0.8],
      [0, 0.2],
      [0.18, 0],
      [0.42, 0],
      [0.6, 0.2],
    ],
  ],
  E: [
    [
      [0.56, 0],
      [0, 0],
      [0, 1],
      [0.56, 1],
    ],
    [
      [0, 0.52],
      [0.46, 0.52],
    ],
  ],
  F: [
    [
      [0, 0],
      [0, 1],
      [0.56, 1],
    ],
    [
      [0, 0.52],
      [0.46, 0.52],
    ],
  ],
  H: [
    [
      [0, 0],
      [0, 1],
    ],
    [
      [0.6, 0],
      [0.6, 1],
    ],
    [
      [0, 0.52],
      [0.6, 0.52],
    ],
  ],
  I: [
    [
      [0, 0],
      [0, 1],
    ],
  ],
  L: [
    [
      [0, 1],
      [0, 0],
      [0.54, 0],
    ],
  ],
  M: [
    [
      [0, 0],
      [0, 1],
      [0.3, 0.42],
      [0.6, 1],
      [0.6, 0],
    ],
  ],
  N: [
    [
      [0, 0],
      [0, 1],
      [0.6, 0],
      [0.6, 1],
    ],
  ],
  O: [
    [
      [0.18, 0],
      [0, 0.2],
      [0, 0.8],
      [0.18, 1],
      [0.42, 1],
      [0.6, 0.8],
      [0.6, 0.2],
      [0.42, 0],
      [0.18, 0],
    ],
  ],
  P: [
    [
      [0, 0],
      [0, 1],
      [0.42, 1],
      [0.6, 0.86],
      [0.6, 0.62],
      [0.42, 0.48],
      [0, 0.48],
    ],
  ],
  R: [
    [
      [0, 0],
      [0, 1],
      [0.42, 1],
      [0.6, 0.86],
      [0.6, 0.62],
      [0.42, 0.48],
      [0, 0.48],
    ],
    [
      [0.32, 0.48],
      [0.6, 0],
    ],
  ],
  S: [
    [
      [0.58, 0.84],
      [0.42, 1],
      [0.16, 1],
      [0, 0.86],
      [0, 0.64],
      [0.14, 0.53],
      [0.46, 0.47],
      [0.6, 0.36],
      [0.6, 0.14],
      [0.44, 0],
      [0.16, 0],
      [0, 0.16],
    ],
  ],
  T: [
    [
      [0, 1],
      [0.6, 1],
    ],
    [
      [0.3, 1],
      [0.3, 0],
    ],
  ],
  U: [
    [
      [0, 1],
      [0, 0.2],
      [0.18, 0],
      [0.42, 0],
      [0.6, 0.2],
      [0.6, 1],
    ],
  ],
};

// A box with its edges taken off, for housings, handles and steps. Each corner is three vertices, one on
// each face it meets, so the light runs round the edges between them.
export function block(sx, sy, sz, x, y, z, bevel = Math.min(sx, sy, sz) * 0.24) {
  const half = [sx / 2, sy / 2, sz / 2];
  const at = (corner, axis) => ({
    p: new THREE.Vector3(...corner.map((s, k) => s * (half[k] - (k === axis ? 0 : bevel)))).add(
      new THREE.Vector3(x, y, z),
    ),
    n: new THREE.Vector3(...corner.map((s, k) => (k === axis ? s : 0))),
  });
  const triangles = [];
  const quad = (a, b, c, d) => triangles.push([a, b, c], [a, c, d]);
  const signs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (const axis of [0, 1, 2]) {
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    const corner = (a, b, c) => {
      const out = [0, 0, 0];
      out[axis] = a;
      out[u] = b;
      out[v] = c;
      return out;
    };
    for (const s of [-1, 1]) quad(...signs.map(([b, c]) => at(corner(s, b, c), axis))); // a face
    for (const [b, c] of signs)
      quad(at(corner(-1, b, c), u), at(corner(1, b, c), u), at(corner(1, b, c), v), at(corner(-1, b, c), v)); // an edge
  }
  for (const s of [-1, 1]) for (const [b, c] of signs) triangles.push([0, 1, 2].map((axis) => at([s, b, c], axis)));
  return sheet(triangles);
}

export const box = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);

// A round bar from one point to another.
export function rod(a, b, radius, sides = 8) {
  const from = new THREE.Vector3(...a),
    along = new THREE.Vector3(...b).sub(from);
  const length = along.length();
  const g = new THREE.CylinderGeometry(radius, radius, length, sides).translate(0, length / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize()));
  return g.translate(from.x, from.y, from.z);
}

// A bar bent through several points.
export const rail = (points, radius, sides = 6) =>
  merged(points.slice(1).map((p, i) => rod(points[i], p, radius, sides)));

// An outline of [x, y] points, `half` wide each way: hoppers, dump boxes and blades. Its long edges are
// rounded by `bevel`.
export function slab(outline, half, bevel = 0.03, z = 0) {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: 2 * (half - bevel),
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelOffset: -bevel,
    bevelSegments: 2,
  });
  return g.translate(0, 0, z - (half - bevel));
}

// A flashing beacon's lens: a drum with a domed top.
export function beacon(x, y, z, radius = 0.1, height = 0.17) {
  const points = [
    [radius, 0],
    [radius * 0.96, height * 0.55],
    [radius * 0.8, height * 0.82],
    [radius * 0.45, height * 0.97],
    [0, height],
  ];
  return new THREE.LatheGeometry(
    points.map(([r, h]) => new THREE.Vector2(r, h)),
    12,
  ).translate(x, y, z);
}

// The side of a car's body (car-loft.js), for a livery.
export class CarSide extends Surface {
  constructor(tub) {
    super();
    this.tub = tub;
    this.rows = Array.from({ length: 12 }, (_, i) => ({ y: 0.4 + i * 0.07 }));
  }
  point(_face, u, y, side = 1) {
    return new THREE.Vector3(u, y, side * this.tub.sideZ(u, y));
  }
}

// A round lens or cap on the skin.
export function spot(coach, face, u, y, radius, options) {
  const outline = Array.from({ length: 12 }, (_, k) => {
    const a = (k / 12) * Math.PI * 2;
    return [u + Math.cos(a) * radius, y + Math.sin(a) * radius];
  });
  return coach.pane(face, outline, options);
}

// Shapes as one, without an index.
export function merged(list) {
  const plain = list.map((shape) => {
    const g = shape.index ? shape.toNonIndexed() : shape;
    for (const name of Object.keys(g.attributes))
      if (!["position", "normal", "uv", "color"].includes(name)) g.deleteAttribute(name);
    g.clearGroups();
    return g;
  });
  return mergeGeometries(plain, false);
}

// The windows of a cab: panes with one row of seats behind them (car-finish.js draws the cabin).
export function cabGlass(panes, { belt, roof, seat }) {
  const g = merged(panes);
  const cabin = [packCabin(belt, roof), packCabin(seat, seat - 0.12)];
  for (let i = 0; i < g.attributes.uv.count; i++) g.attributes.uv.setXY(i, ...cabin);
  return g;
}

// Every solid part of one vehicle in one mesh. Parts a check looks for have a name; the ranges they fill
// stay on the shape.
export class Fittings {
  constructor() {
    this.list = [];
  }
  add(geometry, color, finish = FINISH.matte, name = null, shade = null) {
    this.list.push({ geometry: finished(geometry, color, finish, shade), name });
    return this;
  }
  // `list` of [geometry, color, finish, name], for parts on both sides.
  sides(build) {
    for (const side of [-1, 1]) for (const part of build(side)) this.add(...part);
    return this;
  }
  shape() {
    const ranges = new Map();
    let start = 0;
    const g = merged(
      this.list.map(({ geometry, name }) => {
        const flat = geometry.index ? geometry.toNonIndexed() : geometry;
        const { count } = flat.attributes.position;
        if (name) {
          if (!ranges.has(name)) ranges.set(name, []);
          ranges.get(name).push({ start, count });
        }
        start += count;
        return flat;
      }),
    );
    g.userData.parts = Object.fromEntries(ranges);
    return g;
  }
}

// Every shape in a model's record, however it is grouped.
const shapesIn = (value) =>
  value === null || typeof value !== "object" || value.isBufferGeometry
    ? [value]
    : Object.values(value).flatMap(shapesIn);
const models = new Map();
// A vehicle's shapes, built once by `build()` and shared by every one of its kind.
export function model(key, build) {
  if (!models.has(key)) {
    const shapes = build();
    shareActorResources(shapesIn(shapes).filter((shape) => shape?.isBufferGeometry));
    models.set(key, shapes);
  }
  return models.get(key);
}

// Add the solid part of a vehicle to `body`: paint, windows and fittings.
export function addCoachwork(body, { paint, glass, fittings }, windows = carMaterials.glass) {
  const add = (geometry, material, name, cast) => {
    if (!geometry) return null;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    body.add(mesh);
    return mesh;
  };
  add(paint, fleetPaint, "bodywork", true);
  add(glass, windows, "windows", false);
  add(fittings, carMaterials.part, "body-details", false);
  return add;
}

// Its soft shadow on the road, as for cars.
export function addContact(parent, spec, margin = 0.6) {
  const blob = new THREE.Mesh(contactShape(spec, margin), contact);
  blob.position.set(spec.length / 2 - spec.rearOverhang, 0.02, 0);
  blob.renderOrder = 1;
  parent.add(blob);
  return blob;
}
function contactShape(spec, margin) {
  return model(`contact:${spec.length}:${spec.width}`, () => ({
    plane: new THREE.PlaneGeometry(spec.length + margin, spec.width + margin).rotateX(-Math.PI / 2),
  })).plane;
}

// The red of a stop and tail lamp, for syncBrakeMaterial (actor-motion.js): each vehicle has its own.
export function brakeLamp() {
  const lamp = new THREE.MeshStandardMaterial({
    color: 0x6a0808,
    emissive: 0x800000,
    emissiveIntensity: 0.3,
    roughness: 0.7, // (a gloss would throw the headlamps behind it straight back, and wash out the red)
    metalness: 0.1,
  });
  lamp.userData.deep = lamp.emissive.toArray();
  return lamp;
}

const TIRE = 0x1a1b1d,
  WALL = 0x232427,
  RIM = 0xa9aeb4,
  HOLE = 0x0d0e0f;

// A truck wheel: a tall tire on a rim with hand holes, a hub and its nuts. The driven axle's wheels are
// pairs with their rims set deep. `side` is the way the rim faces (1 right, -1 left, 0 both).
export function truckWheel(radius, width, side = 0) {
  const dual = width > 0.4;
  return model(`wheel:${radius}:${width}:${side}`, () => {
    const parts = [];
    const lathe = (profile, color, finish, shade, sides = 20) => {
      const g = new THREE.LatheGeometry(
        profile.map(([r, z]) => new THREE.Vector2(r, z)),
        sides,
      ).rotateX(Math.PI / 2);
      parts.push(finished(g, color, finish, shade));
    };
    const inner = radius * 0.58,
      w = width / 2,
      each = dual ? w * 0.92 : width;
    // (the lathe faces right of the way its points run: tread from one shoulder to the other)
    for (const middle of dual ? [-1, 1].map((s) => s * (w - each / 2)) : [0]) {
      const a = middle - each / 2,
        b = middle + each / 2;
      lathe(
        [
          [radius - 0.02, a + 0.015],
          [radius, a + 0.05],
          [radius, b - 0.05],
          [radius - 0.02, b - 0.015],
        ],
        TIRE,
        0.04,
        0.75,
      );
      for (const [z, s] of [
        [a, -1],
        [b, 1],
      ]) {
        const wall = [
          [inner, z - s * 0.012],
          [inner + 0.02, z + s * 0.002],
          [(inner + radius) / 2, z + s * 0.006],
          [radius - 0.02, z - s * 0.015],
        ];
        lathe(s > 0 ? wall.reverse() : wall, WALL, 0.1, 0.9);
      }
    }
    for (const s of side ? [side] : [-1, 1]) {
      const face = w - 0.012,
        deep = dual ? w - 0.17 : w - 0.035;
      const dish = dual
        ? [
            [inner, face],
            [inner - 0.02, face - 0.01],
            [inner - 0.035, deep + 0.02],
            [inner * 0.74, deep],
            [inner * 0.42, deep + 0.012],
          ]
        : [
            [inner, face],
            [inner - 0.02, face - 0.005],
            [inner - 0.035, deep - 0.05],
            [inner * 0.78, deep - 0.012],
            [inner * 0.42, deep],
          ];
      const profile = dish.map(([r, z]) => [r, z * s]);
      lathe(s > 0 ? profile : profile.reverse(), RIM, FINISH.alloy, 0.85);
      const hub = dual
        ? [
            [inner * 0.42, deep],
            [inner * 0.36, face - 0.02],
            [inner * 0.3, face],
            [0, face + 0.004],
          ]
        : [
            [inner * 0.42, deep],
            [inner * 0.4, deep + 0.03],
            [inner * 0.28, face + 0.012],
            [0, face + 0.018],
          ];
      const cap = hub.map(([r, z]) => [r, z * s]);
      lathe(s > 0 ? cap : cap.reverse(), 0x5b6067, FINISH.alloy, 0.9, 12);
      for (let k = 0; k < 10; k++) {
        const angle = (k / 10) * Math.PI * 2;
        const put = (g, r, z) => {
          if (s < 0) g.rotateY(Math.PI);
          return g.translate(Math.cos(angle) * r, Math.sin(angle) * r, z * s);
        };
        parts.push(
          finished(
            put(new THREE.CircleGeometry(inner * 0.085, 7), inner * 0.79, deep - (dual ? -0.004 : 0.003)),
            HOLE,
            0,
          ),
          finished(
            put(new THREE.ConeGeometry(0.014, 0.024, 5, 1, true).rotateX(Math.PI / 2), inner * 0.53, deep + 0.016),
            0x8c9197,
            FINISH.alloy,
          ),
        );
      }
    }
    if (side)
      parts.push(
        finished(
          new THREE.CircleGeometry(inner, 12).rotateY(side > 0 ? Math.PI : 0).translate(0, 0, -side * (w - 0.03)),
          HOLE,
          0,
        ),
      );
    return { wheel: merged(parts) };
  }).wheel;
}

// Four wheels at a spec's axles, the front pair steering, on `parent` (not on the body, which sways).
// `shape(steer, side)`: the wheel for a corner.
export function addWheels(parent, spec, radius, shape) {
  const half = spec.track / 2;
  return [
    [spec.wheelbase, -half, true],
    [spec.wheelbase, half, true],
    [0, -half, false],
    [0, half, false],
  ].map(([x, z, steer]) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, radius, z);
    const wheel = new THREE.Mesh(shape(steer, Math.sign(z)), carMaterials.part);
    wheel.castShadow = true;
    pivot.add(wheel);
    parent.add(pivot);
    return { pivot, wheel, steer };
  });
}

// A heavy truck's: single tires in front, pairs behind.
export const addTruckWheels = (parent, spec, radius) =>
  addWheels(parent, spec, radius, (steer, side) => truckWheel(radius, steer ? 0.29 : 0.52, side));
