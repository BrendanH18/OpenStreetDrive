// Lawns that look kept by different people: the base ground, traffic islands and park lawns share one
// grass drawn in world space, shaded from a small field baked per map from the street plan. All of it is
// render-only: the field is worked out from map geometry and hashes of building indices, never from a
// simulation random stream, and nothing here reaches the simulation.
//
// The field covers the map and the streets that run on past its extent, out to LAWN_MARGIN_M beyond it, and
// fades to plain lawn over its last LAWN_FADE_M (in the shader), so no line shows where it ends. It holds
// four bytes a texel, LAWN_CELL_M metres apart (more on the largest maps, so it stays within LAWN_MAX_TEXELS
// squared texels):
//   r: signed distance to the nearest carriageway with its curb (negative over the street)
//   g: signed distance to the nearest sidewalk, curb-ramp landing, driveway apron or lot entrance
//   b: signed distance to the nearest building, porch, step or hedge
//   a: the lot the ground belongs to (a hash of the nearest building)
// Distances run FIELD_NEAR to FIELD_FAR metres. Each channel holds one kind of edge, so between a curb and
// its sidewalk each is a single straight edge's distance, which bilinear filtering rebuilds exactly even
// though the boulevard is narrower than two texels.
//
// The shader (naturalLawn) mixes lush, fresh, blue-green, yellowed and straw-dry grass in patches at
// several scales from world-space noise (macroTexture's three channels), gives each lot its own care and
// mix, deepens the green along curbs, walls and hedges, and thins it to soil at the edges people step
// over. Blades come from lawnBladeTexture, sampled twice at two scales and angles on High and Ultra so no
// repeat shows; Low samples it once and skips the blade normals and the largest noise.

import * as THREE from "three";
import { GUTTER, CURB, streetOf } from "../map/streets.js";
import { analyzeStreets } from "../map/scenery.js";
import { buildingShapes, boxPolygon } from "../map/building-scenery.js";
import { junctionFills } from "../map/junctions.js";
import { pointAt, headingAt } from "../map/mapdata.js";
import { RibbonPath } from "./geo.js";
import { apronSites, streetOpenings } from "./street-space.js";
import { lighting } from "./atmosphere.js";
import { LAWN_TILE, dataTexture, lawnBladeTexture, macroTexture } from "./textures.js";
import { snowable } from "./weather.js";

export const LAWN_CELL_M = 2;
export const LAWN_MAX_TEXELS = 700;
export const LAWN_MARGIN_M = 150; // how far past the map's extent the field follows the streets
export const LAWN_FADE_M = 30; // and the last metres inside its edge, where it fades to plain lawn
export const FIELD_NEAR = -2;
export const FIELD_FAR = 8;
const FIELD_SPAN = FIELD_FAR - FIELD_NEAR;
const LOT_REACH_M = 32; // ground further than this from every building belongs to no lot (a = 0.5)
const STEP_WORK = 3e5; // texel and polygon-side pairs worked out between yields, a few milliseconds
const SHOWN = new Set(["porch", "porch_step", "hedge"]);

// The texels of a field over `bounds` ([x0, y0, x1, y1] in map metres), at most LAWN_MAX_TEXELS squared,
// with one neutral texel beyond every side: the shader clamps to the edge, so the ground past the field
// takes those.
export function lawnGrid(bounds) {
  const [x0, y0, x1, y1] = bounds;
  const w = x1 - x0,
    h = y1 - y0;
  const cell = Math.max(LAWN_CELL_M, Math.sqrt(w * h) / LAWN_MAX_TEXELS, Math.max(w, h) / (2 * LAWN_MAX_TEXELS));
  return {
    cell,
    width: Math.max(3, Math.ceil((x1 - x0) / cell) + 2),
    height: Math.max(3, Math.ceil((y1 - y0) / cell) + 2),
    x0: x0 - cell,
    y0: y0 - cell,
  };
}

