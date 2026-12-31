// Lawns that look kept by different people: the base ground, traffic islands and park lawns share one
// grass drawn in world space, shaded from a small field baked per map from the street plan. All of it is
// render-only: the field is worked out from map geometry and hashes of parcels and buildings, never from a
// simulation random stream, and nothing here reaches the simulation.
//
// The field covers the map and the streets that run on past its extent, out to LAWN_MARGIN_M beyond it, and
// fades to plain lawn over its last LAWN_FADE_M (in the shader), so no line shows where it ends. It holds
// four bytes a texel, LAWN_CELL_M metres apart (more on the largest maps, so it stays within LAWN_MAX_TEXELS
// squared texels):
//   r: signed distance to the nearest carriageway with its curb (negative over the street)
//   g: signed distance to the nearest sidewalk, curb-ramp landing, driveway apron or lot entrance
//   b: signed distance to the nearest building, porch, step or hedge
//   a: the lot the ground belongs to (a hash of the mapped parcel, otherwise of the nearest building)
// Distances run FIELD_NEAR to FIELD_FAR metres. Each channel holds one kind of edge, so between a curb and
// its sidewalk each is a single straight edge's distance, which bilinear filtering rebuilds exactly even
// though the boulevard is narrower than two texels.
//
// The field is baked in two parts: here the map's curbs, walks, walls and lots become plain shapes in typed
// arrays (lawnPlanSteps), and map/lawn-field.js draws those into the grid. The page hands the second part to
// a worker (lawnFieldLater, render/lawn-worker.js), so the street opens without waiting for it.
//
// The shader (naturalLawn) mixes lush, fresh, blue-green, yellowed and straw-dry grass in patches at
// several scales from world-space noise (macroTexture's three channels), gives each lot its own care and
// mix, deepens the green along curbs, walls and hedges, and thins it to soil at the edges people step
// over. Blades come from lawnBladeTexture, sampled twice at two scales and angles on High and Ultra so no
// repeat shows; Low samples it once and skips the blade normals and the largest noise.

import { extendShader } from "./material-shader.js";
import * as THREE from "three";
import { GUTTER, CURB, streetOf } from "../map/streets.js";
import { analyzeStreets } from "../map/scenery.js";
import { buildingShapes, boxPolygon } from "../map/building-scenery.js";
import { junctionFills } from "../map/junctions.js";
import { pointAt, headingAt } from "../map/mapdata.js";
import { sceneryHash } from "../map/scenery-hash.js";
import { CHANNEL, FIELD_FAR, FIELD_NEAR, LOT_REACH_M, lawnGrid, lawnRasterSteps, lotHash } from "../map/lawn-field.js";
import { atOnce, inSlices, shown } from "../slices.js";
import { RibbonPath } from "./geo.js";
import { parcelAt, parcelIndexSteps } from "./lot-lines.js";
import { apronSites, streetOpenings } from "./street-space.js";
import { lighting } from "./atmosphere.js";
import { LAWN_TILE, dataTexture, lawnBladeTexture, macroTexture } from "./textures.js";
import { snowable } from "./weather.js";

export { FIELD_FAR, FIELD_NEAR, LAWN_CELL_M, LAWN_MAX_TEXELS, lawnGrid } from "../map/lawn-field.js";
export const LAWN_MARGIN_M = 150; // how far past the map's extent the field follows the streets
export const LAWN_FADE_M = 30; // and the last metres inside its edge, where it fades to plain lawn
export const LAWN_REVEAL_MS = 1000; // how long a field that comes once the street is on screen takes to fade in
// How long, once the street is on screen, the page waits for the worker's field before it bakes its own (a worker
// that hangs, or whose reply cannot be read)
export const LAWN_WORKER_WAIT_MS = 5000;
const FIELD_SPAN = FIELD_FAR - FIELD_NEAR;
const SHOWN = new Set(["porch", "porch_step", "hedge"]);
const lotValue = (hash) => 0.03 + 0.94 * hash;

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

