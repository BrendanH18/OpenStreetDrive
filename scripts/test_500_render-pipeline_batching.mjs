import "./render_actor_test_support.mjs";
import assert, { assertFields } from "./safe_assert.mjs";

const THREE = await import("three");
const {
  BatchBuilder,
  BatchCells,
  BatchLOD,
  batchStaticMeshes,
  conform,
  harmonize,
  mergeInstancedChunks,
  multiDrawAvailable,
  SceneBatch,
  setMultiDraw,
  splitGroups,
} = await import("../static/js/render/batching.js");
const { worldBounds } = await import("../static/js/render/pass-culling.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { buildTrees, TREE_DETAIL_M } = await import("../static/js/render/trees.js");
const { buildParkedCars, hideParkedCar, restoreParkedCar } = await import("../static/js/render/cars.js");
const { streetLook } = await import("../static/js/render/car-body.js");
const { levelCounts, projectionScale, setLodScale, SHADOW_ONLY_LAYER } = await import("../static/js/render/lod.js");
const { PARKED_DETAIL_M } = await import("../static/js/render/parked-batch.js");
const { buildStreetSigns } = await import("../static/js/render/signs.js");

// The flag follows the renderer's extensions, or a boolean.
assert.equal(multiDrawAvailable(), false);
assert.equal(setMultiDraw({ extensions: { has: (name) => name === "WEBGL_multi_draw" } }), true);
assert.equal(setMultiDraw({ extensions: { has: () => false } }), false);
assert.equal(setMultiDraw(null), false);
assert.equal(setMultiDraw(true), true);
setMultiDraw(false);

// splitGroups: one geometry per group, indexed or not.
const box = new THREE.BoxGeometry(); // indexed, six groups
const faces = splitGroups(box);
assert.equal(faces.length, 6);
assert.equal(
  faces.every((g) => g.getIndex().count === 6 && g.getAttribute("position") === box.getAttribute("position")),
  true,
);
const flat = box.toNonIndexed();
flat.clearGroups();
flat.addGroup(0, 12, 0);
flat.addGroup(12, 24, 1);
const grouped = flat.clone();
const colors = new Uint8Array(flat.getAttribute("position").count * 4);
colors.set([17, 127, 255, 64], 12 * 4);
grouped.setAttribute("color", new THREE.Uint8BufferAttribute(colors, 4, true));
grouped.setAttribute("rgb", new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(colors, 4), 3, 1, true));
const [first, rest] = splitGroups(grouped);
assert.equal(first.getAttribute("position").count, 12);
assert.equal(rest.getAttribute("position").count, 24);
assert.equal(first.getIndex(), null);
assert.equal(rest.getAttribute("position").getX(0), flat.getAttribute("position").getX(12));
assert.equal(rest.getAttribute("color").normalized, true);
assert.deepEqual([...rest.getAttribute("color").array.slice(0, 4)], [17, 127, 255, 64]);
assert.deepEqual([...rest.getAttribute("rgb").array.slice(0, 3)], [127, 255, 64]);
assert.equal(splitGroups(new THREE.PlaneGeometry())[0] instanceof THREE.BufferGeometry, true);

// harmonize: common attributes only, and a trivial index wherever another shape is indexed.
const withColor = new THREE.PlaneGeometry();
withColor.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(12), 3));
const unindexed = new THREE.CylinderGeometry(1, 1, 1, 5).toNonIndexed();
const [a, b] = harmonize([withColor, unindexed]);
assert.deepEqual(Object.keys(a.attributes).sort(), ["normal", "position", "uv"]);
assert.deepEqual(Object.keys(b.attributes).sort(), ["normal", "position", "uv"]);
assert.equal(b.getIndex().count, unindexed.getAttribute("position").count);
assert.equal(b.getIndex().getX(7), 7);
assert.equal(a.getAttribute("position") === withColor.getAttribute("position"), true, "views share buffers");
// conform: a shape joins an existing batch with exactly that batch's attributes and indexing.
const joined = conform(a, unindexed); // (an indexed batch of position, normal and uv)
assert.deepEqual(Object.keys(joined.attributes).sort(), ["normal", "position", "uv"]);
assert.equal(joined.getIndex().count, unindexed.getAttribute("position").count);
assert.equal(joined.getAttribute("uv") === unindexed.getAttribute("uv"), true, "views share buffers");
const bare = new THREE.BufferGeometry();
bare.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(9), 3));
assert.equal(conform(a, bare), null, "a shape without one of the batch's attributes cannot join it");
assert.equal(conform(b.toNonIndexed(), withColor), null, "nor an indexed shape an unindexed batch");
assert.equal(conform(flat, unindexed).getIndex(), null);

