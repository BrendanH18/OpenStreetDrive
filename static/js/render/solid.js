// Shapes as plain numbers, for bodies that a worker can build (paint-worker.js): a worker has no import map to find
// Three.js by. These are the few of Three.js's geometries that cars are made of and the few things done to them, with
// its arithmetic in its order, so that every number is the one Three.js would have come to: single precision after
// each move, and normals made unit length again even by a move that does not turn them. scripts/test_solid.mjs
// compares them bit for bit. solid-geometry.js makes a Three.js geometry of one.

const TAU = Math.PI * 2;

// Three.js's normal matrix: the inverse of `m`, turned over its diagonal. Both by columns.
function normalMatrix([n11, n21, n31, n12, n22, n32, n13, n23, n33]) {
  const t11 = n33 * n22 - n32 * n23,
    t12 = n32 * n13 - n33 * n12,
    t13 = n23 * n12 - n22 * n13,
    det = n11 * t11 + n21 * t12 + n31 * t13;
  if (det === 0) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const by = 1 / det;
  return [
    t11 * by,
    t12 * by,
    t13 * by,
    (n31 * n23 - n33 * n21) * by,
    (n33 * n11 - n31 * n13) * by,
    (n21 * n13 - n23 * n11) * by,
    (n32 * n21 - n31 * n22) * by,
    (n31 * n12 - n32 * n11) * by,
    (n22 * n11 - n21 * n12) * by,
  ];
}

// (65535 is a graphics card's mark for the end of a strip, so an index that high takes the longer kind)
const indexArray = (list) => (list.some((i) => i >= 65535) ? Uint32Array.from(list) : Uint16Array.from(list));

export class Solid {
  // `attributes`: name -> Float32Array, in the order a geometry is to have them; `index`: a list or its array.
  constructor(attributes, index, groups = []) {
    this.attributes = attributes;
    this.index = Array.isArray(index) ? indexArray(index) : index;
    this.groups = groups; // { start, count, materialIndex }
    this.shaded = false; // whether its uv holds shading (car-parts.js)
    this.part = null; // what it is, for whoever inspects the shape it is merged into
    this.parts = null; // of a merged shape: { name: [{ start, count }] }, the vertices of each named part
  }

  get count() {
    return this.attributes.position.length / 3;
  }

  clone() {
    const attributes = {};
    for (const [name, array] of Object.entries(this.attributes)) attributes[name] = array.slice();
    const copy = new Solid(
      attributes,
      this.index.slice(),
      this.groups.map((group) => ({ ...group })),
    );
    copy.shaded = this.shaded;
    copy.part = this.part;
    copy.parts = this.parts;
    return copy;
  }

  // Turn and stretch by the matrix `m` (nine numbers by columns), then move.
  apply(m, x = 0, y = 0, z = 0) {
    const { position, normal } = this.attributes;
    const [a, b, c, d, e, f, g, h, i] = m;
    for (let v = 0; v < position.length; v += 3) {
      const px = position[v],
        py = position[v + 1],
        pz = position[v + 2];
      position[v] = a * px + d * py + g * pz + x;
      position[v + 1] = b * px + e * py + h * pz + y;
      position[v + 2] = c * px + f * py + i * pz + z;
    }
    const [na, nb, nc, nd, ne, nf, ng, nh, ni] = normalMatrix(m);
    for (let v = 0; v < normal.length; v += 3) {
      const px = normal[v],
        py = normal[v + 1],
        pz = normal[v + 2];
      const nx = na * px + nd * py + ng * pz,
        ny = nb * px + ne * py + nh * pz,
        nz = nc * px + nf * py + ni * pz;
      const by = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      normal[v] = nx * by;
      normal[v + 1] = ny * by;
      normal[v + 2] = nz * by;
    }
    return this;
  }

  translate(x, y, z) {
    return this.apply([1, 0, 0, 0, 1, 0, 0, 0, 1], x, y, z);
  }