// The interior texels within `reach` metres of a box, and their centres.
function span(g, minX, minY, maxX, maxY, reach) {
  const i0 = Math.max(1, Math.floor((minX - reach - g.x0) / g.cell - 0.5)),
    i1 = Math.min(g.width - 2, Math.ceil((maxX + reach - g.x0) / g.cell - 0.5)),
    j0 = Math.max(1, Math.floor((minY - reach - g.y0) / g.cell - 0.5)),
    j1 = Math.min(g.height - 2, Math.ceil((maxY + reach - g.y0) / g.cell - 0.5));
  return { i0, i1, j0, j1 };
}

// A capsule's signed distance (radius `half` round segment a-b) into channel `f`, keeping the nearest.
function capsule(g, f, ax, ay, bx, by, half) {
  if (![ax, ay, bx, by, half].every(Number.isFinite)) return;
  const { i0, i1, j0, j1 } = span(
    g,
    Math.min(ax, bx),
    Math.min(ay, by),
    Math.max(ax, bx),
    Math.max(ay, by),
    half + FIELD_FAR,
  );
  const dx = bx - ax,
    dy = by - ay,
    l2 = dx * dx + dy * dy || 1e-9;
  for (let j = j0; j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell - ay;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const x = g.x0 + (i + 0.5) * g.cell - ax;
      const t = Math.max(0, Math.min(1, (x * dx + y * dy) / l2));
      const ex = x - t * dx,
        ey = y - t * dy;
      const d = Math.sqrt(ex * ex + ey * ey) - half;
      if (d < f[k]) f[k] = d;
    }
  }
}

// A band from `lo` to `hi` metres right of a ribbon path, as capsules between its offset rows.
function band(g, f, path, lo, hi) {
  const rows = path.rows;
  if (!(hi > lo) || rows.length < 2) return;
  const c = (lo + hi) / 2,
    half = (hi - lo) / 2;
  for (let n = 1; n < rows.length; n++) {
    const a = rows[n - 1],
      b = rows[n];
    capsule(g, f, a.x + a.nx * c, a.y + a.ny * c, b.x + b.nx * c, b.y + b.ny * c, half);
  }
}

// A closed polygon's signed distance (negative inside) into channel `f`. Returns the work it took: texels
// times sides.
function polygon(g, f, pts) {
  if (!Array.isArray(pts) || pts.length < 3) return 0;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of pts) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const { i0, i1, j0, j1 } = span(g, minX, minY, maxX, maxY, FIELD_FAR);
  const n = pts.length;
  for (let j = j0; j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const x = g.x0 + (i + 0.5) * g.cell;
      let best = Infinity,
        inside = false;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        const [ax, ay] = pts[a],
          [bx, by] = pts[b];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
        const dx = bx - ax,
          dy = by - ay,
          t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-9)));
        const ex = x - ax - t * dx,
          ey = y - ay - t * dy;
        best = Math.min(best, ex * ex + ey * ey);
      }
      const d = inside ? -Math.sqrt(best) : Math.sqrt(best);
      if (d < f[k]) f[k] = d;
    }
  }
  return Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1) * n;
}

// An oriented box (centre, unit axis u, half length hl along u, half width hw) into channel `f`.
function box(g, f, { cx, cy, ux, uy, hl, hw }) {
  if (![cx, cy, ux, uy, hl, hw].every(Number.isFinite)) return;
  const ex = Math.abs(ux) * hl + Math.abs(uy) * hw,
    ey = Math.abs(uy) * hl + Math.abs(ux) * hw;
  const { i0, i1, j0, j1 } = span(g, cx - ex, cy - ey, cx + ex, cy + ey, FIELD_FAR);
  for (let j = j0; j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell - cy;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const x = g.x0 + (i + 0.5) * g.cell - cx;
      const qx = Math.abs(x * ux + y * uy) - hl,
        qy = Math.abs(-x * uy + y * ux) - hw;
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
      if (d < f[k]) f[k] = d;
    }
  }
}