// SceneBatch culls from cached bounds and typed arrays and sends one entry per shape: the same draws as
// Three's own culling (which sends one per instance), for any camera and after instances move, change
// shape, hide, go or join. Blended instances keep their order too.
{
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const shapes = [new THREE.BoxGeometry(2, 1, 4), new THREE.SphereGeometry(1.5, 6, 4).translate(1, 2, 0)];
  const pair = [THREE.BatchedMesh, SceneBatch].map((Batch) => {
    const mesh = new Batch(400, 400, 2000, new THREE.MeshStandardMaterial());
    mesh.sortObjects = false;
    return mesh;
  });
  const both = (change) => pair.map(change);
  const ids = shapes.map((shape) => both((mesh) => mesh.addGeometry(shape))[0]);
  const pose = () =>
    new THREE.Matrix4().compose(
      new THREE.Vector3(random() * 300 - 150, random() * 20, random() * 300 - 150),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(random(), random() * 6, random())),
      new THREE.Vector3(0.5 + random(), 0.5 + random(), 0.5 + random()),
    );
  const place = (i) => {
    const matrix = pose();
    both((mesh) => mesh.setMatrixAt(i, matrix));
  };
  for (let i = 0; i < 350; i++) {
    both((mesh) => mesh.addInstance(ids[i % 2]));
    place(i);
  }
  both((mesh) => {
    mesh.position.set(10, 0, -5);
    mesh.rotation.y = 0.3;
    mesh.updateMatrixWorld();
  });
  const wide = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 120),
    sun = new THREE.OrthographicCamera(-40, 40, 40, -40, 1, 200);
  // What each entry draws, as [index start, index count, instance id] for every instance.
  const list = (mesh, camera) => {
    mesh._updateDrawParameters(camera, mesh.geometry, mesh.material);
    const ids = mesh._indirectTexture.image.data;
    const draws = [];
    for (let entry = 0; entry < mesh._multiDrawCount; entry++) {
      const runs = mesh._multiDrawInstances;
      for (let k = 0; k < (runs ? runs[entry] : 1); k++)
        draws.push([mesh._multiDrawStarts[entry], mesh._multiDrawCounts[entry], ids[runs ? ids[entry] + k : entry]]);
    }
    return draws.map((draw) => draw.join());
  };
  const sameDraws = (when) => {
    let partial = 0;
    for (const camera of [wide, sun])
      for (let turn = 0; turn < 8; turn++) {
        camera.position.set(random() * 100 - 50, 5 + random() * 30, random() * 100 - 50);
        camera.lookAt(random() * 100 - 50, 0, random() * 100 - 50);
        camera.updateMatrixWorld();
        for (const transparent of [true, false]) {
          both((mesh) => (mesh.material.transparent = transparent));
          const [three, own] = both((mesh) => list(mesh, camera));
          if (!transparent) for (const draws of [three, own]) draws.sort();
          assert.deepEqual(own, three, when);
        }
        assert.ok(pair[1]._multiDrawCount <= 3, "one entry per shape");
        if (pair[1].drawnInstances > 0 && pair[1].drawnInstances < 340) partial++;
      }
    assert.equal(partial > 8, true, "the cameras see part of the batch");
  };
  sameDraws("as built");
  for (let i = 0; i < 350; i += 3) place(i);
  sameDraws("after instances move");
  for (let i = 0; i < 350; i += 5) both((mesh) => mesh.setGeometryIdAt(i, ids[(i + 1) % 2]));
  for (let i = 0; i < 350; i += 7) both((mesh) => mesh.setVisibleAt(i, false));
  sameDraws("after shapes and visibility change");
  both((mesh) => mesh.deleteInstance(12));
  both((mesh) => mesh.addInstance(ids[1]));
  sameDraws("after an instance is replaced");
  const third = both((mesh) => mesh.addGeometry(new THREE.BoxGeometry(9, 9, 9)))[0];
  for (let i = 1; i < 350; i += 11) both((mesh) => mesh.setGeometryIdAt(i, third));
  both((mesh) => mesh.setInstanceCount(500));
  both((mesh) => mesh.addInstance(third));
  sameDraws("after a shape joins and the batch grows");
}

// BatchBuilder: exact capacity, colours, hidden shape-less instances.
const material = new THREE.MeshStandardMaterial();
const small = new THREE.BoxGeometry(1, 1, 1),
  big = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
