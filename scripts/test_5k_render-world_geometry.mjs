import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";

const vendor = new URL("../static/vendor/three/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three") return next(new URL("build/three.module.js", vendor).href, context);
    if (specifier.startsWith("three/addons/"))
      return next(new URL(specifier.replace("three/addons/", "examples/jsm/"), vendor).href, context);
    return next(specifier, context);
  },
});

const THREE = await import("three");
const { MapData } = await import("../static/js/map/mapdata.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { buildBuildings, FootprintIndex } = await import("../static/js/render/buildings.js");
const { buildBusLanes } = await import("../static/js/render/bus-lanes.js");
const { buildCityIdentity } = await import("../static/js/render/city-identity.js");
const { buildStreetLights } = await import("../static/js/render/citylights.js");
const { GeoBuilder, IndexedGeoBuilder, planarUV, RibbonPath, Room } = await import("../static/js/render/geo.js");
const { shadowGeometry } = await import("../static/js/render/batching.js");
const { mergeGeometries } = await import("three/addons/utils/BufferGeometryUtils.js");
const { chunkLOD } = await import("../static/js/render/lod.js");
const { buildRoads } = await import("../static/js/render/roads.js");
const { buildScrambleMarkings } = await import("../static/js/render/scrambles.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { buildStreetSigns } = await import("../static/js/render/signs.js");
const { inVancouver, buildSurroundings } = await import("../static/js/render/surroundings.js");
const { cutoutLevels } = await import("../static/js/paint/cutout.js");
const { levelsTexture } = await import("../static/js/render/textures.js");
const { buildTrees } = await import("../static/js/render/trees.js");
const { lighting } = await import("../static/js/render/atmosphere.js");

let canvases = 0;
globalThis.document = {
  createElement() {
    canvases++;
    const strokes = [];
    const context = {
      fillRect() {},
      fillText(...args) {
        strokes.push(args.join(" "));
      },
      strokeRect() {},
      roundRect() {},
      quadraticCurveTo() {},
      clearRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      stroke() {},
      fill() {},
      ellipse() {},
      arc() {},
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      createLinearGradient() {
        return { addColorStop() {} };
      },
      createRadialGradient() {
        return { addColorStop() {} };
      },
      measureText(text) {
        return { width: String(text).length * 19 };
      },
      createImageData(width, height) {
        return { width, height, data: new Uint8ClampedArray(width * height * 4) };
      },
      getImageData(_x, _y, width, height) {
        return this.createImageData(width, height);
      },
      putImageData() {},
    };
    return { getContext: () => context, strokes };
  },
};

const attrs = (b, attribute) => b.toGeometry().getAttribute(attribute).array.join(",");
const route = [
  [0, 0],
  [6, 0],
  [10, 3],
  [10, 8],
  [14, 8],
];
const prepared = new RibbonPath(route);
const draw = (points, from, to, uv = "along") => {
  const b = new GeoBuilder();
  b.ribbon(points, -1.5, 2, 0, { from, to, uv });
  return b;
};
// Station attributes follow both clipped ends, each intermediate join and
// the side of the road, even when both ends fall in one segment.
for (const [from, to] of [
  [5, 14],
  [7, 9],
]) {
  const b = new GeoBuilder({ attributes: { dist: 2, sim: 3 } });
  b.ribbon(prepared, -1.5, 2, 0, { from, to, uv: "along", attrs: (lat, s, p) => ({ dist: [s, lat], sim: p }) });
  assert.equal(attrs(b, "dist"), attrs(b, "uv"));
  const sim = b.extra.sim.data;
  for (let i = 0; i < sim.length; i += 3)
    assert.deepEqual([...b.pos.slice(i, i + 3)], [sim[i], sim[i + 2], -sim[i + 1]]);
  const stations = b.extra.dist.data.filter((_, i) => i % 2 === 0);
  assert.equal(Math.min(...stations), from);
  assert.equal(Math.max(...stations), to);
}
const options = [5, 14];
const reused = draw(prepared, ...options);
const raw = draw(route, ...options);
assert.equal(attrs(reused, "position"), attrs(raw, "position"), "reused miter rows preserve the ribbon");
assert.equal(attrs(reused, "uv"), attrs(raw, "uv"), "reused miter rows preserve along-route UVs");
assert.equal(draw(prepared, 6, 11).pos.length, 18, "only the next segment is included at an exact start boundary");
assert.equal(draw(prepared, -5, 0).empty, true, "ranges before the street emit no geometry");
assert.equal(draw(prepared, 20, Infinity).empty, true, "ranges after the street emit no geometry");
assert.equal(draw(prepared, NaN, 10).empty, true, "NaN ranges cannot expose the full street");
for (const [left, right, z, scale] of [
  [NaN, 1, 0, 1],
  [-1, Infinity, 0, 1],
  [-1, 1, NaN, 1],
  [-1, 1, 0, 0],
  [-1, 1, 0, Infinity],
]) {
  const b = new GeoBuilder();
  b.ribbon(prepared, left, right, z, { scale });
  assert.equal(b.empty, true);
}
assert.equal(
  draw(
    [
      [0, 0],
      [NaN, 0],
      [10, 0],
    ],
    0,
    10,
  ).empty,
  true,
);
// A building chunk can mix flat walls with gables, non-planar and damaged faces.
// Expand the indices and compare every attribute bit in the original winding.
function buildingFaces(Builder) {
  const g = new Builder({ colors: true, attributes: { aFacade: 1, pane: 2 } });
  const color = new THREE.Color(0x778899);
  const extras = [0, 1, 2, 3].map((i) => ({ pane: [i, i / 4] }));
  const a = [0, 0, 0],
    b = [4, 0, 0],
    c = [4, 3, 0],
    d = [0, 3, 0];
  g.uvScale = 0.73;
  g.use("aFacade", 1);
  g.quad(a, b, c, d, null, color, null, extras);
  assert.equal(g.vertexCount, Builder === IndexedGeoBuilder ? 4 : 6);
  g.use("aFacade", 2);
  g.quad(
    a,
    b,
    c,
    d,
    [
      [0, 1],
      [1, 0],
      [2, 1],
      [3, 0],
    ],
    color,
    [0, 0, -1],
    extras,
  );
  g.quad(a, b, c, [0, 3, 2], null, color);
  g.quad(a, a, c, d, null, color);
  g.tri(c, d, b, null, color, [0, 0, -1]);
  g.box(1, 2, 0.8, 0.6, 2, 3, 0.4, 3, color, { bottom: true });
  return g.toGeometry();
}
const rawFaces = buildingFaces(GeoBuilder);
const indexedFaces = buildingFaces(IndexedGeoBuilder);
assert.ok(indexedFaces.index.array instanceof Uint16Array);
assert.equal(indexedFaces.index.count, rawFaces.attributes.position.count);
const expanded = indexedFaces.toNonIndexed();
for (const [name, attribute] of Object.entries(rawFaces.attributes)) {
  assert.deepEqual(
    new Uint32Array(expanded.attributes[name].array.buffer),
    new Uint32Array(attribute.array.buffer),
    name,
  );
}
const wideFaces = new IndexedGeoBuilder();
for (let i = 0; i < 16385; i++) wideFaces.quad([i, 0, 0], [i + 1, 0, 0], [i + 1, 1, 0], [i, 1, 0]);
const wide = wideFaces.toGeometry();
assert.ok(wide.index.array instanceof Uint32Array);
assert.equal(wide.index.array.at(-1), wide.attributes.position.count - 1);
const triangle = new GeoBuilder({ colors: true });
triangle.polygon(
  [
    [0, 0],
    [0, 1],
    [1, 0],
  ],
  0,
);
assert.equal(triangle.pos.length, 9);
assert.equal(triangle.nrm[1], 1);
assert.equal(
  triangle.col.every((value) => value === 1),
  true,
  "missing vertex tint is white",
);
triangle.tri([0, 0, 0], [0, Infinity, 0], [1, 0, 0]);
triangle.polygon(
  [
    [0, 0],
    [0, 1],
    [1, 0],
  ],
  Infinity,
);
triangle.polygon([
  [0, 0],
  [1, NaN],
  [1, 0],
]);
triangle.polygon(
  [
    [0, 0],
    [0, 1],
    [1, 0],
  ],
  0,
  { scale: 0 },
);
triangle.rect(0, 0, 0, -1, 2);
assert.equal(triangle.pos.length, 9, "bad geometry never poisons the batch bounds");

const ring = [
  [-10, -10],
  [10, -10],
  [10, 10],
  [-10, 10],
];
const footprints = new FootprintIndex(
  [
    ring,
    [
      [0, 0],
      [5, 10],
      [NaN, 0],
    ],
    [
      [80, 80],
      [90, 90],
    ],
  ],
  0,
);
assert.equal(footprints.cell, 25);
assert.equal(footprints.near(-1, -1, 0), true);
assert.equal(footprints.near(-12, 0, 3), true);
assert.equal(footprints.near(12, 0, 1), false);
assert.equal(footprints.near(Infinity, 0, 2), false);
assert.equal(footprints.near(Number.MAX_VALUE, 0, 0), false);
assert.equal(footprints.near(0, 0, -1), false);
assert.equal(footprints.near(0, 0, Infinity), false);
assert.equal(footprints.near(1e6, 1e6, 2e6), true);
assert.equal(footprints.near(85, 85, 0), false);

const near = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
const far = near.clone();
near.position.set(42, 3, -90);
far.position.set(44, 3, -90);
near.visible = false;
const lod = chunkLOD(near, far, NaN);
assert.equal(near.visible, true);
assert.equal(far.visible, false);
assert.equal(near.getWorldPosition(new THREE.Vector3()).x, 42);
assert.equal(far.getWorldPosition(new THREE.Vector3()).x, 44);
assert.equal(lod.levels[1].distance > 100, true);

const image = { width: 3, height: 1, data: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 255, 30, 10, 255]) };
const texture = levelsTexture(cutoutLevels(image, 0.5));
assert.equal(texture.mipmaps.length, 2);
assert.equal(texture.mipmaps.at(-1).data[0], 255, "odd-width cutouts include the last column");
assert.equal(texture.mipmaps[0].data[0], 255, "transparent texels inherit edge color");
const vertical = levelsTexture(cutoutLevels({ ...image, width: 1, height: 3 }, 0.5));
assert.equal(vertical.mipmaps.at(-1).data[0], 255, "odd-height cutouts include the last row");
const solid = levelsTexture(cutoutLevels({ width: 1, height: 1, data: new Uint8Array([70, 80, 90, 255]) }, 0.5));
assert.equal(solid.mipmaps[0].data.join(","), "70,80,90,255");