  scale(x, y, z) {
    return this.apply([x, 0, 0, 0, y, 0, 0, 0, z]);
  }

  rotateX(angle) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    return this.apply([1, 0, 0, 0, c, s, 0, -s, c]);
  }

  rotateY(angle) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    return this.apply([c, 0, -s, 0, 1, 0, s, 0, c]);
  }

  rotateZ(angle) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    return this.apply([c, s, 0, -s, c, 0, 0, 0, 1]);
  }

  // Turn what stands up (+Y) to lie along the unit vector (x, y, z), the short way round.
  lean(x, y, z) {
    // (Quaternion.setFromUnitVectors, then Matrix4.compose)
    const r = y + 1;
    let q = r < 1e-8 ? [0, -0, 1, 0] : [1 * z - 0 * y, 0 * x - 0 * z, 0 * y - 1 * x, r];
    const by = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    q = q.map((c) => c * by);
    const [qx, qy, qz, qw] = q,
      x2 = qx + qx,
      y2 = qy + qy,
      z2 = qz + qz;
    const xx = qx * x2,
      xy = qx * y2,
      xz = qx * z2,
      yy = qy * y2,
      yz = qy * z2,
      zz = qz * z2,
      wx = qw * x2,
      wy = qw * y2,
      wz = qw * z2;
    return this.apply([
      1 - (yy + zz),
      xy + wz,
      xz - wy,
      xy - wz,
      1 - (xx + zz),
      yz + wx,
      xz + wy,
      yz - wx,
      1 - (xx + yy),
    ]);
  }

  // Its faces turned to look the other way.
  invert() {
    const { normal } = this.attributes,
      { index } = this;
    for (let i = 0; i < normal.length; i++) normal[i] = -normal[i];
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    return this;
  }
}

// Several shapes as one. `grouped` gives each a material of its own, by its place in the list.
export function merged(solids, grouped = false) {
  const attributes = {};
  for (const name of Object.keys(solids[0].attributes)) {
    let length = 0;
    for (const solid of solids) length += solid.attributes[name].length;
    const array = (attributes[name] = new Float32Array(length));
    let at = 0;
    for (const solid of solids) {
      array.set(solid.attributes[name], at);
      at += solid.attributes[name].length;
    }
  }
  const index = [],
    groups = [];
  let base = 0;
  solids.forEach((solid, materialIndex) => {
    if (grouped) groups.push({ start: index.length, count: solid.index.length, materialIndex });
    for (const i of solid.index) index.push(i + base);
    base += solid.count;
  });
  return new Solid(attributes, index, groups);
}

const solidOf = (lists, index, groups) =>
  new Solid(
    Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, Float32Array.from(list)])),
    index,
    groups,
  );

// The shapes, each with the arguments of Three.js's geometry of that name.

export function boxSolid(width, height, depth) {
  const position = [],
    normal = [],
    uv = [],
    index = [],
    groups = [];
  // One side: `u` and `v` are the axes it runs along (0 x, 1 y, 2 z) and which way, `w` the one it faces.
  const side = (u, v, w, uTurn, vTurn, across, up, out) => {
    const first = position.length / 3;
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 2; i++) {
        const p = [0, 0, 0],
          n = [0, 0, 0];
        p[u] = (i * across - across / 2) * uTurn;
        p[v] = (j * up - up / 2) * vTurn;
        p[w] = out / 2;
        n[w] = out > 0 ? 1 : -1;
        position.push(...p);
        normal.push(...n);
        uv.push(i, 1 - j);
      }
    groups.push({ start: index.length, count: 6, materialIndex: groups.length });
    index.push(first, first + 2, first + 1, first + 2, first + 3, first + 1);
  };
  side(2, 1, 0, -1, -1, depth, height, width);
  side(2, 1, 0, 1, -1, depth, height, -width);
  side(0, 2, 1, 1, 1, width, depth, height);
  side(0, 2, 1, 1, -1, width, depth, -height);
  side(0, 1, 2, 1, -1, width, height, depth);
  side(0, 1, 2, -1, -1, width, height, -depth);
  return solidOf({ position, normal, uv }, index, groups);
}