const red = new THREE.Color(1, 0, 0);
function fixtureBuilder() {
  const builder = new BatchBuilder(material, { name: "fixture", castShadow: true });
  assert.equal(builder.add(small, new THREE.Matrix4().makeTranslation(5, 0, 0), red), 0);
  assert.equal(builder.add(big, new THREE.Matrix4()), 1);
  assert.equal(builder.add(null, new THREE.Matrix4()), 2);
  return builder;
}
const builder = fixtureBuilder();
const batch = builder.build();
assert.equal(builder.build() === batch, true, "building twice returns the same batch");
assert.equal(batch.isBatchedMesh && batch.name === "fixture" && batch.castShadow, true);
assertFields(batch, { maxInstanceCount: 3, sortObjects: false });
assert.equal(batch.getVisibleAt(0) && batch.getVisibleAt(1) && !batch.getVisibleAt(2), true);
assert.equal(batch.getColorAt(0, new THREE.Color()).equals(red), true);
assert.equal(batch.getMatrixAt(0, new THREE.Matrix4()).elements[12], 5);
assert.equal(batch.userData.geometryIds.size, 2);
assert.equal(new BatchBuilder(material).build(), null);

// A sliced build can pause with other batches being built between its steps. It must never
// publish a partial batch or pick up another builder's bounds, ids or instance transforms.
const sliced = fixtureBuilder();
const steps = sliced.buildSteps();
let part = steps.next();
let pauses = 0;
while (!part.done) {
  assert.equal(sliced.batch === undefined, true);
  const other = new BatchBuilder(material);
  other.add(big, new THREE.Matrix4().makeTranslation(100, 200, 300));
  other.build();
  part = steps.next();
  pauses++;
}
assert.ok(pauses >= 2, "preparing, copying and measuring the geometry can run in separate slices");
const built = part.value;
assert.equal(sliced.build() === built, true);
assert.ok(built.boundingBox.equals(batch.boundingBox) && built.boundingSphere.equals(batch.boundingSphere));
assert.deepEqual(built.geometry.getAttribute("position").array, batch.geometry.getAttribute("position").array);
assert.deepEqual(built.geometry.index.array, batch.geometry.index.array);
assert.equal(built.instanceCount, batch.instanceCount);
for (let i = 0; i < batch.instanceCount; i++) {
  const id = batch.getGeometryIdAt(i);
  assert.equal(built.getGeometryIdAt(i), id);
  assert.deepEqual(built.getGeometryRangeAt(id), batch.getGeometryRangeAt(id));
  assert.equal(built.getVisibleAt(i), batch.getVisibleAt(i));
  assert.ok(built.getMatrixAt(i, new THREE.Matrix4()).equals(batch.getMatrixAt(i, new THREE.Matrix4())));
  assert.ok(built.getColorAt(i, new THREE.Color()).equals(batch.getColorAt(i, new THREE.Color())));
}

// The neighbourhood straddles both axes. A cell centred at the origin can draw all four
// quadrants together, but still splits larger maps for coarse camera culling.
const cells = new BatchCells(100);
const centre = cells.at("k", material, 0, 0);
for (const x of [-49, 49]) {
  for (const z of [-49, 49]) assert.equal(cells.at("k", material, x, z) === centre, true);
}
assert.equal(cells.at("k", material, 50, 0) === centre, false);
assert.equal(cells.at("k", material, 0, -51) === centre, false);
assert.equal(cells.at("j", material, 0, 0) === centre, false);

// BatchLOD: levels with hysteresis, photo mode, hiding.
const lodBuilder = new BatchBuilder(material);
const shapes = [new THREE.BoxGeometry(), new THREE.SphereGeometry(), new THREE.ConeGeometry()];
for (const shape of shapes) lodBuilder.shape(shape);
const parts = [
  { builder: lodBuilder, id: lodBuilder.add(shapes[0], new THREE.Matrix4()), levels: shapes },
  { builder: lodBuilder, id: lodBuilder.add(shapes[0], new THREE.Matrix4()), levels: [shapes[0], shapes[0], null] },
];
lodBuilder.build();
const lod = new BatchLOD([
  [10, 12],
  [100, 110],
]);
assert.equal(lod.isLOD && lod.autoUpdate === false, true);
const index = lod.addObject(0, 0, parts);
const ids = lodBuilder.batch.userData.geometryIds;
const camera = new THREE.PerspectiveCamera();
const view = (x, photo = false) => {
  camera.position.set(x, 0, 0);
  lod.update(camera, photo);
  return [lodBuilder.batch.getGeometryIdAt(0), lodBuilder.batch.getVisibleAt(1)];
};
assert.deepEqual(view(5), [ids.get(shapes[0]), true]);
assert.deepEqual(view(11), [ids.get(shapes[0]), true], "inside the hysteresis band");
assert.deepEqual(view(13), [ids.get(shapes[1]), true]);
assert.deepEqual(view(11), [ids.get(shapes[1]), true], "coming back needs the inward limit");
assert.deepEqual(view(9), [ids.get(shapes[0]), true]);
assert.deepEqual(view(500), [ids.get(shapes[2]), false], "a part without a far shape is hidden");
assert.deepEqual(view(5), [ids.get(shapes[0]), true], "a camera snap settles in one update");
assert.deepEqual(view(50, true), [ids.get(shapes[0]), true], "photo mode keeps the closest level");
assert.deepEqual(view(500, true), [ids.get(shapes[2]), false], "photo detail still stops at the far limit");
assert.deepEqual(view(50), [ids.get(shapes[1]), true]);
lod.setHidden(index, true);
assert.equal(lodBuilder.batch.getVisibleAt(0) || lodBuilder.batch.getVisibleAt(1), false);
assert.deepEqual(view(5), [ids.get(shapes[1]), false], "hidden objects stay hidden as their level changes");
lod.setHidden(index, false);
assert.deepEqual(view(5.2), [ids.get(shapes[0]), true]);

