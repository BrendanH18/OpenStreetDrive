// Conifers (render/trees.js coniferGeometry, coniferForm; render/textures.js coniferNeedleData): layered,
// irregular branch tiers with a cut needle fringe, within the old triangle budget, in both detail
// levels and both render paths, drawn from each tree's key.
import assert from "node:assert/strict";
import { KITSILANO, THREE, loadMap, patched } from "./k2_render_world_env.mjs";

const trees = await import("../static/js/render/trees.js");
const { coniferNeedleData, CONIFER_FRINGE, LEAF_CUTOFF } = await import("../static/js/render/textures.js");
const { setMultiDraw } = await import("../static/js/render/batching.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { coniferGeometry, coniferForm, CONIFER_SLENDER } = trees;

const triangles = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

// --- budget: the stacked cones drew 226 triangles near and 51 far ---
const near = coniferGeometry(1),
  far = coniferGeometry(1, false);
assert.equal(triangles(near), 216, "six tiers of twelve sprays, two rings each");
assert.equal(triangles(far), 40, "five tiers of eight, one ring each");
assert.ok(triangles(near) <= 226 && triangles(far) <= 51, "no more triangles than the cones");

// One batch holds both levels: the same attributes, both indexed.
for (const g of [near, far]) {
  assert.deepEqual(Object.keys(g.attributes).sort(), ["color", "normal", "position", "uv"]);
  assert.ok(g.index, "indexed");
}

// --- the same variant every load; the variants differ ---
assert.deepEqual([...coniferGeometry(2).attributes.position.array], [...coniferGeometry(2).attributes.position.array]);
assert.notDeepEqual([...coniferGeometry(2).attributes.position.array], [...near.attributes.position.array]);

// --- shape: tiers ---
const p = near.attributes.position;
const radius = (i) => Math.hypot(p.getX(i), p.getZ(i));
let top = 0;
for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
assert.ok(top > 1.1 && top < 1.25, `the leader tops out at ${top.toFixed(3)}`);
// The rim vertices of each tier (12 apexes, 13 mid, 13 rim per tier): uneven reach, never level.
const perTier = 12 + 13 + 13;
const rims = [];
for (let t = 0; t < 6; t++) {
  const rim = [];
  for (let k = 0; k < 12; k++) rim.push(t * perTier + 12 + 13 + k);
  rims.push(rim);
  const reach = rim.map(radius);
  assert.ok(Math.max(...reach) / Math.min(...reach) > 1.1, `tier ${t} rim is scalloped into sprays`);
  const heights = rim.map((i) => p.getY(i));
  assert.ok(Math.max(...heights) - Math.min(...heights) > 0.03, `tier ${t} sprays droop unevenly`);
  // the mid ring arches above the straight line from the trunk to the rim
  const apexY = p.getY(t * perTier);
  const mid = t * perTier + 12;
  const rimY = p.getY(rim[0]);
  const along = radius(mid) / radius(rim[0]);
  assert.ok(p.getY(mid) > apexY + (rimY - apexY) * along, `tier ${t} branches arch`);
}
for (let t = 1; t < 6; t++) {
  const a = Math.atan2(p.getZ(rims[t][0]), p.getX(rims[t][0]));
  const b = Math.atan2(p.getZ(rims[t - 1][0]), p.getX(rims[t - 1][0]));
  const apart = Math.abs(((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  assert.ok(apart > 0.05, `tier ${t}'s sprays are turned from the tier below`);
  assert.ok(radius(rims[t][0]) < radius(rims[t - 1][0]) * 1.25, "each tier narrower than the one below");
}

// --- every face's upper side is its front, so the underside shades as an underside ---
const idx = near.index;
const a = new THREE.Vector3(),
  b = new THREE.Vector3(),
  c = new THREE.Vector3();
for (let f = 0; f < idx.count; f += 3) {
  a.fromBufferAttribute(p, idx.getX(f));
  b.fromBufferAttribute(p, idx.getX(f + 1));
  c.fromBufferAttribute(p, idx.getX(f + 2));
  const n = b.sub(a).cross(c.sub(a));
  assert.ok(n.y > 0, `face ${f / 3} faces up`);
}

// --- shading: normals out of the trunk and up once scaled; deep inside, lit tips ---
const nrm = near.attributes.normal,
  col = near.attributes.color;
for (let i = 0; i < nrm.count; i++) {
  // the tree's scale (r, hgt, r) turns a unit-space normal into (x / slender, y, z / slender)
  const w = new THREE.Vector3(nrm.getX(i) / CONIFER_SLENDER, nrm.getY(i), nrm.getZ(i) / CONIFER_SLENDER).normalize();
  assert.ok(w.y > 0.3 && w.y < 0.95, `normal ${i} leans up (${w.y.toFixed(2)})`);
  if (radius(i) > 0.05) assert.ok(w.x * p.getX(i) + w.z * p.getZ(i) > 0, `normal ${i} leans out of the trunk`);
}
for (let t = 0; t < 6; t++) {
  const inner = col.getX(t * perTier);
  const tips = rims[t].filter((_, k) => k % 2 === 0).map((i) => col.getX(i));
  assert.ok(Math.min(...tips) > inner * 1.6, `tier ${t}: tips lit, the trunk side in shade`);
}

// --- the needle fringe: tufts at the rim, solid needles inside ---
const tex = coniferNeedleData(128);
const alpha = (x, y) => tex.data[(y * tex.width + x) * 4 + 3];
const band = Math.ceil(CONIFER_FRINGE * tex.height);
let clear = 0,
  solid = 0;
for (let x = 0; x < tex.width; x++) {
  if (alpha(x, 0) < 128) clear++;
  else solid++;
  for (let y = band + 1; y < tex.height; y++) assert.equal(alpha(x, y), 255, "inside the fringe the tier is solid");
}
assert.ok(clear > tex.width * 0.3 && solid > 4, `the rim is cut into sprays (${solid} tips, ${clear} gaps)`);

// --- each tree's own form ---
const tree = { key: "c-1", size: 1, kind: "conifer", x: 0, y: 0 };
assert.deepEqual(coniferForm(tree), coniferForm({ ...tree }));
const slender = [];
for (let i = 0; i < 50; i++) {
  const { hgt, r } = coniferForm({ ...tree, key: `c-${i}` });
  assert.ok(hgt >= 8 && hgt <= 14);
  slender.push(r / hgt);
}
assert.ok(Math.min(...slender) >= CONIFER_SLENDER * 0.9 - 1e-9 && Math.max(...slender) <= CONIFER_SLENDER * 1.1 + 1e-9);
assert.ok(Math.max(...slender) - Math.min(...slender) > 0.02, "some trees are slimmer than others");

// --- both render paths, render-only and the same every build ---
const map = loadMap(KITSILANO);
const before = JSON.stringify(sceneryFor(map).trees);
setMultiDraw(false);
const chunked = trees.buildTrees(map);
setMultiDraw(true);
const batched = trees.buildTrees(map);
const again = trees.buildTrees(map);
setMultiDraw(false);
assert.equal(JSON.stringify(sceneryFor(map).trees), before, "the simulation's trees are untouched");
const conifers = sceneryFor(map).trees.filter((t) => t.kind === "conifer").length;
assert.ok(conifers > 10, `${conifers} conifers in Kitsilano`);
const needles = (group) => group.children.find((o) => o.name === "Street trees conifer");
const needleBatch = needles(batched);
assert.ok(needleBatch?.isBatchedMesh, "conifers stay in one batch");
assert.equal(needleBatch.instanceCount, conifers);
assert.equal(batched.children.filter((o) => o.isBatchedMesh).length, 4, "no new batch");
const m1 = new THREE.Matrix4(),
  m2 = new THREE.Matrix4(),
  c1 = new THREE.Color(),
  c2 = new THREE.Color();
for (let i = 0; i < conifers; i++) {
  assert.ok(needleBatch.getMatrixAt(i, m1).equals(needles(again).getMatrixAt(i, m2)), "placed from the key");
  assert.ok(needleBatch.getColorAt(i, c1).equals(needles(again).getColorAt(i, c2)), "tinted from the key");
}
const material = needleBatch.material;
assert.equal(material.vertexColors, true);
assert.equal(material.alphaTest, LEAF_CUTOFF);
assert.equal(material.userData.coverageEdges, true, "the fringe follows the view's coverage setting");
assert.equal(material.map.wrapS, THREE.RepeatWrapping, "the needles wrap around each tier");
assert.equal(needleBatch.customDepthMaterial.map, material.map, "shadows keep the fringe");
assert.equal(needleBatch.customDepthMaterial.alphaTest, LEAF_CUTOFF);
assert.match(patched(material).vertexShader, /uTime/, "the tiers still sway");
let chunkNeedles = 0;
chunked.traverse((o) => {
  if (o.isInstancedMesh && o.material.vertexColors && o.material.alphaTest) chunkNeedles += o.count;
});
assert.equal(chunkNeedles, conifers * 2, "the instanced path draws every conifer at both levels");
console.log(`conifers ok: ${conifers} trees, ${triangles(near)} / ${triangles(far)} triangles`);