export function cylinderSolid(top, bottom, height, sides = 32, rows = 1, open = false, from = 0, sweep = TAU) {
  const position = [],
    normal = [],
    uv = [],
    index = [],
    groups = [];
  const half = height / 2,
    slope = (bottom - top) / height;
  for (let y = 0; y <= rows; y++) {
    const v = y / rows,
      radius = v * (bottom - top) + top;
    for (let x = 0; x <= sides; x++) {
      const u = x / sides,
        angle = u * sweep + from,
        s = Math.sin(angle),
        c = Math.cos(angle);
      position.push(radius * s, -v * height + half, radius * c);
      const by = 1 / (Math.sqrt(s * s + slope * slope + c * c) || 1);
      normal.push(s * by, slope * by, c * by);
      uv.push(u, 1 - v);
    }
  }
  const across = sides + 1;
  for (let x = 0; x < sides; x++)
    for (let y = 0; y < rows; y++) {
      const a = y * across + x,
        b = a + across;
      if (top > 0 || y !== 0) index.push(a, b, a + 1);
      if (bottom > 0 || y !== rows - 1) index.push(b, b + 1, a + 1);
    }
  groups.push({ start: 0, count: index.length, materialIndex: 0 });
  const cap = (radius, sign) => {
    const start = index.length,
      middle = position.length / 3,
      rim = middle + sides;
    // (a middle vertex to each face)
    for (let x = 0; x < sides; x++) {
      position.push(0, half * sign, 0);
      normal.push(0, sign, 0);
      uv.push(0.5, 0.5);
    }
    for (let x = 0; x <= sides; x++) {
      const angle = (x / sides) * sweep + from,
        c = Math.cos(angle),
        s = Math.sin(angle);
      position.push(radius * s, half * sign, radius * c);
      normal.push(0, sign, 0);
      uv.push(c * 0.5 + 0.5, s * 0.5 * sign + 0.5);
    }
    for (let x = 0; x < sides; x++)
      if (sign > 0) index.push(rim + x, rim + x + 1, middle + x);
      else index.push(rim + x + 1, rim + x, middle + x);
    groups.push({ start, count: index.length - start, materialIndex: sign > 0 ? 1 : 2 });
  };
  if (!open) {
    if (top > 0) cap(top, 1);
    if (bottom > 0) cap(bottom, -1);
  }
  return solidOf({ position, normal, uv }, index, groups);
}

export function circleSolid(radius, sides = 32, from = 0, sweep = TAU) {
  const position = [0, 0, 0],
    normal = [0, 0, 1],
    uv = [0.5, 0.5],
    index = [];
  for (let i = 0; i <= sides; i++) {
    const angle = from + (i / sides) * sweep,
      x = radius * Math.cos(angle),
      y = radius * Math.sin(angle);
    position.push(x, y, 0);
    normal.push(0, 0, 1);
    uv.push((x / radius + 1) / 2, (y / radius + 1) / 2);
  }
  for (let i = 1; i <= sides; i++) index.push(i, i + 1, 0);
  return solidOf({ position, normal, uv }, index);
}