const empty = { edges: new Map(), intersections: new Map() };
const fixture = {};
const placements = sceneryFor(fixture);
const emptyTrees = buildTrees(fixture);
assert.equal(emptyTrees.children.length, 0);
assert.equal(canvases, 0, "treeless maps skip procedural textures");
assert.equal(buildStreetSigns(fixture).userData.signCount, 0);
assert.equal(canvases, 0, "signless maps skip the atlas");
assert.equal(buildBuildings(fixture).children.length, 0);
assert.equal(canvases, 0, "empty building chunks do not generate facade or roof textures");
assert.equal(buildStreetLights(fixture, new THREE.Group()).lights, null);
assert.equal(buildRoads(empty).group.children.length, 0);
assert.equal(canvases, 0, "empty road layers skip surface textures");
assert.equal(buildScrambleMarkings({ ...empty, scrambles: new Set(["missing"]) }).children.length, 0);
assert.equal(buildCityIdentity(null, "constructor").children.length, 0);
assert.equal(inVancouver({ lat: NaN, lon: -123.16 }), false);
assert.equal(inVancouver({ lat: 49.265, lon: -123.16 }), true);
const outskirts = buildSurroundings({ extent: [0, 0, 100, 100], pack: { origin: { lat: NaN } } });
assert.equal(
  outskirts.children.some((mesh) => mesh.renderOrder === LAYER.water),
  false,
);
assert.equal(
  outskirts.children.some((mesh) => mesh.isInstancedMesh && mesh.count > 0),
  true,
);

