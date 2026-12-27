// Changing tree detail must preserve the silhouette. Roof snow should cost nothing in dry weather.
import { KITSILANO, THREE, loadMap, patched } from "./k2_render_world_env.mjs";
import assert from "./safe_assert.mjs";

const { TREE_COLUMNS, TREE_PICTURES, treeAtlasLevels } = await import("../static/js/paint/tree-atlas.js");
const { setMultiDraw } = await import("../static/js/render/batching.js");
const { buildBuildings } = await import("../static/js/render/buildings.js");
const { farDetail } = await import("../static/js/render/far-detail.js");
const { RoofSnow } = await import("../static/js/render/roof-snow.js");
const { BAND, SPECIES, VARIANTS } = await import("../static/js/render/tree-shapes.js");
const { treeLevels } = await import("../static/js/render/tree-geometry.js");
const { buildTrees, buildTreeGround, drawnTrees, speciesOf } = await import("../static/js/render/trees.js");
const { WeatherView, snowable } = await import("../static/js/render/weather.js");
const { YardKit } = await import("../static/js/render/yard-kit.js");
const { yardStyle } = await import("../static/js/render/yard-styles.js");

const triangles = (g) => (g ? g.index.count / 3 : 0);
const faces = (g) => Array.from({ length: triangles(g) }, (_, t) => [0, 1, 2].map((i) => g.index.getX(3 * t + i)));
const at = (attribute, i) => new THREE.Vector3().fromBufferAttribute(attribute, i);
const LEAFY = Object.keys(SPECIES).filter((name) => !SPECIES[name].conifer);

// --- species ---
// (the reach of the crown in five bands of its height, and its size on the street)
const outline = (name) => {
  const p = treeLevels("crown", name)[0].attributes.position;
  const bands = Array(5).fill(0);
  for (let i = 0; i < p.count; i++) {
    const k = Math.max(0, Math.min(4, Math.floor((p.getY(i) + 1.2) / 0.48)));
    bands[k] = Math.max(bands[k], Math.hypot(p.getX(i), p.getZ(i)));
  }
  const { spread, reach } = SPECIES[name];
  return [...bands.map((r) => r * spread), reach];
};
for (const a of LEAFY)
  for (const b of LEAFY)
    if (a < b) {
      const [p, q] = [outline(a), outline(b)];
      const apart = Math.max(...p.map((v, i) => Math.abs(v - q[i])));
      assert.ok(apart > 0.12, `${a} and ${b} differ in outline (${apart.toFixed(2)})`);
    }

// --- no pop: a level's cards end as the next level's begin ---
function cardCorners({ attributes: { position, aLeaf } }) {
  const corners = [];
  for (let i = 0; i < position.count; i++) {
    const offset = at(aLeaf, i);
    if (offset.lengthSq() === 0) continue; // shade inside a clump
    corners.push({ point: at(position, i), offset, code: aLeaf.getW(i) });
  }
  return corners;
}
function checkSwitch(levels, k, label) {
  const current = cardCorners(levels[k]);
  const next = cardCorners(levels[k + 1]);
  const kept = [];
  for (const { point, offset, code } of current) {
    assert.equal(code >= BAND / 2, k === 1, `${label}: level ${k} turns at its own distance`);
    const size = code - k * BAND;
    if (size !== 0) kept.push(point.addScaledVector(offset, size - 1));
  }
  assert.ok(next.length > 0 && kept.length < current.length, `${label}: only some of level ${k}'s cards shrink away`);
  assert.equal(kept.length, next.length, `${label}: every corner of level ${k + 1} survives the switch`);
  for (const [i, point] of kept.entries())
    assert.ok(point.distanceTo(next[i].point) < 1e-4, `${label}: corner ${i} jumps after level ${k}`);
}
for (const name of [...LEAFY, "pine"])
  for (let variant = 0; variant < VARIANTS; variant++) {
    const levels = treeLevels("crown", name, variant);
    for (let k = 0; k < 2; k++) checkSwitch(levels, k, `${name} ${variant}`);
    if (!SPECIES[name].conifer) checkSwitch(treeLevels("crown", name, variant, true), 0, `winter ${name} ${variant}`);
  }

// A spruce trunk uses the same tubes as branches. Both triangles of each side must face out.
for (const [level, trunk] of treeLevels("trunk", "spruce").entries()) {
  const { position, normal } = trunk.attributes;
  assert.ok(triangles(trunk) > 0);
  for (const face of faces(trunk)) {
    const [a, b, c] = face.map((i) => at(position, i));
    const [u, v, w] = face.map((i) => at(normal, i));
    assert.ok(b.sub(a).cross(c.sub(a)).dot(u.add(v).add(w)) > 0, `spruce trunk level ${level}, face ${face}`);
  }
}

