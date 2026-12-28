// GeoBuilder emits triangles. IndexedGeoBuilder shares the two repeated corners of a flat quad.
// Accumulate scenery by material. Inputs are sim coordinates (x east, y north, z up).
// Output is Three.js (x, z, -y).

import * as THREE from "three";
import { RibbonPath } from "../map/ribbon.js";

export { RibbonPath };

// The numbers of one vertex attribute in a growing buffer. A street has millions,
// and pushing them onto arrays was the largest part of building one. They stay doubles until
// toGeometry, as callers read back what they drew, unless the builder is told to keep `floats`: half the
// memory, for the millions of numbers of a street's buildings. The buffer comes with the first number, as most
// builders of a small chunk of a map stay empty.
const FIRST = 384;
class Numbers {
  length = 0;
  constructor(Kind, room = null) {
    this.buffer = new Kind(0);
    this.room = room; // where its buffers come from, or null for buffers of its own
  }
  // Make room for `n` more and return the index of the first.
  grow(n) {
    const at = this.length;
    this.length = at + n;
    if (this.length > this.buffer.length) this.widen();
    return at;
  }
  widen() {
    // A room reuses intermediate sizes. Double there to keep less spare space per
    // chunk until batching. Elsewhere grow fourfold to allocate fewer buffers.
    const { buffer, room } = this,
      Kind = buffer.constructor,
      size = Math.max(this.length, FIRST, buffer.length * (room ? 2 : 4));
    this.buffer = room ? room.take(Kind, size) : new Kind(size);
    this.buffer.set(buffer);
    room?.give(buffer);
  }
  // What is in it now, to read or to change in place (until the next vertex, which may move the buffer).
  get view() {
    return this.buffer.subarray(0, this.length);
  }
  // `own`: the numbers themselves rather than a copy, for a builder that is done with them.
  attribute(size, own = false) {
    if (!own || !(this.buffer instanceof Float32Array)) return new THREE.Float32BufferAttribute(this.view, size);
    this.room = null; // (it is the geometry's now, and never goes back)
    return new THREE.BufferAttribute(this.view, size);
  }
  release() {
    this.room?.give(this.buffer);
    this.room = null;
    this.length = 0;
    this.buffer = new this.buffer.constructor(0);
  }
}

// Buffers for many builders, cut from a few large ones. A browser takes from 10 to 100 microseconds to make a
// buffer, however little it holds, and a street's builders outgrew fourteen thousand of them. What one builder has
// outgrown goes to the next. Memory goes in whole slabs, once nothing holds any part of one: give a room only to
// builders whose geometry goes at the same time, as that of one material does (batching.js).
const SLAB_BYTES = 2 ** 22;
export class Room {
  constructor(slabs = null) {
    this.slabs = typeof ArrayBuffer.prototype.transfer === "function" ? slabs : null;
  }
  spare = new Map(); // length -> buffers of 32-bit numbers given back
  slab = null;
  used = 0;
  take(Kind, length) {
    const again = this.spare.get(length)?.pop();
    if (again) return new Kind(again.buffer, again.byteOffset, length);
    const bytes = length * 4;
    if (!this.slab || this.used + bytes > this.slab.byteLength) {
      this.slab = new ArrayBuffer(Math.max(SLAB_BYTES, bytes));
      this.slabs?.add(this.slab);
      this.used = 0;
    }
    this.used += bytes;
    return new Kind(this.slab, this.used - bytes, length);
  }
  give(buffer) {
    if (!buffer.length) return;
    const same = this.spare.get(buffer.length);
    if (same) same.push(buffer);
    else this.spare.set(buffer.length, [buffer]);
  }
  // Once its builders are done, for a room that something still holds.
  letGo() {
    this.spare.clear();
    this.slab = null;
    this.slabs = null;
  }
}

