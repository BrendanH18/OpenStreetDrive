// Coachwork: the bodies of buses, vans and trucks. A `Coach` is a stack of level outlines, each with its
// front, rear, half width and corner radii, joined into one smooth skin: a raked windshield, a hood, a
// crowned roof and rounded corners all come from the same few rows. Wheel arches are cut from its foot.
// Windows, lamps, lettering and stripes are laid on the skin by their place on its front, side or rear.
//
// Local +X is forward, +Y up, +Z right, the rear axle at the origin, as for cars. Shapes carry the cars'
// vertex numbers (car-finish.js) and use the cars' paint, glass and part materials, so a truck is a few draws.
//
// Each vehicle is built three times over: as it is up close, and soon after in two plainer versions for farther
// off (VehicleDetail, at the end). `coarse` says which is being built, and the helpers here spend fewer corners
// on the plainer ones: every part keeps its place and size, so nothing moves as one version takes over.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { smoothstep as smooth } from "../paint/noise.js";
import { shareActorResources } from "./actor-resources.js";
import { flatQuads } from "./car-body.js";
import { geometryOf } from "./solid-geometry.js";
import { carMaterials, carPaint, finished, FINISH, packCabin } from "./car-finish.js";
import { detailLevel, SHADOW_ONLY_LAYER } from "./lod.js";
import { vehicleShadow } from "./textures.js";

const BLACK = 0x111214,
  ARCH_STEPS = 9;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const OUT = { front: [1, 0, 0], rear: [-1, 0, 0] };

// How far a version's corners may stray from the shape up close (m), and the narrowest part it keeps. A pixel
// is as wide as that where the version takes over (LARGE_DETAIL_M).
const STRAY_M = [0, 0.009, 0.03],
  LEAST_M = [0, 0.009, 0.019],
  LEAST_LINE_M = [0, 0.009, 0.012];
// What lies on the skin stands this much prouder of a plainer one, whose faces are flatter than it is (m).
const RAISED_M = [0, 0.003, 0.009];
let coarse = 0;
// One of three settings: up close, plainer, plainest.
export const detail = (...levels) => levels[Math.min(coarse, levels.length - 1)];

// How many sides a round of this radius needs, where it has `near` up close. `turn`: a full circle, or part of one.
export function sidesOf(radius, near, turn = Math.PI * 2) {
  if (!coarse) return near;
  const step = 2 * Math.acos(clamp(1 - STRAY_M[coarse] / radius, 0.3, 1));
  return clamp(Math.ceil(turn / step - 1e-6), Math.min(near, turn > 6 ? 3 : 1), near);
}

// Whether a flat shape's corner of this radius is drawn round, or square.
const rounds = (radius) => radius * (Math.SQRT2 - 1) > STRAY_M[coarse];

// The rows that say as much as all of them: one goes where the line between its neighbours passes close by it.
const LEVELS = ["front", "rear", "half", "nose", "tail", "bow"];
function fewerRows(rows) {
  if (!coarse) return rows;
  const kept = [rows[0]];
  for (let i = 0; i < rows.length - 1; ) {
    let next = i + 1;
    for (let j = i + 2; j < rows.length; j++) {
      const [a, b] = [rows[i], rows[j]];
      const between = rows.slice(i + 1, j);
      const plain = between.every((row) => {
        const t = (row.y - a.y) / (b.y - a.y);
        return (
          !row.crease &&
          row.color === a.color &&
          LEVELS.every((k) => Math.abs(lerp(a[k], b[k], t) - row[k]) < STRAY_M[coarse])
        );
      });
      if (!plain) break;
      next = j;
    }
    kept.push(rows[next]);
    i = next;
  }
  return kept;
}

// Paint whose colour is in the vertices, so a livery is part of the one bodywork draw.
export const fleetPaint = carPaint(0xffffff);
fleetPaint.vertexColors = true;
const contact = vehicleShadow();
shareActorResources([fleetPaint, contact]);

// What can be laid on a skin, by its places: `point(face, u, y, side)`, and the heights where it bends (`rows`).
export class Surface {
  normal(face, u, y, side = 1) {
    const e = 0.004;
    const du = this.curve(face, u + e, y, side).sub(this.curve(face, u - e, y, side));
    const dy = this.curve(face, u, y + e, side).sub(this.curve(face, u, y - e, side));
    const n = du.cross(dy).normalize();
    const out = OUT[face] ?? [0, 0, side];
    if (n.x * out[0] + n.z * out[2] < 0) n.negate();
    return n;
  }

  // (the shape a plainer skin stands for, where it has one)
  curve(...place) {
    return this.point(...place);
  }

  at(face, u, y, lift = 0, side = 1, normal = this.normal(face, u, y, side)) {
    if (lift) lift += RAISED_M[coarse];
    return this.point(face, u, y, side).addScaledVector(normal, lift);
  }