// --- bare in snow ---
for (const name of Object.keys(SPECIES))
  for (const part of ["trunk", "limbs", "crown"]) {
    const [summer, winter] = [false, true].map((snow) => treeLevels(part, name, 0, snow));
    if (SPECIES[name].conifer || part === "trunk") assert.ok(summer === winter, `${name}: its ${part} keeps its shape`);
    else if (part === "crown")
      for (let k = 0; k < 3; k++)
        assert.ok(triangles(winter[k]) < triangles(summer[k]) * 0.6, `${name}: twigs, not leaves, at level ${k}`);
    else assert.ok(triangles(winter[0]) > triangles(summer[0]), `${name}: more of its limbs show`);
  }
const cost = (name, winter, level) =>
  ["trunk", "limbs", "crown"].reduce((n, part) => n + triangles(treeLevels(part, name, 0, winter)[level]), 0);
for (const name of LEAFY) {
  for (const winter of [false, true]) {
    const [near, middle, far] = [0, 1, 2].map((level) => cost(name, winter, level));
    assert.ok(near <= 800 && middle <= 420 && far <= 80, `${name}: ${near} / ${middle} / ${far} triangles`);
  }
  const low = (winter) =>
    ["trunk", "limbs", "crown"].reduce((n, p) => n + triangles(treeLevels(p, name, 0, winter).low), 0);
  for (const winter of [false, true])
    assert.ok(low(winter) <= cost(name, winter, 2) * 0.7, `${name}: a lighter preset's is plainer`);
}