export class GeoBuilder {
  // `attributes` declares extra per-vertex attributes as { name: size } (or { name: [default] }).
  // A vertex takes its value from the per-vertex extras a primitive passes, else from the value
  // set with `use(name, value)`, else from the declared default (zeros).
  // Omit texture coordinates for solid colours and world-space shading only.
  // `room`: a Room its `floats` come from, for one of many builders filled together.
  constructor({ colors = false, attributes = null, uvs = true, room = null, floats = !!room } = {}) {
    const Kind = floats ? Float32Array : Float64Array;
    const numbers = () => new Numbers(Kind, room);
    this.positions = numbers();
    this.normals = numbers();
    this.coordinates = uvs ? numbers() : null;
    this.colors = colors ? numbers() : null;
    this.uvScale = 1; // applied to automatic (planar) texture coordinates
    this.extra = {};
    for (const [name, spec] of Object.entries(attributes ?? {})) {
      const fallback = Array.isArray(spec) ? spec.map(Number) : new Array(Math.max(1, Math.floor(spec) || 1)).fill(0);
      if (!/^[A-Za-z_]\w*$/.test(name) || fallback.length > 4 || !fallback.every(Number.isFinite))
        throw new Error(`GeoBuilder: invalid attribute ${name}`);
      const values = numbers();
      this.extra[name] = {
        name,
        size: fallback.length,
        numbers: values,
        fallback,
        current: fallback,
        get data() {
          return values.view;
        },
      };
    }
    this.extras = Object.values(this.extra);
    // What a far chunk leaves out on a lighter preset (far-detail.js): everything emitted while `fine` is
    // set, and every quad whose short side is under `thin` metres. toGeometry hands on the ranges of
    // drawn corners as `userData.near`; every preset still draws them up close.
    this.fine = false;
    this.thin = 0;
    this.near = [];
  }

  // Corners drawn so far, as the ranges in `near` count them.
  get corners() {
    return this.vertexCount;
  }

  nearOnly(from) {
    const to = this.corners,
      last = this.near.at(-1);
    if (to === from || last?.[1] === to) return;
    if (last?.[1] === from) last[1] = to;
    else this.near.push([from, to]);
  }

  // Set the value later vertices take for a declared attribute (null restores its default).
  use(name, value) {
    const a = this.extra[name];
    if (!a) throw new Error(`GeoBuilder: undeclared attribute ${name}`);
    const v = value == null ? a.fallback : validValue(a, value);
    if (!v) throw new Error(`GeoBuilder: ${name} needs ${a.size} finite numbers`);
    a.current = v;
    return this;
  }