// The shapes the field is drawn from (map/lawn-field.js says how a plan holds them), a few streets at a time
// (a generator for slices.js; atOnce gives the result). `roads` may pass the streets and openings roads.js
// already worked out, and the yards' lot `entrances` (by edge id and side, with the lots' `paving`, as roadSteps
// takes them).
export function* lawnPlanSteps(map, roads = {}) {
  const streets = roads.streets ?? analyzeStreets(map).streets;
  const openings = roads.openings ?? streetOpenings(map, streets);
  const shapes = buildingShapes(map);
  const grid = lawnGrid(lawnBounds(map.extent ?? [-500, -500, 500, 500], streets, shapes));
  const capsules = [],
    boxes = [],
    rings = [],
    polys = [],
    polyEnds = [],
    polyChannel = [],
    lots = [],
    parcels = [];
  // a band from `lo` to `hi` metres right of a ribbon path, as capsules between its offset rows
  const band = (channel, path, lo, hi) => {
    const rows = path.rows;
    if (!(hi > lo) || rows.length < 2) return;
    const c = (lo + hi) / 2,
      half = (hi - lo) / 2;
    for (let n = 1; n < rows.length; n++) {
      const a = rows[n - 1],
        b = rows[n];
      capsules.push(channel, a.x + a.nx * c, a.y + a.ny * c, b.x + b.nx * c, b.y + b.ny * c, half);
    }
  };
  const polygon = (channel, pts) => {
    if (!Array.isArray(pts) || pts.length < 3) return;
    for (const [x, y] of pts) polys.push(x, y);
    polyEnds.push(polys.length / 2);
    polyChannel.push(channel);
  };
  yield;
  let n = 0;
  for (const { edge: e } of streets) {
    if (!Array.isArray(e?.pts) || !Array.isArray(e.asphalt)) continue;
    const path = new RibbonPath(e.pts);
    const lo = e.asphalt[0] - GUTTER,
      hi = e.asphalt[1] + GUTTER;
    band(CHANNEL.curb, path, lo - CURB, hi + CURB);
    const [blvd, side] = streetOf(e);
    for (const sign of [1, -1]) {
      const w0 = (sign > 0 ? hi : lo) + sign * (CURB + blvd),
        w1 = w0 + sign * side;
      band(CHANNEL.walk, path, Math.min(w0, w1), Math.max(w0, w1));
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
        boxes.push(CHANNEL.walk, p[0] + uy * lat, p[1] - ux * lat, ux, uy, half, blvd / 2);
      }
    }
    // (and the paving of the lots along the street, so the lawn wears at its edge too)
    for (const lot of roads.entrances?.get(e.id)?.paving ?? [])
      boxes.push(CHANNEL.walk, lot.cx, lot.cy, lot.ux, lot.uy, lot.hl, lot.hw);
    if (++n % 64 === 0) yield;
  }
  yield;
  for (const { poly } of junctionFills(map)) polygon(CHANNEL.curb, poly);
  for (const rb of (map.roundabouts || new Map()).values())
    rings.push(rb.x, rb.y, rb.island_r > 0.3 ? rb.island_r - 0.3 : 0, rb.outer_r + GUTTER + CURB);
  for (const site of apronSites(map)) boxes.push(CHANNEL.walk, site.cx, site.cy, site.ux, site.uy, site.hl, site.hw);
  yield;
  const index = yield* parcelIndexSteps(map.pack?.parcels, (parcel) => {
    for (const [x, y] of parcel.pts) parcels.push(x, y);
    parcels.push(lotValue(sceneryHash(parcel.id)));
  });
  for (const s of shapes) {
    polygon(CHANNEL.wall, s.pts);
    for (const b of s.boxes) if (SHOWN.has(b.part)) polygon(CHANNEL.wall, boxPolygon(b));
    // Carry the same colour across a strip of lawn between the lot and the sidewalk.
    const parcel = index && parcelAt(index, s.cx, s.cy);
    lots.push(s.cx, s.cy, lotValue(parcel ? sceneryHash(parcel.id) : lotHash(s.i)));
    if (++n % 256 === 0) yield;
  }
  return {
    grid,
    capsules: Float64Array.from(capsules),
    boxes: Float64Array.from(boxes),
    rings: Float64Array.from(rings),
    polys: Float64Array.from(polys),
    polyEnds: Uint32Array.from(polyEnds),
    polyChannel: Uint8Array.from(polyChannel),
    lots: Float64Array.from(lots),
    parcels: Float64Array.from(parcels),
  };
}

// The field, a few streets or a few thousand texels at a time: the plan, then its bake.
export function* lawnFieldSteps(map, roads = {}) {
  return yield* lawnRasterSteps(yield* lawnPlanSteps(map, roads));
}

