import assert from "node:assert/strict";
import { bareMap } from "./drive_lab_maps.mjs";
import { KITSILANO, THREE, drawn, patched } from "./k2_render_world_env.mjs";

const { sceneryFor } = await import("../static/js/map/scenery.js");
const { buildingShapes } = await import("../static/js/map/building-scenery.js");
const B = await import("../static/js/render/buildings.js");
const { MARK_ATTRIBUTES } = await import("../static/js/render/road-marks.js");
const { buildRoads, laneFrame, laneDashes, manholeLids, roadFrame, streetLids } = await import(
  "../static/js/render/roads.js"
);
const { FACADE_TILE, setFacadeRelief, utilityCoverTexture } = await import("../static/js/render/textures.js");
const { GeoBuilder } = await import("../static/js/render/geo.js");
const { buildStreetSigns } = await import("../static/js/render/signs.js");
const { buildBackdrop, tintBackdrop, farRidge } = await import("../static/js/render/backdrop.js");
const { CITY_STYLES, buildCityIdentity } = await import("../static/js/render/city-identity.js");
const { lighting, updateNightMaterials } = await import("../static/js/render/atmosphere.js");
const { nightLights } = await import("../static/js/render/night-lights.js");
const { LAYER } = await import("../static/js/render/scene.js");

const map = bareMap(KITSILANO);

// --- facade styles ---
const tally = { house: {}, block: {} };
for (let i = 0; i < 3000; i++) {
  const h = B.facadeStyle("house", i);
  tally.house[h] = (tally.house[h] ?? 0) + 1;
  const b = B.facadeStyle("block", i, i % 2 ? 30 : 10);
  tally.block[b] = (tally.block[b] ?? 0) + 1;
}
assert.deepEqual(Object.keys(tally.house).sort(), ["shakes", "siding", "stucco"]);
assert.deepEqual(Object.keys(tally.block).sort(), ["brick", "curtain", "render"]);
assert.equal(tally.house.siding > tally.house.shakes && tally.house.shakes > tally.house.stucco, true);
const glazed = (tall) =>
  Array.from({ length: 1000 }, (_, i) => B.facadeStyle("block", i, tall ? 30 : 10)).filter((s) => s === "curtain")
    .length;
assert.equal(glazed(true) > 2 * glazed(false), true, "tall blocks are glazed more often");
assert.equal(B.facadeStyle("house", 7), B.facadeStyle("house", 7), "styles are stable per building");