// Trees: the batches hold the same placements, colours and both detail levels as the chunks.
const fixture = {};
const placements = sceneryFor(fixture);
for (let i = 0; i < 40; i++)
  placements.trees.push({
    x: (i % 8) * 140 - 500,
    y: Math.floor(i / 8) * 160 - 300,
    kind: i % 5 === 0 ? "conifer" : i % 7 === 0 ? "plum" : "street",
    size: 0.8 + (i % 3) * 0.2,
    key: `tree-${i}`,
  });
const chunked = buildTrees(fixture);
const treeInstances = (root) => {
  root.updateMatrixWorld(true);
  const out = [];
  const m = new THREE.Matrix4(),
    color = new THREE.Color();
  root.traverseVisible((o) => {
    if (!o.isInstancedMesh && !o.isBatchedMesh) return;
    for (let i = 0; i < (o.instanceCount ?? o.count); i++) {
      o.getMatrixAt(i, m).premultiply(o.matrixWorld);
      o.getColorAt(i, color);
      out.push([o.material.id, ...m.elements, color.r, color.g, color.b].join(","));
    }
  });
  return out.sort();
};
setMultiDraw(true);
const batched = buildTrees(fixture);
assert.equal(batched.userData.batched, true);
assert.equal(batched.name, "Street trees");
const batches = batched.children.filter((o) => o.isBatchedMesh);
const treeLod = batched.children.find((o) => o.isLOD);
assert.equal(treeLod.objects.length, 40);
const countsFor = (group) =>
  group.children
    .filter((child) => child.isLOD)
    .flatMap(levelCounts)
    .reduce((a, b) => a + b, 0);
assert.equal(countsFor(chunked), 40, "one instance per tree, including conifers");
assert.equal(countsFor(batched), 40);
assert.deepEqual(treeInstances(batched), treeInstances(chunked), "every trunk, limb and crown keeps its pose and tint");
assert.equal(batches.length, 2, "trees on both sides of the map centre share a batch of wood and one of leaves");
assert.equal(new Set(batches.map((o) => o.name)).size, 2);
const crownBatch = batches.find((o) => o.name === "Street trees crown");
assert.equal(crownBatch.customDepthMaterial?.isMeshDepthMaterial, true, "leaves keep their swaying shadow caster");
assert.equal(
  batches.every((o) => o.castShadow),
  true,
);
assert.equal(crownBatch.userData.geometryIds.size >= 3, true, "detailed crowns and the distant ones");
// Detail follows each tree's own distance.
const tree = treeLod.objects[0];
camera.position.set(tree.x, 3, tree.z);
treeLod.update(camera);
assert.equal(tree.level, 0);
for (const [k, [, outward]] of TREE_DETAIL_M.entries()) {
  camera.position.set(tree.x + outward + 5, 3, tree.z);
  treeLod.update(camera);
  assert.equal(tree.level, k + 1);
  assert.equal(
    tree.parts.every((p) =>
      p.ids[k + 1] < 0 ? !p.batch.getVisibleAt(p.id) : p.batch.getGeometryIdAt(p.id) === p.ids[k + 1],
    ),
    true,
    "every part takes its distant shape, or none",
  );
}
// The wind sways batched leaves and their shadows like instanced ones.
const shader = {
  uniforms: {},
  vertexShader: THREE.ShaderLib.standard.vertexShader,
  fragmentShader: THREE.ShaderLib.standard.fragmentShader,
};
crownBatch.material.onBeforeCompile(shader, null);
assert.ok(shader.vertexShader.includes("vec3 treePos = batchingMatrix[3].xyz;"));
setMultiDraw(false);