  // The numbers so far, three a vertex (two for uv): see Numbers.view.
  get pos() {
    return this.positions.view;
  }
  get nrm() {
    return this.normals.view;
  }
  get uv() {
    return this.coordinates?.view ?? null;
  }
  get col() {
    return this.colors?.view ?? null;
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  get empty() {
    return this.positions.length === 0;
  }

  // One vertex. p = [x, y, z] in sim coordinates, n likewise.
  vert(p, n, uv, color, extras = null) {
    let at = this.positions.grow(3);
    const pos = this.positions.buffer;
    pos[at] = p[0];
    pos[at + 1] = p[2];
    pos[at + 2] = -p[1];
    this.normals.grow(3);
    const nrm = this.normals.buffer;
    nrm[at] = n[0];
    nrm[at + 1] = n[2];
    nrm[at + 2] = -n[1];
    if (this.coordinates) {
      at = this.coordinates.grow(2);
      const data = this.coordinates.buffer;
      if (uv) {
        data[at] = uv[0];
        data[at + 1] = uv[1];
      } else {
        lieAlong(n);
        data[at] = acrossFace(p) * this.uvScale;
        data[at + 1] = upFace(p) * this.uvScale;
      }
    }
    if (this.colors) {
      at = this.colors.grow(3);
      const data = this.colors.buffer;
      data[at] = color?.r ?? 1;
      data[at + 1] = color?.g ?? 1;
      data[at + 2] = color?.b ?? 1;
    }
    for (const a of this.extras) {
      const own = extras?.[a.name];
      // A corrupt value (from a damaged pack) falls back to the default rather than poisoning the buffer.
      const v = (own != null && validValue(a, own)) || a.current;
      at = a.numbers.grow(a.size);
      for (let k = 0; k < a.size; k++) a.numbers.buffer[at + k] = v[k];
    }
  }

  // The four corners of a flat quad in one go (`last`: the fourth's normal), as four calls of vert would.
  four(a, b, c, d, n, last, uvs, color, extras) {
    let at = this.positions.grow(12);
    let data = this.positions.buffer;
    for (let i = 0; i < 4; i++) {
      const p = i === 0 ? a : i === 1 ? b : i === 2 ? c : d;
      data[at++] = p[0];
      data[at++] = p[2];
      data[at++] = -p[1];
    }
    at = this.normals.grow(12);
    data = this.normals.buffer;
    for (let i = 0; i < 4; i++) {
      const v = i === 3 ? last : n;
      data[at++] = v[0];
      data[at++] = v[2];
      data[at++] = -v[1];
    }
    if (this.coordinates) {
      at = this.coordinates.grow(8);
      data = this.coordinates.buffer;
      let along = null; // (the normal the face's own axes were last worked out for)
      for (let i = 0; i < 4; i++) {
        const own = uvs?.[i];
        if (own) {
          data[at++] = own[0];
          data[at++] = own[1];
          continue;
        }
        const p = i === 0 ? a : i === 1 ? b : i === 2 ? c : d,
          v = i === 3 ? last : n;
        if (v !== along) lieAlong((along = v));
        data[at++] = acrossFace(p) * this.uvScale;
        data[at++] = upFace(p) * this.uvScale;
      }
    }
    if (this.colors) {
      const r = color?.r ?? 1,
        g = color?.g ?? 1,
        b = color?.b ?? 1;
      at = this.colors.grow(12);
      data = this.colors.buffer;
      for (let i = 0; i < 4; i++) {
        data[at++] = r;
        data[at++] = g;
        data[at++] = b;
      }
    }
    for (const a of this.extras) {
      at = a.numbers.grow(4 * a.size);
      data = a.numbers.buffer;
      for (let i = 0; i < 4; i++) {
        const own = extras?.[i]?.[a.name];
        const v = (own != null && validValue(a, own)) || a.current;
        for (let k = 0; k < a.size; k++) data[at++] = v[k];
      }
    }
  }

  // Triangle with a flat normal computed from its winding (counter-clockwise seen from the front).
  // `extras`: optional per-vertex attribute values, [{ name: value }, ...] in a, b, c order.
  tri(a, b, c, uvs, color, flipTo = null, extras = null) {
    let n = normalOf(a, b, c);
    if (!Number.isFinite(n[0] + n[1] + n[2]) || (n[0] === 0 && n[1] === 0 && n[2] === 0)) return;
    if (facesAway(n, flipTo)) {
      [b, c] = [c, b];
      uvs = uvs && [uvs[0], uvs[2], uvs[1]];
      extras = extras && [extras[0], extras[2], extras[1]];
      n = [-n[0], -n[1], -n[2]];
    }
    const from = this.corners;
    this.vert(a, n, uvs?.[0], color, extras?.[0]);
    this.vert(b, n, uvs?.[1], color, extras?.[1]);
    this.vert(c, n, uvs?.[2], color, extras?.[2]);
    if (this.fine) this.nearOnly(from);
  }

  quad(a, b, c, d, uvs, color, flipTo = null, extras = null) {
    const from = this.corners;
    this.tri(a, b, c, uvs && [uvs[0], uvs[1], uvs[2]], color, flipTo, extras && [extras[0], extras[1], extras[2]]);
    this.tri(a, c, d, uvs && [uvs[0], uvs[2], uvs[3]], color, flipTo, extras && [extras[0], extras[2], extras[3]]);
    if (this.thin > 0 && shortSide(a, b, c, d) < this.thin) this.nearOnly(from);
  }

  // A quad whose corners run counter-clockwise seen from where its unit normal n points, or clockwise
  // (`turned`), and which is `short` metres across its shorter way.
  face(a, b, c, d, n, short, color, turned = false) {
    const from = this.corners;
    for (const p of turned ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) this.vert(p, n, null, color, null);
    if (this.fine || (this.thin > 0 && short < this.thin)) this.nearOnly(from);
  }

  // An oriented box standing on the ground plan: centred at (cx, cy), long axis (ux, uy), half
  // extents hl along it and hw across, from height z0 to z1, every side facing out. `top` adds
  // the lid; `bottom` the underside (for parts that overhang, such as awnings and cornices). A far chunk
  // keeps the side that looks along `face` ([x, y], a unit vector) however thin it is.
  box(cx, cy, ux, uy, hl, hw, z0, z1, color = null, { top = true, bottom = false, face = null } = {}) {
    if (!Number.isFinite(cx + cy + ux + uy + hl + hw + z0 + z1) || !(hl > 0 && hw > 0 && z1 > z0)) return;
    const vx = -uy,
      vy = ux;
    const low = [],
      high = [];
    for (let i = 0; i < 4; i++) {
      const a = i === 0 || i === 3 ? -hl : hl,
        c = i < 2 ? -hw : hw;
      const x = cx + ux * a + vx * c,
        y = cy + uy * a + vy * c;
      low.push([x, y, z0]);
      high.push([x, y, z1]);
    }
    const l = Math.sqrt(ux * ux + uy * uy) || 1;
    const { thin } = this;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4,
        across = i % 2 === 0,
        s = i === 0 || i === 3 ? -1 / l : 1 / l;
      const out = across ? [s * vx, s * vy, 0] : [s * ux, s * uy, 0];
      if (face && out[0] * face[0] + out[1] * face[1] > 0.9) this.thin = 0;
      this.face(low[i], low[j], high[j], high[i], out, Math.min(2 * l * (across ? hl : hw), z1 - z0), color);
      this.thin = thin;
    }
    const short = 2 * l * Math.min(hl, hw);
    if (top) this.face(high[0], high[1], high[2], high[3], UP, short, color);
    if (bottom) this.face(low[0], low[1], low[2], low[3], DOWN, short, color, true);
  }