for (let i = 0; i < 130; i++) {
  placements.streetSigns.push({ x: i * 2, y: 0, z: 2, heading: 0, text: `Street ${i}`, width: 2, height: 0.4 });
}
placements.streetSigns.push({ ...placements.streetSigns[0], text: "50", speed: true });
placements.streetSigns.push({ ...placements.streetSigns[0], x: 500 });
const signs = buildStreetSigns(fixture, { anisotropy: NaN });
const plates = signs.children.filter((mesh) => mesh.geometry.hasAttribute("signUv"));
const posts = signs.children.filter((mesh) => !mesh.geometry.hasAttribute("signUv"));
assert.equal(signs.userData.signCount, 132, "unique sign labels beyond one page still render");
assert.equal(signs.userData.atlasPages, 2);
assert.equal(
  plates.reduce((count, mesh) => count + mesh.count, 0),
  132,
);
assert.equal(new Set(posts.map((mesh) => mesh.geometry)).size, 1);
assert.equal(plates[0].material.map.anisotropy, 1);
assert.equal(plates[0].material.map.colorSpace, THREE.SRGBColorSpace);
assert.equal(plates[0].material.map.image.strokes.filter((line) => line.startsWith("Street 0 ")).length, 1);
const speedPlate = plates.find((mesh) => mesh.geometry.getAttribute("speedPlate").array.includes(1));
assert.equal(speedPlate.geometry.getAttribute("speedPlate").array.filter((v) => v === 1).length, 1);
const plateShader = {
  vertexShader: "#include <common>\n#include <uv_vertex>",
  fragmentShader: "#include <common>\n#include <map_fragment>",
};
speedPlate.material.onBeforeCompile(plateShader);
assert.match(plateShader.fragmentShader, /!gl_FrontFacing && vSpeedPlate/);
assert.match(plateShader.fragmentShader, /2\.0 \* vSignUv\.x \+ vSignUv\.z - vMapUv\.x/);

