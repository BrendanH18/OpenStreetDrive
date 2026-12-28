// Compare the baked field with street geometry beyond the map bounds, where clamping can mask a
// mismatch.
import assert from "node:assert/strict";
import { names } from "./drive_lab_maps.mjs";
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
const { bakeLawnField } = await import("../static/js/map/lawn-field.js");
const { bounds } = await import("../static/js/map/polygon.js");
const { inside: inParcel } = await import("../static/js/map/waters.js");
const { sceneryHash } = await import("../static/js/map/scenery-hash.js");

// Each step of a builder, timed: { value, steps, longest, ms }.
function timed(steps) {
  let count = 0,
    longest = 0;
  const started = performance.now();
  for (;;) {
    const t0 = performance.now();
    const step = steps.next();
    longest = Math.max(longest, performance.now() - t0);
    if (step.done) return { value: step.value, steps: count, longest, ms: performance.now() - started };
    count++;
  }
}
const same = (a, b) =>
  a.width === b.width && a.height === b.height && Buffer.compare(Buffer.from(a.data), Buffer.from(b.data)) === 0;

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
// (again step by step, as a page without a worker bakes it in slices: many short steps, so it can draw in
// between; and the plan alone, the part the page works out before it hands the rest to a worker)
const {
  value: again,
  steps: stepCount,
  longest,
} = timed(L.lawnFieldSteps(kits, { streets: analyzeStreets(kits).streets }));
const planned = timed(L.lawnPlanSteps(kits, { streets: analyzeStreets(kits).streets }));
Math.random = random;
const [ex0, ey0, ex1, ey1] = kits.extent;
const fx1 = field.x0 + field.width * field.cell,
  fy1 = field.y0 + field.height * field.cell;
console.log(
  `Kitsilano lawn field: ${field.width} x ${field.height} texels of ${field.cell.toFixed(2)} m, ${Math.round(ex0 - field.x0)} / ${Math.round(ey0 - field.y0)} / ${Math.round(fx1 - ex1)} / ${Math.round(fy1 - ey1)} m past the extent, in ${bakeMs.toFixed(0)} ms, ${stepCount} steps, the longest ${longest.toFixed(1)} ms`,
);
assert.ok(stepCount > 100, `the bake yields ${stepCount} times`);
assert.ok(longest < 150, `the longest step takes ${longest.toFixed(1)} ms`);
const planMiB =
  Object.values(planned.value).reduce((sum, v) => sum + (ArrayBuffer.isView(v) ? v.byteLength : 0), 0) / 2 ** 20;
console.log(
  `the page's part, the plan: ${planned.ms.toFixed(0)} ms in ${planned.steps} steps, the longest ${planned.longest.toFixed(1)} ms; ${planMiB.toFixed(2)} MiB of typed arrays`,
);
assert.ok(planned.steps > 10 && planned.longest < 50, `the plan's longest step ${planned.longest.toFixed(1)} ms`);
assert.ok(same(field, again), "every bake gives the same field");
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

