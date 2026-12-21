// The surfaces of a car body, as smooth functions that any level of detail can sample.
//
// Tub: the lower body as one skin wrapped round the car in plan, from the middle of the nose along the
// side to the middle of the tail, and closed on top by the hood, the sills and the rear deck. Bumpers
// flow round their corners into the fenders, and a character line runs from lamp to lamp.
// Glasshouse: the windshield, side windows and rear glass as one skin with the pillars as strips of it,
// under a roof that rolls over its edges.
//
// Both describe the right half (z >= 0); Skin mirrors it. Local +X is forward, +Y up, +Z right, with
// the rear axle at the origin. Normals come from the surfaces, not from the triangles, so a coarse
// body catches the light the way the full one does.

import * as THREE from "three";

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const BOW = 2.2; // (how the feet of the windshield and rear glass curve across the car)
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// A curve through [x, y] knots that never overshoots them (Fritsch-Carlson), level past both ends.
export function curve(knots) {
  const n = knots.length;
  if (n === 1) return () => knots[0][1];
  const slope = [];
  for (let i = 0; i + 1 < n; i++) slope.push((knots[i + 1][1] - knots[i][1]) / (knots[i + 1][0] - knots[i][0]));
  const tangent = knots.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    return slope[i - 1] * slope[i] <= 0 ? 0 : (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i]);
  });
  return (x) => {
    if (x <= knots[0][0]) return knots[0][1];
    if (x >= knots[n - 1][0]) return knots[n - 1][1];
    let i = 0;
    while (x > knots[i + 1][0]) i++;
    const h = knots[i + 1][0] - knots[i][0],
      t = (x - knots[i][0]) / h;
    const a = (1 + 2 * t) * (1 - t) ** 2,
      b = t * (1 - t) ** 2,
      c = t * t * (3 - 2 * t),
      d = t * t * (t - 1);
    return a * knots[i][1] + b * h * tangent[i] + c * knots[i + 1][1] + d * h * tangent[i + 1];
  };
}

// A quarter of a superellipse, `length` deep and `half` wide, by arc length: u is 0 on the centre line
// and 1 where the corner has become the side.
function quarter(n, length, half) {
  const steps = 160,
    us = [0],
    cs = [1],
    ss = [0];
  let total = 0;
  for (let i = 1; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    const c = i === steps ? 0 : Math.cos(a) ** (2 / n),
      s = Math.sin(a) ** (2 / n);
    total += Math.hypot((c - cs.at(-1)) * length, (s - ss.at(-1)) * half);
    us.push(total);
    cs.push(c);
    ss.push(s);
  }
  const find = (list, x, rising) => {
    let lo = 0,
      hi = steps;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < x === rising) lo = mid;
      else hi = mid;
    }
    const span = list[hi] - list[lo];
    return [lo, hi, span ? clamp((x - list[lo]) / span) : 0];
  };
  return {
    length: total,
    at(u) {
      const [i, j, t] = find(us, clamp(u) * total, true);
      return [lerp(cs[i], cs[j], t), lerp(ss[i], ss[j], t)];
    },
    ofDepth(c) {
      const [i, j, t] = find(cs, clamp(c), false);
      return lerp(us[i], us[j], t) / total;
    },
  };
}

export class Tub {
  // `d`: a design worked out for one vehicle's dimensions (car-designs.js designFor).
  constructor(d) {
    this.d = d;
    const { front, rear } = d.plan;
    this.x0F = d.wb + front.from;
    this.x0R = rear.from;
    this.aF = d.xf - this.x0F;
    this.aR = this.x0R - d.xr;
    this.front = quarter(front.n, this.aF, d.half);
    this.rear = quarter(rear.n, this.aR, d.half);
    // (how strongly a fender swells at x: 1 over an axle, 0 between them)
    this.swell = (x) => Math.max(Math.exp(-(((x - d.wb) / 0.62) ** 2)), Math.exp(-((x / 0.66) ** 2)));
  }

  // The place g runs 0..1 round the front corner, 1..2 back along the side, 2..3 round the rear corner.
  xOf(g) {
    if (g < 1) return this.x0F + this.aF * this.front.at(g)[0];
    if (g > 2) return this.x0R - this.aR * this.rear.at(3 - g)[0];
    return lerp(this.x0F, this.x0R, g - 1);
  }

  // The height v runs 0..1 from the sill to the character line, 1..2 on to the shoulder, 2..3 over it.
  levels(x) {
    const { d } = this;
    const sill = d.sill(x),
      crease = d.crease(x),
      top = d.shoulder(x),
      round = d.round(x);
    return { sill, crease, eave: Math.max(crease + 0.02, top - round), top, round };
  }

  height(x, v) {
    const { sill, crease, eave, top } = this.levels(x);
    if (v <= 1) return lerp(sill, crease, v);
    if (v <= 2) return lerp(crease, eave, v - 1);
    return eave + (top - eave) * Math.sin(((v - 2) * Math.PI) / 2);
  }

  vAt(x, y) {
    const { sill, crease, eave, top } = this.levels(x);
    if (y <= crease) return clamp((y - sill) / (crease - sill));
    if (y <= eave) return 1 + (y - crease) / (eave - crease);
    return 2 + (Math.asin(clamp((y - eave) / (top - eave))) * 2) / Math.PI;
  }

