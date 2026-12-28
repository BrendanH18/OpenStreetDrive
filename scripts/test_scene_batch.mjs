import "./render_actor_test_support.mjs";
import { readFileSync } from "node:fs";
import assert from "./safe_assert.mjs";
const THREE = await import("three");
const { BatchSite, RUN_INDEX, RUNS_PATCHED, SceneBatch, shareSites, SITE_MIN } = await import(
  "../static/js/render/scene-batch.js"
);

// 1. Three still has what is patched: a changed release must fail here, not draw every instance alone.
assert.equal(RUNS_PATCHED, true, "the batching shader chunk reads runs");
assert.equal(THREE.ShaderChunk.batching_pars_vertex.includes(RUN_INDEX), true);
assert.equal(THREE.ShaderChunk.batching_pars_vertex.split("float getIndirectIndex(").length, 2, "defined once");
const three = readFileSync(new URL("../static/vendor/three/build/three.module.js", import.meta.url), "utf8");
for (const call of ["multiDrawArraysInstancedWEBGL", "multiDrawElementsInstancedWEBGL"])
  assert.equal(three.includes(call), true, `the vendored renderer calls ${call} (vendor/three/README.md)`);
assert.equal(three.includes("object._multiDrawInstances ?? null"), true, "the renderer takes a batch's run lengths");

let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const COUNT = 900;
const poses = Array.from({ length: COUNT }, () =>
  new THREE.Matrix4().makeRotationY(random() * 6).setPosition(random() * 900 - 450, random() * 4, random() * 900 - 450),
);
const build = (shapes, placed = poses, material = new THREE.MeshBasicMaterial()) => {
  const batch = new SceneBatch(placed.length, 4000, 12000, material);
  const ids = shapes.map((shape) => batch.addGeometry(shape));
  batch.userData.big = batch.addGeometry(big); // (a detail level nothing draws yet)
  placed.forEach((pose, i) => batch.setMatrixAt(batch.addInstance(ids[i % ids.length]), pose));
  return { batch, ids };
};
const box = new THREE.BoxGeometry(2, 1, 4),
  ball = new THREE.SphereGeometry(1.5, 6, 4),
  tall = new THREE.BoxGeometry(1, 9, 1).translate(0, 4.5, 0),
  big = new THREE.SphereGeometry(12, 6, 4);

const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 350);
const look = (turn) => {
  camera.position.set(random() * 600 - 300, 3 + random() * 40, random() * 600 - 300);
  camera.rotation.set(-0.1, turn * 0.8, 0, "YXZ");
  camera.updateMatrixWorld();
};
// The instances a batch draws for the camera, read back in the order the shader reads them.
const drawOrder = (batch) => {
  batch._updateDrawParameters(camera, batch.geometry, batch.material);
  const ids = batch._indirectTexture.image.data;
  const list = [];
  for (let entry = 0; entry < batch._multiDrawCount; entry++)
    for (let k = 0; k < batch._multiDrawInstances[entry]; k++) list.push(ids[ids[entry] + k]);
  assert.equal(list.length, batch.drawnInstances);
  return list;
};
const drawn = (batch) => drawOrder(batch).sort((a, b) => a - b);

// A far chunk can draw a subset of an existing shape. Grow its index without
// copying the vertices, both at startup and after switching presets.
for (const capacity of [128, 65536]) {
  const batch = new SceneBatch(2, capacity, 72, new THREE.MeshBasicMaterial());
  const shape = box.clone();
  shape.setAttribute("normal", new THREE.Int8BufferAttribute(new Int8Array(24 * 4).fill(64), 4, true));
  const a = batch.addGeometry(shape);
  const b = batch.addGeometry(shape);
  batch.addInstance(a);
  batch.addInstance(b);
  const old = batch.geometry;
  const initial = [...old.index.array];
  let disposed = 0;
  old.addEventListener("dispose", () => disposed++);
  const [first, second] = batch.addShapes([
    { shape: a, corners: [2, 1, 0] },
    { shape: b, corners: [0, 1, 2] },
  ]);
  assert.equal(disposed, 1, "the previous GPU bindings are retired");
  const { attributes, index } = batch.geometry;
  for (const [name, attr] of Object.entries(old.attributes)) {
    assert.ok(attributes[name] !== attr, "upload state belongs to the new geometry");
    assert.ok(attributes[name].array === attr.array, `${name} keeps the original vertex array`);
    assert.equal(attributes[name].itemSize, attr.itemSize);
    assert.equal(attributes[name].normalized, attr.normalized);
  }
  assert.equal(index.array.BYTES_PER_ELEMENT, capacity > 65535 ? 4 : 2);
  assert.deepEqual([...index.array], [...initial, 2, 1, 0, 24, 25, 26]);
  assert.equal(batch._geometryInfo[first].start, 72);
  assert.equal(batch._geometryInfo[second].start, 75);
  // A later addition can still grow both buffers through Three.
  const [next] = batch.addShapes([shape]);
  assert.equal(batch._geometryInfo[next].start, 78);
  assert.ok(batch.geometry.attributes.position.array !== attributes.position.array);
  assert.deepEqual([...batch.geometry.index.array.slice(0, 78)], [...index.array]);
}