// A disc's or a ring's signed distance: the carriageway of a roundabout, between its island and its outer edge.
function ring(g, f, x, y, inner, outer) {
  if (![x, y, inner, outer].every(Number.isFinite) || !(outer > 0)) return;
  const { i0, i1, j0, j1 } = span(g, x - outer, y - outer, x + outer, y + outer, FIELD_FAR);
  for (let j = j0; j <= j1; j++) {
    const dy = g.y0 + (j + 0.5) * g.cell - y;
    let k = j * g.width + i0;
    for (let i = i0; i <= i1; i++, k++) {
      const r = Math.hypot(g.x0 + (i + 0.5) * g.cell - x, dy);
      const d = inner > 0 ? Math.max(r - outer, inner - r) : r - outer;
      if (d < f[k]) f[k] = d;
    }
  }
}

// What the field covers: the map's extent and a fade's width around it, and out to LAWN_MARGIN_M past it
// wherever a street (with its walks) or a lot reaches, with a fade's width beyond those.
export function lawnBounds(extent, streets, shapes) {
  const [ex0, ey0, ex1, ey1] = extent;
  const b = [ex0 - LAWN_FADE_M, ey0 - LAWN_FADE_M, ex1 + LAWN_FADE_M, ey1 + LAWN_FADE_M];
  const grow = (x, y, r) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    b[0] = Math.min(b[0], Math.max(x - r, ex0 - LAWN_MARGIN_M));
    b[1] = Math.min(b[1], Math.max(y - r, ey0 - LAWN_MARGIN_M));
    b[2] = Math.max(b[2], Math.min(x + r, ex1 + LAWN_MARGIN_M));
    b[3] = Math.max(b[3], Math.min(y + r, ey1 + LAWN_MARGIN_M));
  };
  for (const { edge: e } of streets) {
    if (!Array.isArray(e?.pts) || !Array.isArray(e.asphalt)) continue;
    const [blvd, side] = streetOf(e);
    const reach = Math.max(-e.asphalt[0], e.asphalt[1]) + GUTTER + CURB + blvd + side + FIELD_FAR + LAWN_FADE_M;
    for (const [x, y] of e.pts) grow(x, y, reach);
  }
  for (const s of shapes) grow(s.cx, s.cy, LOT_REACH_M + LAWN_FADE_M);
  return b;
}

