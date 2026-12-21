// Natural lawns (render/lawn.js): the field baked from the street plan matches the geometry the streets and
// houses are drawn from, follows the streets out past the map's extent, takes the lots' entrances as walk,
// holds a lot per house, is the same on every bake and draws no random numbers; the lawn shader fades it out
// before its edge, shades the grass before the snow settles on it, and Low reads three textures where High
// reads five. Asserts compare numbers only (AGENTS.md: never pass map or scene objects to assert).
import assert from "node:assert/strict";
import { KITSILANO, SASKATOON, THREE, loadMap, patched } from "./k2_render_world_env.mjs";

const { atOnce } = await import("../static/js/slices.js");
const L = await import("../static/js/render/lawn.js");
const { buildRoads } = await import("../static/js/render/roads.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { GUTTER, CURB, streetOf } = await import("../static/js/map/streets.js");
const { pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const { analyzeStreets } = await import("../static/js/map/scenery.js");
const { buildingShapes } = await import("../static/js/map/building-scenery.js");
const { streetOpenings } = await import("../static/js/render/street-space.js");
const { lawnBladeData, LAWN_TILE } = await import("../static/js/render/textures.js");

// The field as the GPU filters it: bilinear between texel centres, each channel decoded.
function sampler(field) {
  const { width, height, cell, x0, y0, data } = field;
  return (x, y) => {
    const u = Math.max(0, Math.min(width - 1, (x - x0) / cell - 0.5)),
      v = Math.max(0, Math.min(height - 1, (y - y0) / cell - 0.5));
    const i = Math.min(width - 2, Math.floor(u)),
      j = Math.min(height - 2, Math.floor(v));
    const fu = u - i,
      fv = v - j;
    const at = (a, b, c) => data[((j + b) * width + i + a) * 4 + c] / 255;
    const read = (c) =>
      (at(0, 0, c) * (1 - fu) + at(1, 0, c) * fu) * (1 - fv) + (at(0, 1, c) * (1 - fu) + at(1, 1, c) * fu) * fv;
    const d = (c) => read(c) * (L.FIELD_FAR - L.FIELD_NEAR) + L.FIELD_NEAR;
    return { curb: d(0), walk: d(1), wall: d(2), lot: read(3) };
  };
}

const kits = loadMap(KITSILANO);
// (the bake must not reach for a random stream: only hashes of the map)
const random = Math.random;
Math.random = () => {
  throw new Error("the lawn field drew a random number");
};
const started = performance.now();
const field = atOnce(L.lawnFieldSteps(kits));
const bakeMs = performance.now() - started;
// (again step by step, as the page bakes it in slices: many short steps, so it can draw in between)
const steps = L.lawnFieldSteps(kits);
let again = null,
  stepCount = 0,
  longest = 0;
for (;;) {
  const t0 = performance.now();
  const step = steps.next();
  longest = Math.max(longest, performance.now() - t0);
  if (step.done) {
    again = step.value;
    break;
  }
  stepCount++;
}
Math.random = random;
const [ex0, ey0, ex1, ey1] = kits.extent;
const fx1 = field.x0 + field.width * field.cell,
  fy1 = field.y0 + field.height * field.cell;
console.log(
  `Kitsilano lawn field: ${field.width} x ${field.height} texels of ${field.cell.toFixed(2)} m, ${Math.round(ex0 - field.x0)} / ${Math.round(ey0 - field.y0)} / ${Math.round(fx1 - ex1)} / ${Math.round(fy1 - ey1)} m past the extent, in ${bakeMs.toFixed(0)} ms, ${stepCount} steps, the longest ${longest.toFixed(1)} ms`,
);
assert.ok(stepCount > 100, `the bake yields ${stepCount} times`);
assert.ok(longest < 150, `the longest step takes ${longest.toFixed(1)} ms`);
assert.equal(Buffer.compare(Buffer.from(field.data), Buffer.from(again.data)), 0, "every bake gives the same field");
assert.ok(field.width * field.height <= (L.LAWN_MAX_TEXELS + 3) ** 2, "the field stays small");
assert.ok(field.cell >= L.LAWN_CELL_M, "at least LAWN_CELL_M a texel");
// (it covers the map and a fade's width around it, so the shader's fade never reaches the map; it follows the
// streets out past the extent, which they do on every side here, but no further than LAWN_MARGIN_M)
const past = [ex0 - field.x0, ey0 - field.y0, fx1 - ex1, fy1 - ey1].map((d) => d - field.cell);
assert.ok(
  past.every((d) => d >= L.LAWN_FADE_M - 1e-6),
  "the field covers the map and a fade's width around it",
);
assert.ok(
  past.every((d) => d > 100 && d <= L.LAWN_MARGIN_M + field.cell),
  `the field follows the streets out: ${past}`,
);
assert.ok(bakeMs < 1500, `the bake takes ${bakeMs.toFixed(0)} ms`);

// The border is neutral, so the ground past the map edge (clamped to it) is plain lawn with no lot.
let border = 0,
  neutral = 0;
for (let j = 0; j < field.height; j++)
  for (let i = 0; i < field.width; i++) {
    if (i && j && i < field.width - 1 && j < field.height - 1) continue;
    border++;
    const o = (j * field.width + i) * 4;
    if (field.data[o] === 255 && field.data[o + 1] === 255 && field.data[o + 2] === 255 && field.data[o + 3] === 128)
      neutral++;
  }
assert.equal(neutral, border, "every border texel is neutral");

// Across a boulevard the curb and the walk are each one straight edge's distance, which the filter rebuilds
// to within a few centimetres; over the asphalt the curb is negative. A sidewalk 1.5 m wide is narrower than
// a texel, so beside it the filtered walk distance can read long by up to about a third of a metre: the
// shader's worn edge is soft and broken into stretches over more than that (lawn.js).
const sample = sampler(field);
const { streets } = analyzeStreets(kits);
let checked = 0,
  close = 0,
  worst = 0;
let overAsphalt = 0,
  middles = 0,
  checkedBeyond = 0;
const edgeErrors = [];
for (const { edge: e } of streets) {
  const [blvd, side] = streetOf(e);
  const L0 = e.cum.at(-1);
  if (!(blvd >= 1.2) || L0 < 60) continue;
  const lo = e.asphalt[0] - GUTTER,
    hi = e.asphalt[1] + GUTTER;
  for (let s = 25; s < L0 - 25; s += 7) {
    const [x, y] = pointAt(e.pts, e.cum, s),
      h = headingAt(e.pts, e.cum, s);
    const nx = Math.sin(h),
      ny = -Math.cos(h);
    // (straight here: the heading 3 m either side within 2 degrees, and inside the field, clear of its edge,
    // which streets beyond the margin run on past)
    if (Math.abs(headingAt(e.pts, e.cum, s - 3) - headingAt(e.pts, e.cum, s + 3)) > 0.035) continue;
    if (x < field.x0 + 25 || x > fx1 - 25 || y < field.y0 + 25 || y > fy1 - 25) continue;
    const beyond = x < ex0 || x > ex1 || y < ey0 || y > ey1;
    const middle = (e.asphalt[0] + e.asphalt[1]) / 2;
    middles++;
    overAsphalt += sample(x + nx * middle, y + ny * middle).curb < 0 ? 1 : 0;
    for (const sign of [1, -1]) {
      const edge = sign > 0 ? hi : lo;
      const centre = edge + sign * (CURB + blvd / 2);
      const p = sample(x + nx * centre, y + ny * centre);
      // (only where nothing nearer, a driveway, landing, junction or building, sets the distances)
      if (p.wall < blvd || Math.abs(p.walk - blvd / 2) > 0.6 || Math.abs(p.curb - blvd / 2) > 0.6) continue;
      checked++;
      if (beyond) checkedBeyond++;
      const error = Math.max(Math.abs(p.curb - blvd / 2), Math.abs(p.walk - blvd / 2));
      worst = Math.max(worst, error);
      if (error < 0.1) close++;
      // 0.2 m out from the walk's edge on the boulevard and on the yard side
      for (const lat of [edge + sign * (CURB + blvd - 0.2), edge + sign * (CURB + blvd + side + 0.2)]) {
        const q = sample(x + nx * lat, y + ny * lat);
        if (q.wall > 2 && q.walk < 1.5) edgeErrors.push(q.walk - 0.2);
      }
    }
  }
}
edgeErrors.sort((a, b) => a - b);
const quantile = (q) => edgeErrors[Math.floor(q * (edgeErrors.length - 1))];
console.log(
  `boulevard centres: ${close} of ${checked} within 10 cm (worst ${worst.toFixed(2)} m), ${checkedBeyond} past the extent`,
);
console.log(
  `0.2 m from a walk: error ${quantile(0.1).toFixed(2)} / ${quantile(0.5).toFixed(2)} / ${quantile(0.9).toFixed(2)} m (10th, 50th, 90th percentile of ${edgeErrors.length})`,
);
assert.ok(checked > 300, `boulevard centres checked: ${checked}`);
assert.ok(checkedBeyond > 30, `boulevards past the extent have their walks and curbs: ${checkedBeyond}`);
assert.ok(close / checked > 0.97, `boulevard distances rebuilt: ${close} of ${checked}`);
assert.ok(
  overAsphalt / middles > 0.95,
  `the street's middle lies inside the curb channel: ${overAsphalt} of ${middles}`,
);
assert.ok(edgeErrors.length > 500 && quantile(0.05) > -0.1 && quantile(0.95) < 0.45, "beside a walk, near enough");

// Houses: inside their walls the wall distance is negative; each has a lot of its own, which differs from
// its neighbour's, and ground far from every building has none.
const shapes = buildingShapes(kits).filter((s) => s.kind === "house");
let inside = 0;
const lotBytes = new Set();
for (const s of shapes) {
  const p = sample(s.cx, s.cy);
  if (p.wall < 0) inside++;
  lotBytes.add(Math.round(p.lot * 255));
}
assert.ok(inside / shapes.length > 0.9, `house centres inside their walls: ${inside} of ${shapes.length}`);
assert.ok(lotBytes.size > 150, `lots differ from house to house: ${lotBytes.size} values`);
let differ = 0,
  pairs = 0;
for (let k = 1; k < shapes.length; k++) {
  const a = shapes[k - 1],
    b = shapes[k];
  if (Math.hypot(a.cx - b.cx, a.cy - b.cy) > 25) continue;
  pairs++;
  if (Math.abs(sample(a.cx, a.cy).lot - sample(b.cx, b.cy).lot) > 0.05) differ++;
}
assert.ok(pairs > 100 && differ / pairs > 0.85, `neighbouring lawns differ: ${differ} of ${pairs}`);

// Lot entrances (yard-plan.js) cross the boulevard as a driveway does: the field takes them as walk, so the
// worn edge runs round them. Here, one across the middle of each long block with a wide boulevard.
const openings = streetOpenings(kits, streets);
const entrances = new Map(),
  probes = [];
for (const { edge: e } of streets) {
  const [blvd] = streetOf(e);
  const L0 = e.cum.at(-1),
    s = L0 / 2;
  if (!(blvd >= 1.2) || L0 < 80 || probes.length >= 60) continue;
  if ((openings.get(e.id)?.[1] ?? []).some((cut) => Math.abs(cut.s - s) < cut.half + 10)) continue;
  const [x, y] = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  if (x < ex0 + 20 || x > ex1 - 20 || y < ey0 + 20 || y > ey1 - 20) continue;
  const lat = e.asphalt[1] + GUTTER + CURB + blvd / 2;
  const [px, py] = [x + Math.sin(h) * lat, y - Math.cos(h) * lat];
  if (sample(px, py).walk < blvd / 2 - 0.3) continue; // (grass there without it)
  entrances.set(e.id, { 1: [{ s, half: 3.2 }], [-1]: [] });
  probes.push([px, py]);
}
// (a boulevard is narrower than a texel, so the filter leaves the apron's middle within a few centimetres of
// the walk's edge rather than inside it: well within the worn edge, lawn.js, and nearly a metre nearer)
const entered = atOnce(L.lawnFieldSteps(kits, { streets, openings, entrances }));
const enteredAt = sampler(entered);
const paved = probes.filter(([x, y]) => {
  const walk = enteredAt(x, y).walk;
  return walk < 0.25 && walk < sample(x, y).walk - 0.6;
}).length;
console.log(`lot entrances: ${paved} of ${probes.length} read as walk`);
assert.ok(probes.length >= 30 && paved === probes.length, `lot entrances in the walk channel: ${paved}`);
let changed = 0,
  elsewhere = 0;
for (let k = 0; k < field.data.length; k++)
  if (field.data[k] !== entered.data[k]) {
    changed++;
    if (k % 4 !== 1) elsewhere++;
  }
assert.ok(changed > 0 && elsewhere === 0, "an entrance moves the walk channel only");

// Saskatoon, the largest map, keeps within the texel cap: no more than 2.6 MiB with its mip chain.
const saskatoon = atOnce(L.lawnFieldSteps(loadMap(SASKATOON)));
const mib = (saskatoon.width * saskatoon.height * 4 * 4) / 3 / 2 ** 20;
console.log(
  `Saskatoon lawn field: ${saskatoon.width} x ${saskatoon.height} of ${saskatoon.cell.toFixed(2)} m (${mib.toFixed(2)} MiB with mips)`,
);
assert.ok(mib < 2.6, `the largest field takes ${mib.toFixed(2)} MiB`);

// The blades average exactly 1 over the tile, so the far lawn keeps the palette's colour.
const blades = lawnBladeData(128);
let sum = 0;
for (let i = 0; i < blades.length; i += 4) sum += blades[i] / 127.5;
const meanBlade = sum / (blades.length / 4);
assert.ok(Math.abs(meanBlade - 1) < 0.01, `mean blade brightness ${meanBlade.toFixed(3)}`);
assert.ok(LAWN_TILE > 1 && LAWN_TILE < 4);

// The shader: the lawn shades the grass, then snow settles over it; the blade tilt fades under snow.
const lawn = L.naturalLawn(new THREE.MeshStandardMaterial());
assert.equal(lawn.userData.surface, "grass");
assert.ok(lawn.uniforms === L.LAWN, "the lawn's textures are where the memory estimate looks");
const shader = patched(lawn);
const frag = shader.fragmentShader;
for (const name of ["lawnField", "lawnBlades", "lawnMacro", "lawnFrame", "lawnWet"])
  assert.ok(shader.uniforms[name] === L.LAWN[name], `the shader takes ${name}`);
assert.ok(shader.vertexShader.includes("vNatLawn = vec2( lawnWorld.x, - lawnWorld.z )"));
assert.ok(shader.vertexShader.includes("batchingMatrix * lawnWorld"), "batched lawns find their place too");
const lawnAt = frag.indexOf("diffuseColor.rgb *= lawnC"),
  snowAt = frag.indexOf("diffuseColor.rgb = mix(diffuseColor.rgb, snowColor");
assert.ok(lawnAt > 0 && snowAt > lawnAt, "the lawn is shaded before the snow lies on it");
assert.ok(frag.indexOf("snowCover )") > snowAt, "the blades' tilt reads the snow cover after it is set");
assert.ok(frag.indexOf("nightLampCount > 0") > lawnAt, "the street lamps and headlights still light the grass");
// (the field fades to the bake's neutral texel, plain lawn with no lot, over its last LAWN_FADE_M)
assert.ok(
  frag.includes(
    `mix( vec4( 1.0, 1.0, 1.0, 0.5 ), texture2D( lawnField, lawnUV ), smoothstep( 0.0, ${L.LAWN_FADE_M.toFixed(1)}, min( lawnIn.x, lawnIn.y ) ) )`,
  ),
  "the field fades out before its edge",
);

// Low reads the field, the noise and the blades once each; High adds a second blade and noise sample.
function fetches(source, detail) {
  let count = 0,
    keep = [true];
  for (const line of source.split("\n")) {
    const t = line.trim();
    if (t === "#ifdef LAWN_DETAIL") keep.push(keep.at(-1) && detail);
    else if (t.startsWith("#if")) keep.push(keep.at(-1));
    else if (t === "#else") keep[keep.length - 1] = keep.at(-2) && !keep.at(-1);
    else if (t === "#endif") keep.pop();
    else if (keep.at(-1)) count += (t.match(/texture2D\( lawn/g) ?? []).length;
  }
  return count;
}
assert.equal(fetches(frag, false), 3, "Low: three lawn texture reads");
assert.equal(fetches(frag, true), 5, "High: five lawn texture reads");

// The detail follows the setting, and every lawn made before or after the change takes it.
assert.ok("LAWN_DETAIL" in lawn.defines, "High is the default");
const version = lawn.version;
L.setLawnDetail("low");
assert.ok(!("LAWN_DETAIL" in lawn.defines) && lawn.version > version, "Low drops the detail and recompiles");
const later = L.naturalLawn(new THREE.MeshStandardMaterial());
assert.ok(!("LAWN_DETAIL" in later.defines), "a lawn made on Low starts on Low");
L.setLawnDetail("ultra");
assert.ok("LAWN_DETAIL" in lawn.defines && "LAWN_DETAIL" in later.defines, "Ultra takes it back");
L.setLawnDetail("high");

// The streets bake the field for the lawns as they are built, with the lots' entrances they are given, and
// traffic islands are lawns too.
const roads = buildRoads(kits, { entrances });
const shown = L.LAWN.lawnField.value.image;
assert.ok(shown.width === entered.width, "building the streets shows their field");
assert.equal(Buffer.compare(Buffer.from(shown.data), Buffer.from(entered.data)), 0, "with the lots' entrances");
const islands = roads.group.children.filter((m) => m.renderOrder === LAYER.island);
assert.ok(islands.length > 0 && islands.every((m) => m.material.uniforms === L.LAWN), "islands are lawn");
const frame = L.LAWN.lawnFrame.value;
assert.ok(Math.abs(frame.x - field.x0) < 1e-9 && Math.abs(frame.z * field.width * field.cell - 1) < 1e-9);
console.log("lawn checks passed");