// 2. One entry for each shape in view, whatever the number of instances.
{
  const { batch } = build([box, ball, tall]);
  camera.position.set(0, 900, 0);
  camera.rotation.set(-Math.PI / 2, 0, 0);
  camera.far = 2000;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  assert.equal(drawn(batch).length > 600, true, "most of the batch is in view from above");
  assert.equal(batch._multiDrawCount, 3);
  camera.far = 350;
  camera.updateProjectionMatrix();
}

// 3. Parts of the same objects share a site. It keeps every instance that culling each part alone
// keeps, and what it adds is another part of an object that is in view.
{
  const flat = [build([box, ball]).batch, build([tall]).batch];
  const shared = [build([box, ball]), build([tall])];
  const other = build(
    [box],
    poses.map((pose) => pose.clone().setPosition(0, 0, 0)),
  ).batch;
  const few = build([box], poses.slice(0, SITE_MIN - 1)).batch;
  const sites = shareSites([shared[0].batch, other, shared[1].batch, few, null]);
  assert.equal(sites.length, 2, "one site per set of poses");
  assert.equal(shared[0].batch.site === shared[1].batch.site, true);
  assert.equal(other.site === shared[0].batch.site, false);
  assert.equal(few.site, null, "a small batch tests its instances one by one");
  const check = (when) => {
    let partial = 0;
    for (let turn = 0; turn < 12; turn++) {
      look(turn);
      const want = flat.map(drawn);
      const union = new Set(want.flat());
      const got = shared.map(({ batch }) => drawn(batch));
      assert.deepEqual(got[0], got[1], `${when}: every part of an object is drawn or none`);
      const kept = new Set(got[0]);
      assert.equal(
        [...union].every((i) => kept.has(i)),
        true,
        `${when}: nothing in view is lost`,
      );
      assert.equal(kept.size <= union.size * 1.1 + 4, true, `${when}: ${kept.size} drawn for ${union.size} in view`);
      if (kept.size > 0 && kept.size < COUNT) partial++;
    }
    assert.equal(partial > 8, true, "the cameras see part of the batch");
  };
  check("as built");
  // A level of detail changes the shape an instance draws: the site stays, and grows to hold it.
  const swapped = [flat[0], shared[0].batch];
  for (const batch of swapped) for (let i = 0; i < COUNT; i += 4) batch.setGeometryIdAt(i, batch.userData.big);
  assert.equal(swapped[1].site === shared[1].batch.site, true);
  check("after a shape grows");
  for (const batch of swapped) for (let i = 0; i < COUNT; i += 3) batch.setVisibleAt(i, false);
  look(2);
  assert.equal(
    drawn(swapped[1]).some((i) => i % 3 === 0),
    false,
    "a hidden instance is not drawn",
  );
  // An instance that moves leaves the cell it was laid out in, so the batch goes back to flat culling.
  shared[1].batch.setMatrixAt(5, poses[6]);
  flat[1].setMatrixAt(5, poses[6]);
  assert.equal(shared[1].batch.site, null);
  look(5);
  assert.deepEqual(drawn(shared[1].batch), drawn(flat[1]));
}

