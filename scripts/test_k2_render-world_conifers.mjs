// Conifers (render/tree-shapes.js, render/trees.js coniferForm): spruces of drooping boughs and pines of flat
// plates on a bare stem, within their triangle budgets, in every level of detail and both render paths, drawn from
// each tree's key.
import assert from "node:assert/strict";
import { KITSILANO, THREE, loadMap, patched } from "./k2_render_world_env.mjs";

const trees = await import("../static/js/render/trees.js");
const { SPECIES, treeSolids } = await import("../static/js/render/tree-shapes.js");
const { treeLevels } = await import("../static/js/render/tree-geometry.js");
const { LEAF_CUTOFF } = await import("../static/js/render/textures.js");
const { setMultiDraw } = await import("../static/js/render/batching.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { coniferForm, speciesOf, CONIFER_SLENDER } = trees;

const KINDS = Object.keys(SPECIES).filter((name) => SPECIES[name].conifer);
assert.deepEqual(KINDS, ["spruce", "pine"]);
const triangles = (g) => (g ? g.index.count / 3 : 0);
const whole = (name) =>
  [0, 1, 2].map((k) => ["trunk", "limbs", "crown"].reduce((n, part) => n + triangles(treeLevels(part, name)[k]), 0));

// --- budget ---
for (const name of KINDS) {
  const [near, middle, far] = whole(name);
  assert.ok(near <= 700 && middle <= 400 && far <= 80, `${name}: ${near} / ${middle} / ${far} triangles`);
  assert.ok(near > middle && middle > far, `${name} gets plainer`);
  for (const g of treeLevels("crown", name)) {
    assert.deepEqual(Object.keys(g.attributes).sort(), ["aLeaf", "color", "normal", "position", "uv"]);
    assert.ok(g.index, "indexed, so one batch holds every level");
  }
}

// --- the same shapes on every load; the variants differ ---
const again = await import("../static/js/render/tree-shapes.js?again");
const places = (make, name, variant) => [...make("crown", name, variant, false)[0].attributes.position];
for (const name of KINDS) {
  assert.deepEqual(places(treeSolids, name, 1), places(again.treeSolids, name, 1), `${name} is the same every load`);
  assert.notDeepEqual(places(treeSolids, name, 1), places(treeSolids, name, 0), `${name} has variants`);
}

// --- their outlines ---
// (how far the foliage reaches from the stem in each tenth of the height)
const reach = (name) => {
  const p = treeLevels("crown", name)[0].attributes.position;
  const bands = Array(11).fill(0);
  for (let i = 0; i < p.count; i++) {
    const band = Math.max(0, Math.min(10, Math.floor(p.getY(i) * 10)));
    bands[band] = Math.max(bands[band], Math.hypot(p.getX(i), p.getZ(i)));
  }
  return bands;
};
const spruce = reach("spruce"),
  pine = reach("pine");
assert.ok(spruce[1] > 0.75 && spruce[1] < 1.15, `a spruce is widest at its foot (${spruce[1].toFixed(2)})`);
for (const [low, high] of [
  [1, 4],
  [4, 7],
  [7, 9],
])
  assert.ok(spruce[high] < spruce[low] * 0.85, `it narrows from ${low * 10}% to ${high * 10}% of its height`);
assert.equal(Math.max(...pine.slice(0, 2)), 0, "a pine's stem is bare below");
assert.ok(Math.max(...pine.slice(5, 9)) > 0.7, "and its plates spread above");

// --- shading: a spruce's normals lean up and out of the stem once scaled; dark at the heart, light at the tips ---
{
  const { position: p, normal: n, color } = treeLevels("crown", "spruce")[0].attributes;
  let heart = 0,
    hearts = 0,
    tips = 0,
    tip = 0;
  for (let i = 0; i < p.count; i++) {
    const w = new THREE.Vector3(n.getX(i) / CONIFER_SLENDER, n.getY(i), n.getZ(i) / CONIFER_SLENDER).normalize();
    assert.ok(w.y > 0.3, `normal ${i} leans up (${w.y.toFixed(2)})`);
    const r = Math.hypot(p.getX(i), p.getZ(i));
    if (p.getY(i) > 0.5) continue;
    if (r < 0.35) [heart, hearts] = [heart + color.getX(i), hearts + 1];
    if (r > 0.6) [tips, tip] = [tips + color.getX(i), tip + 1];
  }
  assert.ok(tips / tip > (heart / hearts) * 1.4, "tips lit, the heart in shade");
}

// --- each tree's own form ---
const tree = { key: "c-1", size: 1, kind: "conifer", x: 0, y: 0 };
assert.deepEqual(coniferForm(tree), coniferForm({ ...tree }));
const slender = [],
  kinds = new Set();
for (let i = 0; i < 50; i++) {
  const { hgt, r } = coniferForm({ ...tree, key: `c-${i}` });
  assert.ok(hgt >= 8 && hgt <= 14);
  slender.push(r / hgt);
  kinds.add(speciesOf({ ...tree, key: `c-${i}` }));
}
assert.deepEqual([...kinds].sort(), ["pine", "spruce"]);
assert.ok(Math.min(...slender) >= CONIFER_SLENDER * 0.9 - 1e-9 && Math.max(...slender) <= CONIFER_SLENDER * 1.1 + 1e-9);
assert.ok(Math.max(...slender) - Math.min(...slender) > 0.02, "some trees are slimmer than others");

// --- both render paths, render-only and the same every build ---
const map = loadMap(KITSILANO);
const before = JSON.stringify(sceneryFor(map).trees);
setMultiDraw(false);
const chunked = trees.buildTrees(map);
setMultiDraw(true);
const batched = trees.buildTrees(map);
const rebuilt = trees.buildTrees(map);
setMultiDraw(false);
assert.equal(JSON.stringify(sceneryFor(map).trees), before, "the simulation's trees are untouched");
const all = sceneryFor(map).trees;
const conifers = all.filter((t) => t.kind === "conifer").length;
assert.ok(conifers > 10, `${conifers} conifers in Kitsilano`);
const crowns = (group) => group.children.find((o) => o.name === "Street trees crown");
const batch = crowns(batched);
assert.ok(batch?.isBatchedMesh, "conifers share the leaves' batch");
assert.equal(batch.instanceCount, all.length);
assert.equal(batched.children.filter((o) => o.isBatchedMesh).length, 2, "wood and leaves");
const m1 = new THREE.Matrix4(),
  m2 = new THREE.Matrix4(),
  c1 = new THREE.Color(),
  c2 = new THREE.Color();
let same = 0;
for (let i = 0; i < batch.instanceCount; i++)
  if (
    batch.getMatrixAt(i, m1).equals(crowns(rebuilt).getMatrixAt(i, m2)) &&
    batch.getColorAt(i, c1).equals(crowns(rebuilt).getColorAt(i, c2))
  )
    same++;
assert.equal(same, all.length, "placed and tinted from the key");
const { material, customDepthMaterial } = batch;
assert.equal(material.vertexColors, true);
assert.equal(material.alphaTest, LEAF_CUTOFF);
assert.equal(material.userData.coverageEdges, true, "the needles follow the view's coverage setting");
assert.equal(customDepthMaterial.map, material.map, "shadows keep the gaps");
assert.equal(customDepthMaterial.alphaTest, LEAF_CUTOFF);
assert.match(patched(material).vertexShader, /uTime/, "the boughs sway");
const needles = new Set(KINDS.flatMap((name) => treeLevels("crown", name)));
let drawn = 0;
chunked.traverse((o) => {
  if (o.isInstancedMesh && needles.has(o.geometry)) drawn += o.count;
});
assert.equal(drawn, conifers * 2, "the instanced path draws every conifer at both levels");
console.log(`conifers ok: ${conifers} trees, spruce ${whole("spruce").join(" / ")}, pine ${whole("pine").join(" / ")}`);