  // A flat disc on the ground (a manhole lid): `segments` triangles around (x, y) at height z,
  // with texture coordinates mapping the unit square [u0, u0 + du] x [v0, v0 + dv] onto it.
  disc(x, y, r, z = 0, { segments = 16, color = null, uvRect = [0, 0, 1, 1] } = {}) {
    if (![x, y, r, z].every(Number.isFinite) || !(r > 0)) return;
    const n = Math.max(3, Math.min(64, Math.floor(segments) || 16));
    const [u0, v0, du, dv] = uvRect;
    const uvAt = (c, s) => [u0 + du * (0.5 + c / 2), v0 + dv * (0.5 + s / 2)];
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2,
        a1 = ((i + 1) / n) * Math.PI * 2;
      const c0 = Math.cos(a0),
        s0 = Math.sin(a0),
        c1 = Math.cos(a1),
        s1 = Math.sin(a1);
      this.tri(
        [x, y, z],
        [x + c0 * r, y + s0 * r, z],
        [x + c1 * r, y + s1 * r, z],
        [uvAt(0, 0), uvAt(c0, s0), uvAt(c1, s1)],
        color,
        [0, 0, 1],
      );
    }
  }

  // A flat strip along a polyline at height z, between signed lateral offsets left..right
  // (right of travel is positive). uv: "world" tiles in world meters / scale; "along" runs u
  // along the line and v across it.
  // attrs(lat, s, p) gets the lateral offset, station and mitred position in sim coordinates.
  // They interpolate linearly across a segment, including clipped end rows.
  ribbon(
    pts,
    left,
    right,
    z = 0,
    { uv = "world", scale = 1, color = null, from = 0, to = Infinity, attrs = null } = {},
  ) {
    if (
      !Number.isFinite(left) ||
      !Number.isFinite(right) ||
      !Number.isFinite(z) ||
      !(scale > 0 && Number.isFinite(scale)) ||
      !(from < to) ||
      left === right
    )
      return;
    const rows = (pts instanceof RibbonPath ? pts : new RibbonPath(pts)).rows;
    const n = rows.length;
    if (n < 2 || from >= rows[n - 1].s || to <= 0) return;
    // Find the first segment intersecting the requested span. Dashed markings only visit
    // the few segments they cover even on a long, highly sampled centreline.
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].s <= from) lo = mid;
      else hi = mid;
    }
    const up = [0, 0, 1];
    const sides = (s, l, r) => [attrs(left, s, l), attrs(right, s, r)];
    let previous;
    const at = (r, lat) => [r.x + r.nx * lat, r.y + r.ny * lat, z];
    const uvOf = (p, r, lat) => (uv === "along" ? [r.s / scale, lat / scale] : [p[0] / scale, p[1] / scale]);
    for (let i = lo; i < n - 1 && rows[i].s < to; i++) {
      let r0 = rows[i],
        r1 = rows[i + 1];
      if (r0.s < from) r0 = lerpRow(r0, r1, (from - r0.s) / (r1.s - r0.s));
      if (r1.s > to) r1 = lerpRow(rows[i], r1, (to - rows[i].s) / (r1.s - rows[i].s));
      const a = at(r0, right),
        b = at(r1, right),
        c = at(r1, left),
        d = at(r0, left);
      const uvs = [uvOf(a, r0, right), uvOf(b, r1, right), uvOf(c, r1, left), uvOf(d, r0, left)];
      let corners;
      if (attrs) {
        const start = previous ?? sides(r0.s, d, a);
        previous = sides(r1.s, c, b);
        corners = [start[1], previous[1], previous[0], start[0]];
      }
      this.quad(a, b, c, d, uvs, color, up, corners);
    }
  }

  // Filled convex or simple polygon (sim xy) at height z, facing up.
  polygon(pts, z = 0, { scale = 1, color = null } = {}) {
    if (pts.length < 3 || !Number.isFinite(z) || !(scale > 0 && Number.isFinite(scale))) return;
    if (pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return;
    const contour = pts.map(([x, y]) => new THREE.Vector2(x, y));
    const tris = contour.length === 3 ? [[0, 1, 2]] : THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [i, j, k] of tris) {
      const a = [pts[i][0], pts[i][1], z],
        b = [pts[j][0], pts[j][1], z],
        c = [pts[k][0], pts[k][1], z];
      this.tri(
        a,
        b,
        c,
        [
          [a[0] / scale, a[1] / scale],
          [b[0] / scale, b[1] / scale],
          [c[0] / scale, c[1] / scale],
        ],
        color,
        [0, 0, 1],
      );
    }
  }

  // A rectangle on the ground centered at (x, y) with the given heading, length along it and width.
  rect(x, y, heading, length, width, z = 0, color = null, tile = 0) {
    if (!(length > 0 && width > 0)) return;
    const c = Math.cos(heading),
      s = Math.sin(heading);
    const hl = length / 2,
      hw = width / 2;
    const p = (a, b) => [x + a * c + b * s, y + a * s - b * c, z];
    const u = tile > 0 ? length / tile : 1,
      v = tile > 0 ? width / tile : 1;
    this.quad(
      p(-hl, hw),
      p(hl, hw),
      p(hl, -hw),
      p(-hl, -hw),
      [
        [0, 0],
        [u, 0],
        [u, v],
        [0, v],
      ],
      color,
      [0, 0, 1],
    );
  }

  // `smallNormals`: in bytes, a third of the memory of floats, near enough for light on trim and roofs.
  // `own`: the geometry takes the builder's own `floats`, spare room and all, and nothing may be drawn after. For a
  // geometry that is soon copied into a batch, so the street is not in memory three times over while it is built.
  toGeometry({ smallNormals = false, own = false } = {}) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", this.positions.attribute(3, own));
    geo.setAttribute("normal", smallNormals ? inBytes(this.normals) : this.normals.attribute(3, own));
    if (this.coordinates) geo.setAttribute("uv", this.coordinates.attribute(2, own));
    if (this.colors) geo.setAttribute("color", this.colors.attribute(3, own));
    for (const a of this.extras) geo.setAttribute(a.name, a.numbers.attribute(a.size, own));
    const { box, sphere } = boundsOf(geo.attributes.position.array);
    geo.boundingSphere = sphere;
    // On the single-mesh path this is the last chance to measure before releasing the uploaded positions.
    geo.boundingBox = box;
    if (this.near.length) geo.userData.near = this.near;
    return geo;
  }

  // Let the numbers go once their geometry is made, for a builder that something still holds: a house's drawing
  // functions hold the builders of its whole block (near-trim.js).
  release() {
    for (const numbers of [this.positions, this.normals, this.coordinates, this.colors]) numbers?.release();
    for (const { numbers } of this.extras) numbers.release();
    this.near = [];
  }
}