// Parked cars: one batch per part and cell, hide and restore through the same handles.
const cars = Array.from({ length: 12 }, (_, i) => ({
  id: `parked_${i}`,
  x: i * 30,
  y: -(i % 3) * 9,
  psi: (i % 4) * 0.7,
  color: 0x335577 + i * 4000,
  style: i,
}));
const legacy = buildParkedCars(cars);
assert.equal(legacy.userData.batched, undefined);
setMultiDraw(true);
const parked = buildParkedCars(cars);
setMultiDraw(false);
assert.equal(parked.userData.batched && parked.userData.count === 12, true);
const parkedBatches = parked.children.filter((o) => o.isBatchedMesh);
assert.deepEqual([...new Set(parkedBatches.map((o) => o.name.replace("Parked cars ", "")))].sort(), [
  "glass",
  "paint",
  "shadow",
  "trim",
]);
assert.equal(parkedBatches.length, 4, "the fixture fits one cell");
const paintBatch = parkedBatches.find((o) => o.name === "Parked cars paint");
assert.equal(paintBatch.instanceCount, 12);
assert.equal(
  paintBatch.getColorAt(3, new THREE.Color()).getHex() === new THREE.Color(cars[3].color).getHex(),
  true,
  "each car keeps its paint",
);
assert.equal(parkedBatches.filter((o) => o.castShadow).length, 1, "one combined silhouette per shadow pass");
const handle = parked.userData.instances.get(cars[5]);
const carLod = parked.children.find((o) => o.isLOD);
const car = carLod.objects[handle.index];
const visibleParts = () => car.parts.filter((p) => p.batch.getVisibleAt(p.id)).length;
// Paint, glass, trim, rear and front wheel pairs, shadow.
const axles = car.parts.slice(3, 5);
assert.equal(axles.length, 2);
for (const { batch, ids } of axles) {
  assert.equal(batch.name, "Parked cars trim");
  assert.equal(new Set(ids.slice(0, 3)).size, 3, "spokes, flat spokes and discs");
  assert.equal(ids[2], ids[3], "both distant levels use discs");
}
for (const [level, distance] of [3, 20, 40, PARKED_DETAIL_M[1] + 50].entries()) {
  camera.position.set(cars[5].x + distance, 1.5, -cars[5].y);
  carLod.update(camera);
  assert.equal(car.level, level);
  assert.equal(visibleParts(), 6);
  for (const { batch, id, ids } of axles)
    assert.equal(batch.getGeometryIdAt(id), ids[level], `wheels at ${distance} m`);
}
hideParkedCar(handle);
assert.equal(visibleParts(), 0);
camera.position.set(cars[5].x + 3, 1.5, -cars[5].y);
carLod.update(camera);
assert.equal(visibleParts(), 0, "a car that pulled out stays hidden when the camera comes close");
restoreParkedCar(handle);
assert.equal(visibleParts(), 6);
const neighbour = parked.userData.instances.get(cars[6]);
assert.equal(carLod.objects[neighbour.index].hidden, false);
// Same placement as the chunked parked cars.
const pose = new THREE.Matrix4();
paintBatch.getMatrixAt(5, pose);
const position = new THREE.Vector3().setFromMatrixPosition(pose);
assert.deepEqual([position.x, position.y, position.z], [cars[5].x, 0, -cars[5].y]);
// Compare the same stationary car across both rendering paths.
for (const multiDraw of [false, true]) {
  setMultiDraw(multiDraw);
  const single = buildParkedCars([cars[0]]);
  const controller = single.children.find((o) => o.isLOD);
  const instance = single.userData.instances.get(cars[0]);
  const levels = (distance, photo = false, projection = 1) => {
    camera.position.set(distance, 0, 0);
    camera.updateMatrixWorld();
    controller.update(camera, photo, projection);
    return levelCounts(controller);
  };
  assert.deepEqual(levels(20), [0, 1, 0, 0]);
  setLodScale(controller, 2);
  assert.deepEqual(levels(20), [1, 0, 0, 0], "scaled inward wheel limit");
  assert.deepEqual(levels(30), [1, 0, 0, 0], "scaled outward wheel limit");
  setLodScale(controller, 1);
  assert.deepEqual(levels(30), [0, 1, 0, 0]);
  assert.deepEqual(levels(35), [0, 0, 1, 0]);
  assert.deepEqual(levels(30), [0, 0, 1, 0], "shell holds inside its hysteresis band");
  assert.deepEqual(levels(25), [0, 1, 0, 0]);
  assert.deepEqual(levels(45, true), [1, 0, 0, 0]);
  assert.deepEqual(levels(500, true), [0, 0, 0, 1]);
  assert.deepEqual(levels(5), [1, 0, 0, 0], "one camera jump");
  setLodScale(controller, 0.25);
  assert.deepEqual(levels(60), [0, 0, 0, 1]);
  setLodScale(controller, 1);
  assert.deepEqual(levels(60), [0, 0, 1, 0], "stationary body picks up the new distance");
  assert.deepEqual(levels(200), [0, 0, 0, 1]);
  const farShadow = single.getObjectByName(multiDraw ? "Parked cars shadow" : "Distant parked car shadow");
  assert.ok(farShadow.castShadow && !farShadow.receiveShadow && farShadow.layers.mask === 1 << SHADOW_ONLY_LAYER);
  assert.ok(multiDraw ? farShadow.getVisibleAt(0) : farShadow.visible && farShadow.count === 1);
  const lens = new THREE.PerspectiveCamera(58, 1.6);
  const projected = (zoom, height) => {
    lens.zoom = zoom;
    lens.updateProjectionMatrix();
    return levels(45, false, projectionScale(lens, height));
  };
  assert.deepEqual(projected(1, 900), [0, 0, 1, 0]);
  assert.deepEqual(projected(2, 900), [0, 1, 0, 0], "telephoto picks up more detail");
  assert.deepEqual(projected(2, 450), [0, 0, 1, 0], "pixel size changes at the same position");
  hideParkedCar(instance);
  assert.deepEqual(levels(60), [0, 0, 0, 0]);
  assert.deepEqual(levels(4), [0, 0, 0, 0]);
  restoreParkedCar(instance);
  assert.deepEqual(levels(4), [1, 0, 0, 0]);
  // A close and a distant sedan in the same cell must select independently.
  const pair = [cars[0], { ...cars[0], id: "second", x: 55 }];
  const fleet = buildParkedCars(pair);
  const detail = fleet.children.find((o) => o.isLOD);
  const proxies = fleet.getObjectsByProperty("name", multiDraw ? "Parked cars shadow" : "Parked car shadow");
  assert.equal(proxies.length, 1);
  for (const proxy of proxies) {
    assert.ok(proxy.castShadow && !proxy.receiveShadow && proxy.layers.mask === 1 << SHADOW_ONLY_LAYER);
    assert.ok(!proxy.layers.test(camera.layers));
  }
  const contact = fleet.getObjectByName("Parked tire contact");
  const first = fleet.userData.instances.get(pair[0]);
  assert.ok(contact.isInstancedMesh && contact.count === 2 && !contact.castShadow && contact.layers.mask === 2);
  const { CAR } = await import("../static/js/sim/vehicle.js");
  contact.getMatrixAt(1, pose);
  assert.ok(Math.abs(pose.elements[12] - (55 + CAR.length / 2 - CAR.rearOverhang)) < 1e-5);
  assert.ok(Math.abs(pose.elements[13] - 0.02) < 1e-5);
  fleet.updateMatrixWorld(true);
  detail.update(camera);
  assert.deepEqual(levelCounts(detail), [1, 0, 1, 0]);
  hideParkedCar(first);
  for (const proxy of proxies) {
    if (multiDraw) assert.equal(proxy.getVisibleAt(0), false);
    else {
      assert.equal(proxy.count, 1);
      proxy.getMatrixAt(0, pose);
      assert.equal(pose.elements[12], 55, "the neighbour replaces the vacated shadow slot");
      assert.ok(worldBounds(proxy).radius < 5, "the emptied half of a cell no longer casts");
    }
  }
  detail.update(camera);
  contact.getMatrixAt(0, pose);
  assert.equal(pose.determinant(), 0);
  contact.getMatrixAt(1, pose);
  assert.equal(pose.determinant(), 1);
  assert.deepEqual(levelCounts(detail), [0, 0, 1, 0]);
  restoreParkedCar(first);
  for (const proxy of proxies) {
    if (multiDraw) assert.equal(proxy.getVisibleAt(0), true);
    else {
      assert.equal(proxy.count, 2);
      proxy.getMatrixAt(1, pose);
      assert.equal(pose.elements[12], 0, "a replay restores the shadow");
      assert.ok(worldBounds(proxy).radius > 27, "restoring a car expands the proxy bounds before culling");
    }
  }
  detail.update(camera);
  contact.getMatrixAt(0, pose);
  assert.equal(pose.determinant(), 1);
  assert.deepEqual(levelCounts(detail), [1, 0, 1, 0]);
}
setMultiDraw(false);
// Exercise swaps at the head, middle and tail of all active buffers. A
// camera cut and a replay restore can happen without an intervening draw.
{
  // (cars of one look, which share a set of instances)
  const { key } = streetLook("swap0", 1);
  const ids = Array.from({ length: 400 }, (_, i) => `swap${i}`).filter((id) => streetLook(id, 1).key === key);
  const list = Array.from({ length: 31 }, (_, i) => ({
    id: ids[i],
    style: 1,
    x: 9 * i,
    y: 0,
    psi: 0.01 * i,
    color: 0x331200 + 5 * i,
  }));
  const fleet = buildParkedCars(list);
  const detail = fleet.children.find((o) => o.isLOD);
  const handles = list.map((car) => fleet.userData.instances.get(car));
  const hidden = new Set();
  const matrix = new THREE.Matrix4(),
    paint = new THREE.Color();
  for (let pass = 0; pass < 55; pass++) {
    const index = (pass * 17) % list.length;
    if (pass < 23) {
      hideParkedCar(handles[index]);
      hidden.add(index);
    } else {
      restoreParkedCar(handles[index]);
      hidden.delete(index);
    }
    camera.position.set((pass * 51) % 275, 2, 0);
    detail.update(camera, pass % 9 === 0);
    assert.equal(
      detail.levelCounts().reduce((n, k) => n + k, 0),
      list.length - hidden.size,
    );
    for (const group of detail.sets) {
      assert.equal(group.visible, group.cars.length > 0);
      for (const mesh of group.children) {
        const per = mesh.instanceMatrix.count / list.length;
        assert.equal(mesh.count, group.cars.length * per);
        assert.equal(mesh.visible, group.visible);
        assert.ok(mesh.instanceMatrix.updateRanges.length <= 1);
        if (!mesh.instanceColor) continue;
        for (let slot = 0; slot < mesh.count; slot++) {
          const i = group.cars[slot];
          assert.equal(group.slots[i], slot);
          assert.ok(!hidden.has(i) && group.levels.includes(detail.objects[i].level));
          mesh.getMatrixAt(slot, matrix);
          mesh.getColorAt(slot, paint);
          assert.equal(matrix.elements[12], list[i].x);
          assert.equal(paint.getHex(), list[i].color);
        }
      }
    }
  }
  assert.equal(hidden.size, 0);
}
// Static chunk meshes: one batch per material and render state; anything else stays put.
const staticGroup = () => {
  const group = new THREE.Group();
  group.name = "Roads";
  const road = new THREE.MeshStandardMaterial(),
    paint = new THREE.MeshStandardMaterial();
  const chunk = (material, x, order = 0) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10).translate(x, 0, 0), material);
    mesh.renderOrder = order;
    mesh.matrixAutoUpdate = false;
    mesh.layers.set(1);
    return mesh;
  };
  const moving = new THREE.Mesh(new THREE.BoxGeometry(), road); // updates its own transform
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(), paint, 3);
  group.add(chunk(road, 0, -30), lamps, chunk(road, 100, -30), chunk(paint, 0, -20), chunk(paint, 50, -20), moving);
  group.add(chunk(road, 200, -10)); // same material, another layer order: its own batch (of one: kept)
  return { group, road, paint, moving, lamps };
};
const off = staticGroup();
assert.equal(batchStaticMeshes(off.group).children.length, 7, "without multi-draw nothing changes");
setMultiDraw(true);
const on = staticGroup();
const sourceGeometry = on.group.children[0].geometry;
let released = 0;
sourceGeometry.addEventListener("dispose", () => released++);
batchStaticMeshes(on.group);
setMultiDraw(false);
const kinds = on.group.children.map((o) =>
  o.isBatchedMesh ? `batch ${o.renderOrder} ${o.instanceCount}` : o.isInstancedMesh ? "InstancedMesh" : o.type,
);
assert.deepEqual(kinds, ["batch -30 2", "InstancedMesh", "batch -20 2", "Mesh", "Mesh"]);
assert.equal(on.group.children[0].layers.mask, 2, "the mirror-skip layer carries over");
assert.equal(on.group.children[0].material === on.road && on.group.children[2].material === on.paint, true);
assert.equal(on.group.children.includes(on.moving) && on.group.children.includes(on.lamps), true);
assert.equal(released, 1, "copied source geometry is released");
assert.equal(on.group.children[0].userData.geometryIds.size, 0, "a static batch releases its references too");
assert.equal(on.group.children[0].parent === on.group, true);