// 32-bit hash of an integer to [0, 1).
function lotHash(i) {
  let h = Math.imul(i + 0x9e37, 0x85ebca6b) ^ 0x27d4eb2f;
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

// Each building's ground out to LOT_REACH_M: the texel goes to the nearest building's centre, so a lot
// runs out to halfway between neighbours (the bilinear filter softens the line between them to a texel).
// It yields every 64 buildings.
function* lots(g, nearest, lot, shapes) {
  let n = 0;
  for (const s of shapes) {
    if (++n % 64 === 0) yield;
    if (!Number.isFinite(s.cx) || !Number.isFinite(s.cy)) continue;
    const value = 0.03 + 0.94 * lotHash(s.i);
    const { i0, i1, j0, j1 } = span(g, s.cx, s.cy, s.cx, s.cy, LOT_REACH_M);
    for (let j = j0; j <= j1; j++) {
      const dy = g.y0 + (j + 0.5) * g.cell - s.cy;
      let k = j * g.width + i0;
      for (let i = i0; i <= i1; i++, k++) {
        const dx = g.x0 + (i + 0.5) * g.cell - s.cx,
          d2 = dx * dx + dy * dy;
        if (d2 < nearest[k]) {
          nearest[k] = d2;
          lot[k] = value;
        }
      }
    }
  }
}

// The field, a street or a few buildings at a time (a generator for slices.js; atOnce gives the result).
// `roads` may pass the streets and openings roads.js already worked out, and the yards' lot `entrances`
// (by edge id and side, as roadSteps takes them).
export function* lawnFieldSteps(map, roads = {}) {
  const streets = roads.streets ?? analyzeStreets(map).streets;
  const openings = roads.openings ?? streetOpenings(map, streets);
  const shapes = buildingShapes(map);
  const g = lawnGrid(lawnBounds(map.extent ?? [-500, -500, 500, 500], streets, shapes));
  yield;
  const texels = g.width * g.height;
  const curb = new Float32Array(texels).fill(FIELD_FAR),
    walk = new Float32Array(texels).fill(FIELD_FAR),
    wall = new Float32Array(texels).fill(FIELD_FAR),
    lot = new Float32Array(texels).fill(0.5),
    nearest = new Float32Array(texels).fill(LOT_REACH_M * LOT_REACH_M);
  for (const { edge: e } of streets) {
    if (!Array.isArray(e?.pts) || !Array.isArray(e.asphalt)) continue;
    const path = new RibbonPath(e.pts);
    const lo = e.asphalt[0] - GUTTER,
      hi = e.asphalt[1] + GUTTER;
    band(g, curb, path, lo - CURB, hi + CURB);
    const [blvd, side] = streetOf(e);
    for (const sign of [1, -1]) {
      const w0 = (sign > 0 ? hi : lo) + sign * (CURB + blvd),
        w1 = w0 + sign * side;
      band(g, walk, path, Math.min(w0, w1), Math.max(w0, w1));
      // the flush landings across the boulevard at crossings, driveways and the entrances to lots (roads.js
      // curbLanding)
      if (!(blvd > 0)) continue;
      const lat = (sign > 0 ? hi : lo) + sign * (CURB + blvd / 2);
      const entering = roads.entrances?.get(e.id)?.[sign] ?? [];
      for (const { s, half } of [...(openings.get(e.id)?.[sign] ?? []), ...entering]) {
        const p = pointAt(e.pts, e.cum, s),
          h = headingAt(e.pts, e.cum, s);
        if (!p || !Number.isFinite(h)) continue;
        const ux = Math.cos(h),
          uy = Math.sin(h);
        box(g, walk, { cx: p[0] + uy * lat, cy: p[1] - ux * lat, ux, uy, hl: half, hw: blvd / 2 });
      }
    }
    yield;
  }
  // (the junctions and buildings yield by the work done: a junction's fill or a block of flats can be large)
  let work = 0;
  for (const { poly } of junctionFills(map)) {
    work += polygon(g, curb, poly);
    if (work > STEP_WORK) {
      work = 0;
      yield;
    }
  }
  for (const rb of (map.roundabouts || new Map()).values())
    ring(g, curb, rb.x, rb.y, rb.island_r > 0.3 ? rb.island_r - 0.3 : 0, rb.outer_r + GUTTER + CURB);
  yield;
  let n = 0;
  for (const site of apronSites(map)) {
    box(g, walk, site);
    if (++n % 64 === 0) yield;
  }
  yield;
  work = 0;
  for (const s of shapes) {
    work += polygon(g, wall, s.pts);
    for (const b of s.boxes) if (SHOWN.has(b.part)) work += polygon(g, wall, boxPolygon(b));
    if (work > STEP_WORK) {
      work = 0;
      yield;
    }
  }
  yield;
  yield* lots(g, nearest, lot, shapes);
  yield;
  const data = new Uint8Array(texels * 4);
  const byte = (d) => Math.round((Math.max(FIELD_NEAR, Math.min(FIELD_FAR, d)) - FIELD_NEAR) * (255 / FIELD_SPAN));
  for (let j = 0, k = 0, o = 0; j < g.height; j++) {
    for (let i = 0; i < g.width; i++, k++, o += 4) {
      data[o] = byte(curb[k]);
      data[o + 1] = byte(walk[k]);
      data[o + 2] = byte(wall[k]);
      data[o + 3] = Math.round(lot[k] * 255);
    }
    if (j % 64 === 63) yield;
  }
  return { ...g, data };
}

// ---- the shader ----

// Shared by every lawn material: the field and where it lies (x0, y0, 1 / width, 1 / height in map
// metres), the blades, the noise and the rain.
export const LAWN = {
  lawnField: { value: neutralField() },
  lawnFrame: { value: new THREE.Vector4(0, 0, 1, 1) },
  lawnBlades: { value: null },
  lawnMacro: { value: null },
  lawnWet: lighting.wet,
};

function neutralField() {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 128]), 1, 1);
  t.needsUpdate = true;
  return t;
}