function inBytes({ length, buffer }) {
  const small = new Int8Array((length / 3) * 4);
  for (let i = 0, j = 0; i < length; i += 3, j += 4) {
    small[j] = Math.round(buffer[i] * 127);
    small[j + 1] = Math.round(buffer[i + 1] * 127);
    small[j + 2] = Math.round(buffer[i + 2] * 127);
  }
  return new THREE.BufferAttribute(small, 4, true);
}

// The box round the points and the sphere computeBoundingSphere finds, about its middle, straight from the numbers.
function boundsOf(at) {
  let x0 = Infinity,
    y0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    z1 = -Infinity;
  for (let i = 0; i < at.length; i += 3) {
    const x = at[i],
      y = at[i + 1],
      z = at[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const x = at.length ? (x0 + x1) * 0.5 : 0,
    y = at.length ? (y0 + y1) * 0.5 : 0,
    z = at.length ? (z0 + z1) * 0.5 : 0;
  let far = 0;
  for (let i = 0; i < at.length; i += 3)
    far = Math.max(far, (at[i] - x) ** 2 + (at[i + 1] - y) ** 2 + (at[i + 2] - z) ** 2);
  return {
    box: new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)),
    sphere: new THREE.Sphere(new THREE.Vector3(x, y, z), Math.sqrt(far)),
  };
}

