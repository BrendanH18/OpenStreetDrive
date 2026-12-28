// Uploaded arrays can be released only if drawing, culling and statistics still work on both batching
// paths.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { KITSILANO, loadMap, THREE } from "./k2_render_world_env.mjs";
import assert from "./safe_assert.mjs";

// Have V8 finish freeing the buffers before reading their byte count.
setFlagsFromString("--expose-gc --no-concurrent-array-buffer-sweeping");
const collect = runInNewContext("gc");

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { batchBuildings, buildBuildings } = await import("../static/js/render/buildings.js");
const { buildParkedCars } = await import("../static/js/render/cars.js");
const { farDetail } = await import("../static/js/render/far-detail.js");
const { IndexedGeoBuilder, Room } = await import("../static/js/render/geo.js");
const { estimateGPUMemory } = await import("../static/js/render/gpu-memory.js");
const { inspectScene } = await import("../static/js/render/scene-inspection.js");

const map = loadMap(KITSILANO);
const low = farDetail("low");
const MB = 1e6;
const held = () => {
  // V8's background compiler can keep the last batch's source meshes (13 MB of hedges) alive
  // across collections. Finish those jobs first so we measure only what the scene keeps.
  setFlagsFromString("--allow-natives-syntax");
  runInNewContext("%FinalizeOptimization()");
  setFlagsFromString("--no-allow-natives-syntax");
  for (let i = 0; i < 3; i++) collect(); // (one pass can leave an array whose geometry it has just freed)
  return process.memoryUsage().arrayBuffers / MB;
};
const lodsOf = (root) => {
  const lods = [];
  root.traverse((o) => o.isLOD && lods.push(o));
  return lods;
};
const attributesOf = (geometry) => [geometry.index, ...Object.values(geometry.attributes)].filter(Boolean);
const bytesOf = (geometry) => attributesOf(geometry).reduce((sum, a) => sum + a.array.byteLength, 0);
// Three uploads each attribute once, then only when its version increases.
const uploaded = new WeakMap();
const send = (root) =>
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const attribute of attributesOf(o.geometry)) {
      if (uploaded.get(attribute) >= attribute.version) continue;
      uploaded.set(attribute, attribute.version);
      attribute.onUploadCallback();
    }
  });
const keptOf = (root, counts = (o) => o.isMesh) => {
  let bytes = 0;
  root.traverse((o) => {
    if (counts(o)) bytes += bytesOf(o.geometry);
  });
  return bytes / MB;
};

// 1. A builder that is done.
{
  const make = () => {
    const b = new IndexedGeoBuilder({ colors: true, floats: true, attributes: { aWall: 2 } });
    for (let i = 0; i < 40; i++)
      b.quad([i, 0, 0], [i + 1, 0, 0], [i + 1, 1, i], [i, 1, i], null, new THREE.Color(1, 0.5, 0));
    return b;
  };
  const copied = make().toGeometry(),
    builder = make(),
    own = builder.toGeometry({ own: true });
  for (const [name, attribute] of Object.entries(copied.attributes))
    assert.deepEqual([...own.getAttribute(name).array], [...attribute.array], `${name} is the same without the copy`);
  assert.deepEqual([...own.index.array], [...copied.index.array]);
  // On either drawing path a builder's bounds are already final, before a batch or an upload needs them.
  for (const geometry of [copied, own, new IndexedGeoBuilder().toGeometry()]) {
    const { boundingBox: box, boundingSphere: sphere } = geometry;
    geometry.boundingBox = geometry.boundingSphere = null;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    assert.equal(box?.equals(geometry.boundingBox), true, "box matches the final Float32 positions");
    assert.equal(sphere?.equals(geometry.boundingSphere), true, "sphere matches the final Float32 positions");
  }
  builder.release();
  assert.equal(builder.empty && builder.corners === 0 && builder.pos.buffer.byteLength === 0, true);
  assert.ok(own.getAttribute("position").array.length > 0, "the geometry keeps its numbers");
}