const map = loadMap(KITSILANO);
const kinds = new Set(drawnTrees(map).map(speciesOf));
assert.equal(kinds.size, Object.keys(SPECIES).length, "Kitsilano has every species");
const camera = new THREE.PerspectiveCamera(58, 1.6, 0.1, 2000);
const { x, y } = drawnTrees(map)[900];
camera.position.set(x + 5, 3, -y);
camera.updateMatrixWorld();
// Every tree's shapes as numbers: each instance's triangles and where it stands.
const picture = (group) => {
  group.traverse((o) => o.isLOD && o.update(camera, false, 1));
  const counts = new Map();
  let total = 0;
  const m = new THREE.Matrix4();
  group.traverseVisible((o) => {
    if (!o.isMesh) return;
    for (let i = 0; i < (o.isBatchedMesh ? o.instanceCount : o.count); i++) {
      if (o.isBatchedMesh && !o.getVisibleAt(i)) continue;
      const info = o.isBatchedMesh ? o._geometryInfo[o.getGeometryIdAt(i)] : { count: o.geometry.index.count };
      const { radius } = o.isBatchedMesh
        ? o.getBoundingSphereAt(o.getGeometryIdAt(i), new THREE.Sphere())
        : (o.geometry.boundingSphere ?? o.geometry);
      o.getMatrixAt(i, m);
      const row = `${info.count}:${radius.toFixed(4)}:${m.elements.map((v) => v.toFixed(3)).join()}`;
      counts.set(row, (counts.get(row) ?? 0) + 1);
      total++;
    }
  });
  return { counts, total };
};
const differ = (a, b) => {
  let shared = 0;
  for (const [row, count] of a.counts) shared += Math.min(count, b.counts.get(row) ?? 0);
  return Math.max(a.total, b.total) - shared;
};
for (const multi of [true, false]) {
  setMultiDraw(multi);
  const layout = multi ? "with multi-draw" : "without multi-draw";
  const trees = buildTrees(map);
  if (multi) {
    const { fragmentShader } = patched(trees.getObjectByName("Street trees crown").material);
    const track = fragmentShader.match(/#define SNOW_TRACK .*/)[0].replaceAll(/\s/g, "");
    const mask = track.match(/1\.0-smoothstep\(([\d.]+),([\d.]+),abs\(fract\(vMapUv\.x\*([\d.]+)\)-0\.5\)\)/);
    assert.ok(mask, "conifer snow fades with distance from the centre of its atlas cell");
    const [, inner, outer, columns] = mask.map(Number);
    assert.ok(inner < outer, "smoothstep requires ascending edges");
    const retained = (u) => 1 - THREE.MathUtils.smoothstep(Math.abs(((u * columns) % 1) - 0.5), inner, outer);
    for (const [col] of [TREE_PICTURES.bough, TREE_PICTURES.tuft]) {
      assert.equal(retained((col + 0.5) / TREE_COLUMNS), 1);
      assert.equal(retained(col / TREE_COLUMNS), 0);
    }
  }
  const leafy = picture(trees),
    bare = picture(buildTrees(map, { winter: true }));
  assert.ok(differ(leafy, bare) > leafy.total / 4, `${layout}: the seasons differ`);
  for (const [start, name, first, second] of [
    [false, "snow", leafy, bare],
    [true, "dry", bare, leafy],
  ]) {
    const group = buildTrees(map, { winter: start });
    assert.equal(differ(picture(group), first), 0);
    group.userData.onWeather(name);
    assert.equal(differ(picture(group), second), 0, `${layout}: ${name} is a fresh load in ${name}`);
    group.userData.onWeather("rain");
    assert.equal(differ(picture(group), leafy), 0, `${layout}: leaves in the rain`);
    group.userData.onWeather("snow");
    assert.equal(differ(picture(group), bare), 0, `${layout}: and bare again`);
  }
}
setMultiDraw(true);

// --- the leaves' edges ---
// A texel outside a leaf still colours the edge beside it (filtering, mip levels): black ones draw a dark rim.
treeAtlasLevels()
  .slice(0, 4)
  .forEach(({ data }, level) => {
    let black = 0;
    for (let i = 0; i < data.length; i += 4) if (!data[i + 3] && data[i] + data[i + 1] + data[i + 2] < 30) black++;
    assert.equal(black, 0, `level ${level} of the trees' atlas has black texels round its leaves`);
  });

// --- snow over a surface's own colours ---
{
  const { fragmentShader } = patched(snowable(new THREE.MeshStandardMaterial({ vertexColors: true }), "roof"));
  const own = fragmentShader.indexOf("#include <color_fragment>"),
    snow = fragmentShader.indexOf("mix(diffuseColor.rgb, snowColor");
  assert.ok(own > 0 && snow > own, "a red roof carries white snow");
}

// --- the yards ---
{
  const SUMMER = -1,
    SNOW = 2,
    STEMS = 3;
  const kit = new YardKit(yardStyle("kitsilano"));
  const marks = (kind, v, level = 0) => new Set(kit.levels(kind, v)[level].attributes.soft.array);
  for (const kind of ["picket", "iron", "board", "shed", "bins", "bench", "table"])
    assert.ok(marks(kind, 0).has(SNOW), `snow lies on a ${kind}`);
  for (let v = 0; v < 8; v++) {
    assert.ok(marks("border", v).has(SUMMER) && marks("border", v).has(STEMS), "a bed dies back to dry stems");
    assert.ok(marks("low", v).has(SUMMER));
  }
}

// --- the roofs ---
{
  const buildings = buildBuildings(map);
  const { roofSnow } = buildings.userData;
  const { loads } = roofSnow;
  const houses = buildings.userData.shapes.filter((b) => b.pitched).length;
  const scene = new THREE.Scene().add(roofSnow, buildTreeGround(map));
  const view = { scene, quality: "high", camera, atmosphere: null };
  const weather = new WeatherView(view);
  weather.setParticles = () => {};
  weather.apply("dry");
  assert.equal(roofSnow.children.length, 0, "nothing is made before it snows");
  weather.apply("snow");
  assert.equal(roofSnow.children.length, 1, "one draw for all the roofs");
  const batch = roofSnow.batch,
    p = batch.geometry.attributes.position;
  let all = 0,
    low = Infinity;
  for (const { count } of batch._geometryInfo) all += count / 3;
  for (let i = 0; i < p.count; i++) low = Math.min(low, p.getY(i));
  assert.ok(all > houses * 10 && all < houses * 80, `${all} triangles on ${houses} houses`);
  assert.ok(low > 2, `the lowest is over a porch (${low.toFixed(2)} m)`);
  assert.equal(batch.castShadow, false);
  const shown = () => roofSnow.cells.filter((cell) => cell.shown).length;
  roofSnow.update(camera);
  const near = shown();
  assert.ok(near > 0 && near < roofSnow.cells.length, "the far roofs do without");
  roofSnow.setFarDetail(farDetail("low"));
  roofSnow.update(camera);
  assert.ok(shown() < near, "sooner on a lighter preset");
  const litter = scene.getObjectByName("Fallen leaves");
  assert.equal(roofSnow.visible, true);
  assert.equal(litter.visible, false, "fallen leaves are buried");
  weather.apply("dry");
  assert.equal(roofSnow.visible, false);
  assert.equal(litter.visible, true);
  assert.equal(roofSnow.children.length, 1, "kept for the next snow");

  // A drive makes it a roof at a time once it is open (main.js): the same snow, and a snowfall part-way finishes it.
  const sliced = new RoofSnow(loads);
  const steps = sliced.steps();
  for (let i = 0; i < loads.length / 2; i++) steps.next();
  assert.equal(sliced.children.length, 0, "nothing to draw half-way");
  sliced.userData.onWeather("snow");
  assert.equal(sliced.children.length, 1);
  assert.equal(steps.next().done, true, "nothing is left for the slices to do");
  assert.equal(sliced.children.length, 1, "and it is not made twice");
  const q = sliced.batch.geometry.attributes.position;
  let same = p.count === q.count;
  for (let i = 0; same && i < p.array.length; i++) same = p.array[i] === q.array[i];
  assert.ok(same, "the same shapes either way");
  const { attributes, index } = sliced.batch.geometry;
  const bytes = [...Object.values(attributes), index].reduce((sum, a) => sum + a.array.byteLength, 0);
  assert.ok(bytes < 12e6, `the snow on the roofs takes ${(bytes / 1e6).toFixed(1)} MB`);
  console.log(`snow on the roofs: ${(bytes / 1e6).toFixed(1)} MB`);
}
process.exit(0);