const lane = {
  pts: [
    [0, 0],
    [30, 0],
    [30, 45],
  ],
  cum: [0, 30, 75],
  length: 75,
  edgeRef: { lane_width: 3.6, asphalt: [-3.6, 7.2] },
  offset: 5.4,
};
const bus = buildBusLanes({
  buslanes: [
    { edge: "ok", lane: 0 },
    { edge: "missing", lane: 0 },
  ],
  lane: (id) => (id === "ok" ? lane : null),
});
assert.equal(bus.children.length, 2);
const [tint, paint] = bus.children;
for (const part of [tint, paint]) {
  assert.equal(part.material.isMeshStandardMaterial, true);
  assert.equal(part.material.userData.surface, part === tint ? "asphalt" : "paint");
  assert.equal(part.material.blendSrcAlpha, THREE.OneFactor);
  assert.equal(part.receiveShadow, true);
}
const { aLane, aCurb } = tint.geometry.attributes;
for (let i = 0; i < aLane.count; i++) {
  assert.ok(Math.abs(Math.abs(aLane.getX(i) - 0.5) - 0.46) < 1e-6);
  const lat = (aLane.getX(i) - 0.5) * 3.6;
  assert.ok(Math.abs(aCurb.getY(i) - (7.2 + 0.3 - 5.4 - lat)) < 1e-6);
}
assert.equal(tint.renderOrder, LAYER.asphalt + 1);
assert.equal(tint.material.transparent, false, "blend the tint within opaque ground ordering");
assert.equal(tint.material.blending, THREE.CustomBlending);
assert.equal(tint.geometry.getAttribute("position").count, 12, "surface follows both parts of the bend");
assert.equal(paint.renderOrder, LAYER.marking);
assert.equal(paint.isInstancedMesh, true);
assert.equal(paint.count, 1);
assert.equal(paint.material.alphaTest, 0, "keep partial coverage at a grazing angle");
assert.equal(paint.material.alphaMap.colorSpace, THREE.NoColorSpace);
assert.equal(paint.material.alphaMap.anisotropy, 4);
assert.equal(paint.material.transparent, false, "draw the stencil in the fixed ground order");
assert.equal(paint.material.blending, THREE.CustomBlending);
assert.equal(paint.material.blendSrc, THREE.SrcAlphaFactor);
assert.equal(paint.material.blendDst, THREE.OneMinusSrcAlphaFactor);
assert.equal(
  bus.children.every((mesh) => mesh.material.depthTest && !mesh.material.depthWrite),
  true,
);
assert.equal(buildBusLanes({}).children.length, 0);