// 4. Blended instances are drawn in instance order, so a run ends where the shape changes.
{
  const material = new THREE.MeshBasicMaterial({ transparent: true });
  const { batch } = build([box, ball], poses.slice(0, 300), material);
  new BatchSite([batch]);
  for (let i = 0; i < 300; i += 1) batch.setGeometryIdAt(i, i < 100 ? 0 : 1);
  look(1);
  const order = drawOrder(batch);
  assert.equal(order.length > 5, true);
  assert.equal(batch._multiDrawCount <= 2, true);
  assert.equal(
    order.every((id, k) => k === 0 || id > order[k - 1]),
    true,
  );
  // All visible, with the same shape on either side of a different one.
  const alternating = build([box, ball], Array(3).fill(new THREE.Matrix4()), material).batch;
  new BatchSite([alternating]);
  camera.position.set(0, 0, 60);
  camera.rotation.set(0, 0, 0);
  camera.updateMatrixWorld();
  assert.deepEqual(drawOrder(alternating), [0, 1, 2]);
  assert.equal(alternating._multiDrawCount, 3);
  assert.deepEqual([...alternating._multiDrawInstances.slice(0, 3)], [1, 1, 1]);
}

// 5. The indirect texture holds an entry and an id for every instance, and sends only those in use.
{
  const { batch } = build([box]);
  const { width, height } = batch._indirectTexture.image;
  assert.equal(width * height >= COUNT * 2, true);
  look(3);
  drawn(batch);
  const sent = batch._indirectTexture.updateRanges.reduce((sum, range) => sum + range.count, 0) / 4;
  assert.equal(sent, batch.drawnInstances + batch._multiDrawCount);
  batch.setInstanceCount(COUNT * 3);
  assert.equal(batch._indirectTexture.image.data.length >= COUNT * 6, true, "room after the batch grows");
  look(3);
  assert.equal(drawn(batch).length, batch.drawnInstances);
}

// 6. A list longer than a row of the indirect texture is sent a row at a time.
{
  const many = 5000;
  const { batch } = build([box, ball], Array(many).fill(new THREE.Matrix4()));
  camera.position.set(0, 0, 60);
  camera.rotation.set(0, 0, 0);
  camera.updateMatrixWorld();
  const list = drawn(batch);
  assert.equal(list.length === many && list.every((id, i) => id === i), true);
  const { width } = batch._indirectTexture.image;
  const ranges = batch._indirectTexture.updateRanges.map(({ start, count }) => [start / 4, count / 4]);
  assert.equal(ranges.length, Math.ceil((many + 2) / width));
  assert.equal(
    ranges.every(([start, count]) => Math.floor(start / width) === Math.floor((start + count - 1) / width)),
    true,
  );
  assert.equal(
    ranges.reduce((sum, [, count]) => sum + count, 0),
    many + 2,
  );
}

// 7. A copy draws the same instances but owns its writable lists and poses.
{
  const { batch } = build([box, ball]);
  batch.setColorAt(0, new THREE.Color(0xff0000));
  batch.setVisibleAt(3, false);
  const copy = new SceneBatch(1, 24, 36, batch.material).copy(batch);
  look(4);
  assert.deepEqual(drawn(copy), drawn(batch));
  const ids = batch._indirectTexture.image.data;
  const first = ids[0];
  assert.equal(copy.getColorAt(0, new THREE.Color()).getHex(), 0xff0000);
  copy.setColorAt(0, new THREE.Color(0x00ff00));
  copy.setMatrixAt(0, new THREE.Matrix4().makeTranslation(999, 0, 0));
  copy._indirectTexture.image.data[0]++;
  assert.equal(batch.getColorAt(0, new THREE.Color()).getHex(), 0xff0000);
  assert.equal(batch.getMatrixAt(0, new THREE.Matrix4()).elements[12], Math.fround(poses[0].elements[12]));
  assert.equal(ids[0], first);
  const wire = new THREE.MeshBasicMaterial({ wireframe: true });
  batch.perObjectFrustumCulled = false;
  const listed = () => {
    batch._updateDrawParameters(camera, batch.geometry, wire);
    return Array.from({ length: batch._multiDrawCount }, (_, entry) => ids[ids[entry]]);
  };
  const once = listed();
  assert.equal(once.length, COUNT - 1);
  assert.deepEqual(listed(), once);
}

// 8. A batch with a deleted instance gets no site, and still draws every other instance in view.
{
  const { batch } = build([box]);
  look(2);
  const before = drawn(batch);
  const gone = before[0];
  batch.deleteInstance(gone);
  assert.equal(batch.instanceCount >= SITE_MIN, true);
  assert.equal(shareSites([batch]).length, 0);
  assert.equal(batch.site, null);
  assert.deepEqual(
    drawn(batch),
    before.filter((id) => id !== gone),
  );
}