  #vertex(face, u, y, lift, side, uv) {
    const n = this.normal(face, u, y, side);
    return { p: this.at(face, u, y, lift, side, n), n, uv };
  }

  // A lens, pane or panel that follows the skin. `u0` and `u1` may be [at the bottom, at the top], `lo` and
  // `hi` functions of the way across (0 to 1). Its `uv` runs with the reading direction from u0 to u1.
  patch(face, u0, u1, lo, hi, { lift = 0.005, round = 0, cols = 1, side = 1 } = {}) {
    const U = (v, t) => (Array.isArray(v) ? lerp(v[0], v[1], t) : v);
    const Y = (v, s) => (typeof v === "function" ? v(s) : v);
    const from = U(u0, 0.5),
      width = U(u1, 0.5) - from;
    if (coarse) return this.plainPatch(face, [from, width], U, u0, u1, lo, hi, { lift, round, cols, side });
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
        return this.#vertex(face, u, y, lift, side, [v, t]);
      });
    });
    const triangles = [];
    for (let i = 0; i + 1 < columns.length; i++)
      for (let k = 0; k + 1 < columns[i].length; k++) {
        const [a, b, c, d] = [columns[i][k], columns[i + 1][k], columns[i + 1][k + 1], columns[i][k + 1]];
        triangles.push([a, b, c], [a, c, d]);
      }
    return laid(sheet(triangles));
  }

  // The same for a plainer version, bent only where the skin under it bends: its columns follow the skin's own
  // edges up the face, so the two never cross however few there are.
  plainPatch(face, [from, width], U, u0, u1, lo, hi, { lift, round, cols, side }) {
    const Y = (v, s) => (typeof v === "function" ? v(s) : v);
    const curved = typeof lo === "function" || typeof hi === "function" || !this.edges;
    const steps = curved ? Math.max(1, Math.ceil(cols / detail(1, 2, 4))) : 1;
    // (a corner cut where its round would pass)
    const cut = rounds(round) ? (round * 0.59) / Math.abs(width) : 0;
    const columns = [];
    for (let k = 0; k <= steps; k++) columns.push({ v: k / steps });
    if (cut) columns.push({ v: cut }, { v: 1 - cut });
    const middle = this.edges ? this.row((Y(lo, 0.5) + Y(hi, 0.5)) / 2) : null;
    if (middle)
      for (const edge of this.edges(face))
        for (const sign of face === "side" ? [1] : [-1, 1]) {
          const v = (sign * edge(middle) - from) / width;
          if (v > 0 && v < 1) columns.push({ v, edge, sign });
        }
    columns.sort((a, b) => a.v - b.v);
    const s = columns.filter((c, i, all) => i === 0 || c.v - all[i - 1].v > 1e-4);
    const bottom = Math.min(...s.map(({ v }) => Y(lo, v))),
      height = Math.max(...s.map(({ v }) => Y(hi, v)));
    const knots = this.rows.map((row) => row.y).filter((y) => y > bottom + 1e-4 && y < height - 1e-4);
    const grid = s.map(({ v, edge, sign }) => {
      const low = Y(lo, v),
        high = Y(hi, v);
      const inset = cut ? Math.max(0, 1 - Math.min(v, 1 - v) / cut) * round * 0.59 : 0;
      const a = low + inset,
        b = Math.max(a, high - inset);
      return [a, ...knots.map((y) => clamp(y, a, b)), b].map((y) => {
        const t = (y - low) / (high - low || 1);
        const [first, last] = [U(u0, t), U(u1, t)];
        const u = edge
          ? clamp(sign * edge(this.row(y)), Math.min(first, last), Math.max(first, last))
          : lerp(first, last, v);
        return this.#vertex(face, u, y, lift, side, [v, t]);
      });
    });
    const triangles = [];
    for (let i = 0; i + 1 < grid.length; i++)
      for (let k = 0; k + 1 < grid[i].length; k++) {
        const [a, b, c, d] = [grid[i][k], grid[i + 1][k], grid[i + 1][k + 1], grid[i][k + 1]];
        // (each square split the way the skin's is)
        const across = from + ((s[i].v + s[i + 1].v) / 2) * width;
        if (face === "front" ? across > 0 : face === "rear" && across < 0) triangles.push([a, b, d], [b, c, d]);
        else triangles.push([a, b, c], [a, c, d]);
      }
    return laid(sheet(triangles));
  }

  // A flat shape on the skin: a polygon of [u, y], its corners rounded.
  pane(face, outline, { lift = 0.005, round = 0, side = 1 } = {}) {
    const points = rounds(round) ? rounded(outline, round) : outline;
    const triangles = [];
    for (const piece of coarse ? this.bent(face, points) : [points]) {
      const corners = piece.map(([u, y]) => this.#vertex(face, u, y, lift, side));
      const contour = piece.map(([u, y]) => new THREE.Vector2(u, y));
      triangles.push(...THREE.ShapeUtils.triangulateShape(contour, []).map((t) => t.map((k) => corners[k])));
    }
    return laid(sheet(triangles));
  }

  // Where a plainer skin bends, as numbers that change sign there: along its rows, and up its edges.
  folds(face) {
    const folds = this.rows.map(
      (row) =>
        ([, y]) =>
          y - row.y,
    );
    for (const edge of this.edges?.(face) ?? [])
      for (const sign of face === "side" ? [1] : [-1, 1]) folds.push(([u, y]) => u - sign * edge(this.row(y)));
    return folds;
  }

  // An outline in the pieces that lie flat on a plainer skin.
  bent(face, outline) {
    let pieces = [outline];
    for (const fold of this.folds(face))
      pieces = pieces.flatMap((piece) => {
        const past = piece.map(fold);
        if (Math.min(...past) > -0.01 || Math.max(...past) < 0.01) return [piece];
        return [clip(piece, fold), clip(piece, (p) => -fold(p))];
      });
    return pieces;
  }

  // A line of even width along [u, y] points: shut lines, stripes and trim.
  line(face, points, width, { lift = 0.004, closed = false, side = 1, keep = false } = {}) {
    const triangles = [];
    if (width < LEAST_LINE_M[coarse] && !keep) return laid(sheet(triangles));
    const all = closed ? [...points, points[0]] : points;
    for (let i = 0; i + 1 < all.length; i++) {
      const [a, b] = [all[i], all[i + 1]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [du, dy] = [((b[0] - a[0]) / length) * (width / 2), ((b[1] - a[1]) / length) * (width / 2)];
      const cuts = [-width / 2 / length, 1 + width / 2 / length];
      if (coarse)
        for (const fold of this.folds(face)) {
          const [p, q] = [fold(a), fold(b)];
          if (p * q < 0 && Math.min(Math.abs(p), Math.abs(q)) > 0.002) cuts.push(p / (p - q));
        }
      else
        for (const { y } of this.rows) {
          const t = (y - a[1]) / (b[1] - a[1] || 1e-9);
          if (t > 0.001 && t < 0.999) cuts.push(t);
        }
      cuts.sort((p, q) => p - q);
      const ends = cuts.map((t) =>
        [-1, 1].map((s) => {
          const u = lerp(a[0], b[0], t) - s * dy,
            y = lerp(a[1], b[1], t) + s * du;
          return this.#vertex(face, u, y, lift, side);
        }),
      );
      for (let k = 0; k + 1 < ends.length; k++)
        triangles.push([ends[k][0], ends[k + 1][0], ends[k + 1][1]], [ends[k][0], ends[k + 1][1], ends[k][1]]);
    }
    return laid(sheet(triangles));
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
      for (const points of detail(null, null, PLAIN_STROKES[letter]) ?? STROKES[letter] ?? [])
        strokes.push(
          this.line(
            face,
            points.map(([a, b]) => [u + way * (at + a * size), y + b * height]),
            weight * height * detail(1, 1, 1.2),
            { lift, side, keep: true },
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
    this.rows = fewerRows(rows.map((row) => (below = { ...below, crease: false, ...row })));
    this.arches = arches;
    const sill = this.rows[0].y;
    const feet = [];
    for (const { x, y, r } of arches) {
      const steps = sidesOf(r, ARCH_STEPS, Math.PI);
      feet.push([x + r, sill]);
      for (let k = 0; k <= steps; k++) {
        const a = (k / steps) * Math.PI;
        feet.push([x + r * Math.cos(a), Math.max(sill, y + r * Math.sin(a))]);
      }
      feet.push([x - r, sill]);
    }
    if (!coarse)
      for (const x of stations) if (!arches.some((a) => Math.abs(a.x - x) < a.r + 0.02)) feet.push([x, sill]);
    feet.sort((a, b) => b[0] - a[0]);
    const quarter = (radius) => {
      const steps = sidesOf(Math.max(...this.rows.map((row) => row[radius])), 4, Math.PI / 2);
      return Array.from({ length: steps + 1 }, (_, k) => ((k / steps) * Math.PI) / 2);
    };
    // (where the face bends: across its bow, and round its corners)
    this.bends = {
      bow: Math.max(...this.rows.map((row) => row.bow)) < STRAY_M[coarse] * 4 ? [0] : [0, 0.5],
      nose: quarter("nose"),
      tail: quarter("tail"),
    };
    this.stops = [
      ...this.bends.bow.map((f) => ({ face: "front", f, foot: sill })),
      ...this.bends.nose.map((a) => ({ face: "nose", a, foot: sill })),
      ...feet.map(([x, foot]) => ({ face: "side", x, foot })),
      ...this.bends.tail.map((a) => ({ face: "tail", a, foot: sill })),
      ...detail([0.5, 0], [0]).map((f) => ({ face: "rear", f, foot: sill })),
    ];
  }

  // Where the skin bends, as a place on the front, rear or side of a given row (forward, or out from the middle).
  edges(face) {
    const front = face === "front";
    const { bow, nose, tail } = this.bends;
    if (face === "side")
      return [
        ...nose.map((a) => (p) => p.corner + p.nose * Math.cos(a)),
        ...tail.map((a) => (p) => p.rear + p.tail * (1 - Math.sin(a))),
      ];
    return [
      ...(front ? bow.map((f) => (p) => f * p.flat) : []),
      ...(front ? nose : tail).map((a) =>
        front ? (p) => p.flat + p.nose * Math.sin(a) : (p) => p.half - p.tail + p.tail * Math.cos(a),
      ),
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
    const grid = rows.map((row, i) => {
      const level = this.level(row);
      return stops.map((stop) => {
        const y = i === 0 ? stop.foot : Math.max(row.y, stop.foot);
        const [x, z] = this.place(stop, y === row.y ? level : this.row(y));
        return new THREE.Vector3(x, y, z);
      });
    });
    grid.push(grid[grid.length - 1].map((p) => new THREE.Vector3(p.x, p.y + crown, 0)));
    const above = grid.map((line) => line.map(() => new THREE.Vector3()));
    const under = grid.map((line, i) => (rows[i]?.crease ? line.map(() => new THREE.Vector3()) : above[i]));
    const [ab, ac] = [new THREE.Vector3(), new THREE.Vector3()];
    let faces = [];
    const square = (corners) => {
      const [a, b, c] = corners.map(([r, j]) => grid[r][j]);
      return new THREE.Vector3().crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
    };
    const face = (i, corners) => {
      const n = square(corners);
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
    if (coarse) faces = this.fewerFaces(grid).filter(([, corners]) => square(corners).lengthSq() > 1e-12);
    const positions = [],
      normals = [],
      colors = [],
      uv = [];
    const n = new THREE.Vector3();
    for (const side of [1, -1])
      for (const [i, corners] of faces) {
        const color = new THREE.Color(rows[i].color);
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

  // The same skin without the columns a wheel arch needs, above the arch: each band joins the ones its two rows
  // have. Past the top of an arch it goes on from the next column first, so no face crosses the opening.
  fewerFaces(grid) {
    const { rows, stops } = this;
    const heights = grid.map((_, i) => rows[Math.min(i, rows.length - 1)].y);
    const above = (i, j) => stops[j].face === "side" && stops[j].foot > heights[i];
    // (over two arches it also needs one column between them)
    const between = stops.findLastIndex(({ x }) => this.arches.length > 1 && x > this.arches[0].x + this.arches[0].r);
    const columns = grid.map((_, i) => {
      const over = i > 0 && this.arches.some(({ y, r }) => y + r > heights[i - 1]);
      return [...stops.keys()].filter(
        (j) =>
          i === 0 || stops[j].face !== "side" || [j - 1, j, j + 1].some((k) => above(i, k)) || (over && j === between),
      );
    });
    const falls = (j, k) =>
      stops[j].face === "side" && stops[k].face === "side" && stops[k].foot < stops[j].foot - 1e-6;
    const faces = [];
    for (let i = 0; i + 1 < grid.length; i++) {
      const [low, high] = [columns[i], columns[i + 1]];
      for (let a = 0, b = 0; a + 1 < low.length || b + 1 < high.length; ) {
        const along =
          b + 1 >= high.length ||
          (a + 1 < low.length && low[a + 1] <= high[b + 1] && !(high[b] <= low[a] && falls(low[a], low[a + 1])));
        faces.push([i, [[i, low[a]], [i + 1, high[b]], along ? [i, low[++a]] : [i + 1, high[++b]]]]);
      }
    }
    return faces;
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
        if (!arch && coarse > 1) continue; // (nobody sees its underside from there)
        const mid = [(p[0] + s[0]) / 2, (p[1] + s[1]) / 2];
        quads.push({ corners: [p, q, t, s], out: arch ? [arch.x - mid[0], arch.y - 0.05 - mid[1], 0] : [0, -1, 0] });
      }
      for (const { x, y, r } of this.arches) {
        const wall = new THREE.CircleGeometry(r + 0.01, sidesOf(r, 10, Math.PI), 0, Math.PI);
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
    out.push(finished(geometryOf(flatQuads(quads)), BLACK, 0, 0.35));
    return merged(out);
  }

  // A point of the skin: `u` is z on the front and rear (round their corners too) and x on a side.
  point(face, u, y, side = 1) {
    if (!coarse) return this.curve(face, u, y, side);
    // (a plainer skin is flat between its edges)
    const p = this.row(y),
      way = face !== "side" && u < 0 ? -1 : 1;
    let [before, after] = [-Infinity, Infinity];
    for (const edge of this.edges(face)) {
      const e = edge(p);
      if (e <= u * way) before = Math.max(before, e);
      if (e >= u * way) after = Math.min(after, e);
    }
    if (!(after - before > 1e-6 && after - before < Infinity)) return this.curve(face, u, y, side);
    const [a, b] = [before, after].map((e) => this.curve(face, e * way, y, side));
    return a.lerp(b, (u * way - before) / (after - before));
  }
  curve(face, u, y, side = 1) {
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
  if (coarse) radius *= 0.55; // (one cut, that touches the curve)
  return outline.flatMap((b, i) => {
    const a = outline[(i + outline.length - 1) % outline.length],
      c = outline[(i + 1) % outline.length];
    const toward = (p) => {
      const d = Math.hypot(p[0] - b[0], p[1] - b[1]);
      const t = Math.min(radius, d * 0.45) / d;
      return [lerp(b[0], p[0], t), lerp(b[1], p[1], t)];
    };
    const [p, q] = [toward(a), toward(c)];
    return detail([0, 0.33, 0.67, 1], [0, 1]).map((t) =>
      [0, 1].map((k) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * b[k] + t * t * q[k]),
    );
  });
}

// Mark a shape as lying on the skin, where it casts no shadow of its own.
function laid(shape) {
  shape.userData.laid = true;
  return shape;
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

// The round ones without their cut corners, for letters a few pixels tall.
const loop = (...points) => [points];
const PLAIN_STROKES = {
  B: [loop([0, 0], [0, 1], [0.58, 1], [0.58, 0], [0, 0])[0], loop([0, 0.52], [0.58, 0.52])[0]],
  C: loop([0.6, 1], [0, 1], [0, 0], [0.6, 0]),
  O: loop([0, 0], [0, 1], [0.6, 1], [0.6, 0], [0, 0]),
  P: loop([0, 0], [0, 1], [0.6, 1], [0.6, 0.48], [0, 0.48]),
  R: [loop([0, 0], [0, 1], [0.6, 1], [0.6, 0.48], [0, 0.48])[0], loop([0.32, 0.48], [0.6, 0])[0]],
  S: loop([0.6, 1], [0, 1], [0, 0.52], [0.6, 0.48], [0.6, 0], [0, 0]),
  U: loop([0, 1], [0, 0], [0.6, 0], [0.6, 1]),
};

// A box with its edges taken off, for housings, handles and steps. Each corner is three vertices, one on
// each face it meets, so the light runs round the edges between them.
export function block(sx, sy, sz, x, y, z, bevel = Math.min(sx, sy, sz) * 0.24) {
  if (coarse && bevel < detail(0, 0.031, 0.06)) return box(sx, sy, sz, x, y, z);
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

// A plainer version's box without the faces that lie against something. `hidden`: "-y" for its underside.
const FACES = ["+x", "-x", "+y", "-y", "+z", "-z"];
function hiding(shape, ...hidden) {
  const index = shape.groups.flatMap(({ start, count }, i) =>
    hidden.includes(FACES[i]) ? [] : [...shape.index.array.subarray(start, start + count)],
  );
  shape.clearGroups();
  return shape.setIndex(index);
}
export const bare = (shape, ...hidden) => (coarse && shape.groups.length ? hiding(shape, ...hidden) : shape);

// A round bar from one point to another.
export function rod(a, b, radius, sides = 8) {
  const from = new THREE.Vector3(...a),
    along = new THREE.Vector3(...b).sub(from);
  const length = along.length();
  const round = sidesOf(radius, sides);
  if (round < 5 && coarse) radius *= 1.15; // (as wide to look at as the round one)
  const open = coarse > 0 && radius < detail(0, 0.03, 0.06);
  const g = new THREE.CylinderGeometry(radius, radius, length, round, 1, open).translate(0, length / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize()));
  return g.translate(from.x, from.y, from.z);
}

// A bar bent through several points.
export const rail = (points, radius, sides = 6) =>
  merged(points.slice(1).map((p, i) => rod(points[i], p, radius, sides)));

// An outline of [x, y] points, `half` wide each way: hoppers, dump boxes and blades. Its long edges are
// rounded by `bevel`.
export function slab(outline, half, bevel = 0.03, z = 0) {
  if (coarse && bevel < detail(0, 0.021, 0.06)) bevel = 0;
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: 2 * (half - bevel),
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelOffset: -bevel,
    bevelSegments: detail(2, 1),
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
    detail(
      points,
      [0, 2, 4].map((k) => points[k]),
    ).map(([r, h]) => new THREE.Vector2(r, h)),
    detail(12, 8, 6),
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
  const n = detail(12, 8, 6);
  if (coarse) radius *= detail(1, 1.03, 1.075); // (the same area)
  const outline = Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    return [u + Math.cos(a) * radius, y + Math.sin(a) * radius];
  });
  return coach.pane(face, outline, options);
}

// Shapes as one, without an index. The corners of those that do not lie on another are its `solid` ranges.
export function merged(list) {
  const solid = [];
  let corners = 0;
  const plain = list.map((shape) => {
    const g = shape.index ? shape.toNonIndexed() : shape;
    for (const name of Object.keys(g.attributes))
      if (!["position", "normal", "uv", "color"].includes(name)) g.deleteAttribute(name);
    g.clearGroups();
    const { count } = g.attributes.position;
    if (!shape.userData.laid && count) solid.push([corners, corners + count]);
    corners += count;
    return g;
  });
  const g = mergeGeometries(plain, false);
  g.userData.solid = solid;
  return solid.length ? g : laid(g);
}

// The windows of a cab: panes with one row of seats behind them (car-finish.js draws the cabin).
export function cabGlass(panes, { belt, roof, seat }) {
  const g = merged(panes);
  const cabin = [packCabin(belt, roof), packCabin(seat, seat - 0.12)];
  for (let i = 0; i < g.attributes.uv.count; i++) g.attributes.uv.setXY(i, ...cabin);
  return g;
}

// Whether a part is narrower than a plainer version keeps, whichever way it is seen.
const extent = new THREE.Vector3();
function tooFine(geometry) {
  geometry.computeBoundingBox();
  const [, wide] = geometry.boundingBox
    .getSize(extent)
    .toArray()
    .sort((a, b) => a - b);
  return wide < LEAST_M[coarse];
}

// Every solid part of one vehicle in one mesh. Parts a check looks for have a name; the ranges they fill
// stay on the shape.
export class Fittings {
  constructor() {
    this.list = [];
  }
  add(geometry, color, finish = FINISH.matte, name = null, shade = null) {
    if (coarse && tooFine(geometry)) return this;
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
const builtAt = (level, build) => {
  const outer = coarse;
  coarse = level;
  try {
    return build();
  } finally {
    coarse = outer;
  }
};
const models = new Map();
// A vehicle's shapes, built once by `build()` and shared by every one of its kind. Each knows its plainer
// versions, for VehicleDetail.
export function model(key, build) {
  if (!models.has(key)) {
    const shapes = builtAt(0, build);
    const plainer = new Plainer(shapes, build);
    for (const shape of plainer.lists[0]) shape.userData.plainer = plainer;
    shareActorResources(plainer.lists[0]);
    models.set(key, shapes);
  }
  return models.get(key);
}
// The plainer versions of a model's shapes, built one at a time after it: all at once would hold up the frame in
// which the first bus of a drive appears, or the opening of its street.
class Plainer {
  constructor(shapes, build) {
    this.build = build;
    this.lists = [shapesIn(shapes).filter((v) => v?.isBufferGeometry)];
  }

  // Build the next version. The last one gives each shape its `versions`, if it has any.
  next() {
    const level = this.lists.length;
    this.lists.push(shapesIn(builtAt(level, this.build)).filter((v) => v?.isBufferGeometry));
    if (level < 2) return;
    const [own, ...others] = this.lists;
    // (what lies on the skin stands off it by its version's own height, so versions are never mixed)
    const same = (a, b) => {
      const [p, q] = [a, b].map((shape) => shape.attributes.position.array);
      return p.length === q.length && p.every((v, i) => v === q[i]);
    };
    own.forEach((shape, i) => {
      const versions = [shape];
      for (const list of others) versions.push(same(list[i], versions.at(-1)) ? versions.at(-1) : list[i]);
      if (versions[2] !== shape) shape.userData.versions = versions;
      shareActorResources(versions);
    });
    this.build = this.lists = null;
  }
}

// Keep the body free to lean on its suspension while the wheels stay on the road.
export function createCoachwork(name, shapes, windows) {
  const g = new THREE.Group();
  g.name = name;
  const body = new THREE.Group();
  g.add(body);
  return { g, body, add: addCoachwork(body, shapes, windows) };
}

export function addDrivingLights(add, shapes, template, rearName = "brake-lamps") {
  const head = template.clone(),
    brake = brakeLamp();
  add(shapes.head, head, "headlamps", false);
  add(shapes.brake, brake, rearName, false);
  return { head, brake, prevV: null, brakeLevel: 0 };
}

export function addSlidingDoors(add, shapes, { inside, glass }) {
  add(shapes.doorways, inside, "doorway", false);
  return shapes.leaves.map(({ pane, frame, ...motion }) => {
    const leaf = add(pane, glass, "door", false);
    const edge = new THREE.Mesh(frame, carMaterials.part);
    edge.name = "door-frame";
    leaf.add(edge);
    return { leaf, ...motion };
  });
}

export function addBusBlinkers(add, shapes, material) {
  const blinkers = {};
  for (const side of ["left", "right"]) {
    const lens = add(shapes.blinkers[side], material, "turn-indicator", false);
    lens.visible = false;
    blinkers[side] = [lens];
  }
  return blinkers;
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
  return model(`contact:${spec.length}:${spec.width}:${margin}`, () => ({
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
    if (coarse) {
      plainTruckWheel(parts, lathe, { radius, inner, w, each, dual, side });
      return { wheel: merged(parts) };
    }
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
    return { wheel: drum(merged(parts), radius, width) };
  }).wheel;
}

// The same wheel in fewer corners: whole faces of the tires, a rim in one or two steps, flat holes and nuts.
function plainTruckWheel(parts, lathe, { radius, inner, w, each, dual, side }) {
  const sides = sidesOf(radius, 20),
    gap = w - each;
  const turned = (profile, s, ...rest) => {
    const points = profile.map(([r, z]) => [r, z * s]);
    lathe(s > 0 ? points : points.reverse(), ...rest);
  };
  // (the tread from one shoulder to the other, over a dark gap between a pair)
  const treads =
    dual && coarse === 1
      ? [
          [-w, -gap, TIRE, 0],
          [-gap, gap, HOLE, 0.03],
          [gap, w, TIRE, 0],
        ]
      : [[-w, w, TIRE, 0]];
  for (const [a, b, color, deep] of treads)
    lathe(
      [
        [radius - deep, a + (deep ? 0 : 0.02)],
        [radius - deep, b - (deep ? 0 : 0.02)],
      ],
      color,
      0.04,
      0.75,
      sides,
    );
  for (const s of coarse > 1 && side ? [side] : [-1, 1])
    turned(
      [
        [radius, w - 0.02],
        [inner, w - 0.006],
      ],
      s,
      WALL,
      0.1,
      0.9,
      sides,
    );
  const deep = dual ? w - 0.17 : w - 0.04;
  for (const s of side ? [side] : [-1, 1]) {
    if (coarse === 1) {
      const [lip, seat] = [inner - 0.035, dual ? deep + 0.015 : deep - 0.05];
      for (const profile of [
        [
          [inner, w - 0.012],
          [lip, seat],
        ],
        [
          [lip, seat],
          [inner * 0.42, deep],
        ],
      ])
        turned(profile, s, RIM, FINISH.alloy, 0.85, sides);
      const out = dual ? w - 0.012 : w + 0.002;
      turned(
        [
          [inner * 0.42, deep],
          [inner * 0.33, out],
          [0, out + 0.004],
        ],
        s,
        0x5b6067,
        FINISH.alloy,
        0.9,
        8,
      );
      for (let k = 0; k < 10; k++) {
        const angle = (k / 10) * Math.PI * 2;
        const put = (g, r, z) =>
          (s < 0 ? g.rotateY(Math.PI) : g).translate(Math.cos(angle) * r, Math.sin(angle) * r, z * s);
        parts.push(
          finished(
            put(new THREE.CircleGeometry(inner * 0.09, 5), inner * 0.79, deep + (dual ? 0.018 : 0.004)),
            HOLE,
            0,
          ),
          finished(put(new THREE.PlaneGeometry(0.022, 0.022), inner * 0.53, deep + 0.02), 0x8c9197, FINISH.alloy),
        );
      }
    } else {
      turned(
        [
          [inner, w - 0.012],
          [inner * 0.42, deep],
        ],
        s,
        0xa0a5ab,
        FINISH.alloy,
        0.82,
        sides,
      );
      turned(
        [
          [inner * 0.42, deep],
          [0, w],
        ],
        s,
        0x5b6067,
        FINISH.alloy,
        0.9,
        5,
      );
    }
  }
  if (side)
    parts.push(
      finished(
        new THREE.CircleGeometry(inner, detail(12, 12, 7))
          .rotateY(side > 0 ? Math.PI : 0)
          .translate(0, 0, -side * (w - 0.03)),
        HOLE,
        0,
      ),
    );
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

// (a round thing casts the shadow of a plain drum: VehicleDetail)
export function drum(geometry, radius, width) {
  geometry.userData.round = { radius, width };
  return geometry;
}
// (a frame of thin bars casts none in the wider shadow maps, where a bar is less than a texel)
export function bars(geometry) {
  geometry.userData.bars = true;
  return geometry;
}

// A heavy truck's: single tires in front, pairs behind.
export const addTruckWheels = (parent, spec, radius) =>
  addWheels(parent, spec, radius, (steer, side) => truckWheel(radius, steer ? 0.29 : 0.52, side));

// [inward, outward] metres from the camera to the nearest side of a large vehicle, at the standard view: past
// `outward` it goes to its next plainer version, and comes back inside `inward`. At these distances the versions
// differ by about a pixel. Photo mode draws them all as they are up close.
export const LARGE_DETAIL_M = [
  [8.5, 10],
  [22, 25],
];

// Draws a large vehicle by its distance, on every preset, and its shadow as one plain shape of its body and
// wheels, which no camera sees. Add the vehicle with SceneView.addScenery to register this. The first of a kind is
// drawn whole for a few frames, while its plainer versions are built: prepare(true) builds them now.
let builder = null; // the one having them built: one version a frame, whatever comes into view
export class VehicleDetail extends THREE.Object3D {
  constructor(vehicle) {
    super();
    this.name = "Vehicle detail";
    this.isLOD = true; // SceneView updates it once a frame (addScenery)
    this.autoUpdate = false;
    this.level = 0;
    this.detailScale = 1;
    this.ready = false; // it has its plainer versions
    this.fresh = true; // (its first frame has its whole shapes to build and to send)
    this.parts = [];
    vehicle.updateMatrixWorld(true);
    vehicle.traverse((mesh) => {
      if (mesh.isMesh && mesh.geometry.userData.plainer) this.parts.push({ mesh });
    });
    if (!this.parts.length) return;
    const bodywork = vehicle.getObjectByName("bodywork") ?? this.parts[0].mesh;
    this.body = bodywork.parent;
    // (where each stands now, before a wheel turns)
    const toBody = this.body.matrixWorld.clone().invert();
    this.casters = this.parts
      .filter(({ mesh }) => mesh.castShadow)
      .map(({ mesh }) => ({ mesh, at: toBody.clone().multiply(mesh.matrixWorld) }));
    // (its shadow's own box is closer, but a police car's light bar and livery cast none)
    this.box = new THREE.Box3().setFromObject(bodywork).applyMatrix4(vehicle.matrixWorld.clone().invert());
    if (this.parts.every(({ mesh }) => !mesh.geometry.userData.plainer.build)) this.prepare(true);
  }

  // Build one more plainer version, or `all` of them, and take them once none is missing.
  prepare(all = false) {
    if (this.ready) return;
    for (const { mesh } of this.parts) {
      const { plainer } = mesh.geometry.userData;
      while (plainer.build) {
        plainer.next();
        if (!all) return;
      }
    }
    this.ready = true;
    for (const part of this.parts) part.versions = part.mesh.geometry.userData.versions;
    this.parts = this.parts.filter(({ versions }) => versions);
    this.casters = this.casters.filter(({ mesh }) => mesh.geometry.userData.versions);
    if (!this.casters.length) return;
    const shape = shadowShape(this.casters);
    this.shadow = new THREE.Mesh(shape, carMaterials.part);
    Object.assign(this.shadow, { name: "vehicle-shadow", castShadow: true, onBeforeShadow: pickShadow });
    this.shadow.layers.set(SHADOW_ONLY_LAYER);
    this.body.add(this.shadow);
    for (const { mesh } of this.casters) mesh.castShadow = false;
    this.box = shape.boundingBox;
  }

  setDetailScale(scale) {
    this.detailScale = scale;
  }

  levelCounts() {
    return []; // (it is no scenery)
  }

  update(camera, photoMode = false, projection = 1) {
    if (!this.parts.length || !this.parent) return;
    if (this.ready && builder === this) builder = null;
    if (!this.ready) {
      const waits = this.fresh || (builder !== this && builder?.parent?.parent);
      this.fresh = false;
      if (waits) return;
      builder = this;
      this.prepare();
      if (!this.ready) return;
    }
    const { position, rotation } = this.parent;
    near.copy(camera.position).sub(position).applyAxisAngle(UP, -rotation.y);
    const away = this.box.distanceToPoint(near) / (projection * this.detailScale);
    const level = photoMode ? 0 : detailLevel(this.level, away * away, LARGE_DETAIL_M, false);
    if (level === this.level) return;
    this.level = level;
    for (const { mesh, versions } of this.parts) mesh.geometry = versions[level];
  }
}
const near = new THREE.Vector3(),
  UP = new THREE.Vector3(0, 1, 0);

// The one shape a vehicle's shadow is drawn from, in its body's frame: what its casters come to in the plainest
// version, and after that their outline alone, for the wider shadow maps, whose texels are 5 cm and more.
const CLOSE_HALF_M = 20; // (the closest map is narrower than this each way from its middle)
const shadows = new Map();
function shadowShape(casters) {
  const key = casters[0].mesh.geometry;
  if (shadows.has(key)) return shadows.get(key);
  const corners = [],
    outline = [],
    at = new THREE.Vector3();
  for (const { mesh, at: matrix } of casters) {
    const { versions, round, bars } = mesh.geometry.userData;
    const place = ({ attributes: { position } }, ranges = [[0, position.count]]) =>
      ranges.map(([from, to]) => {
        const part = [];
        for (let i = from; i < to; i++) part.push(at.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray());
        const [, wide] = [0, 1, 2]
          .map((k) => Math.max(...part.map((p) => p[k])) - Math.min(...part.map((p) => p[k])))
          .sort((a, b) => a - b);
        return wide < 0.2 ? [] : part; // (ribs and posts, on what they stand against)
      });
    if (round) {
      const { radius: r, width } = round;
      const drum = new THREE.CylinderGeometry(r, r, width, 9).rotateX(Math.PI / 2);
      corners.push(...place(drum.toNonIndexed()).flat());
      // (its foot is on the road and its top under the body)
      outline.push(...place(hiding(box(1.8 * r, 1.8 * r, width, 0, 0, 0), "+y", "-y").toNonIndexed()).flat());
    } else {
      const solid = place(versions[2], versions[2].userData.solid);
      corners.push(...solid.flat());
      if (bars) continue;
      // (a boom down the middle stays as it is, clear of what is under it)
      const slim = (part) => part.every(([, , z]) => Math.abs(z) < 0.3);
      outline.push(...solid.filter(slim).flat(), ...outlineOf(solid.filter((part) => !slim(part)).flat()));
    }
  }
  const shape = new THREE.BufferGeometry();
  const position = new THREE.Float32BufferAttribute([...corners, ...outline].flat(), 3);
  // (nothing lights it: a normal of any kind keeps it to the shaders every other caster has)
  shape.setAttribute("position", position).setAttribute("normal", position);
  shape.userData.outline = corners.length;
  shape.computeBoundingBox();
  shape.computeBoundingSphere();
  shareActorResources([shape]);
  shadows.set(key, shape);
  return shape;
}
function pickShadow(_renderer, _mesh, _camera, { right }, shape) {
  const { outline } = shape.userData;
  if (right > CLOSE_HALF_M) shape.setDrawRange(outline, Infinity);
  else shape.setDrawRange(0, outline);
}

// Triangles (three corners each) as a few long boxes with their shoulders cut off: cut across every STEP_M of
// their length, each cut's foot, top and sides, and one box for as far as those run straight.
const STEP_M = 0.1,
  SHOULDER_M = 0.3,
  SLACK_M = 0.08;
function outlineOf(corners) {
  const cuts = new Map(); // the place along -> the lines where triangles cross it, as two [y, z] each
  const xs = corners.map(([x]) => x);
  const first = Math.min(...xs) + 0.01,
    steps = Math.max(1, Math.round((Math.max(...xs) - 0.01 - first) / STEP_M)),
    step = (Math.max(...xs) - 0.01 - first) / steps;
  for (let i = 0; i < corners.length; i += 3) {
    const [a, b, c] = corners.slice(i, i + 3).sort((p, q) => p[0] - q[0]);
    const on = (p, q, x) => [1, 2].map((k) => lerp(p[k], q[k], (x - p[0]) / (q[0] - p[0] || 1)));
    for (let n = Math.max(0, Math.ceil((a[0] - first) / step)); n <= steps && first + n * step <= c[0]; n++) {
      const x = first + n * step;
      if (!cuts.has(n)) cuts.set(n, []);
      cuts.get(n).push([on(a, c, x), x < b[0] ? on(a, b, x) : on(b, c, x)]);
    }
  }
  const sections = [];
  for (let n = 0; n <= steps; n++) {
    const lines = cuts.get(n);
    if (!lines) continue;
    const range = (points, k) => [Math.min, Math.max].map((of) => of(...points.map((p) => p[k])));
    const [foot, top] = range(lines.flat(), 0);
    const shoulder = Math.max(foot, top - SHOULDER_M);
    // (the width halfway up from the shoulder)
    const high = lerp(shoulder, top, 0.5);
    const above = lines.flatMap(([p, q]) => {
      if (Math.max(p[0], q[0]) < high) return [];
      const [low, up] = p[0] < q[0] ? [p, q] : [q, p];
      return [up, low[0] < high ? [high, lerp(low[1], up[1], (high - low[0]) / (up[0] - low[0]))] : low];
    });
    sections.push([n, foot, shoulder, top, ...range(lines.flat(), 1), ...range(above, 1)]);
  }
  const out = [];
  for (let i = 0; i + 1 < sections.length; ) {
    let next = i + 1;
    for (let j = i + 2; j < sections.length; j++) {
      const [a, b] = [sections[i], sections[j]];
      const straight = sections
        .slice(i + 1, j)
        .every((row) => row.every((v, k) => Math.abs(lerp(a[k], b[k], (row[0] - a[0]) / (b[0] - a[0])) - v) < SLACK_M));
      if (!straight) break;
      next = j;
    }
    const [from, to] = [sections[i], sections[next]].map(([n, foot, shoulder, top, left, right, l, r]) =>
      [
        [foot, left],
        [shoulder, left],
        [top, l],
        [top, r],
        [shoulder, right],
        [foot, right],
      ].map(([y, z]) => [first + n * step, y, z]),
    );
    for (let k = 0; k < 6; k++) {
      const l = (k + 1) % 6;
      out.push(from[k], from[l], to[l], from[k], to[l], to[k]);
    }
    const ends = [i === 0 && from, next === sections.length - 1 && [...to].reverse()];
    for (const end of ends.filter(Boolean)) for (let k = 1; k < 5; k++) out.push(end[0], end[k + 1], end[k]);
    i = next;
  }
  return out;
}