// Show a baked field (lawnFieldSteps) on every lawn.
export function setLawnField(field) {
  const old = LAWN.lawnField.value;
  const t = dataTexture(field.data, field.width, field.height, { repeat: false });
  t.anisotropy = 1;
  t.name = "Lawn field";
  LAWN.lawnField.value = t;
  LAWN.lawnFrame.value.set(field.x0, field.y0, 1 / (field.width * field.cell), 1 / (field.height * field.cell));
  old?.dispose();
  return t;
}

// High and Ultra take the second blade sample, the largest noise and the blade normals; Low does not.
let detail = true;
const lawns = new Set();
export function setLawnDetail(quality) {
  const next = quality !== "low";
  if (next === detail) return;
  detail = next;
  for (const m of lawns) markDetail(m);
}
function markDetail(material) {
  if (detail) material.defines.LAWN_DETAIL = "";
  else delete material.defines.LAWN_DETAIL;
  material.needsUpdate = true;
}

// Linear colours of the kinds of grass a lawn mixes.
const GRASS = {
  lush: [0.086, 0.155, 0.04],
  fresh: [0.138, 0.198, 0.056],
  blue: [0.056, 0.132, 0.063],
  tired: [0.172, 0.178, 0.077],
  straw: [0.31, 0.264, 0.124],
  soil: [0.1, 0.076, 0.05],
};
const vec3 = (c) => `vec3( ${c.map((v) => v.toFixed(4)).join(", ")} )`;
// The two blade samples' turns (column-major, as GLSL reads them): uv = TURN * map xy.
const TURN = "mat2( 0.94, 0.34, -0.34, 0.94 )",
  TURN2 = "mat2( 0.5, -0.87, 0.87, 0.5 )";

const LAWN_PARS = `
uniform sampler2D lawnField, lawnBlades, lawnMacro;
uniform vec4 lawnFrame;
uniform float lawnWet;
varying vec2 vNatLawn;
`;