// --- the whole neighbourhood ---
const t0 = performance.now();
const buildings = B.buildBuildings(map);
const buildSeconds = (performance.now() - t0) / 1000;
const { counts } = buildings.userData;
assert.equal(Object.keys(counts.styles).length >= 5, true, `styles in Kitsilano: ${JSON.stringify(counts.styles)}`);
assert.equal(counts.rooftop > 50, true, `rooftop units: ${counts.rooftop}`);
assert.equal(counts.awnings > 10, true, `awnings: ${counts.awnings}`);
let sharedCorners = 0;
for (const { geometry, material } of buildings.children) {
  const textured = Boolean(material.map || material.normalMap || material.roughnessMap || material.aoMap);
  assert.equal(geometry.hasAttribute("uv"), textured, "only textured building parts carry UVs");
  if (geometry.index) sharedCorners += geometry.index.count - geometry.attributes.position.count;
}
assert.ok(sharedCorners > 0, "building faces share vertices");
const facades = buildings.children.filter((m) => m.geometry.hasAttribute("aFacade"));
assert.equal(facades.length > 0, true);
const styles = { house: new Set(), block: new Set() };
const facadeMaterials = new Map();
// (aFacade: the style in its whole part and the building's trim and wear, B.facadeSeed, in its fraction;
// aWall: each wall's distances to its run's corners, and on a house its run's plane)
let cornered = 0;
for (const mesh of facades) {
  const kind = mesh.geometry.hasAttribute("aDoor") ? "house" : "block";
  if (!facadeMaterials.has(kind)) facadeMaterials.set(kind, mesh.material);
  assert.ok(facadeMaterials.get(kind) === mesh.material, `one facade material for every ${kind}`);
  const a = mesh.geometry.attributes.aFacade,
    w = mesh.geometry.attributes.aWall;
  assert.equal(a.count, mesh.geometry.attributes.position.count);
  assert.equal(a.itemSize, 1);
  assert.equal(w?.count, a.count, "every facade vertex carries its wall's corners");
  assert.equal(w.itemSize, mesh.geometry.hasAttribute("aDoor") ? 3 : 2, "a house wall carries its plane too");
  for (let i = 0; i < a.count; i++) {
    const v = a.getX(i),
      style = Math.floor(v);
    styles[kind].add(style);
    assert.equal(style >= 0 && style < 3 && v - style > 0.05 && v - style < 0.95, true);
    if (w.getX(i) < B.WORLD_LAID / 2 && w.getX(i) >= 0) cornered++;
  }
}
assert.ok(cornered > 1000, `house walls know their corners (${cornered} vertices)`);
for (const key of [0, 1, 7, 42, "w123"]) {
  const seed = B.facadeSeed(key) * B.TRIMS;
  assert.equal(Math.floor(seed), B.trimIndex(key), "the seed's quarter is the house's trim");
  assert.ok(Math.abs((seed % 1) * 2 - 0.5 - B.wearOf(key)) < 1e-9, "and its place in the quarter the wear");
  // (the shader reads the bay phase from the wear's step, half a step from either edge)
  const step = Math.floor(B.wearOf(key) * 64) % 4;
  assert.equal(B.bayPhase(key, "siding", 6), step * B.BAY, "the wear's step gives the bay phase");
  assert.equal(
    B.bayPhase(key, "siding", 5.9),
    B.ONE_BAYS[0][step % 2],
    "or, on a run one bay long, a bay with windows",
  );
  assert.ok(Math.abs(((B.wearOf(key) * 64) % 1) - 0.5) < 1e-9);
}
// a square's four corners turn; a straight run's middle point does not, nor a jog's or a narrow bay's
assert.deepEqual(
  B.cornerTurns([
    [0, 0],
    [5, 0],
    [10, 0.1],
    [10, 8],
    [0, 8],
  ]),
  [true, false, true, true, true],
);
assert.deepEqual(
  B.cornerTurns([
    [0, 0],
    [10, 0],
    [10, 4],
    [10.4, 4],
    [10.4, 8],
    [0, 8],
  ]),
  [true, true, false, false, true, true],
);
// three styles per kind share one material and one draw per chunk
for (const kind of ["house", "block"]) assert.deepEqual([...styles[kind]].sort(), [0, 1, 2], `${kind} styles`);
const house = facadeMaterials.get("house");
assert.ok(house !== facadeMaterials.get("block"), "each kind uses its own material");
// (houses, blocks, roofs, flat roofs, details and hedges, and since the second thousand the glow of
// porch lamps and shop signs, solar panels and aircraft beacons; the styles add none)
assert.equal(new Set(buildings.children.map((m) => m.material)).size <= 9, true, "styles add no materials");
// the facade shader patches every chunk it relies on
for (const material of facadeMaterials.values()) {
  const { fragmentShader, vertexShader, uniforms } = patched(material);
  for (const gone of ["#include <map_fragment>", "#include <normal_fragment_maps>", "#include <roughnessmap_fragment>"])
    assert.equal(fragmentShader.includes(gone), false, `facade replaces ${gone}`);
  for (const added of [
    "facadeWall",
    "roomColor",
    "textureGrad",
    "uNight",
    "inUse",
    "wallPlane",
    "roomAverage",
    "facadeBox",
    "directLight.color *= facadeSunLit",
    "FACADE_WINDOWS",
    "onFoot",
    "vec2 tileM = vec2( fract( wallUv.x )",
    "facadeBayFirst( houseWear, floor( vFacade ), fromStart + toEnd )",
  ])
    assert.equal(fragmentShader.includes(added), true, `facade shader has ${added}`);
  assert.equal(vertexShader.includes("vFacade = aFacade"), true);
  assert.equal(vertexShader.includes("vWall = aWall"), true);
  assert.equal(uniforms.uSunDir, lighting.sunDir, "the relief's shadows follow the sun");
  assert.equal(uniforms.uTrim.value.length, 3 * B.TRIMS);
  assert.equal(uniforms.nightLamps, nightLights.nightLamps);
  assert.equal(uniforms.nightEgoBeam, nightLights.nightEgoBeam);
  // (the driven car's real spot lights light the walls: its analytic beam lights them only past the
  // spots' cone, night-lights.js facadeLit)
  assert.equal(material.defines.EGO_SPOTLIGHTS, "");
  assert.match(fragmentShader, /if \( i == nightEgoBeam \) \{\s*vec3 spotAxis/);
  assert.equal(uniforms.uNight, lighting.night);
  assert.equal(uniforms.uTime, lighting.time);
  assert.equal(material.normalMap?.isDataTexture, true, "facades carry a normal map");
}
// High and Ultra trace the facades' relief up close; Low draws them as their textures paint them, with a
// smaller program (textures.js setFacadeRelief, set from the preset before the precompile, as the lawn's
// detail is)
{
  const versions = new Map();
  for (const material of facadeMaterials.values()) {
    assert.ok("FACADE_TRACE" in material.defines, "High is the default");
    assert.match(
      patched(material).fragmentShader,
      /#ifdef FACADE_TRACE[\s\S]*?#else\s*const float near = 0\.0;\s*#endif/,
      "without it nothing is traced",
    );
    versions.set(material, material.version);
  }
  setFacadeRelief("low");
  for (const [material, version] of versions) {
    assert.ok(!("FACADE_TRACE" in material.defines) && material.version > version, "Low drops it and recompiles");
    assert.equal(material.defines.EGO_SPOTLIGHTS, "", "and keeps the rest");
  }
  setFacadeRelief("ultra");
  assert.ok(
    facades.every((m) => "FACADE_TRACE" in m.material.defines),
    "Ultra takes it back",
  );
  setFacadeRelief("high");
  // (a define is a macro: one named as anything the shader declares would blank that name, and the
  // program would not compile; the night facade's defines included. Comments go before macros do.)
  for (const material of facadeMaterials.values()) {
    const { vertexShader, fragmentShader } = patched(material);
    const code = `${vertexShader}\n${fragmentShader}`
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\/\/.*$/gm, "")
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    for (const name of Object.keys(material.defines))
      assert.ok(!new RegExp(`\\b${name}\\b`).test(code), `the define ${name} names nothing in the shader`);
  }
}
// The house facade's fine parts, run as JavaScript from its own GLSL. Further off, the door and the
// corner boards are drawn as the share of the pixel's footprint on the wall they cover (facadeCover; the
// boards' halfPx), from the metres of wall a pixel spans along it (uPerPx) and up it, so a part thinner
// than a pixel blends in as a texture's mip would instead of flickering and crawling; the door is drawn
// wherever that footprint reaches it (doorPx). Up close the door's leaf and a window's glass stand back
// only as far as the trace reaches (leafBack, back: the recess times near), so nothing jumps where the
// trace fades out. The foundation's fine map is fetched only on the foundation (footFine).
{
  const code = patched(house).fragmentShader.replace(/\s+/g, " ");
  // GLSL statements as a JavaScript function of `args`, returning `out` (GLSL's scalar builtins given)
  const GLSL = {
    clamp: (x, a, b) => Math.min(Math.max(x, a), b),
    min: Math.min,
    max: Math.max,
    abs: Math.abs,
    length: (v) => Math.hypot(...v),
    vec2: (...a) => a,
    step: (edge, x) => (x < edge ? 0 : 1),
  };
  const glslFn = (glsl, args, out) => {
    const js = glsl.replace(/\b(?:float|vec2|vec3|vec4)\s+(?=\w+\s*=)/g, "var ");
    const fn = new Function(...Object.keys(GLSL), ...args, `${js}\nreturn ${out};`);
    return (...values) => fn(...Object.values(GLSL), ...values);
  };
  const statement = (re, what) => {
    const m = code.match(re);
    assert.ok(m, `the facade shader has ${what}`);
    return m;
  };
  // facadeCover: a box filter, one axis at a time (its vec2 lines run per component)
  const [, coverAt, coverOf] = statement(
    /float facadeCover\( vec2 p, vec2 px, vec4 r \) \{ vec2 c = ([^;]+); return ([^;]+); \}/,
    "facadeCover",
  );
  const lane = glslFn("", ["p", "px", "r_xy", "r_zw"], coverAt.replace(/\br\.(xy|zw)\b/g, "r_$1"));
  const both = glslFn("", ["c"], coverOf);
  const facadeCover = (at, px, r) => both({ x: lane(at[0], px[0], r[0], r[2]), y: lane(at[1], px[1], r[1], r[3]) });
  const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  const box = [-0.5, 0.62, 0.5, 2.7];
  for (const px of [
    [1e-3, 1e-3],
    [0.05, 0.08],
    [0.3, 0.2],
    [0.9, 1.4],
  ])
    for (let x = -2; x <= 2; x += 0.05)
      for (let z = -0.5; z <= 4; z += 0.05) {
        const want =
          (overlap(x - px[0], x + px[0], box[0], box[2]) / (2 * px[0])) *
          (overlap(z - px[1], z + px[1], box[1], box[3]) / (2 * px[1]));
        assert.ok(Math.abs(facadeCover([x, z], px, box) - want) < 1e-9, `facadeCover at ${x}, ${z}`);
      }
  assert.ok(
    Math.abs(facadeCover([0.5, 1.5], [0.1, 0.1], box) - 0.5) < 1e-9,
    "half a pixel on the door's edge is half door",
  );
  assert.ok(
    Math.abs(facadeCover([0, 1.5], [0.2, 0.2], [-0.02, 0, 0.02, 3]) - 0.1) < 1e-9,
    "a 4 cm bar in a 40 cm pixel is a tenth of it",
  );
  // the door: its parts by their coverage of the pixel's footprint, wherever that footprint reaches them
  assert.ok(code.includes("vec2 doorPx = 0.5 * max( vec2( uPerPx, zPerPx ), vec2( 1e-4 ) );"));
  for (const part of ["casing", "cap", "sill", "opening"])
    assert.ok(code.includes(`facadeCover( dq, doorPx, ${part} )`), `the far door's ${part} is its coverage`);
  assert.ok(/facadeCover\( dq, doorPx, lite \+ vec4\(/.test(code), "and its lite");
  const rect = (name) =>
    statement(new RegExp(`vec4 ${name} = vec4\\( ([^()]*) \\);`), name)[1]
      .split(",")
      .map(Number);
  const parts = ["casing", "cap", "sill", "opening"].map(rect);
  assert.ok(parts.every((r) => r.length === 4 && r.every(Number.isFinite)));
  // Use the shader's ground-floor height. test_home_lights checks the offset at each balcony.
  const [doorHeight] = statement(/float doorZ = [^;]+;/, "the door height");
  const [, drawsAt] = statement(
    /if \( (doorKind == 0\.0 && traced < 0\.5 && [^{]*?) \) \{ vec2 dq = vec2\( doorX, doorZ \);/,
    "the door's box",
  );
  const draws = glslFn(doorHeight, ["doorKind", "traced", "doorX", "wallZ", "doorPx"], drawsAt);
  let reached = 0;
  for (const u of [0.005, 0.1, 0.6, 1.6])
    for (const zPx of [0.005, 0.2, 0.6, 1.2]) {
      const doorPx = { x: 0.5 * u, y: 0.5 * zPx };
      for (let doorX = -2.5; doorX <= 2.5; doorX += 0.05)
        for (let wallZ = -1; wallZ <= 4.5; wallZ += 0.05) {
          if (!parts.some((r) => facadeCover([doorX, wallZ], [doorPx.x, doorPx.y], r) > 0)) continue;
          reached++;
          assert.equal(
            draws(0, 0, doorX, wallZ, doorPx),
            true,
            `the door is drawn where it covers some of a ${u} by ${zPx} m pixel (${doorX.toFixed(3)}, ${wallZ.toFixed(3)})`,
          );
        }
      assert.equal(draws(0, 0, 3, 1.5, doorPx), false, "and nowhere else");
    }
  assert.ok(reached > 10000, `door points checked: ${reached}`);
  // metres of wall a pixel spans along it: the facade's texture coordinates per pixel, a tile being
  // FACADE_TILE metres
  assert.ok(code.includes("facadeDx = dFdx( vMapUv ); facadeDy = dFdy( vMapUv );"));
  const [uPer] = statement(/float uPerPx = [^;]*;/, "uPerPx");
  const uPerPxOf = glslFn(uPer, ["facadeDx", "facadeDy"], "uPerPx");
  for (const [dx, dy] of [
    [0.001, 0],
    [0.004, -0.003],
    [0, 0.05],
  ])
    assert.ok(
      Math.abs(uPerPxOf({ x: dx, y: 9 }, { x: dy, y: 9 }) - Math.hypot(dx, dy) * FACADE_TILE) < 1e-12,
      "uPerPx is in metres",
    );
  // the corner boards: the share of the pixel's breadth the board covers
  const [halfAt] = statement(/float halfPx = [^;]*;/, "halfPx");
  const [, boardAt] = statement(/ (board = clamp\( [^;]*halfPx[^;]*;)/, "the board's coverage");
  const boardOf = glslFn(`${halfAt} var board; ${boardAt}`, ["uPerPx", "relief", "corner"], "board");
  let boards = 0;
  for (const uPerPx of [0.002, 0.03, 0.14, 0.5, 1.2])
    for (const w of [0.09, 0.14, 0.2])
      for (let corner = 0; corner <= 2; corner += 0.01) {
        const half = Math.max(0.5 * uPerPx, 0.5e-4);
        const want = Math.min(1, overlap(corner - half, corner + half, 0, w) / (2 * half));
        const board = boardOf(uPerPx, { w }, corner);
        assert.ok(Math.abs(board - want) < 1e-9, `board ${w} m at ${corner.toFixed(2)} m, ${uPerPx} m a pixel`);
        boards++;
      }
  assert.ok(boards > 2000);
  assert.ok(
    /abs\( doorX \) < [\d.]+ \+ doorPx\.x/.test(drawsAt) && /float halfPx = 0\.5 \* max\( uPerPx,/.test(halfAt),
  );
  // the recesses stand back as far as the trace reaches: none at all where it has faded out
  const [leafAt] = statement(/float leafBack = [^;]*;/, "leafBack");
  const [backAt] = statement(/float back = [^;]*;/, "the glass's recess");
  const leafOf = glslFn(leafAt, ["near"], "leafBack"),
    backOf = glslFn(backAt, ["near", "recess"], "back");
  for (const near of [0, 0.25, 1]) {
    assert.ok(Math.abs(leafOf(near) - B.DOOR.recess * near) < 1e-12, `the leaf at near ${near}`);
    assert.ok(Math.abs(backOf(near, 0.08) - 0.08 * near) < 1e-12, `the glass at near ${near}`);
  }
  assert.ok(code.includes("vec2 at = dq + d.xy * ( leafBack / - d.z ); vec3 q = vec3( at, - leafBack );"));
  assert.ok(code.includes("vec2 g = tileM + d.xy * ( back / - d.z ); vec3 q = vec3( g, - back );"));
  // the foundation's fine map: one fetch, on the foundation only, and used only there
  const fetches = code.match(/facadeFineAt\( wallUv, [\d.]+ \)/g) ?? [];
  assert.equal(fetches.length, 1, "one fetch of the foundation's grain");
  assert.ok(
    code.includes(`vec4 footFine = vec4( 0.5 ); if ( onFoot > 0.5 ) { footFine = ${fetches[0]};`),
    "fetched only on the foundation",
  );
  assert.ok(
    code.includes("if ( onFoot > 0.5 ) mapN = vec3( ( footFine.xy * 2.0 - 1.0 ) * 1.5, 1.0 );"),
    "and its grain there",
  );
}
// roofs carry their surface maps
const roofMats = buildings.children.map((m) => m.material).filter((m) => m.userData.surface === "roof" && m.map);
assert.equal(roofMats.length >= 2 && roofMats.every((m) => m.normalMap && m.roughnessMap && m.aoMap), true);

// rooftop units stand inside their footprints and clear of each other
const shapes = buildingShapes(map).filter((s) => !s.pitched);
let checked = 0;
for (const s of shapes.slice(0, 400)) {
  const units = B.rooftopUnits(s.pts, s.i, s.h);
  for (const [k, u] of units.entries()) {
    checked++;
    assert.equal([u.x, u.y, u.hl, u.hw, u.tall].every(Number.isFinite), true);
    for (const o of units.slice(k + 1))
      assert.equal(Math.abs(o.u - u.u) > o.hl + u.hl || Math.abs(o.v - u.v) > o.hw + u.hw, true, "units overlap");
  }
  assert.deepEqual(B.rooftopUnits(s.pts, s.i, s.h), units, "rooftops are deterministic");
}
assert.equal(checked > 20, true);
assert.deepEqual(
  B.rooftopUnits(
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ],
    1,
    10,
  ),
  [],
  "tiny roofs stay bare",
);

// Every shop bay has a sign. Only some have an awning.
let bays = 0;
for (const s of buildingShapes(map).filter((x) => x.kind === "block")) {
  for (const a of B.shopAwnings(map, s.pts, s.i)) {
    bays++;
    const u = a.x * a.ux + a.y * a.uy;
    const phase = (((u - 1.5) % 3) + 3) % 3;
    assert.equal(Math.min(phase, 3 - phase) < 1e-6, true, `shop off its bay (${phase})`);
    const near = map.nearestLane(a.x + a.nx * 6, a.y + a.ny * 6, null, 60); // (the wall was tested at its midpoint)
    assert.equal(!!near, true, "shops face a street");
  }
}
assert.equal(bays, counts.signs);
assert.ok(counts.awnings < bays, "some signs have no awning");
assert.deepEqual(B.shopAwnings({}, shapes[0].pts, 1), [], "no street data, no shop bays");

// --- streets ---
assert.deepEqual(laneFrame({ oneway: true, lanes: 2, lane_width: 3, lane_offsets: [-1.5, 1.5] }), {
  base: -3,
  width: 3,
  left: 0,
  right: 2,
});
assert.deepEqual(laneFrame({ oneway: false, lanes: 1, lane_width: 3.2, lane_offsets: [1.6] }, { lanes: 2 }), {
  base: 0,
  width: 3.2,
  left: 2,
  right: 1,
});
assert.deepEqual(laneFrame({ oneway: false, lanes: NaN, lane_width: -1 }).width, 3.3, "corrupt lanes fall back");

const roads = buildRoads(map);
const asphalt = roads.group.children.filter((m) => m.renderOrder === LAYER.asphalt);
for (const mesh of asphalt) {
  const lane = mesh.geometry.attributes.aLane,
    curb = mesh.geometry.attributes.aCurb;
  assert.equal(lane.count === mesh.geometry.attributes.position.count && curb.count === lane.count, true);
  assert.equal(lane.array.every(Number.isFinite) && curb.array.every(Number.isFinite), true);
}
// a two-way street's lanes count out from its centreline; its curbs lie beyond them
const twoWay = [...map.edges.values()].find((e) => !e.oneway && e.lanes === 1);
const frame = laneFrame(twoWay, { lanes: 1 });
assert.equal(frame.base, 0);
assert.equal((twoWay.asphalt[1] + 0.3 - frame.base) / frame.width > frame.right, true);
const wear = patched(asphalt[0].material).fragmentShader;
for (const added of ["wheelPath", "crackSeal", "gutterGrime", "macroMap", "uSnow", "tReflect"])
  assert.equal(wear.includes(added), true, `asphalt shader has ${added}`);
assert.match(
  wear,
  /float macroV[\s\S]+float gutterPan[\s\S]+mix\(diffuseColor.rgb, snowColor/,
  "snow covers the aggregate and the gutter",
);
assert.equal(asphalt[0].material.normalMap?.isDataTexture && asphalt[0].material.roughnessMap?.isDataTexture, true);
// repairs are worked out in the shader, from each street's own frame: no geometry of their own
assert.equal(roads.group.children.filter((m) => m.renderOrder === LAYER.patch).length, 0);
for (const added of ["roadCut", "cutTar", "waiting", "edgeGrit", "seam"])
  assert.equal(wear.includes(added), true, `asphalt shader has ${added}`);
// (a hash of an interpolated number is noise: the street's seed is rounded before any use)
assert.equal(wear.includes("floor( vRoad.w * 1024.0 + 0.5 )"), true, "the street's seed is rounded");
for (const mesh of asphalt) {
  const road = mesh.geometry.attributes.aRoad;
  assert.equal(road.itemSize === 4 && road.count === mesh.geometry.attributes.position.count, true);
  assert.equal(road.array.every(Number.isFinite), true);
}
// a street's frame: where its stop lines are, each way, and a seed in whole 1024ths
const signalled = [...map.edges.values()].find((e) => e.control && !e.oneway && e.cum.at(-1) > 40);
const place = roadFrame(signalled, null)(12);
assert.deepEqual(place.slice(0, 2), [12, signalled.control.s_line]);
assert.equal(place[2] < 0, true, "no line behind on a street without another direction");
assert.equal(Number.isInteger(place[3] * 1024) && place[3] >= 0 && place[3] < 2, true);
assert.deepEqual(roadFrame(signalled, null)(12), place, "the same every time");
const white = roads.group.children.find(
  (m) => m.renderOrder === LAYER.marking && m.material.color?.getHex() === 0xe6e6df,
);
assert.match(
  patched(white.material).fragmentShader,
  /float paintWear[\s\S]+mix\(diffuseColor.rgb, snowColor/,
  "paint wears under the snow",
);
const atlas = utilityCoverTexture();
assert.ok(atlas.isTexture && atlas.image.width === 512 && atlas.image.height === 256);
const covers = roads.group.children.filter((m) => m.material?.map === atlas && m.renderOrder === LAYER.marking);
let grates = 0,
  lids = 0;
for (const { geometry } of covers) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i += 3) {
    const u = [uv.getX(i), uv.getX(i + 1), uv.getX(i + 2)];
    if (Math.max(...u) < 0.5) grates++;
    else {
      assert.ok(Math.min(...u) >= 0.5 && u.includes(0.75), "each lid triangle reaches the right tile's centre");
      lids++;
    }
  }
}
assert.ok(grates > 0 && lids > 0 && grates + lids > 400, `cover triangles: ${grates} grate, ${lids} lid`);
assert.equal(lids, 20 * streetLids(map).length);
// Put a crossing on a real candidate, leaving another lid on the same street.
{
  const edge = [...map.edges.values()].find((e) => manholeLids(e, 0, e.cum.at(-1)).length >= 2);
  assert.ok(edge, "a street with two candidate lids");
  const stations = (crossings) => manholeLids(edge, 0, edge.cum.at(-1), crossings).map((lid) => lid.s);
  const [first, ...rest] = stations([]);
  assert.deepEqual(stations([first]), rest);
  assert.deepEqual(stations([first + 3.3]), rest, "keep the lid clear of the crossing's edge");
  assert.deepEqual(stations([first + 3.5]), [first, ...rest]);
}
const curbFaces = roads.group.children.filter((m) => m.material?.userData.surface === "curb" && m.renderOrder === 0);
assert.equal(
  curbFaces.every((m) => m.material.normalMap && m.material.map),
  true,
  "curb faces are textured",
);

// solid lane lines in the last 30 m before a signal
const edge = {
  id: "e",
  lanes: 2,
  lane_offsets: [1.6, 4.8],
  pts: [
    [0, 0],
    [100, 0],
  ],
  cum: [0, 100],
};
const dashed = new GeoBuilder({ attributes: MARK_ATTRIBUTES });
laneDashes(dashed, edge, 0, 100);
const solid = new GeoBuilder({ attributes: MARK_ATTRIBUTES });
laneDashes(solid, { ...edge, control: { type: "signal", s_line: 100 } }, 0, 100);
const xs = (b) => {
  const out = [];
  for (let i = 0; i < b.pos.length; i += 3) out.push(b.pos[i]);
  return out;
};
// (the paint's own ends: each quad is a little longer, for its edge to fade over)
// On this straight each stripe is one quad. Leave out the faint ghost of the previous line.
const stripes = (b) => {
  const { position, aMark, aFresh } = b.toGeometry().attributes;
  const out = [];
  for (let i = 0; i < position.count; i++) {
    const mid = position.getX(i) - aMark.getZ(i);
    const from = mid - aMark.getW(i),
      to = mid + aMark.getW(i);
    assert.ok(to <= 100.001, "no paint past the end");
    if (i % 6 === 0 && aFresh.getX(i) > 0.1) out.push([Number(from.toFixed(3)), Number(to.toFixed(3))]);
  }
  return out;
};
const dashes = [1, 10, 19, 28, 37, 46, 55, 64, 73, 82, 91].map((s) => [s, s + 3]);
assert.deepEqual(stripes(dashed), dashes, "3 m of paint every 9 m");
assert.deepEqual(stripes(solid), [...dashes.slice(0, 8), [70, 100]], "dashes until the last 30 m before the signal");
assert.equal(Math.max(...xs(dashed)) < 100, true);
assert.equal(xs(solid).filter((x) => x > 70 && x < 100).length, 0, "and runs unbroken");

// stop signs read ARRÊT in Québec
assert.equal(CITY_STYLES.montreal.stopText, "ARRÊT");
assert.equal(CITY_STYLES.quebec_city.stopText, "ARRÊT");
assert.equal(CITY_STYLES.toronto.stopText, undefined);
const signMap = { edges: new Map() };
sceneryFor(signMap).stopSigns.push({ x: 0, y: 0, heading: 0 });
sceneryFor(signMap).yieldSigns.push({ x: 4, y: 0, heading: 0 });
drawn.length = 0;
const quebec = buildRoads(signMap, { stopText: "ARRÊT" });
assert.equal(drawn.includes("ARRÊT") && !drawn.includes("STOP"), true);
// sign faces shine back at night
lighting.night.value = 0;
updateNightMaterials();
const faces = quebec.group.children.filter((m) => m.name === "Sign faces");
assert.equal(faces.length, 1, "the stop and yield faces share one atlas mesh");
const signFace = faces[0].material;
assert.ok(signFace.map?.isTexture && signFace.emissiveMap === signFace.map);
assert.equal(signFace.emissive.getHex(), 0xffffff);
assert.equal(signFace.emissiveIntensity, 0.05);
lighting.night.value = 1;
updateNightMaterials();
assert.equal(signFace.emissiveIntensity, 0.45);
lighting.night.value = 0;
updateNightMaterials();

// street-name plates: damaged placements are left out, posts reach the plate tops
const plateMap = {};
const plates = sceneryFor(plateMap).streetSigns;
plates.push({ x: 0, y: 0, z: 2.7, heading: 0, text: "W 4th Ave", width: 2.2, height: 0.42 });
plates.push({ x: NaN, y: 0, z: 2.7, heading: 0, text: "Broken", width: 2.2, height: 0.42 });
plates.push({ x: 1, y: 0, z: 2.7, heading: 0, text: "", width: 2.2, height: 0.42 });
plates.push({ x: 2, y: 0, z: 2.3, heading: 0, text: "50", speed: true, width: 0.65, height: 0.85 });
const signs = buildStreetSigns(plateMap);
assert.equal(signs.userData.signCount, 2);
const posts = signs.children.find((m) => !m.geometry.hasAttribute("signUv"));
const m4 = new THREE.Matrix4();
posts.getMatrixAt(1, m4);
const scale = new THREE.Vector3().setFromMatrixScale(m4);
assert.equal(Math.abs(scale.y - (2.3 + 0.85 * 0.4)) < 1e-6, true);
const plateMesh = signs.children.find((m) => m.geometry.hasAttribute("signUv"));
assert.equal(patched(plateMesh.material).fragmentShader.includes("totalEmissiveRadiance *= diffuseColor.rgb"), true);
lighting.night.value = 1;
updateNightMaterials();
assert.equal(plateMesh.material.emissiveIntensity, 0.4);
lighting.night.value = 0;
updateNightMaterials();
assert.equal(plateMesh.material.emissiveIntensity, 0);

// --- the North Shore backdrop ---
const backdrop = buildBackdrop(new THREE.Vector3(0, 0, 0));
const layer = backdrop.geometry.attributes.ridgeLayer;
assert.equal(layer.count, backdrop.geometry.attributes.position.count);
assert.equal(layer.getX(0), 1, "the far range draws first");
assert.equal(layer.getX(layer.count - 1), 0);
const pos = backdrop.geometry.attributes.position;
const radius = (i) => Math.hypot(pos.getX(i), pos.getZ(i));
assert.equal(radius(0) > radius(layer.count - 1) + 1000, true);
for (let az = -70; az <= 65; az += 5) assert.equal(Number.isFinite(farRidge(az)) && farRidge(az) >= 0, true);
tintBackdrop(backdrop, {
  fogColor: new THREE.Color(0.5, 0.5, 0.6),
  day: 0.3,
  night: 0.7,
  weather: "dry",
  sky: { glow: new THREE.Color(1, 0.5, 0.2) },
  sunGlow: 0.5,
});
const uni = backdrop.material.uniforms;
assert.equal(uni.night.value, 0.7);
assert.equal(Math.abs(uni.glow.value.r - 0.5) < 1e-9 && Math.abs(uni.glow.value.b - 0.1) < 1e-9, true);
tintBackdrop(backdrop, { fogColor: new THREE.Color(), day: 1, night: NaN, weather: "dry" });
assert.equal(uni.night.value, 0, "a missing night level reads as day");

// --- city silhouettes ---
for (const [id, style] of Object.entries(CITY_STYLES).filter(([, s]) => s.skyline)) {
  const group = buildCityIdentity({ extent: [-500, -400, 500, 400] }, id);
  assert.equal(group.userData.parts >= 14, true, `${id} parts`);
  assert.equal(group.children.length <= 8, true, `${style.city} merges its parts into a few draws`);
  assert.equal(
    group.children.every((m) => m.geometry.attributes.position.array.every(Number.isFinite)),
    true,
  );
  assert.equal(new Set(group.children.map((m) => m.material)).size, group.children.length);
  const towers = group.children.filter((m) => m.material.emissiveMap);
  assert.equal(towers.length, 1, `${id}: one lit-window material`);
  lighting.night.value = 1;
  updateNightMaterials();
  assert.equal(towers[0].material.emissiveIntensity, 0.9);
  lighting.night.value = 0;
  updateNightMaterials();
  assert.equal(towers[0].material.emissiveIntensity, 0);
}
assert.equal(buildCityIdentity({ extent: [NaN, 0, 1, 1] }, "toronto").children.length, 0);
assert.equal(buildCityIdentity({}, "toronto").children.length, 0);
console.log(`Buildings, streets, signs and skylines passed (buildings built in ${buildSeconds.toFixed(2)} s).`);