// The shadow pass combines opaque hardware across materials, never the cut-out sign faces.
// Compare triangle positions including the instance transform of each street lamp.
{
  const { buildRoads } = await import("../static/js/render/roads.js");
  const map = { edges: new Map() };
  const scenery = sceneryFor(map);
  scenery.stopSigns.push({ x: 8, y: -5, heading: 0.2 });
  scenery.signals.push({
    inter: { id: "i" },
    a: { group: "A" },
    e: { lane_offsets: [1.8] },
    x: 10,
    y: 5,
    poleLat: 4,
    heading: 1,
  });
  scenery.lamps.push({ x: 95, y: 13, lx: 95, ly: 13, h: 8.4, heading: -0.5, tall: true });
  setMultiDraw(true);
  const { group } = buildRoads(map);
  setMultiDraw(false);
  const depth = group.getObjectByName("Street hardware shadows");
  assert.ok(depth?.isBatchedMesh && depth.castShadow && depth.layers.mask === 1 << SHADOW_ONLY_LAYER);
  assert.equal(depth.userData.geometryIds.size, 0);
  assert.equal(depth.instanceCount, 3, "one caster each for the signal mast, sign and street lamp");
  assert.ok(group.getObjectByName("Sign faces").castShadow);
  const parts = [
    "Signal poles",
    "Signal housings",
    "Signal backplates",
    "Sign posts",
    "Sign backs",
    "Street light poles",
    "Street light heads",
  ];
  const hardware = parts.map((name) => group.getObjectByName(name));
  assert.ok(hardware.every((mesh) => mesh && !mesh.castShadow));
  const triangles = (mesh) => {
    const {
      index,
      attributes: { position },
    } = mesh.geometry;
    const transform = new THREE.Matrix4();
    const result = [];
    for (let i = 0; i < (mesh.instanceCount ?? 1); i++) {
      if (mesh.isBatchedMesh) mesh.getMatrixAt(i, transform);
      const { start, count } = mesh.isBatchedMesh
        ? mesh.getGeometryRangeAt(mesh.getGeometryIdAt(i))
        : { start: 0, count: index?.count ?? position.count };
      const at = (k) =>
        new THREE.Vector3()
          .fromBufferAttribute(position, index ? index.getX(k) : k)
          .applyMatrix4(transform)
          .toArray();
      for (let k = start; k < start + count; k += 3) result.push([at(k), at(k + 1), at(k + 2)].join(","));
    }
    return result;
  };
  const visible = hardware.flatMap(triangles).sort();
  const cast = triangles(depth).sort();
  assert.equal(cast.length, visible.length);
  assert.ok(
    cast.every((triangle, i) => triangle === visible[i]),
    "every opaque triangle casts once",
  );
  const light = new THREE.OrthographicCamera(-12, 12, 12, -12, 1, 80);
  light.position.set(95, 35, -13);
  light.up.set(0, 0, -1);
  light.lookAt(95, 0, -13);
  light.updateMatrixWorld();
  depth.onBeforeShadow({}, group, light, light, depth.geometry, depth.material);
  assert.equal(depth.drawnInstances, 1, "the lamp casts without drawing the distant sign and signal");
  const fallback = buildRoads(map).group;
  assert.ok(
    !fallback.getObjectByName(depth.name) &&
      parts.slice(0, 5).every((name) => fallback.getObjectByName(name).castShadow),
  );
  assert.equal(fallback.children.filter((o) => o.isInstancedMesh && o.castShadow).length, 2, "lamp pole and head");
}