const LAWN_COLOUR = `
  // where the lawn lies: metres to the curb, the walk and the nearest wall, and its lot; over the field's
  // last metres it fades to plain lawn with no lot, so no line shows where it ends
  vec2 lawnUV = ( vNatLawn - lawnFrame.xy ) * lawnFrame.zw;
  vec2 lawnIn = min( lawnUV, 1.0 - lawnUV ) / lawnFrame.zw;
  vec4 lawnF = mix( vec4( 1.0, 1.0, 1.0, 0.5 ), texture2D( lawnField, lawnUV ), smoothstep( 0.0, ${LAWN_FADE_M.toFixed(1)}, min( lawnIn.x, lawnIn.y ) ) );
  float lawnCurb = lawnF.r * ${FIELD_SPAN.toFixed(1)} + ${FIELD_NEAR.toFixed(1)};
  float lawnWalk = lawnF.g * ${FIELD_SPAN.toFixed(1)} + ${FIELD_NEAR.toFixed(1)};
  float lawnWall = lawnF.b * ${FIELD_SPAN.toFixed(1)} + ${FIELD_NEAR.toFixed(1)};
  // each lot is kept its own way: how well (care), with which seed (hue) and how short (mow), all smooth
  // in the lot's one value so the filtered line between two lots passes through lawns in between
  float lawnCare = lawnF.a;
  float lawnHue = 0.5 + 0.5 * sin( lawnF.a * 6.2832 + 1.3 );
  float lawnMow = 0.5 + 0.5 * cos( lawnF.a * 12.566 );
  // patches: three noises a tile of 83 m holds (big drifts, patches of a few metres, clumps), and on
  // High a fourth, turned and 4.4 times larger, so the drifts themselves never repeat
  vec3 lawnN = texture2D( lawnMacro, vNatLawn * 0.012 ).rgb;
  #ifdef LAWN_DETAIL
    vec3 lawnL = texture2D( lawnMacro, mat2( 0.8, 0.6, -0.6, 0.8 ) * vNatLawn * 0.0027 + 0.43 ).rgb;
  #else
    vec3 lawnL = vec3( 0.5 );
  #endif
  // blades, and on High a second sample turned and scaled, the two blended by the clump noise; the tilt
  // of each is turned back into map axes
  vec4 lawnB = texture2D( lawnBlades, ${TURN} * vNatLawn * ${(1 / LAWN_TILE).toFixed(4)} );
  vec2 lawnTilt = ( lawnB.ba * 2.0 - 1.0 ) * ${TURN};
  #ifdef LAWN_DETAIL
    vec4 lawnB2 = texture2D( lawnBlades, ${TURN2} * vNatLawn * ${(1 / (LAWN_TILE * 1.37)).toFixed(4)} + 0.31 );
    float lawnMixB = smoothstep( 0.38, 0.62, lawnN.b + ( lawnB2.r - lawnB.r ) * 0.6 );
    lawnTilt = mix( lawnTilt, ( lawnB2.ba * 2.0 - 1.0 ) * ${TURN2}, lawnMixB );
    lawnB = mix( lawnB, lawnB2, lawnMixB );
  #endif
  // the seed: deep or fresh by lot and in broad drifts
  float lawnFresh = clamp( 0.5 + ( lawnHue - 0.5 ) * 1.1 + ( lawnN.r - 0.5 ) * 0.9 + ( lawnL.g - 0.5 ) * 0.6, 0.0, 1.0 );
  vec3 lawnC = mix( ${vec3(GRASS.lush)}, ${vec3(GRASS.fresh)}, lawnFresh );
  // shade and water along walls and hedges, and the runoff along the curb, keep the grass deep green
  float lawnShade = min( ( 1.0 - smoothstep( 0.1, 1.8, lawnWall ) ) * 0.8 + ( 1.0 - smoothstep( 0.0, 0.75, lawnCurb ) ) * 0.45, 1.0 );
  // about a third of the lots are kept less, paler and yellower all over, and every lawn tires in drifts
  float lawnNeglect = smoothstep( 0.35, 0.95, 1.0 - lawnCare );
  float lawnTired = clamp( lawnNeglect * 0.6 + smoothstep( 0.56, 0.76, lawnL.r * 0.6 + lawnN.r * 0.4 ) * 0.35, 0.0, 1.0 ) * ( 1.0 - 0.6 * lawnShade );
  lawnC = mix( lawnC, ${vec3(GRASS.tired)}, lawnTired );
  // clover and finer grass in patches a couple of metres across, deeper and bluer
  float lawnBlue = smoothstep( 0.56, 0.68, lawnN.b + ( lawnN.g - 0.5 ) * 0.3 );
  lawnC = mix( lawnC, ${vec3(GRASS.blue)}, lawnBlue * 0.8 );
  // light and dark blotches of a few metres, where it was mown, watered or fed unevenly
  lawnC *= 0.7 + 0.4 * lawnN.g + 0.2 * lawnN.b;
  // dry patches, more of them where a lot is kept least: a patch browns blade by blade, from the lowest of
  // the blades' values up
  float lawnDry = smoothstep( 0.58, 0.78, lawnN.r * 0.5 + lawnN.b * 0.3 + lawnL.b * 0.2 + ( 0.5 - lawnCare ) * 0.25 ) * ( 1.0 - 0.8 * lawnShade );
  lawnC = mix( lawnC, ${vec3(GRASS.straw)}, clamp( ( lawnDry - lawnB.g ) * 2.5 + 0.4 * lawnDry, 0.0, 1.0 ) * 0.8 );
  lawnC = mix( lawnC, lawnC * vec3( 0.78, 0.96, 0.74 ), lawnShade );
  // thin and worn in stretches where people step off the walk, with soil between the blades, and thin
  // under the eaves
  float lawnWorn = ( 1.0 - smoothstep( -0.05, 0.18 + 0.3 * lawnN.b, lawnWalk ) ) * smoothstep( 0.42, 0.68, lawnN.g * 0.6 + lawnN.b * 0.4 + ( 0.5 - lawnCare ) * 0.3 );
  lawnWorn = max( lawnWorn, ( 1.0 - smoothstep( 0.0, 0.5, lawnWall ) ) * 0.5 );
  float lawnSoil = clamp( lawnWorn * 1.6 - lawnB.r * 0.9, 0.0, 1.0 );
  lawnC = mix( lawnC, mix( lawnC, ${vec3(GRASS.tired)}, 0.5 ), lawnWorn * 0.6 );
  lawnC = mix( lawnC, ${vec3(GRASS.soil)} * ( 1.0 - 0.4 * lawnWet ), lawnSoil );
  // the blades' own light and dark, a little brighter where a lot is mown short
  lawnC *= mix( 1.0, lawnB.r * 2.0, 0.85 ) * ( 0.95 + 0.1 * lawnMow );
  diffuseColor.rgb *= lawnC;
`;