const lightGroup = new THREE.Group();
placements.lamps.push(
  { x: 0, y: 0, lx: 0, ly: 0, h: 7, heading: 0, tall: false },
  { x: 80, y: 0, lx: 80, ly: 0, h: 8.4, heading: 0, tall: true },
);
const streetLights = buildStreetLights(fixture, lightGroup);
assert.equal(streetLights.lights.lights.length, 2);
const camera = new THREE.PerspectiveCamera();
const parent = new THREE.Group();
parent.add(camera);
lighting.night.value = 1;
streetLights.lights.update(camera, 0);
// Each real light is a slot that fades between lamps (citylights.js NearLights).
const slots = streetLights.lights.lights;
const first = slots[0].light;
assert.equal(first.position.x, 0);
parent.position.x = 80;
streetLights.lights.update(camera, 0);
assert.equal(
  slots.some((slot) => slot.light.position.x === 80 && slot.weight === 1),
  true,
  "camera teleports reselect lamps even on a paused frame",
);
streetLights.setOutage(true);
assert.equal(first.parent.visible, false);
streetLights.setOutage(false);
assert.equal(first.parent.visible, true);
lighting.night.value = 0;
streetLights.lights.update(camera, 0);
assert.equal(first.intensity, 0);

const file = new URL("../data/maps/", import.meta.url);
const packName = readdirSync(file).find((name) => /^623b012bc8b5\.v\d+\.pack\.json$/.test(name));
assert.equal(typeof packName, "string", "Kitsilano pack present");
const map = new MapData(JSON.parse(readFileSync(new URL(packName, file), "utf8")));
map.crosswalks.push({ edge: "removed", markings: "lines" });
const roads = buildRoads(map);
const treads = roads.group.children.find((mesh) => mesh.userData.snowOnly);
assert.ok(
  treads && tint.renderOrder < treads.renderOrder && treads.renderOrder < paint.renderOrder,
  "foot traffic wears through a tinted surface without losing the lettering",
);
const asphalt = roads.group.children.filter((mesh) => mesh.renderOrder === LAYER.asphalt);
assert.equal(asphalt.length > 1, true, "real streets cull in independent chunks");
assert.equal(new Set(asphalt.map((mesh) => mesh.material)).size, 1);
assert.equal(
  asphalt.every((mesh) => mesh.geometry.boundingSphere.radius > 0),
  true,
);
assert.equal(
  asphalt.every((mesh) => mesh.material.depthTest && !mesh.material.depthWrite),
  true,
);
// Pin the visual signal protocol independently of the simulation clock and map pack variants.
const signalsMap = { edges: new Map() };
const fixtures = sceneryFor(signalsMap);
const signal = { id: "alpha", plan: { advance: { style: "arrow", edge: "west" } } };
fixtures.signals.push(
  {
    inter: signal,
    a: { edge: "west", group: "A" },
    e: { lane_offsets: [1.8, 5.4] },
    heading: 0,
    x: 0,
    y: 0,
    poleLat: 8.2,
  },
  {
    inter: signal,
    a: { edge: "east", group: "B" },
    e: { lane_offsets: [1.8] },
    heading: Math.PI,
    x: 40,
    y: 0,
    poleLat: 4,
  },
);
const signalRoads = buildRoads(signalsMap);
const renderGroup = signalRoads.group;
const signalViews = signalRoads.signals;
const batches = renderGroup.children.filter((mesh) => mesh.geometry?.hasAttribute("signalStrength"));
assert.equal(batches.length, 6, "four map-wide face batches and two separately sorted mast glows");
assert.equal(
  batches.every((mesh) => mesh.isInstancedMesh && !mesh.castShadow),
  true,
);
assert.equal(
  renderGroup.children.some((object) => object.isSprite),
  false,
);
const active = (mesh) => {
  const { signalColor, signalStrength } = mesh.geometry.attributes;
  const colors = [];
  for (let i = 0; i < signalStrength.count; i++) {
    if (signalStrength.getX(i) > 0.04) {
      colors.push(new THREE.Color(signalColor.getX(i), signalColor.getY(i), signalColor.getZ(i)).getHex());
    }
  }
  return colors;
};
const namedActive = (name) => active(renderGroup.getObjectByName(name));
const balls = () => namedActive("Traffic signal lenses");
const arrows = () => namedActive("Traffic signal arrows");
const glows = () => namedActive("Traffic signal glows");
const walk = () => namedActive("Pedestrian walk signals").length;
const hand = () => namedActive("Pedestrian hand signals").length;
const face = (name) => renderGroup.getObjectByName(name).geometry.attributes.signalStrength.getX(0);
const red = 0xff2a1a,
  amber = 0xffb21a,
  green = 0x1aff8c;