// Instanced chunks collapse to one plate mesh per atlas page and one shared post mesh.
const brokenSigns = {};
sceneryFor(brokenSigns).streetSigns.push({ text: "Broken", x: NaN });
assert.deepEqual(buildStreetSigns(brokenSigns).userData, { signCount: 0 });
const signMap = {};
const signPlacements = sceneryFor(signMap);
for (let i = 0; i < 60; i++)
  signPlacements.streetSigns.push({
    x: i * 40,
    y: (i % 4) * 300,
    z: 2.4,
    heading: i,
    text: `Street ${i % 9}`,
    width: 2,
    height: 0.4,
  });
const signRows = (root) => {
  const plates = [],
    posts = [];
  const m = new THREE.Matrix4();
  for (const o of root.children) {
    const uv = o.geometry.getAttribute("signUv");
    const speed = o.geometry.getAttribute("speedPlate");
    for (let i = 0; i < o.count; i++) {
      const matrix = o.getMatrixAt(i, m).elements.join(",");
      if (uv) plates.push([matrix, o.material.id, uv.getX(i), uv.getY(i), uv.getZ(i), uv.getW(i), speed.getX(i)]);
      else posts.push(matrix);
    }
  }
  return { plates, posts };
};
const checkSignMerge = (pages) => {
  const signs = buildStreetSigns(signMap);
  const before = signRows(signs);
  assert.ok(signs.children.length > 4, "the fixture spans several chunks");
  assert.equal(before.plates.length, signPlacements.streetSigns.length);
  assert.equal(signs.userData.atlasPages, pages);
  mergeInstancedChunks(signs);
  assert.equal(signs.children.length, pages + 1);
  assert.ok(signs.children.every((o) => o.isInstancedMesh));
  assert.equal(signs.children[1].geometry.hasAttribute("signUv"), false, "posts follow the first page");
  assert.deepEqual(signRows(signs), before, "each instance keeps its order, pose and label");
  assert.equal(signs.userData.signCount, signPlacements.streetSigns.length);
  assert.equal(signs.children[1].count, signPlacements.streetSigns.length);
};
checkSignMerge(1);
for (let i = 0; i < 123; i++)
  signPlacements.streetSigns.push({ ...signPlacements.streetSigns[i % 60], text: String(i), speed: true });
checkSignMerge(2);