// Compare the survey with the old nearest-building estimate. Check every texel centre against
// the actual outlines independently of the scanlines, including slivers where two lots overlap.
function checkParcels(city, map, plan = atOnce(L.lawnPlanSteps(map)), mapped = bakeLawnField(plan)) {
  const blank = loadMap(names[city]);
  delete blank.pack.parcels;
  const estimated = atOnce(L.lawnFieldSteps(blank));
  const fringe = bakeLawnField({ ...plan, parcels: undefined });
  const { x0, y0, cell, width, height, data } = mapped;
  const expected = new Uint8Array(width * height);
  const parcels = map.pack.parcels.parcels;
  // A building that belongs to just one parcel should carry its shade to the
  // unsurveyed grass beside it. Check independently of the planner's spatial index.
  let matched = 0;
  for (let i = 0; i < plan.lots.length; i += 3) {
    const x = plan.lots[i],
      y = plan.lots[i + 1];
    const owners = parcels.filter(({ pts }) => inParcel(pts, x, y));
    if (owners.length !== 1) continue;
    assert.equal(plan.lots[i + 2], 0.03 + 0.94 * sceneryHash(owners[0].id));
    matched++;
  }
  assert.ok(matched > 500, `${city} extends its lawn colour to the sidewalk`);
  let split = 0;
  for (const { id, pts } of parcels) {
    const [x1, y1, x2, y2] = bounds(pts);
    const shade = Math.round(Math.fround(0.03 + 0.94 * sceneryHash(id)) * 255);
    const previous = new Set();
    for (let j = Math.max(1, Math.floor((y1 - y0) / cell)); j < height - 1 && y0 + j * cell <= y2; j++) {
      for (let i = Math.max(1, Math.floor((x1 - x0) / cell)); i < width - 1 && x0 + i * cell <= x2; i++) {
        if (!inParcel(pts, x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell)) continue;
        const k = j * width + i;
        previous.add(estimated.data[k * 4 + 3]);
        expected[k] = Math.max(expected[k], shade);
      }
    }
    if (previous.size > 1) split++;
  }
  let changed = 0;
  for (let k = 0; k < expected.length; k++) {
    const o = k * 4;
    for (let c = 0; c < 3; c++) assert.equal(data[o + c], estimated.data[o + c], "a lot never moves an edge");
    assert.equal(data[o + 3], expected[k] || fringe.data[o + 3], "a mapped lot reaches its boundary");
    if (data[o + 3] !== estimated.data[o + 3]) changed++;
  }
  console.log(`${city}: ${parcels.length} lots, ${split} split between shades before, ${changed} changed texels`);
  assert.ok(split > 500 && changed > 100000, `${city} uses its surveyed boundaries`);
  return estimated;
}
const estimatedAt = sampler(checkParcels("kitsilano", kits, planned.value, field));
checkParcels("mount_pleasant", loadMap(names.mount_pleasant));

// A parcel across the edge stops at the neutral border. Winding and input order do not
// matter. Missing, closed, crossed or degenerate outlines leave the field alone.
const small = (parcels, parcels_version = "1") =>
  atOnce(L.lawnFieldSteps({ extent: [-4, -4, 4, 4], pack: { parcels: { parcels_version, parcels } } }));
const a = [-40, -10],
  b = [-17, -10],
  c = [-17, 10],
  d = [-40, 10];
const west = { id: "west", pts: [a, b, c, d] };
const east = { id: "east", pts: west.pts.map(([x, y]) => [x + 21, y]) };
const both = small([west, east]);
assert.ok(same(both, small([east, { ...west, pts: west.pts.toReversed() }])), "stable even across an overlap");
assert.equal(sampler(both)(-35, 1).lot, 128 / 255, "survey leaves the border neutral");
assert.notEqual(sampler(both)(-33, 1).lot, 128 / 255, "the next texel belongs to the lot");
const invalid = [null, [a, b, c], [a, b, c, d, a], [a, b, d, c], [a, b, c, a], [a, b, c, [NaN, 0]]];
assert.ok(same(small(invalid.map((pts) => ({ id: "bad", pts }))), small([])), "skip invalid quads");
assert.ok(same(small([west], "2"), small([])), "ignore unknown parcel formats");

// House centres lie inside their walls. Without a survey each house has its own estimated
// lot. With a survey, several buildings can belong to one property.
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
  if (Math.abs(estimatedAt(a.cx, a.cy).lot - estimatedAt(b.cx, b.cy).lot) > 0.05) differ++;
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
for (const name of ["lawnField", "lawnBlades", "lawnMacro", "lawnFrame", "lawnWet", "lawnShow"])
  assert.ok(shader.uniforms[name] === L.LAWN[name], `the shader takes ${name}`);
assert.ok(shader.vertexShader.includes("vNatLawn = vec2( lawnWorld.x, - lawnWorld.z )"));
assert.ok(shader.vertexShader.includes("batchingMatrix * lawnWorld"), "batched lawns find their place too");
const lawnAt = frag.indexOf("diffuseColor.rgb *= lawnC"),
  snowAt = frag.indexOf("diffuseColor.rgb = mix(diffuseColor.rgb, snowColor");