assert.deepEqual(glows(), [], "new signal glows start unlit");
signalViews.set("alpha", { "@west": "arrow" }, 0.1);
assert.deepEqual(balls(), [red, red, red], "protected left retains the through red balls");
assert.deepEqual(arrows(), [green], "protected left lights only the green arrow");
assert.deepEqual(glows().sort(), [red, red, red, green].sort(), "each active lens gets a matching glow");
const versions = () => batches.map((mesh) => mesh.geometry.attributes.signalStrength.version);
const unchanged = versions();
signalViews.set("alpha", { "@west": "arrow" }, 0.2);
assert.deepEqual(versions(), unchanged, "steady phases leave instance buffers alone");
signalViews.set("alpha", { "@west": "arrow_yellow" });
assert.deepEqual(arrows(), [amber]);
assert.deepEqual(balls(), [red, red, red]);
signalViews.set("alpha", { "@west": "advance" }, 0.1);
assert.deepEqual(balls(), [green, green, green]);
assert.deepEqual(arrows(), []);
signalViews.set("alpha", { "@west": "advance" }, 0.6);
assert.deepEqual(balls(), []);
signalViews.set("alpha", { "@west": "flashing_amber" }, 0.1);
assert.deepEqual(balls(), [amber, amber, amber]);
signalViews.set("alpha", { "@west": "flashing_red" }, 0.1);
assert.deepEqual(balls(), [red, red, red]);
signalViews.set("alpha", { "@west": "dark", u: "green" }, 0.1);
assert.deepEqual(balls(), []);
assert.deepEqual(glows(), []);
assert.equal(renderGroup.getObjectByName("Traffic signal glows").visible, false, "dark masts submit no glow draw");
signalViews.set("alpha", { "@east": "green" });
assert.deepEqual(balls(), [green, green]);
const mastGlows = batches.filter((mesh) => mesh.name === "Traffic signal glows");
assert.deepEqual(
  mastGlows.map((mesh) => mesh.visible),
  [false, true],
  "skip the dark mast",
);
assert.deepEqual(mastGlows.map(active), [[], [green, green]], "one approach does not light the other mast");
signalViews.setPed("alpha", { A: "walk" }, 0.4);
assert.deepEqual([walk(), hand()], [1, 0]);
assert.equal(face("Pedestrian hand signals"), -1, "the opaque hand face cannot cover the walk symbol");
signalViews.setPed("alpha", { A: "flash" }, 0.3);
assert.deepEqual([walk(), hand()], [0, 1]);
signalViews.setPed("alpha", { A: "flash" }, 0.7);
assert.equal(hand(), 0);
signalViews.setPed("alpha", { A: "dont" }, 0.7);
assert.equal(hand(), 1);
signalViews.setPed("alpha", { A: "dark" }, 0.7);
assert.deepEqual([walk(), hand()], [0, 0]);
assert.equal(face("Pedestrian walk signals"), -1);
assert.equal(face("Pedestrian hand signals"), 0, "a dark head still shows an unlit face");