  // How far the section stands in from the car's full width (or length, at an end) at height v.
  inset(x, v, [lower, upper], hollow) {
    const { d } = this;
    let by = v <= 1 ? lower(v) : upper(Math.min(1, v - 1));
    if (v > 2) by += d.round(x) * (1 - Math.cos(((v - 2) * Math.PI) / 2));
    if (hollow) {
      const between = 1 - this.swell(x);
      by +=
        between * (d.waist * (0.55 + 0.45 * Math.min(1, v)) + (v < 1 ? d.hollow * Math.sin(Math.PI * v ** 0.8) : 0));
    }
    return by;
  }

  // The skin at (g, v) as [x, y, z].
  point(g, v) {
    const { d } = this;
    const x = this.xOf(g),
      y = this.height(x, v);
    const half = d.half - this.inset(x, v, d.side, true);
    if (g < 1) {
      const [c, s] = this.front.at(g);
      return [this.x0F + (this.aF - this.inset(x, v, d.nose, false)) * c, y, half * s];
    }
    if (g > 2) {
      const [c, s] = this.rear.at(3 - g);
      return [this.x0R - (this.aR - this.inset(x, v, d.tail, false)) * c, y, half * s];
    }
    return [x, y, half];
  }

  // The outward normal there. `side` takes the slope just below (-1) or above (1) the character line.
  normal(g, v, side = 0) {
    const e = 0.004;
    const v0 = clamp(side > 0 ? v : v - e, 0, 3),
      v1 = clamp(side < 0 ? v : v + e, 0, 3);
    const g0 = Math.max(0, g - e),
      g1 = Math.min(3, g + e);
    const up = sub(this.point(g, v1), this.point(g, v0)),
      along = sub(this.point(g1, v), this.point(g0, v));
    const n = cross(up, along);
    if (g <= 0 || g >= 3) n[2] = 0;
    return unit(n);
  }

  // The place whose skin at height v has this x.
  gAt(x, v) {
    if (x > this.x0F) return this.front.ofDepth((x - this.x0F) / (this.aF - this.inset(x, v, this.d.nose, false)));
    if (x < this.x0R) return 3 - this.rear.ofDepth((this.x0R - x) / (this.aR - this.inset(x, v, this.d.tail, false)));
    return 1 + (this.x0F - x) / (this.x0F - this.x0R);
  }

  // The place `a` metres round from the middle of the nose ("front") or the tail ("rear"), or at x ("side").
  gOf(end, a) {
    if (end === "side") return this.gAt(a, 1);
    const { length } = end === "front" ? this.front : this.rear;
    const g = a <= length ? a / length : 1 + (a - length) / (this.x0F - this.x0R);
    return end === "front" ? g : 3 - g;
  }

  // The right-hand panel's z at (x, y), and the half-width of the top edge at x.
  sideZ(x, y) {
    const v = this.vAt(x, y);
    return this.point(this.gAt(x, v), v)[2];
  }
  edgeZ(x) {
    return this.point(this.gAt(x, 3), 3)[2];
  }

  // The hood, sill and deck: their height at (x, z), crowned across the car, with the hood's raised centre.
  topY(x, z, edge = this.edgeZ(x)) {
    const { d } = this;
    const s = edge > 1e-4 ? Math.min(1, Math.abs(z) / edge) : 0;
    const wide = (edge / d.half) ** 2;
    const dome = d.dome * smooth(0.74, 0.6, s) * smooth(d.cowl - 0.1, d.cowl + 0.25, x) * wide;
    return d.shoulder(x) + (d.crown(x) * (1 - s * s) + dome) * wide;
  }
  topNormal(x, z) {
    const e = 0.012;
    const xm = clamp(x, this.d.xr + 0.12, this.d.xf - 0.12);
    const edge = this.edgeZ(xm),
      zm = Math.min(z, edge * 0.96);
    const dx = (this.topY(xm + e, zm) - this.topY(xm - e, zm)) / (2 * e),
      dz = (this.topY(xm, zm + e) - this.topY(xm, Math.abs(zm - e))) / (2 * e);
    return unit([-dx, 1, z < 1e-6 ? 0 : -dz]);
  }

  // The lowest skin at x: the sill, or the edge of a wheel arch of radius r.
  archY(x, r) {
    const { d } = this;
    let y = -Infinity;
    for (const axle of [0, d.wb]) {
      const dx = Math.abs(x - axle);
      if (dx < r) y = Math.max(y, d.tire + Math.sqrt(r * r - dx * dx));
    }
    return y;
  }
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

// Vertices with their normals, shading (`shade`: how open to the sky, 0..1) and faces sorted by what
// they are made of. Every face turns to agree with its vertices' normals, and each half is mirrored.
export class Skin {
  constructor() {
    this.points = [];
    this.normals = [];
    this.shades = [];
    this.faces = new Map();
  }

  vertex(p, n, shade = 1) {
    this.points.push(p);
    this.normals.push(n);
    this.shades.push([shade, 0]);
    return this.points.length - 1;
  }

  tri(kind, a, b, c) {
    if (a === b || b === c || a === c) return;
    const { points: p, normals: n } = this;
    const f = cross(sub(p[b], p[a]), sub(p[c], p[a]));
    if (Math.hypot(...f) < 1e-9) return;
    const facing = [0, 1, 2].reduce((sum, k) => sum + f[k] * (n[a][k] + n[b][k] + n[c][k]), 0);
    if (!this.faces.has(kind)) this.faces.set(kind, []);
    this.faces.get(kind).push(facing < 0 ? [a, c, b] : [a, b, c]);
  }