const UP = [0, 0, 1],
  DOWN = [0, 0, -1];

// The shorter way across a quad. (The longer of each pair of opposite sides counts, so a quad that
// tapers to a point is as wide as its base.)
function shortSide(a, b, c, d) {
  const across = (p, q) => Math.sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2);
  return Math.min(Math.max(across(a, b), across(c, d)), Math.max(across(b, c), across(d, a)));
}

// Compare what the GPU reads. Sloping roofs often differ only below the
// precision of a Float32 normal. Planar UVs are computed before rounding,
// so both shared corners must independently agree there too.
function sameFace(n, m, a, c, uvs, scale) {
  if (!(n[0] || n[1] || n[2]) || !(m[0] || m[1] || m[2])) return false;
  let same = true;
  for (let i = 0; i < 3; i++) {
    if (Object.is(n[i], m[i])) continue;
    if (!Object.is(Math.fround(n[i]), Math.fround(m[i]))) return false;
    same = false;
  }
  if (!Number.isFinite(n[0] + n[1] + n[2])) return false;
  if (scale === null || same) return true;
  for (const i of [0, 2]) {
    if (uvs?.[i]) continue;
    const p = i === 0 ? a : c;
    const other = planarUV(p, m);
    if (!planarUV(p, n).every((v, j) => Object.is(Math.fround(v * scale), Math.fround(other[j] * scale)))) return false;
  }
  return true;
}

function facesAway(n, target) {
  return target && n[0] * target[0] + n[1] * target[1] + n[2] * target[2] < 0;
}

// Opt-in for the tens of thousands of small planar faces on a city block.
// Sharing stops at each quad, never across a window seam, a hard edge or a
// change of material. Lone triangles keep their winding, UVs and normals.
export class IndexedGeoBuilder extends GeoBuilder {
  // Primitives other than shared quads must emit each corner through vert().
  constructor(options) {
    super(options);
    this.indices = new Numbers(Uint32Array, options?.room);
  }

  get corners() {
    return this.indices.length;
  }

  vert(p, n, uv, color, extras) {
    const { indices } = this;
    const at = indices.grow(1);
    indices.buffer[at] = this.vertexCount;
    super.vert(p, n, uv, color, extras);
  }