const crossings = [
  [0, 0],
  [1, 0],
  [10, 0],
  [10, 1],
];
const direct = draw(crossings, 0, Infinity, "world");
const firstUV = direct.toGeometry().getAttribute("uv");
const firstPosition = direct.toGeometry().getAttribute("position");
assert.equal(firstUV.getX(0), firstPosition.getX(0), "the world-space U coordinate follows the easting");
assert.equal(firstUV.getY(0), -firstPosition.getZ(0), "the world-space V coordinate follows the northing");
const uturn = draw(
  [
    [0, 0],
    [2, 0],
    [0, 0],
    [-2, 0],
  ],
  0,
  Infinity,
);
assert.equal(uturn.pos.every(Number.isFinite), true, "a backtracking input uses finite joins");
const straight = draw(
  [
    [-4, 0],
    [4, 0],
  ],
  0,
  Infinity,
);
assert.equal(straight.pos.length / 3, 6, "one straight strip emits exactly two triangles");
assert.equal(
  straight.nrm.filter((_, i) => i % 3 === 1).every((v) => v === 1),
  true,
);
assert.equal(direct.pos.every(Number.isFinite), true);

// A flat texture lies by x and y on the level, along a wall and up it, and along a slope and up that.
for (const [normal, uv] of [
  [[0, 0, 1], "2,4"],
  [[1, 0, 0], "4,7"],
  [[0, -0.6, 0.8], "2,7.4"],
  [[0, 0, -1], "2,4"],
])
  assert.equal(
    planarUV([2, 4, 7], normal)
      .map((v) => +v.toFixed(9))
      .join(),
    uv,
  );