// One unbatched mesh keeps a whole slab even if it only uses a few numbers from it.
{
  setMultiDraw(true);
  const group = new THREE.Group();
  const slab = new ArrayBuffer(128);
  const vertices = new Float32Array(slab, 16, 9);
  vertices.set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  const spare = new ArrayBuffer(128);
  const slabs = new Set([slab, spare]);
  batchBuildings(group, slabs);
  assert.equal(slabs.size, 0);
  assert.equal(spare.byteLength, 0, "unused slabs are released without waiting for collection");
  assert.equal(geometry.attributes.position.getY(2), 1, "the lone mesh still has all its positions");
}

// Do not keep buffers alive on browsers where collection is the only way to release them.
{
  const slabs = new Set();
  const { transfer } = ArrayBuffer.prototype;
  try {
    ArrayBuffer.prototype.transfer = undefined;
    const room = new Room(slabs);
    room.take(Float32Array, 128);
    assert.equal(slabs.size, 0);
  } finally {
    ArrayBuffer.prototype.transfer = transfer;
  }
}

// Each material's chunks share a slab. The first slab must go before the second
// material is batched, even though the second still needs all its own numbers.
{
  const group = new THREE.Group();
  const slabs = [new ArrayBuffer(128), new ArrayBuffer(128)];
  let checked = false;
  for (const [i, slab] of slabs.entries()) {
    const material = new THREE.MeshBasicMaterial();
    for (let j = 0; j < 2; j++) {
      const vertices = new Float32Array(slab, 48 * j, 9);
      vertices.set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
      const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(vertices, 3));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      if (i === 1 && j === 0)
        geometry.addEventListener("dispose", () => {
          assert.equal(slabs[0].byteLength, 0);
          assert.equal(slabs[1].byteLength, 128);
          checked = true;
        });
    }
  }
  batchBuildings(group, new Set(slabs));
  assert.ok(checked && slabs.every((b) => b.byteLength === 0));
}