// A plan's field baked away from the page's thread, for a page that should not wait for it (main.js): the
// lawns keep the plain grass until it comes. A field that comes once the street is on screen (`showing`, called
// once its first frame is drawn) fades in over LAWN_REVEAL_MS; one that comes before is simply there. `finish`
// gives the lawns the whole field now, baked here if it has not come: headless pictures and checks advance the
// clock by hand and must all see the same lawns. With no worker, or one that fails, the page bakes the field
// itself in 4 ms slices: straight away while the street is still being built, so its first frame has the field as
// before, and between frames once it is on screen. So it does too if the worker has sent nothing `waitMs` after
// the street is on screen. The plan is let go once the field is in.
export function lawnFieldLater(lawnPlan, { start = startLawnWorker, waitMs = LAWN_WORKER_WAIT_MS } = {}) {
  let plan = lawnPlan,
    worker = null,
    done = false,
    onScreen = false,
    here = false,
    fading = 0,
    timer = null;
  const fadeIn = () => {
    const id = ++fading;
    let from = null;
    LAWN.lawnShow.value = 0;
    const tick = (now) => {
      if (id !== fading) return;
      from ??= now;
      const k = Math.min(1, Math.max(0, (now - from) / LAWN_REVEAL_MS));
      LAWN.lawnShow.value = k * k * (3 - 2 * k);
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const show = (field, fade = onScreen) => {
    if (done || !field) return;
    done = true;
    plan = null;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    setLawnField(field);
    if (fade) fadeIn();
  };
  const bakeHere = () => {
    if (here || done) return;
    here = true;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    const steps = unless(() => done, lawnRasterSteps(plan));
    (onScreen ? shown() : Promise.resolve())
      .then(() => inSlices(steps, { sliceMs: 4 }))
      .then((field) => show(field))
      .catch((error) => console.error("The lawns could not be shaded.", error));
  };
  try {
    worker = start();
    worker.onmessage = ({ data }) => (data?.field ? show(data.field) : bakeHere());
    worker.onmessageerror = () => bakeHere();
    worker.onerror = (event) => {
      event?.preventDefault?.();
      bakeHere();
    };
    worker.postMessage(plan);
  } catch {
    bakeHere();
  }
  return {
    showing() {
      onScreen = true;
      if (!done && !here) timer = setTimeout(bakeHere, waitMs);
    },
    finish() {
      if (!done) show(atOnce(lawnRasterSteps(plan)), false);
      fading++;
      LAWN.lawnShow.value = 1;
    },
  };
}

// A worker has no import map, so it starts from the address the page's map gives its module: on a page whose
// modules come joined (jev/bundle.py), the joined script's copy, which the browser has kept.
function startLawnWorker() {
  return new Worker(import.meta.resolve("./lawn-worker.js"), { type: "module" });
}

// Steps that stop, giving null, once `stop()` says so.
function* unless(stop, steps) {
  for (;;) {
    if (stop()) return null;
    const step = steps.next();
    if (step.done) return step.value;
    yield;
  }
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
  lawnShow: { value: 1 }, // how much of the field shows: 0 to 1 as a field that comes late fades in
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
uniform float lawnWet, lawnShow;
varying vec2 vNatLawn;
`;

const LAWN_COLOUR = `
  // where the lawn lies: metres to the curb, the walk and the nearest wall, and its lot; over the field's
  // last metres it fades to plain lawn with no lot, so no line shows where it ends (the neutral texel, which
  // the field's border and the placeholder hold: lot 128 / 255)
  vec2 lawnUV = ( vNatLawn - lawnFrame.xy ) * lawnFrame.zw;
  vec2 lawnIn = min( lawnUV, 1.0 - lawnUV ) / lawnFrame.zw;
  vec4 lawnF = mix( vec4( 1.0, 1.0, 1.0, 128.0 / 255.0 ), texture2D( lawnField, lawnUV ), smoothstep( 0.0, ${LAWN_FADE_M.toFixed(1)}, min( lawnIn.x, lawnIn.y ) ) );
  // a field that came late fades in (lawnShow): the distances go straight from far to their own, and each
  // lot's looks below from the plain lawn's to its own, not through the lots in between
  lawnF.rgb = mix( vec3( 1.0 ), lawnF.rgb, lawnShow );
  float lawnCurb = lawnF.r * ${FIELD_SPAN.toFixed(1)} + ${FIELD_NEAR.toFixed(1)};
  float lawnWalk = lawnF.g * ${FIELD_SPAN.toFixed(1)} + ${FIELD_NEAR.toFixed(1)};
  float lawnWall = lawnF.b * ${FIELD_SPAN.toFixed(1)} + ${FIELD_NEAR.toFixed(1)};
  // each lot is kept its own way: how well (care), with which seed (hue) and how short (mow), all smooth
  // in the lot's one value so the filtered line between two lots passes through lawns in between
  const float lawnPlain = 128.0 / 255.0;
  float lawnCare = mix( lawnPlain, lawnF.a, lawnShow );
  float lawnHue = mix( 0.5 + 0.5 * sin( lawnPlain * 6.2832 + 1.3 ), 0.5 + 0.5 * sin( lawnF.a * 6.2832 + 1.3 ), lawnShow );
  float lawnMow = mix( 0.5 + 0.5 * cos( lawnPlain * 12.566 ), 0.5 + 0.5 * cos( lawnF.a * 12.566 ), lawnShow );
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
  extendShader(material, "natural-lawn-v1", (shader) => {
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
  });
  lawns.add(material);
  markDetail(material);
  return material;
}