// Builders that share a Room (buildings, roads, furniture) draw what builders with buffers of their own do, however
// their turns to grow fall among each other's: no two hold the same numbers, a geometry that takes its builder's own
// arrays keeps them, and what builders have outgrown is used again.
{
  const room = new Room();
  const options = { colors: true, attributes: { tag: 2 } };
  const makers = Array.from({ length: 5 }, () => [
    new IndexedGeoBuilder({ ...options, floats: true }),
    new IndexedGeoBuilder({ ...options, room }),
  ]);
  const drawn = [];
  const arraysOf = (g) => [g.index.array, ...Object.values(g.attributes).map(({ array }) => array)];
  const finish = (k) => {
    const [plain, own] = makers[k].map((b) => b.toGeometry({ own: true }));
    drawn.push([arraysOf(plain), arraysOf(own), plain, own]);
    makers[k][1].release();
    makers[k] = [new IndexedGeoBuilder({ ...options, floats: true }), new IndexedGeoBuilder({ ...options, room })];
  };
  for (let i = 0; i < 6000; i++) {
    const k = (i * i + (i >> 3)) % makers.length;
    for (const b of makers[k]) {
      b.use("tag", [i, k]);
      b.quad([i, k, 0], [i + 1, k, 0], [i + 1, k + 1, i % 7], [i, k + 1, i % 7], null, [k / 5, 0.5, i / 6000]);
    }
    if (i % 1100 === 1099) finish(k);
  }
  for (const k of makers.keys()) finish(k);
  assert.equal(drawn.length, 10);
  for (const [plain, own, g, shared] of drawn) {
    assert.equal(
      plain.every((array, i) => array.constructor === own[i].constructor && array.join() === own[i].join()),
      true,
      "the same numbers, room or none",
    );
    g.computeBoundingBox();
    assert.equal(shared.boundingBox.equals(g.boundingBox), true, "and the box a batch wants of it");
  }
  // (an index is copied out: a geometry's is no wider than it need be)
  const spans = drawn
    .flatMap(([, own]) => own.slice(1))
    .map(({ buffer, byteOffset, byteLength }) => ({ buffer, from: byteOffset, to: byteOffset + byteLength }));
  assert.equal(
    spans.every((a, i) => spans.every((b, j) => i === j || a.buffer !== b.buffer || a.to <= b.from || b.to <= a.from)),
    true,
    "no two geometries share a number",
  );
  assert.equal(new Set(spans.map(({ buffer }) => buffer)).size < 5, true, "from a few large buffers");
  const first = room.take(Float32Array, 500);
  room.give(first);
  const second = room.take(Uint32Array, 500);
  assert.equal(second.buffer === first.buffer && second.byteOffset === first.byteOffset, true, "used again");
  assert.equal(room.take(Float32Array, 500).byteOffset === first.byteOffset, false, "by one at a time");
  room.give(second);
  room.letGo();
  assert.equal(room.take(Uint32Array, 500).buffer === first.buffer, false, "nothing is kept once let go");
}

// One caster of several parts is what Three.js merges of their places.
{
  const parts = [new THREE.BoxGeometry(1, 2, 3), new THREE.CylinderGeometry(0.1, 0.2, 4, 7).translate(0, 2, 0)];
  const bare = (g) => {
    const out = new THREE.BufferGeometry().setAttribute("position", g.attributes.position);
    return out.setIndex(g.index);
  };
  const flat = parts.map((g) => g.toNonIndexed());
  for (const [given, merged] of [
    [parts, mergeGeometries(parts.map(bare))],
    [flat, mergeGeometries(flat.map(bare))],
    [[parts[0], flat[1]], mergeGeometries([bare(parts[0]), bare(flat[1]).setIndex([...Array(84).keys()])])],
  ]) {
    const shadow = shadowGeometry(given);
    assert.equal(Object.keys(shadow.attributes).join(), "position");
    assert.equal(shadow.attributes.position.array.join(), merged.attributes.position.array.join());
    assert.equal(shadow.index?.array.constructor, merged.index?.array.constructor);
    assert.equal(shadow.index?.array.join(), merged.index?.array.join());
  }
}

// Silhouette parts merge into one mesh per material (test_500_render-surface_world.mjs covers more).
const identity = buildCityIdentity({ extent: [-700, -700, 300, 800] }, "saskatoon");
const bounds = (group) => {
  const box = new THREE.Box3();
  for (const mesh of group.children) {
    mesh.geometry.computeBoundingBox();
    box.union(mesh.geometry.boundingBox);
  }
  return box;
};
assert.equal(identity.userData.parts > 20, true, "the five river arches are among the parts");
assert.equal(Math.abs(bounds(identity).max.z + 1280 - 60) < 80, true);
const toronto = buildCityIdentity({ extent: [-100, -100, 100, 100] }, "toronto");
assert.equal(bounds(toronto).max.y > 190, true, "the needle still tops the skyline");
assert.equal(toronto.userData.decorative, true);
const house = buildBuildings({ pack: { buildings: [{ h: 8, pts: ring }] } });
const roofs = house.children.filter((mesh) => mesh.material.userData.surface === "roof");
assert.equal(roofs.length > 0, true);
assert.equal(
  roofs.every((mesh) => mesh.castShadow && mesh.receiveShadow),
  true,
);
assert.equal(house.userData.index.near(0, 0, 0), true);
console.log("World geometry, scenery, signs and street-light checks passed.");