export function ringSolid(inner, outer, sides = 32) {
  const position = [],
    normal = [],
    uv = [],
    index = [];
  for (const radius of [inner, inner + (outer - inner)])
    for (let i = 0; i <= sides; i++) {
      const angle = 0 + (i / sides) * TAU,
        x = radius * Math.cos(angle),
        y = radius * Math.sin(angle);
      position.push(x, y, 0);
      normal.push(0, 0, 1);
      uv.push((x / outer + 1) / 2, (y / outer + 1) / 2);
    }
  for (let a = 0; a < sides; a++) {
    const b = a + sides + 1;
    index.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return solidOf({ position, normal, uv }, index);
}

export function sphereSolid(radius, around = 32, up = 16) {
  const position = [],
    normal = [],
    uv = [],
    index = [];
  for (let j = 0; j <= up; j++) {
    const v = j / up,
      y = radius * Math.cos(0 + v * Math.PI),
      wide = Math.sqrt(radius * radius - y * y);
    // (a pole has a vertex to each face, half way along it)
    const shift = j === 0 ? 0.5 / around : j === up ? -0.5 / around : 0;
    for (let i = 0; i <= around; i++) {
      const u = i / around,
        angle = 0 + u * TAU,
        x = -wide * Math.cos(angle),
        z = wide * Math.sin(angle);
      position.push(x, y, z);
      const by = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      normal.push(x * by, y * by, z * by);
      uv.push(u + shift, 1 - v);
    }
  }
  const across = around + 1;
  for (let j = 0; j < up; j++)
    for (let i = 0; i < around; i++) {
      const b = j * across + i,
        c = b + across;
      if (j !== 0) index.push(b + 1, b, c + 1);
      if (j !== up - 1) index.push(b, c, c + 1);
    }
  return solidOf({ position, normal, uv }, index);
}

export function torusSolid(radius, tube, around = 12, along = 48) {
  const position = [],
    normal = [],
    uv = [],
    index = [];
  for (let j = 0; j <= around; j++) {
    const v = 0 + (j / around) * TAU;
    for (let i = 0; i <= along; i++) {
      const u = (i / along) * TAU;
      const x = (radius + tube * Math.cos(v)) * Math.cos(u),
        y = (radius + tube * Math.cos(v)) * Math.sin(u),
        z = tube * Math.sin(v);
      position.push(x, y, z);
      const nx = x - radius * Math.cos(u),
        ny = y - radius * Math.sin(u),
        by = 1 / (Math.sqrt(nx * nx + ny * ny + z * z) || 1);
      normal.push(nx * by, ny * by, z * by);
      uv.push(i / along, j / around);
    }
  }
  const across = along + 1;
  for (let j = 1; j <= around; j++)
    for (let i = 1; i <= along; i++) {
      const a = across * j + i - 1,
        b = across * (j - 1) + i - 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  return solidOf({ position, normal, uv }, index);
}

// A surface turned about +Y from [radius, height] points.
export function latheSolid(points, sides = 12) {
  const last = points.length - 1;
  // the normals of the line that is turned: each point's between those of the stretches either side of it
  const out = [];
  let px = 0,
    py = 0;
  for (let j = 0; j <= last; j++) {
    let nx = px,
      ny = py;
    if (j < last) {
      const dx = points[j + 1][0] - points[j][0],
        dy = points[j + 1][1] - points[j][1];
      nx = dy * 1 + (j ? px : 0);
      ny = -dx + (j ? py : 0);
      px = dy * 1;
      py = -dx;
    }
    const by = 1 / (Math.sqrt(nx * nx + ny * ny) || 1);
    out.push([nx * by, ny * by]);
  }
  const position = [],
    uv = [],
    normal = [],
    index = [];
  const step = 1 / sides;
  for (let i = 0; i <= sides; i++) {
    const angle = 0 + i * step * TAU,
      s = Math.sin(angle),
      c = Math.cos(angle);
    points.forEach(([radius, height], j) => {
      position.push(radius * s, height, radius * c);
      uv.push(i / sides, j / last);
      normal.push(out[j][0] * s, out[j][1], out[j][0] * c);
    });
  }
  for (let i = 0; i < sides; i++)
    for (let j = 0; j < last; j++) {
      const a = j + i * points.length,
        b = a + points.length;
      index.push(a, b, a + 1, b + 1, a + 1, b);
    }
  return solidOf({ position, uv, normal }, index);
}
