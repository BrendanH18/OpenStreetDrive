// Moving traffic through multi-draw batches: one batch per material, each part at its animated pose.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { createCarMesh, syncCar } = await import("../static/js/render/cars.js");
const { SceneBatch } = await import("../static/js/render/batching.js");
const { IDLE_FLUSHES, TrafficCarBatches } = await import("../static/js/render/traffic-cars.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");

const scene = new THREE.Scene();
const batches = new TrafficCarBatches(scene, { multiDraw: true });
const cars = [0x335577, 0x335577, 0xaa2211].map((color, i) => {
  const mesh = createCarMesh(color);
  syncCar(mesh, { x: i * 300, y: i * 7, psi: i * 0.4, v: 8, ax: 0, latAccel: 0 }, 0.1, 1);
  scene.add(mesh);
  return mesh;
});
const batched = () => scene.children.filter((o) => o.isBatchedMesh);
const frame = (list) => {
  for (const car of list) batches.add(car);
  batches.flush();
};
frame(cars);
const drawn = batched();
assert.ok(
  drawn.length && drawn.every((mesh) => mesh instanceof SceneBatch),
  "traffic uses the mirror's per-instance fog limit",
);
const visible = (batch) => {
  let n = 0;
  for (let i = 0; i < batch.maxInstanceCount; i++) if (batch.getVisibleAt(i)) n++;
  return n;
};
// Paint (every colour in one batch, second-thousand batch), glass, the solid parts (trim, chrome and
// plates), the wheels, head lenses, running lights, rear lamps and the contact shadows.
assert.equal(drawn.length, 8);
assert.equal(
  drawn.every((b) => b.name.startsWith("moving traffic ") && !b.frustumCulled && !b.sortObjects),
  true,
);
const paintBatch = (list = drawn) => list.find((b) => b.material.userData.batchTinted === "car-paint");
// (the instances of one paint colour in the shared paint batch)
const paintOf = (hex, batch = paintBatch()) => {
  let n = 0;
  const c = new THREE.Color();
  for (let i = 0; i < batch.maxInstanceCount; i++)
    if (batch.getVisibleAt(i) && batch.getColorAt(i, c).getHex() === hex) n++;
  return n;
};
assert.equal(paintBatch().material.color.getHex(), 0xffffff, "the paint batch is white, coloured per instance");
assert.equal(paintOf(0x335577), 2, "cars of one colour share the paint batch, 300 m apart");
assert.equal(paintOf(0xaa2211), 1, "and so do cars of another colour");
assert.equal(drawn.filter((b) => visible(b) === 12).length, 1, "all three cars' wheels in one batch");
// Every source part leaves the frame; the batch draws it at the same world pose.
const body = cars[2].userData.body;
const trim = body.getObjectByName("trim-and-interior");
assert.equal(trim.layers.mask, 0);
const trimBatch = drawn.find((b) => b.material === trim.material);
const m = new THREE.Matrix4();
const drawnAtItsPose = () => {
  trim.updateMatrixWorld();
  for (let i = 0; i < visible(trimBatch); i++) {
    trimBatch.getMatrixAt(i, m);
    if (m.elements.every((v, k) => Math.abs(v - trim.matrixWorld.elements[k]) < 1e-4)) return true;
  }
  return false;
};
assert.equal(drawnAtItsPose(), true);
// Rear lamps share one batch; each car's glow rides in its instance colour's alpha.
const lamps = body.getObjectByName("rear-lamps");
assert.equal(lamps.layers.mask, 0);
const lampBatch = drawn.find((b) => b.material.customProgramCacheKey?.() === "batched-lamp-signature");
assert.equal(visible(lampBatch), 3);
assert.equal(lampBatch.material.emissiveIntensity, 1);
const glow = lampBatch.getColorAt(2, new THREE.Vector4());
assert.equal(Math.abs(glow.w - cars[2].userData.tail.emissiveIntensity) < 1e-6 && glow.x === 1, true);
const lampShader = {
  uniforms: {},
  vertexShader: THREE.ShaderLib.standard.vertexShader,
  fragmentShader: THREE.ShaderLib.standard.fragmentShader,
};
lampBatch.material.onBeforeCompile(lampShader);
assert.ok(lampShader.fragmentShader.includes("totalEmissiveRadiance *= vLampGlow;"));
assert.ok(lampShader.fragmentShader.includes("lampBrake"), "a batched lamp keeps its brake-only parts dark");
assert.equal(trimBatch.castShadow, false);
assert.equal(paintBatch().castShadow, true);
// Contact shadows share one decal batch in their render order, still skipping the mirror.
const blobBatch = drawn.find((b) => b.material === cars[0].userData.blob.material);
assert.equal(visible(blobBatch), 3);
assert.equal(blobBatch.renderOrder === 1 && blobBatch.layers.mask === 2, true);
assert.equal(cars[0].userData.blob.layers.mask, 0);
// Parts follow the animation each frame.
syncCar(cars[2], { x: 650, y: 14, psi: 0.8, v: 8, ax: 0, latAccel: 0 }, 0.1, 1.1);
frame(cars);
assert.equal(batched().length, 8, "a moved car reuses its batches");
cars[2].updateMatrixWorld();
assert.equal(drawnAtItsPose(), true);
// A car that leaves the fleet stops drawing; a batch nobody uses is released after a while.
frame(cars.slice(0, 2));
assert.equal(paintOf(0xaa2211), 0);
assert.equal(paintOf(0x335577), 2, "the others keep their paint");
let released = 0;
paintBatch(batched()).addEventListener("dispose", () => released++);
frame([]);
assert.equal(
  batched().every((batch) => !batch.visible),
  true,
  "an idle batch is not visited",
);
frame(cars.slice(0, 2));
assert.equal(paintOf(0x335577), 2, "and draws again without being rebuilt");
assert.equal(
  batched().some((batch) => batch.visible),
  true,
);
assert.equal(released, 0);
for (let i = 0; i <= IDLE_FLUSHES; i++) frame([]);
assert.equal(released, 1);
assert.equal(batched().length, 0);
// More cars than the batch holds: it grows and keeps every shape.
const fleet = Array.from({ length: 20 }, (_, i) => {
  const mesh = createCarMesh(0x335577, `car_${i}`, i); // several body styles
  syncCar(mesh, { x: i * 10, y: 0, psi: 0, v: 5, ax: 0, latAccel: 0 }, 0.1, 1);
  scene.add(mesh);
  return mesh;
});
frame(fleet);
const grown = paintBatch(batched());
assert.equal(visible(grown), 20);
assert.equal(grown.userData.geometryIds.size >= 2, true);
// A shape the batch lacks joins it in place while the batch has room: after the mixed fleet has
// gone for more than IDLE_FLUSHES frames, a garage model's own body is added to the same paint batch, and
// only its range of the batch's buffers is marked for upload.
const shapesBefore = grown.userData.geometryIds.size;
assert.equal(grown.userData.room.vertices > grown.userData.used.vertices, true, "a batch keeps room to grow");
for (let i = 0; i < IDLE_FLUSHES + 5; i++) frame(fleet.slice(0, 1));
const arrive = (model, x) => {
  const car = createCarMesh(0x335577, `car_${model.id}`, model.id); // a garage model's own body
  syncCar(car, { x, y: 5, psi: 0, v: 5, ax: 0, latAccel: 0 }, 0.1, 1);
  scene.add(car);
  return car;
};
const newcomer = arrive(VEHICLE_MODELS[0], 5);
const position = grown.geometry.getAttribute("position");
frame([fleet[0], newcomer]);
assert.equal(paintBatch(batched()), grown, "a new shape joins the batch without rebuilding it");
assert.equal(grown.userData.geometryIds.size, shapesBefore + 1);
assert.equal(visible(grown), 2);
const added = grown.getGeometryRangeAt(
  grown.userData.geometryIds.get(newcomer.userData.body.getObjectByName("bodywork").geometry),
);
assert.equal(position.updateRanges.length, 1, "only the new shape's range uploads");
assert.equal(position.updateRanges[0].start === added.vertexStart * 3, true);
assert.equal(position.updateRanges[0].count === added.reservedVertexCount * 3, true);
// Outgrown, the batch is rebuilt with the current shapes only: the street styles no car has drawn
// for more than IDLE_FLUSHES frames are left out.
const models = VEHICLE_MODELS.slice(1).map((model, i) => arrive(model, 10 + i * 5));
frame([fleet[0], newcomer, ...models]);
const rebuilt = paintBatch(batched());
assert.equal(rebuilt !== grown, true);
assert.equal(rebuilt.userData.geometryIds.size, 1 + VEHICLE_MODELS.length);
assert.equal(shapesBefore + VEHICLE_MODELS.length > rebuilt.userData.geometryIds.size, true);
assert.equal(visible(rebuilt), 1 + VEHICLE_MODELS.length);
// A hidden part stays out of its batch, and its source stays hidden.
fleet[0].visible = false;
frame(fleet);
assert.equal(visible(batched().find((b) => b.material === grown.material)), 19);
// With a camera, a car beyond 150 m leaves out its plates and brightwork, and gets them back near.
const camera = new THREE.PerspectiveCamera();
const near = new THREE.Scene();
const viewed = new TrafficCarBatches(near, { multiDraw: true, camera });
const distant = createCarMesh(0x335577);
syncCar(distant, { x: 400, y: 0, psi: 0, v: 5, ax: 0, latAccel: 0 }, 0.1, 1);
near.add(distant);
viewed.add(distant);
viewed.flush();
const plates = distant.userData.body.getObjectByName("plates");
// (plates and brightwork draw with the trim, in the batch that casts no shadow)
const partsBatch = () => near.children.find((o) => o.isBatchedMesh && o.material === plates.material && !o.castShadow);
assert.equal(plates.layers.mask, 0);
assert.equal(visible(partsBatch()), 1, "the distant car's trim, without its plates and brightwork");
// (its contact shadow is left out too, second-thousand batch: 8 batches less the decal)
assert.equal(near.children.filter((o) => o.isBatchedMesh).length, 7);
camera.position.set(390, 2, 0);
viewed.add(distant);
viewed.flush();
assert.equal(visible(partsBatch()), 3);
// Without multi-draw the instanced cells remain.
const plain = new TrafficCarBatches(new THREE.Scene(), { multiDraw: false });
assert.equal(plain.multi, null);
console.log("Multi-draw traffic checks passed.");