// 2. The houses, with their fronts' drawing functions still there.
for (const multi of [true, false]) {
  setMultiDraw(multi);
  const layout = multi ? "with multi-draw" : "without multi-draw";
  const before = held();
  const allocated = [];
  const slabs = new Set();
  slabs.add = (slab) => {
    allocated.push(slab);
    return Set.prototype.add.call(slabs, slab);
  };
  const buildings = buildBuildings(map, { slabs });
  const { nearTrim } = buildings.userData;
  assert.ok(nearTrim.cells.length > 20, "the fronts are there to draw");
  assert.ok(allocated.length > 0);
  if (!multi)
    assert.ok(
      allocated.every((b) => b.byteLength === 0),
      "the fallback already copied every slab",
    );
  batchBuildings(buildings, slabs);
  assert.equal(slabs.size, 0);
  assert.ok(
    allocated.some((buffer) => !buffer.byteLength),
    `released building slabs ${layout}`,
  );
  const used = new Set();
  buildings.traverse((o) => {
    if (!o.geometry) return;
    for (const a of attributesOf(o.geometry)) {
      assert.equal(a.array.length, a.count * a.itemSize, `all entries still present ${layout}`);
      used.add(a.array.buffer);
    }
  });
  assert.ok(
    allocated.every((b) => !b.byteLength || used.has(b)),
    "only the slabs still in use survive",
  );
  allocated.length = 0;
  used.clear();
  const kept = held() - before,
    shapes = keptOf(buildings);
  assert.ok(shapes > 50, `the houses are ${shapes.toFixed(0)} MB of shapes`);
  // (without multi-draw a chunk's own copy is all there is)
  assert.ok(kept < shapes + 25, `${kept.toFixed(0)} MB kept for ${shapes.toFixed(0)} MB of shapes ${layout}`);

  // On High the page keeps what a change to Low would make its cheaper shapes from.
  const estimate = estimateGPUMemory(buildings).geometry_bytes;
  send(buildings);
  const onHigh = keptOf(buildings);
  assert.ok(onHigh > 0 && onHigh < shapes, `${onHigh.toFixed(0)} MB kept on High ${layout}`);
  assert.equal(estimateGPUMemory(buildings).geometry_bytes, estimate, "what the graphics card holds counts as before");
  // Remember identities without keeping the old arrays alive through the collection below.
  const high = new Map();
  const names = new WeakMap();
  buildings.traverse((o) => {
    if (!o.isBatchedMesh || !o.geometry.index) return;
    high.set(o, o.geometry.index.count);
    for (const [name, attr] of Object.entries(o.geometry.attributes)) names.set(attr.array, name);
  });
  for (const lod of lodsOf(buildings)) lod.setFarDetail(low);
  let changed = 0;
  for (const [batch, count] of high) {
    if (batch.geometry.index.count === count) continue;
    changed++;
    assert.ok(batch.geometry.index.count > count, "Low adds the far triangles");
    for (const [name, attr] of Object.entries(batch.geometry.attributes))
      assert.equal(names.get(attr.array), name, `the extra indices reuse ${name}`);
  }
  assert.equal(changed > 0, multi, "multi-draw buildings extend their index");
  high.clear();
  const prepared = estimateGPUMemory(buildings).geometry_bytes;
  send(buildings);
  assert.equal(estimateGPUMemory(buildings).geometry_bytes, prepared, `Low retains uploaded bytes ${layout}`);
  assert.equal(keptOf(buildings), 0, `nothing kept on Low ${layout}`);
  assert.ok(held() - before < 25, "and nothing else holds it");
  // Both ways again, from any distance, without the shapes.
  const camera = new THREE.PerspectiveCamera();
  for (const table of [null, low])
    for (const x of [0, 5000]) {
      camera.position.set(x, 2, 0);
      for (const lod of lodsOf(buildings)) {
        lod.setFarDetail(table);
        lod.update(camera);
      }
    }
  const { issues } = inspectScene(buildings);
  assert.deepEqual(
    issues.filter(({ level }) => level === "error").map(({ code }) => code),
    [],
    "the scene inspection finds nothing wrong with it",
  );
  buildings.traverse((o) => {
    const { min } = o.geometry?.boundingBox ?? {};
    if (min) assert.ok(!Number.isNaN(min.y), `${o.name} was measured before its shape went`);
  });
}

// 3. Parked cars change shape with distance: the bounds of the shapes not drawn yet are worked out before they go.
{
  setMultiDraw(true);
  const cars = Array.from({ length: 24 }, (_, i) => ({
    id: `parked_${i}`,
    x: i * 7,
    y: 0,
    psi: 0,
    color: 0x335577,
    style: i,
  }));
  const spheresOf = (group) => {
    const spheres = [];
    group.traverse((batch) => {
      if (!batch.isBatchedMesh) return;
      for (let shape = 0; shape < batch._geometryInfo.length; shape++) {
        const { center, radius } = batch.getBoundingSphereAt(shape, new THREE.Sphere());
        const bounds = [center.x, center.y, center.z, radius];
        assert.ok(bounds.every(Number.isFinite) && radius > 0);
        spheres.push(bounds.map((v) => v.toFixed(6)).join());
      }
    });
    return spheres;
  };
  const [whole, sent] = [buildParkedCars(cars), buildParkedCars(cars)];
  for (const group of [whole, sent]) for (const lod of lodsOf(group)) lod.setFarDetail(low);
  const shapes = spheresOf(whole);
  assert.ok(shapes.length > 0 && keptOf(sent, (o) => o.isBatchedMesh) > 0);
  send(sent);
  assert.equal(
    keptOf(sent, (o) => o.isBatchedMesh),
    0,
    "nothing kept of the parked cars' batches on Low",
  );
  assert.deepEqual(spheresOf(sent), shapes);
}

process.exit(0);