assert.ok(lawnAt > 0 && snowAt > lawnAt, "the lawn is shaded before the snow lies on it");
assert.ok(frag.indexOf("snowCover )") > snowAt, "the blades' tilt reads the snow cover after it is set");
assert.ok(frag.indexOf("nightLampCount > 0") > lawnAt, "the street lamps and headlights still light the grass");
// (the field fades to the bake's neutral texel, plain lawn with no lot, over its last LAWN_FADE_M: the texel
// its border and the placeholder field hold, so a late field starts where the placeholder left off)
assert.ok(
  frag.includes(
    `mix( vec4( 1.0, 1.0, 1.0, 128.0 / 255.0 ), texture2D( lawnField, lawnUV ), smoothstep( 0.0, ${L.LAWN_FADE_M.toFixed(1)}, min( lawnIn.x, lawnIn.y ) ) )`,
  ),
  "the field fades out before its edge",
);
// (and a late one fades in from the plain lawn: its distances, and each lot's looks rather than its value, so
// no lawn passes through the looks of other lots on the way)
assert.ok(frag.includes("lawnF.rgb = mix( vec3( 1.0 ), lawnF.rgb, lawnShow )"), "the distances fade in");
for (const look of ["lawnCare", "lawnHue", "lawnMow"])
  assert.ok(new RegExp(`float ${look} = mix\\( [^;]*lawnPlain[^;]*lawnShow \\);`).test(frag), `${look} fades in`);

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
assert.ok(same(shown, entered), "building the streets shows their field with the lots' entrances");
const islands = roads.group.children.filter((m) => m.renderOrder === LAYER.island);
assert.ok(islands.length > 0 && islands.every((m) => m.material.uniforms === L.LAWN), "islands are lawn");
assert.deepEqual(L.LAWN.lawnFrame.value.toArray(), [
  entered.x0,
  entered.y0,
  1 / (entered.width * entered.cell),
  1 / (entered.height * entered.cell),
]);

// A page leaves the field to a worker: the roads hand over the plan and show nothing new. The plan holds
// only typed arrays, so it crosses to the worker whole (a structured clone), and the worker's bake
// (lawn-worker.js runs bakeLawnField) is the page's to the byte.
const shownBefore = L.LAWN.lawnField.value;
const deferred = buildRoads(kits, { entrances, lawnLater: true });
const plan = deferred.lawnPlan;
assert.ok(plan && L.LAWN.lawnField.value === shownBefore, "the roads leave the field to the page");
assert.equal(buildRoads(kits).lawnPlan, null, "and keep it otherwise");
assert.ok(
  Object.entries(plan).every(([key, value]) => key === "grid" || ArrayBuffer.isView(value)),
  "a plan is typed arrays",
);
assert.ok(same(bakeLawnField(structuredClone(plan)), entered), "a worker bakes the same field");
// (the worker itself: lawn-worker.js bakes what it is sent and hands the field's buffer over, or says why not)
const listeners = {},
  posted = [],
  workerGlobals = ["addEventListener", "postMessage"].map((key) => [
    key,
    Object.hasOwn(globalThis, key),
    globalThis[key],
  ]);
globalThis.addEventListener = (type, listener) => {
  listeners[type] = listener;
};
globalThis.postMessage = (data, transfer = []) => posted.push({ data, transfer });
await import("../static/js/render/lawn-worker.js");
listeners.message({ data: structuredClone(plan) });
listeners.message({ data: null });
for (const [key, had, value] of workerGlobals) {
  if (had) globalThis[key] = value;
  else delete globalThis[key];
}
assert.ok(posted.length === 2 && same(posted[0].data.field, entered), "lawn-worker.js bakes the same field");
assert.ok(posted[0].transfer[0] === posted[0].data.field.data.buffer, "and hands its buffer over");
assert.ok(typeof posted[1].data.error === "string" && !posted[1].data.field, "and says why when it cannot");