  quad(a, b, c, d, uvs, color, flipTo = null, extras = null) {
    let n = normalOf(a, b, c);
    let m = normalOf(a, c, d);
    const flip = facesAway(n, flipTo);
    const otherFlip = facesAway(m, flipTo);
    if (flip) {
      n = [-n[0], -n[1], -n[2]];
      m = [-m[0], -m[1], -m[2]];
    }
    if (flip !== otherFlip || !sameFace(n, m, a, c, uvs, this.coordinates ? this.uvScale : null)) {
      super.quad(a, b, c, d, uvs, color, flipTo, extras);
      return;
    }
    const first = this.vertexCount,
      from = this.corners;
    this.four(a, b, c, d, n, m, uvs, color, extras);
    this.join(first, flip);
    if (this.fine || (this.thin > 0 && shortSide(a, b, c, d) < this.thin)) this.nearOnly(from);
  }

  // The two triangles of the four vertices from `first`.
  join(first, flip) {
    const at = this.indices.grow(6),
      { buffer } = this.indices;
    buffer[at] = first;
    buffer[at + 1] = first + (flip ? 2 : 1);
    buffer[at + 2] = first + (flip ? 1 : 2);
    buffer[at + 3] = first;
    buffer[at + 4] = first + (flip ? 3 : 2);
    buffer[at + 5] = first + (flip ? 2 : 3);
  }

  face(a, b, c, d, n, short, color, turned = false) {
    const first = this.vertexCount,
      from = this.corners;
    this.four(a, b, c, d, n, n, null, color, null);
    this.join(first, turned);
    if (this.fine || (this.thin > 0 && short < this.thin)) this.nearOnly(from);
  }

  toGeometry(options) {
    const geometry = super.toGeometry(options);
    if (this.indices.length > this.vertexCount) {
      // (every vertex is some triangle's corner, so the last is the highest index)
      const Kind = this.vertexCount > 65535 ? THREE.Uint32BufferAttribute : THREE.Uint16BufferAttribute;
      geometry.setIndex(new Kind(this.indices.view, 1));
    }
    return geometry;
  }

  release() {
    super.release();
    this.indices.release();
  }
}

function validValue(a, value) {
  const v = typeof value === "number" ? [value] : value;
  if (!v || v.length !== a.size) return null;
  for (let k = 0; k < v.length; k++) if (!Number.isFinite(v[k])) return null;
  return v;
}

function lerpRow(a, b, t) {
  return {
    s: a.s + (b.s - a.s) * t,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    nx: a.nx + (b.nx - a.nx) * t,
    ny: a.ny + (b.ny - a.ny) * t,
  };
}

export function normalOf(a, b, c) {
  const ux = b[0] - a[0],
    uy = b[1] - a[1],
    uz = b[2] - a[2];
  const vx = c[0] - a[0],
    vy = c[1] - a[1],
    vz = c[2] - a[2];
  const nx = uy * vz - uz * vy,
    ny = uz * vx - ux * vz,
    nz = ux * vy - uy * vx;
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  return [nx / l, ny / l, nz / l];
}

// Texture coordinates in meters on the face's own plane: u runs horizontally along the face, v up
// its slope. Windows, siding, and shingle rows therefore stay level on every wall and roof.
export function planarUV(p, n) {
  lieAlong(n);
  return [acrossFace(p), upFace(p)];
}

// The axes of the last face asked about, so that its corners share them and none makes an array: the unit tangent
// (tx, ty) along the level, and the bitangent up the slope.
let level = true,
  tx = 1,
  ty = 0,
  bx = 0,
  by = 1,
  bz = 0;
function lieAlong(n) {
  tx = -n[1];
  ty = n[0];
  const tl = Math.hypot(tx, ty);
  level = tl < 1e-4;
  if (level) return; // horizontal face: u and v are x and y
  tx /= tl;
  ty /= tl;
  // bitangent = n x t (t has no z component)
  bx = -n[2] * ty;
  by = n[2] * tx;
  bz = n[0] * ty - n[1] * tx;
}
const acrossFace = (p) => (level ? p[0] : p[0] * tx + p[1] * ty);
const upFace = (p) => (level ? p[1] : p[0] * bx + p[1] * by + p[2] * bz);

// Deterministic per-item randomness from a string or number.
export { sceneryHash as hash01 } from "../map/scenery-hash.js";