  quad(kind, a, b, c, d) {
    this.tri(kind, a, b, c);
    this.tri(kind, a, c, d);
  }

  // The faces of one kind and their mirror image (or just the right or left half: `side` 1 or -1), or null
  // when there are none. `flip` turns them to face inward, `inset` metres inside the skin.
  geometry(kind, { side: only = 0, flip = false, inset = 0 } = {}) {
    const faces = this.faces.get(kind);
    if (!faces?.length) return null;
    const slots = new Map(),
      order = [];
    for (const face of faces)
      for (const i of face)
        if (!slots.has(i)) {
          slots.set(i, order.length);
          order.push(i);
        }
    const n = order.length,
      signs = only ? [only] : [1, -1],
      sides = signs.length;
    const position = new Float32Array(n * 3 * sides),
      normal = new Float32Array(n * 3 * sides),
      uv = new Float32Array(n * 2 * sides);
    const face = flip ? -1 : 1;
    order.forEach((i, k) => {
      for (let side = 0; side < sides; side++) {
        const at = k + side * n,
          sign = signs[side];
        const [x, y, z] = this.points[i],
          [nx, ny, nz] = this.normals[i];
        position.set([x - nx * inset, y - ny * inset, (z - nz * inset) * sign], at * 3);
        normal.set([nx * face, ny * face, nz * sign * face], at * 3);
        uv.set(this.shades[i], at * 2);
      }
    });
    const index = [];
    for (const [a, b, c] of faces) {
      const [i, j, k] = [slots.get(a), slots.get(b), slots.get(c)];
      signs.forEach((sign, half) => {
        const by = half * n;
        // (a mirrored face turns the other way round)
        if (sign < 0 === flip) index.push(i + by, j + by, k + by);
        else index.push(i + by, k + by, j + by);
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(index);
    g.userData.shaded = true; // (its uv holds shading: car-finish.js)
    return g;
  }
}

// How finely each level samples the surfaces. `ends`: columns round a corner; `arch`: over half a wheel
// arch; `side`: between the arches; `low`, `high`: rows under and over the character line; `roll`: over
// the shoulder; `hood`: rows from the shoulder to the centre line; `pane`: columns and rows of glass.
export const DETAIL = {
  driver: {
    ...{ ends: 13, arch: 9, side: 4, low: 3, high: 3, roll: 4, lip: true },
    ...{ hood: [0.93, 0.84, 0.74, 0.68, 0.6, 0.3, 0], pane: 6, rows: 4, roof: [0.86, 0.5, 0] },
  },
  full: {
    ...{ ends: 10, arch: 7, side: 3, low: 2, high: 2, roll: 3, lip: true },
    ...{ hood: [0.88, 0.75, 0.6, 0.3, 0], pane: 4, rows: 3, roof: [0.8, 0.4, 0] },
  },
  shell: {
    ends: 3,
    arch: 2,
    side: 0,
    low: 0,
    high: 0,
    roll: 1,
    hood: [0.6, 0],
    pane: 1,
    rows: 1,
    roof: [0],
    coarse: true,
  },
  distant: {
    ends: 2,
    arch: 1,
    side: 0,
    low: 0,
    high: 0,
    roll: 1,
    hood: [0],
    pane: 1,
    rows: 1,
    roof: [0],
    coarse: true,
    plain: true,
  },
};

// The lower body. Returns its Skin; faces are "paint", "clad" (the sill, arch rings and chin in black
// plastic), "bed" (a pickup's liner) and "lip" (the return of each wheel arch).
export function tubSkin(tub, detail) {
  const { d } = tub,
    skin = new Skin();
  const arch = d.arch;
  const ring = arch + d.ring;
  // Columns, front to back. Between the outer edges of the arches a column keeps one x at every height;
  // the corners run on from there at even steps round to the centre line.
  // (a coarse body keeps the strip of cladding only where it is a design's own)
  const cladded = !detail.plain && (!detail.coarse || d.clad);
  const xs = new Set();
  const add = (x) => xs.add(Math.round(x * 1e5) / 1e5);
  for (const axle of [0, d.wb]) {
    for (const sign of [-1, 1]) {
      if (cladded) add(axle + sign * ring);
      add(axle + sign * (arch + 0.0015));
      // (far off, an arch is four corners)
      if (detail.plain) add(axle + sign * arch * 0.62);
      else add(axle + sign * (arch - 0.0005));
      for (let k = 1; k < detail.arch; k++) add(axle + sign * arch * Math.cos((k / detail.arch) * (Math.PI / 2)));
    }
    if (!detail.plain) add(axle);
  }
  const from = d.wb - ring,
    to = ring;
  for (let k = 1; k <= detail.side; k++) add(lerp(from, to, k / (detail.side + 1)));
  const cowlX = d.cowl - d.cowlBow,
    glassX = d.bed ? d.bed.front : d.backlight + d.backlightBow;
  add(cowlX);
  add(glassX);
  const list = [...xs].sort((a, b) => b - a);
  const columns = [];
  const last = list.at(-1);
  for (let k = 0; k < detail.ends; k++) columns.push({ end: 0, edge: list[0], f: k / detail.ends });
  for (const x of list) columns.push({ x });
  for (let k = detail.ends - 1; k >= 0; k--) columns.push({ end: 3, edge: last, f: k / detail.ends });

  const grid = columns.map((column) => {
    const g = (v) =>
      column.x !== undefined ? tub.gAt(column.x, v) : lerp(column.end, tub.gAt(column.edge, v), column.f);
    const ref = tub.xOf(g(1));
    const { sill, crease } = tub.levels(ref);
    const open = column.x === undefined ? -Infinity : tub.archY(column.x, arch);
    const vOf = (y) => Math.min(1, tub.vAt(ref, y));
    const edge = Math.max(sill, open);
    const rows = [[vOf(edge), 0]];
    if (detail.lip)
      rows.push([vOf(Math.max(sill + 0.016, column.x === undefined ? 0 : tub.archY(column.x, arch + 0.016))), 0]);
    let low = edge;
    if (cladded) {
      low = Math.max(sill + d.cladding(ref), column.x === undefined ? 0 : tub.archY(column.x, ring));
      rows.push([vOf(low), 0]);
    }
    for (let k = 1; k <= detail.low; k++) rows.push([vOf(lerp(low, crease, k / (detail.low + 1))), 0]);
    rows.push([1, -1], [1, 1]);
    if (!detail.coarse) rows.push([1.14, 0]);
    for (let k = 1; k <= detail.high; k++) rows.push([lerp(1.14, 2, k / (detail.high + 1)), 0]);
    if (!detail.plain) rows.push([2, 0]);
    for (let k = 1; k <= detail.roll; k++) rows.push([2 + k / detail.roll, 0]);
    const at = rows.map(([v, side]) => {
      const p = tub.point(g(v), v);
      // (the skin darkens toward the road and close under the arches)
      const shade = 0.62 + 0.38 * smooth(sill - 0.03, sill + 0.34, p[1]) - 0.1 * smooth(0.09, 0, p[1] - low);
      return skin.vertex(p, tub.normal(g(v), v, side), clamp(shade));
    });
    const p = tub.point(g(3), 3);
    return { ...column, ref, at, edge: { x: p[0], z: p[2] }, lowRow: detail.lip ? 2 : 1 };
  });

  const rows = grid[0].at.length;
  for (let i = 0; i + 1 < grid.length; i++) {
    const a = grid[i],
      b = grid[i + 1];
    const between = (a.ref + b.ref) / 2;
    // (an ordinary car's sills are black between the wheels, a rugged one's arches too)
    const mid = d.clad || (between > ring && between < d.wb - ring);
    const atEnd = between > d.wb + ring ? d.chin : between < -ring ? d.valance : mid;
    for (let j = 0; j + 1 < rows; j++) {
      const low = cladded && j < a.lowRow;
      skin.quad(low && atEnd ? "clad" : "paint", a.at[j], b.at[j], b.at[j + 1], a.at[j + 1]);
    }
    // The arch's edge turns in toward the wheel.
    if (detail.lip && a.x !== undefined && b.x !== undefined) {
      const inside = (tub.archY(a.x, arch) > 0 || tub.archY(b.x, arch) > 0) && Math.abs(a.x - b.x) > 0.003;
      if (inside) {
        const turn = (i) => {
          const [x, y, z] = skin.points[i];
          const axle = Math.abs(x) < d.wb / 2 ? 0 : d.wb;
          const n = unit([axle - x, d.tire - y, 0]);
          return [skin.vertex([x, y, z], n, 0.5), skin.vertex([x, y, z - 0.05], n, 0.25)];
        };
        const [p, q] = turn(a.at[0]),
          [r, s] = turn(b.at[0]);
        skin.quad(d.clad ? "clad" : "paint", p, q, s, r);
      }
    }
  }

  // The hood, from the shoulder in to the centre line and back to the foot of the windshield.
  const top = rows - 1;
  // (its rear edge runs just under the curved foot of the glass)
  const tuck = detail.plain ? 0.2 : detail.coarse ? 0.07 : 0.02;
  const cowl = (z) => d.cowl - d.cowlBow * clamp(z / d.pillarFoot) ** BOW - tuck;
  const panel = (cols, map) => {
    const lines = cols.map((column) => {
      const { x, z } = column.edge;
      return [
        column.at[top],
        ...detail.hood.map((s) => {
          const [px, pz] = map(x, z, s);
          const y = tub.topY(px, pz, Math.max(1e-3, tub.edgeZ(px)));
          return skin.vertex([px, y, pz], tub.topNormal(px, pz));
        }),
      ];
    });
    for (let i = 0; i + 1 < lines.length; i++)
      for (let j = 0; j + 1 < lines[i].length; j++)
        skin.quad("paint", lines[i][j], lines[i + 1][j], lines[i + 1][j + 1], lines[i][j + 1]);
  };
  const noseX = tub.point(0, 3)[0];
  panel(
    grid.filter((c) => c.edge.x >= cowlX - 2e-3),
    (x, z, s) => {
      const t = clamp((x - cowlX) / (noseX - cowlX));
      return [lerp(cowl(z * s), noseX, t), z * s];
    },
  );
  if (d.bed) return bedSkin(tub, skin, grid, top);
  const tailX = tub.point(3, 3)[0];
  const foot = (z) => d.backlight + d.backlightBow * clamp(z / d.backFoot) ** BOW + tuck;
  panel(
    grid.filter((c) => c.edge.x <= glassX + 2e-3),
    (x, z, s) => {
      const t = clamp((x - glassX) / (tailX - glassX));
      return [lerp(foot(z * s), tailX, t), z * s];
    },
  );
  sills(tub, skin, grid, top, (c) => c.edge.x <= cowlX + 2e-3 && c.edge.x >= glassX - 2e-3);
  return skin;
}

// The painted shoulder beside the side windows, reaching in under the corner pillars where they curve away.
function sills(tub, skin, grid, top, keep) {
  const { d } = tub;
  const first = d.windows[0][0],
    last = d.windows.at(-1)[0];
  const line = grid.filter(keep).map((c) => {
    const { x, z } = c.edge;
    const beside = z - d.shelf(x);
    const front = lerp(beside, d.pillarFoot, clamp((x - first) / (d.cowl - d.cowlBow - first)));
    const back = lerp(beside, d.backFoot, clamp((last - x) / Math.max(0.01, last - d.backlight - d.backlightBow)));
    const inner = Math.max(0.05, Math.min(front, back) - 0.03);
    return [c.at[top], skin.vertex([x, tub.topY(x, inner, z), inner], tub.topNormal(x, inner), 0.8)];
  });
  for (let i = 0; i + 1 < line.length; i++) skin.quad("paint", line[i][0], line[i + 1][0], line[i + 1][1], line[i][1]);
}

// A pickup's open bed behind the cab: rails, a dark liner down to its floor, and the cab's back panel.
function bedSkin(tub, skin, grid, top) {
  const { d } = tub;
  const { front, floor, rail } = d.bed;
  const tail = tub.point(3, 3)[0];
  const cols = grid.filter((c) => c.edge.x <= front + 2e-3);
  const lines = cols.map((c) => {
    const { x, z } = c.edge;
    const ix = Math.max(x, tail + rail),
      iz = Math.max(0, Math.min(z, tub.edgeZ(ix)) - rail);
    const y = tub.topY(x, z, Math.max(z, 1e-3));
    const inward = unit(iz <= 0 || x < tail + rail * 0.8 ? [1, 0, -0.2] : [0, 0, -1]);
    return [
      c.at[top],
      skin.vertex([ix, y, iz], [0, 1, 0]),
      skin.vertex([ix, y, iz], inward, 0.7),
      skin.vertex([ix, floor, iz], inward, 0.25),
      skin.vertex([ix, floor, iz], [0, 1, 0], 0.35),
      skin.vertex([ix, floor, 0], [0, 1, 0], 0.5),
    ];
  });
  for (let i = 0; i + 1 < lines.length; i++) {
    const a = lines[i],
      b = lines[i + 1];
    skin.quad("rail", a[0], b[0], b[1], a[1]);
    skin.quad("bed", a[2], b[2], b[3], a[3]);
    skin.quad("bed", a[4], b[4], b[5], a[5]);
  }
  // (the panel closes the cab from the bed's floor to its rear window)
  const wide = tub.edgeZ(front);
  const back = [
    [front, floor, 0],
    [front, floor, wide - 0.02],
    [front, tub.topY(front, 0), wide - 0.02],
    [front, tub.topY(front, 0), 0],
  ].map((p) => skin.vertex(p, [-1, 0, 0], 0.6));
  skin.quad("paint", ...back);
  const cowlX = d.cowl - d.cowlBow;
  sills(tub, skin, grid, top, (c) => c.edge.x <= cowlX + 2e-3 && c.edge.x >= front - 2e-3);
  return skin;
}

export class Glasshouse {
  constructor(d, tub) {
    this.d = d;
    this.tub = tub;
    // Each stretch of the skin, from the middle of the windshield round to the middle of the rear glass:
    // where its foot and its head run, as [x, z], for t from 0 to 1.
    const base = (x) => tub.edgeZ(x) - d.shelf(x);
    const head = d.roofHalf;
    const { cowl, cowlBow, header, headerBow, backlight, backlightBow, rearHeader, rearHeaderBow } = d;
    const wsFoot = d.pillarFoot, // (half the windshield's width at its foot and head)
      wsHead = d.pillarHead,
      blFoot = d.backFoot,
      blHead = d.backHead;
    const arc = (t, x0, bow, half) => [x0 - bow * t ** BOW, half * t];
    const stretches = [
      { kind: "windshield", at: (t) => [arc(t, cowl, cowlBow, wsFoot), arc(t, header, headerBow, wsHead)] },
    ];
    const sides = d.windows;
    const first = sides[0],
      final = sides.at(-1);
    // A pillar bows out between the panes either side of it.
    const corner = (from, to) => (t) => {
      const bow = 0.3 * Math.sin(Math.PI * t);
      return from.map(([x, z], k) => {
        const flat = lerp(z, to[k][1], t);
        return [lerp(x, to[k][0], t), lerp(flat, Math.max(z, to[k][1]), bow)];
      });
    };
    const side = ([foot, top]) => [
      [foot, base(foot)],
      [top, head(top)],
    ];
    stretches.push({
      kind: "pillar",
      at: corner([arc(1, cowl, cowlBow, wsFoot), arc(1, header, headerBow, wsHead)], side(first)),
    });
    for (let i = 0; i + 1 < sides.length; i++) {
      const a = sides[i],
        b = sides[i + 1];
      stretches.push({ kind: a[2], at: (t) => side([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]) });
    }
    stretches.push({
      kind: d.floating ? "post" : "pillar",
      at: corner(side(final), [arc(1, backlight, -backlightBow, blFoot), arc(1, rearHeader, -rearHeaderBow, blHead)]),
    });
    stretches.push({
      kind: d.panelBack ? "panel" : "backlight",
      at: (t) => [arc(1 - t, backlight, -backlightBow, blFoot), arc(1 - t, rearHeader, -rearHeaderBow, blHead)],
    });
    this.stretches = stretches;
  }

  roofY(x, z) {
    const { d } = this;
    const s = Math.min(1.2, Math.abs(z) / d.roofHalf(x));
    return d.roof(x) - d.roofDrop * s ** 2.4;
  }

  footY(x, z) {
    return this.tub.topY(x, Math.min(z, this.tub.edgeZ(x)), this.tub.edgeZ(x)) - 0.01;
  }

  // Foot, head and rolled-over edge at place q (stretch number plus how far along it).
  ends(q) {
    const n = this.stretches.length;
    const i = clamp(Math.floor(q), 0, n - 1);
    return this.stretches[i].at(clamp(q - i));
  }

  // Outward direction in plan at q.
  outward(q) {
    const n = this.stretches.length,
      e = 0.03;
    if (q <= 0) return [1, 0];
    if (q >= n) return [-1, 0];
    const a = this.ends(Math.max(0, q - e))[1],
      b = this.ends(Math.min(n - 1e-6, q + e))[1];
    const dx = b[0] - a[0],
      dz = b[1] - a[1],
      l = Math.hypot(dx, dz) || 1;
    return [dz / l, -dx / l];
  }

  // The skin at place q and height w: 0 at the foot, 1 at the top of the glass, 2 on the roof.
  point(q, w) {
    const { d } = this;
    const [foot, head] = this.ends(q);
    const [nx, nz] = this.outward(q);
    const y0 = this.footY(...foot),
      y1 = this.roofY(...head) - d.roofRoll;
    if (w <= 1) {
      const bulge = 4 * w * (1 - w) * d.bulge;
      return [lerp(foot[0], head[0], w) + nx * bulge, lerp(y0, y1, w), lerp(foot[1], head[1], w) + nz * bulge];
    }
    const t = w - 1;
    // (over the edge on a parabola: up along the glass, then in along the roof)
    const lean = d.roofRoll / Math.max(0.05, y1 - y0);
    const cx = head[0] + (head[0] - foot[0]) * lean * 0.8,
      cz = head[1] + (head[1] - foot[1]) * lean * 0.8;
    const ix = cx - nx * d.roofInset,
      iz = Math.max(0, cz - nz * d.roofInset);
    const cy = this.roofY(cx, cz) + 0.004,
      iy = this.roofY(ix, iz);
    const mix = (a, b, c) => (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c;
    return [mix(head[0], cx, ix), mix(y1, cy, iy), mix(head[1], cz, iz)];
  }

  normal(q, w) {
    if (w >= 2) {
      const [x, , z] = this.point(q, 2);
      return this.roofNormal(x, z);
    }
    const e = 0.02,
      n = this.stretches.length;
    const up = sub(this.point(q, Math.min(2, w + e)), this.point(q, Math.max(0, w - e))),
      along = sub(this.point(Math.min(n - 1e-6, q + e), w), this.point(Math.max(0, q - e), w));
    const normal = cross(up, along);
    if (q <= 0 || q >= n) normal[2] = 0;
    return unit(normal);
  }

  roofNormal(x, z) {
    const e = 0.02;
    const dx = (this.roofY(x + e, z) - this.roofY(x - e, z)) / (2 * e),
      dz = (this.roofY(x, z + e) - this.roofY(x, Math.max(0, z - e))) / (z < e ? e + z : 2 * e);
    return unit([-dx, 1, z < 1e-6 ? 0 : -dz]);
  }

  // Which place on the side has x at height w (the side runs from the A-pillar to the last window).
  qAt(x, w) {
    let lo = 1,
      hi = this.stretches.length - 1;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (this.point(mid, w)[0] > x) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  // The side glass's z at (x, y), and the front pillar's x at height y.
  sideZ(x, y) {
    const w = this.wAt(x, y);
    return this.point(this.qAt(x, w), w)[2];
  }
  wAt(x, y) {
    const q = this.qAt(x, 0.5);
    const y0 = this.point(q, 0)[1],
      y1 = this.point(q, 1)[1];
    return clamp((y - y0) / (y1 - y0));
  }
  pillarX(y) {
    const y0 = this.point(2, 0)[1],
      y1 = this.point(2, 1)[1];
    return this.point(2, clamp((y - y0) / (y1 - y0)))[0];
  }
}

// The greenhouse. Faces are "glass", "paint" (pillars), "roof", "seal" (black strips and posts).
export function glassSkin(house, detail) {
  const { d } = house,
    skin = new Skin();
  const { stretches } = house;
  const simple = detail.rows <= 1;
  const columns = [];
  const n = stretches.length;
  // (from the first parked-car switch on, one pane stands for all of a side's: its posts are as dark)
  if (simple)
    [0, 1, 2, n - 2, n - 1].forEach((q, k) => {
      columns.push({ q, kind: ["windshield", "pillar", "window", stretches[n - 2].kind, stretches[n - 1].kind][k] });
    });
  else
    stretches.forEach(({ kind }, i) => {
      const pane = kind === "windshield" || kind === "backlight" || kind === "panel";
      const steps = pane
        ? detail.pane
        : kind === "pillar"
          ? detail.pane > 1
            ? 3
            : 1
          : kind === "window"
            ? Math.ceil(detail.pane / 3)
            : 1;
      const ts = Array.from({ length: steps }, (_, k) => k / steps);
      if (pane && detail.pane > 1) {
        // (one more column close to the pillar, so its roundness does not run on into the glass)
        if (kind === "windshield") ts.push(0.94);
        else ts.splice(1, 0, 0.06);
      }
      if (kind === "window" && detail.pane > 1) ts.push(0.07, 0.93);
      ts.sort((a, b) => a - b);
      for (const t of ts) columns.push({ q: i + t, kind });
    });
  columns.push({ q: n, kind: null });

  const levels = simple
    ? [0, 1]
    : [
        0,
        d.seal,
        ...Array.from({ length: detail.rows - 1 }, (_, k) => lerp(d.seal, 1 - d.frame, (k + 1) / detail.rows)),
        1 - d.frame,
        1,
      ];
  const rolls = detail.plain ? [] : simple ? [2] : detail.roll > 3 ? [1.25, 1.5, 1.75, 2] : [1.35, 1.7, 2];
  const lines = columns.map(({ q }) =>
    [...levels, ...rolls].map((w) => {
      const p = house.point(q, w);
      return skin.vertex(p, house.normal(q, w), w === 0 ? 0.55 : w < 0.1 ? 0.8 : 1);
    }),
  );
  const material = (kind, j) => {
    if (j >= levels.length - 1) return "roof";
    if (kind === "pillar" || kind === "panel") return "paint";
    if (kind === "post") return "seal";
    if (simple) return "glass";
    const strip = j === 0 || j === levels.length - 2;
    return strip ? "seal" : "glass";
  };
  for (let i = 0; i + 1 < lines.length; i++)
    for (let j = 0; j + 1 < lines[i].length; j++)
      skin.quad(material(columns[i].kind, j), lines[i][j], lines[i + 1][j], lines[i + 1][j + 1], lines[i][j + 1]);

  // The roof, from the rolled edge in to the centre line.
  const inner = lines.map((line) => {
    const [x, , z] = skin.points[line.at(-1)];
    return [
      line.at(-1),
      ...detail.roof.map((s) => skin.vertex([x, house.roofY(x, z * s), z * s], house.roofNormal(x, z * s))),
    ];
  });
  for (let i = 0; i + 1 < inner.length; i++)
    for (let j = 0; j + 1 < inner[i].length; j++) {
      const [x] = skin.points[inner[i][j]];
      const pane = d.glassRoof && !simple && j > 0 && x < d.glassRoof[0] && x > d.glassRoof[1];
      skin.quad(pane ? "glass" : "roof", inner[i][j], inner[i + 1][j], inner[i + 1][j + 1], inner[i][j + 1]);
    }
  return skin;
}

// Shapes laid on the skin. `end` says how their first coordinate reads: metres round from the middle
// of the nose ("front") or the tail ("rear"), or x along the side ("side"). Each comes with its mirror image.

// A strip through `stations` of [a, low, high], standing `lift` off the skin with its edges closed.
export function band(
  tub,
  end,
  stations,
  { lift = 0.004, step = 0.06, rows = 1, edges = true, side = 0, shade = 1 } = {},
) {
  const skin = new Skin();
  const cuts = [];
  for (let i = 0; i + 1 < stations.length; i++) {
    const [a, l0, h0] = stations[i],
      [b, l1, h1] = stations[i + 1];
    const n = Math.max(1, Math.ceil(Math.abs(b - a) / step));
    for (let k = i ? 1 : 0; k <= n; k++) cuts.push([lerp(a, b, k / n), lerp(l0, l1, k / n), lerp(h0, h1, k / n)]);
  }
  const at = (a, y, off) => {
    const g = tub.gOf(end, a),
      x = tub.xOf(g),
      v = tub.vAt(x, y);
    const p = tub.point(g, v),
      n = tub.normal(g, v);
    return { p: [p[0] + n[0] * off, p[1] + n[1] * off, Math.max(0, p[2] + n[2] * off)], n };
  };
  // (one row keeps to the character line where it runs behind the strip, or its ridge would show through)
  const ridge = cuts.map(([a, low, high]) => {
    const { crease } = tub.levels(tub.xOf(tub.gOf(end, a)));
    return clamp((crease - low) / Math.max(1e-6, high - low));
  });
  const crossed = ridge.filter((t, i) => t > 0.02 && t < 0.98 && cuts[i][2] - cuts[i][1] > 0.025);
  let split = 0;
  if (crossed.length) {
    rows = Math.max(2, rows);
    split = clamp(Math.round((crossed.reduce((sum, t) => sum + t, 0) / crossed.length) * rows), 1, rows - 1);
  }
  const grid = cuts.map(([a, low, high], i) => {
    const turn = clamp(ridge[i], 0.02, 0.98);
    return Array.from({ length: rows + 1 }, (_, j) => {
      const t = !split ? j / rows : j <= split ? (turn * j) / split : lerp(turn, 1, (j - split) / (rows - split));
      return at(a, lerp(low, high, t), lift);
    });
  });
  const lines = grid.map((line) => line.map(({ p, n }) => skin.vertex(p, n, shade)));
  for (let i = 0; i + 1 < lines.length; i++)
    for (let j = 0; j < rows; j++)
      skin.quad("band", lines[i][j], lines[i + 1][j], lines[i + 1][j + 1], lines[i][j + 1]);
  if (edges) {
    const wall = (path, facing) => {
      const pairs = path.map(([a, y]) => {
        const g = tub.gOf(end, a);
        const ahead = unit(sub(tub.point(Math.min(3, g + 0.01), 1), tub.point(Math.max(0, g - 0.01), 1)));
        const normal = Array.isArray(facing) ? facing : ahead.map((c) => c * facing * (end === "rear" ? -1 : 1));
        return [skin.vertex(at(a, y, lift).p, normal, shade), skin.vertex(at(a, y, -0.002).p, normal, shade * 0.6)];
      });
      for (let i = 0; i + 1 < pairs.length; i++)
        skin.quad("band", pairs[i][0], pairs[i + 1][0], pairs[i + 1][1], pairs[i][1]);
    };
    wall(
      cuts.map(([a, , high]) => [a, high]),
      [0, 1, 0],
    );
    wall(
      cuts.map(([a, low]) => [a, low]),
      [0, -1, 0],
    );
    // (along the side x grows forward, against the way round the car)
    const back = end === "side" ? 1 : -1;
    for (const [[a, low, high], facing] of [
      [cuts[0], back],
      [cuts.at(-1), -back],
    ])
      if (a > 1e-6 || end === "side")
        wall(
          [
            [a, low],
            [a, high],
          ],
          facing,
        );
  }
  return skin.geometry("band", { side });
}

// A disc or ring of radius r about (a, y).
export function disc(tub, end, a, y, r, { hole = 0, lift = 0.006, sides = 14, shade = 1, side = 0 } = {}) {
  const skin = new Skin();
  const at = (da, dy) => {
    const g = tub.gOf(end, Math.max(0, a + da)),
      v = tub.vAt(tub.xOf(g), y + dy);
    const p = tub.point(g, v),
      n = tub.normal(g, v);
    return skin.vertex([p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift], n, shade);
  };
  const ring = (radius) =>
    Array.from({ length: sides + 1 }, (_, i) => {
      const t = (i / sides) * Math.PI * 2;
      return at(Math.cos(t) * radius, Math.sin(t) * radius);
    });
  const outer = ring(r);
  if (hole > 0) {
    const inner = ring(hole);
    for (let i = 0; i < sides; i++) skin.quad("disc", outer[i], outer[i + 1], inner[i + 1], inner[i]);
  } else {
    const middle = at(0, 0);
    for (let i = 0; i < sides; i++) skin.tri("disc", middle, outer[i], outer[i + 1]);
  }
  return skin.geometry("disc", { side });
}

// A thin line along `path` of [a, y] points on the skin, `half` metres either side of it.
export function seam(tub, end, path, half = 0.0035, { lift = 0.0015, step = 0.09 } = {}) {
  const skin = new Skin();
  const cuts = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, y] = path[i],
      [b, z] = path[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b - a, z - y) / step));
    for (let k = i ? 1 : 0; k <= n; k++) cuts.push([lerp(a, b, k / n), lerp(y, z, k / n)]);
  }
  const lines = cuts.map(([a, y], i) => {
    const p = cuts[Math.max(0, i - 1)],
      q = cuts[Math.min(cuts.length - 1, i + 1)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const da = (-(q[1] - p[1]) / l) * half,
      dy = ((q[0] - p[0]) / l) * half;
    return [-1, 1].map((sign) => {
      const g = tub.gOf(end, Math.max(end === "side" ? -9 : 0, a + da * sign)),
        v = tub.vAt(tub.xOf(g), y + dy * sign);
      const s = tub.point(g, v),
        n = tub.normal(g, v);
      return skin.vertex([s[0] + n[0] * lift, s[1] + n[1] * lift, s[2] + n[2] * lift], n, 0.3);
    });
  });
  for (let i = 0; i + 1 < lines.length; i++)
    skin.quad("seam", lines[i][0], lines[i + 1][0], lines[i + 1][1], lines[i][1]);
  return skin.geometry("seam");
}

// The same along [x, z] points of the hood or the deck.
export function topSeam(tub, path, half = 0.0035, { lift = 0.002, step = 0.12 } = {}) {
  const skin = new Skin();
  const cuts = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, y] = path[i],
      [b, z] = path[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b - a, z - y) / step));
    for (let k = i ? 1 : 0; k <= n; k++) cuts.push([lerp(a, b, k / n), lerp(y, z, k / n)]);
  }
  const lines = cuts.map(([x, z], i) => {
    const p = cuts[Math.max(0, i - 1)],
      q = cuts[Math.min(cuts.length - 1, i + 1)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const dx = (-(q[1] - p[1]) / l) * half,
      dz = ((q[0] - p[0]) / l) * half;
    return [-1, 1].map((sign) => {
      const px = x + dx * sign,
        pz = Math.max(0, z + dz * sign);
      return skin.vertex([px, tub.topY(px, pz) + lift, pz], tub.topNormal(px, pz), 0.3);
    });
  });
  for (let i = 0; i + 1 < lines.length; i++)
    skin.quad("seam", lines[i][0], lines[i + 1][0], lines[i + 1][1], lines[i][1]);
  return skin.geometry("seam");
}