const LAWN_ROUGHNESS = `
  // wet soil and flattened blades shine a little in the rain
  roughnessFactor = mix( roughnessFactor, roughnessFactor * 0.72, lawnWet * ( 0.4 + 0.6 * lawnSoil ) );
`;

const LAWN_NORMAL = `
  #ifdef LAWN_DETAIL
  {
    // the blades tilt the light near the car, and flatten with distance so the far lawn stays calm
    float bladeNear = 1.0 - smoothstep( 8.0, 40.0, length( vViewPosition ) );
    vec2 tilt = lawnTilt * 0.55 * bladeNear * ( 1.0 - snowCover );
    normal = normalize( normal + mat3( viewMatrix ) * vec3( tilt.x, 0.0, - tilt.y ) );
  }
  #endif
`;

// Draw a material as natural lawn: it takes the world-space grass above and snow on `surface` (weather.js).
// Its colour multiplies the lawn's, and its vertex colours, roughness and the weather's wet and snowy
// changes apply as before. The material must have no map of its own.
export function naturalLawn(material, surface = "grass") {
  snowable(material, surface);
  LAWN.lawnBlades.value ??= lawnBladeTexture();
  LAWN.lawnMacro.value ??= macroTexture();
  // (the estimated GPU memory counts the textures a material lists, render/gpu-memory.js)
  material.uniforms = LAWN;
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    Object.assign(shader.uniforms, LAWN);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vNatLawn;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 lawnWorld = vec4( transformed, 1.0 );
        #ifdef USE_BATCHING
          lawnWorld = batchingMatrix * lawnWorld;
        #endif
        #ifdef USE_INSTANCING
          lawnWorld = instanceMatrix * lawnWorld;
        #endif
        lawnWorld = modelMatrix * lawnWorld;
        vNatLawn = vec2( lawnWorld.x, - lawnWorld.z );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${LAWN_PARS}`)
      .replace("#include <map_fragment>", `#include <map_fragment>\n${LAWN_COLOUR}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${LAWN_ROUGHNESS}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${LAWN_NORMAL}`);
  };
  material.customProgramCacheKey = () => `natural-lawn-v1-${prevKey}`;
  lawns.add(material);
  markDetail(material);
  return material;
}