// lawnFieldLater with a stand-in worker that bakes what it is sent, and frames run by hand.
const frames = [];
globalThis.requestAnimationFrame = (callback) => frames.push(callback);
let worker = null;
const start = () => {
  worker = {
    terminated: false,
    terminate() {
      this.terminated = true;
    },
    postMessage(data) {
      this.reply = (error) =>
        this.onmessage({ data: error ? { error } : { field: bakeLawnField(structuredClone(data)) } });
    },
  };
  return worker;
};
const swapped = (from) => L.LAWN.lawnField.value !== from && same(L.LAWN.lawnField.value.image, entered);
// (a field that comes before the street is on screen is simply there)
let was = L.LAWN.lawnField.value;
const early = L.lawnFieldLater(plan, { start });
worker.reply();
early.showing();
assert.ok(swapped(was) && worker.terminated, "a field that comes early shows at once");
assert.ok(L.LAWN.lawnShow.value === 1 && frames.length === 0, "and does not fade");
// (one that comes once the street is on screen fades in over LAWN_REVEAL_MS, from its first frame)
was = L.LAWN.lawnField.value;
const late = L.lawnFieldLater(plan, { start });
late.showing();
worker.reply();
assert.ok(swapped(was) && L.LAWN.lawnShow.value === 0, "a field that comes late starts plain");
frames.shift()(1000);
assert.equal(L.LAWN.lawnShow.value, 0);
frames.shift()(1000 + L.LAWN_REVEAL_MS / 2);
assert.ok(Math.abs(L.LAWN.lawnShow.value - 0.5) < 1e-9, "and is half in halfway");
frames.shift()(1000 + L.LAWN_REVEAL_MS + 20);
assert.ok(L.LAWN.lawnShow.value === 1 && frames.length === 0, "and whole at the end");
// (finish, as __jev.advance calls it: the whole field now, baked here if it has not come, and no fade)
was = L.LAWN.lawnField.value;
const finished = L.lawnFieldLater(plan, { start });
finished.showing();
finished.finish();
assert.ok(swapped(was) && worker.terminated && L.LAWN.lawnShow.value === 1, "finish bakes it here");
assert.equal(frames.length, 0, "and shows it whole at once");
const kept = L.LAWN.lawnField.value;
worker.reply();
assert.ok(L.LAWN.lawnField.value === kept, "and the worker's late reply changes nothing");
const fading = L.lawnFieldLater(plan, { start });
fading.showing();
worker.reply();
fading.finish();
frames.shift()(5000);
assert.ok(L.LAWN.lawnShow.value === 1 && frames.length === 0, "finish ends a fade");
// (with no worker, or one that fails or cannot be read before the street is on screen, the page bakes it in
// slices straight away, so the first frame has it whole)
const settle = async (test) => {
  for (let t = 0; t < 200 && !test(); t++) await new Promise((resolve) => setTimeout(resolve, 25));
  return test();
};
for (const [how, begin, fail] of [
  [
    "no worker",
    () => {
      throw new Error("no workers here");
    },
    () => {},
  ],
  ["a worker that fails", start, () => worker.reply("it failed")],
  ["a worker whose reply cannot be read", start, () => worker.onmessageerror({})],
  ["a worker that cannot load", start, () => worker.onerror({ preventDefault() {} })],
]) {
  was = L.LAWN.lawnField.value;
  const alone = L.lawnFieldLater(plan, { start: begin });
  fail();
  assert.ok(await settle(() => swapped(was)), `${how}: the page bakes it before the street is on screen`);
  assert.ok(worker.terminated || how === "no worker", `${how}: and lets the worker go`);
  alone.showing();
  assert.ok(L.LAWN.lawnShow.value === 1 && frames.length === 0, `${how}: and shows it whole`);
  alone.finish();
}
// (one that fails once the street is on screen: the page bakes it between frames, and it fades in)
was = L.LAWN.lawnField.value;
const failsLate = L.lawnFieldLater(plan, { start });
failsLate.showing();
worker.reply("it failed");
assert.ok(await settle(() => swapped(was)), "a worker that fails late: the page bakes it after");
assert.equal(L.LAWN.lawnShow.value, 0, "and fades it in");
failsLate.finish();
frames.length = 0;
// (one that never answers: once the street has been on screen for waitMs, the page bakes it)
was = L.LAWN.lawnField.value;
const hangs = L.lawnFieldLater(plan, { start, waitMs: 50 });
await new Promise((resolve) => setTimeout(resolve, 100));
assert.ok(
  L.LAWN.lawnField.value === was && !worker.terminated,
  "a silent worker is waited for while the street builds",
);
hangs.showing();
assert.ok(await settle(() => swapped(was)), "and the page bakes the field once the street has been shown a while");
assert.ok(worker.terminated && L.LAWN.lawnShow.value === 0, "letting the worker go, and fading the field in");
hangs.finish();
frames.length = 0;
delete globalThis.requestAnimationFrame;
