// How the gardens, fences and parking lots are drawn (render/yards.js, yard-kit.js):
// every shape fits the size the planner keeps clear for it, and gets plainer with distance; a map's yards
// are one batch of pieces and one of ground, the same on every build, and Low draws them nearer the car;
// the packed ground stays on its plan and faces up; without WEBGL_multi_draw squares are merged near the
// car only and dropped behind it; the cars of a lot far away are left out and come back; and the shader
// edits take. Also: with multi-draw the distant city (surroundings.js) is one batch per material, with the
// same buildings, roofs and trees in the same places as the instanced one.
// node --experimental-default-type=module scripts/test_yards.mjs
import assert from "./safe_assert.mjs";
import { SASKATOON, THREE, loadMap, patched } from "./k2_render_world_env.mjs";

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { buildingSteps } = await import("../static/js/render/buildings.js");
const { parkedCarSteps } = await import("../static/js/render/cars.js");
const { buildSurroundings, outskirtsOf } = await import("../static/js/render/surroundings.js");
const { KIT_KINDS, YardKit } = await import("../static/js/render/yard-kit.js");
const { PIECES, YARD_TOP_M, yardPlanSteps } = await import("../static/js/render/yard-plan.js");
const { YARD_STYLES, yardStyle } = await import("../static/js/render/yard-styles.js");
const { LotCars, YARD_GROUND, walksOf, yardGroundMaterial, yardSteps } = await import("../static/js/render/yards.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { atOnce } = await import("../static/js/slices.js");

// --- the shapes ---
assert.deepEqual([...KIT_KINDS].sort(), Object.keys(PIECES).sort());
for (const id of Object.keys(YARD_STYLES)) {
  const kit = new YardKit(yardStyle(id));
  for (const kind of KIT_KINDS) {
    const { hl, hw, top } = PIECES[kind];
    assert.ok(top <= YARD_TOP_M, kind);
    for (let v = 0; v < (kind === "post" ? 5 : 12); v++) {
      const levels = kit.levels(kind, v);
      const triangles = levels.map((g) => (g ? g.index.count / 3 : 0));
      assert.ok(triangles[0] > 0 && triangles[0] <= 100, `${kind}: ${triangles}`);
      assert.ok(triangles[0] >= triangles[1] && triangles[1] >= triangles[2], `${kind} gets plainer: ${triangles}`);
      assert.ok(triangles[2] <= 16, `${kind} is a sketch far away: ${triangles}`);
      for (const geometry of levels.filter(Boolean)) {
        geometry.computeBoundingBox();
        const { min, max } = geometry.boundingBox;
        assert.ok(
          max.y <= top + 0.02 && min.y >= -0.2,
          `${kind} ${v}: ${min.y.toFixed(2)} to ${max.y.toFixed(2)} m high`,
        );
        assert.ok(Math.max(-min.x, max.x) <= hl + 0.1, `${kind} ${v}: ${max.x.toFixed(2)} m long`);
        assert.ok(Math.max(-min.z, max.z) <= hw + 0.1, `${kind} ${v}: ${max.z.toFixed(2)} m wide`);
      }
    }
  }
}

// --- a map with multi-draw ---
const map = loadMap(SASKATOON);
const id = "saskatoon";
const buildings = atOnce(buildingSteps(map, {}));
const plan = atOnce(
  yardPlanSteps(map, {
    id,
    shapes: buildings.userData.shapes,
    doors: buildings.userData.doors,
    keep: walksOf(buildings),
    water: outskirtsOf(map).water,
  }),
);
let onLow = false;
const build = () => atOnce(yardSteps(map, { id, buildings, low: () => onLow }));
const named = (root, name) => root.children.filter((child) => child.name === name);
const camera = (x, y, z) => ({ position: new THREE.Vector3(x, y, z) });

setMultiDraw(true);
const yards = build();
const [pieces] = named(yards, "Yards");
const [ground] = named(yards, "Yard ground");
assert.deepEqual([named(yards, "Yards").length, named(yards, "Yard ground").length], [1, 1], "two draws");
assert.equal(pieces.instanceCount, plan.pieces.length);
assert.equal(ground.renderOrder, YARD_GROUND);
assert.ok(YARD_GROUND < LAYER.sidewalk && YARD_GROUND > LAYER.water, "over the lawns, under the sidewalks");
const digest = (batch) => {
  let sum = 0;
  const { data } = batch._matricesTexture.image;
  for (let k = 0; k < data.length; k++) sum = (sum * 31 + Math.round(data[k] * 1000)) % 2147483647;
  return sum;
};
const again = build();
assert.equal(digest(named(again, "Yards")[0]), digest(pieces), "the same street after a restart");
assert.equal(digest(named(again, "Yard ground")[0]), digest(ground));

// the shadow cameras: the wide ones skip the pieces
const inShadow = (half) => {
  const { x, y } = plan.pieces[0];
  const sun = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 500);
  sun.position.set(x, 100, -y);
  sun.lookAt(x, 0, -y);
  sun.updateMatrixWorld();
  pieces.onBeforeShadow({}, pieces, sun, sun, pieces.geometry, pieces.material, null);
  return pieces._multiDrawCount;
};
assert.ok(inShadow(20) > 0, "a near shadow map draws the pieces in it");
assert.equal(inShadow(150), 0, "a wide one leaves them out");

// the ground, unpacked: up, and where the plan put it
const matrix = new THREE.Matrix4(),
  p = new THREE.Vector3();
const planned = new Set();
let lots = 0;
for (const sheet of plan.ground) {
  if (sheet.surface === "asphalt") lots++;
  for (const quad of sheet.quads) for (const [x, y] of quad) planned.add(`${Math.round(x * 20)},${Math.round(y * 20)}`);
}
assert.ok(lots > 50, `${lots} lots are paved`);
const position = ground.geometry.getAttribute("position"),
  index = ground.geometry.index;
assert.equal(position.array.BYTES_PER_ELEMENT * position.itemSize, 8, "packed positions");
let stray = 0,
  down = 0,
  corners = 0;
for (let i = 0; i < ground.instanceCount; i += 5) {
  ground.getMatrixAt(i, matrix);
  const { indexStart, indexCount } = ground.getGeometryRangeAt(ground.getGeometryIdAt(i));
  for (let k = indexStart; k < indexStart + indexCount; k += 3) {
    const [a, b, c] = [0, 1, 2].map((j) =>
      p
        .fromBufferAttribute(position, index.getX(k + j))
        .applyMatrix4(matrix)
        .clone(),
    );
    if ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) < -1e-4) down++;
    for (const { x, y, z } of [a, b, c]) {
      corners++;
      assert.equal(y, 0);
      const near = [-1, 0, 1].some((m) =>
        [-1, 0, 1].some((n) => planned.has(`${Math.round(x * 20) + m},${Math.round(-z * 20) + n}`)),
      );
      if (!near) stray++;
    }
  }
}
assert.ok(corners > 10000);
assert.deepEqual({ stray, down }, { stray: 0, down: 0 });

// --- detail by distance ---
const [lod] = named(yards, "Yard detail");
const shown = () =>
  lod
    .levelCounts()
    .slice(0, 3)
    .reduce((a, b) => a + b, 0);
const { x: cx, y: cy } = plan.pieces[Math.floor(plan.pieces.length / 2)];
lod.update(camera(cx, 2, -cy));
const high = shown();
assert.ok(high > 20 && high < lod.objects.length / 2, `${high} of ${lod.objects.length} groups near the car`);
onLow = true;
lod.update(camera(cx + 1, 2, -cy));
const low = shown();
assert.ok(low > 0 && low < high * 0.6, `Low draws ${low} groups where High draws ${high}`);
onLow = false;
lod.update(camera(cx + 1e6, 2, -cy));
assert.equal(shown(), 0, "nothing far away");

// --- the cars in the lots ---
const { cars, lots: records } = yards.userData;
assert.equal(cars.length, plan.cars.length);
const parked = atOnce(parkedCarSteps(cars));
const handles = cars.map((car) => parked.userData.instances.get(car));
assert.ok(handles.every(Boolean), "every lot car has an instance");
const lotCars = new LotCars(records, parked);
const visible = () => handles.filter(({ lod: cells, index: n }) => !cells.objects[n].hidden).length;
const busy = records.reduce((a, b) => (b.cars.length > a.cars.length ? b : a));
lotCars.update(camera(busy.x, 2, -busy.y));
const near = visible();
assert.ok(near >= busy.cars.length && near < cars.length, `${near} of ${cars.length} lot cars near`);
lotCars.update(camera(busy.x + 1e5, 2, -busy.y));
assert.equal(visible(), 0);
lotCars.update(camera(busy.x, 2, -busy.y));
// (a lot between the two limits stays as it was)
assert.ok(visible() >= busy.cars.length && visible() <= near, "they come back");

// --- without multi-draw ---
setMultiDraw(false);
const plain = build();
assert.equal(plain.userData.cars.length, 0, "no lot cars where each would cost draws");
const [squares] = named(plain, "Yard detail");
const [wide] = named(plain, "Yard ground detail");
const filled = () => squares.children.filter((mesh) => mesh.visible);
assert.equal(filled().length, 0, "nothing is merged before the first frame");
squares.update(camera(cx, 2, -cy));
const first = filled().length;
assert.ok(first > 1 && first <= 12, `${first} squares near the car`);
assert.ok(filled().every((mesh) => mesh.geometry.getAttribute("position").count > 0));
assert.ok(
  filled().some((mesh) => mesh.castShadow) && filled().some((mesh) => !mesh.castShadow),
  "shadows from the nearest",
);
for (let k = 1; k <= 40; k++) {
  const before = filled();
  squares.update(camera(cx + k * 5, 2, -cy));
  const added = filled().filter((mesh) => !before.includes(mesh));
  assert.ok(added.length <= 1, "at most one square is merged in a frame while driving");
}
squares.update(camera(cx + 1e5, 2, -cy));
assert.equal(filled().length, 0);
assert.ok(
  squares.children.every((mesh) => !mesh.geometry.getAttribute("position")),
  "and dropped behind it",
);
wide.update(camera(cx, 2, -cy));
const tiles = wide.children.filter((mesh) => mesh.visible).length;
assert.ok(tiles > 0 && tiles < wide.children.length, `${tiles} of ${wide.children.length} squares of ground`);

// --- the shader edits ---
const shader = patched(yardGroundMaterial());
assert.match(shader.vertexShader, /vec3 objectNormal = vec3\( 0\.0, 1\.0, 0\.0 \)/);
assert.match(shader.vertexShader, /yardAt = batchingMatrix \* yardAt/);
assert.match(shader.fragmentShader, /diffuseColor\.rgb \*= yardTone/);
assert.match(shader.fragmentShader, /yardHard \* border \* reflStrength/, "only hard ground mirrors the sky in rain");
assert.match(shader.fragmentShader, /max\( roughnessFactor, 0\.84 \), roughnessFactor, yardHard/);
assert.ok(
  shader.fragmentShader.indexOf("yardTone") < shader.fragmentShader.indexOf("snowCover"),
  "snow lies on top of the surface",
);

// --- the distant city ---
const poses = (root) => {
  const found = {};
  root.traverse((mesh) => {
    const n = mesh.isBatchedMesh ? mesh.instanceCount : mesh.count;
    if (!n || !/^(Surrounding|Distant) /.test(mesh.name)) return;
    const name = mesh.name === "Distant trees" ? "Surrounding trees" : mesh.name; // (one batch)
    found[name] ??= [];
    const color = new THREE.Color();
    for (let i = 0; i < n; i++) {
      mesh.getMatrixAt(i, matrix);
      if (mesh.isBatchedMesh || mesh.instanceColor) mesh.getColorAt(i, color);
      found[name].push([...matrix.elements, ...color].map((v) => Math.round(v * 100)).join());
    }
  });
  for (const list of Object.values(found)) list.sort();
  return found;
};
const instanced = buildSurroundings(map);
const apart = poses(instanced);
setMultiDraw(true);
const batched = buildSurroundings(map);
const together = poses(batched);
assert.deepEqual(Object.keys(together).sort(), Object.keys(apart).sort());
for (const [name, list] of Object.entries(apart)) {
  assert.ok(list.length > 100, `${name}: ${list.length}`);
  assert.equal(together[name].length, list.length, name);
  assert.ok(
    list.every((pose, i) => pose === together[name][i]),
    `${name}: the batch stands where the instances stood`,
  );
}
const count = (root) => root.children.filter((mesh) => /^(Surrounding|Distant) /.test(mesh.name)).length;
assert.equal(count(batched), 3, "one draw each for the buildings, roofs and trees");
assert.ok(count(instanced) > count(batched));
setMultiDraw(false);
console.log(
  `yards OK: ${plan.pieces.length} pieces, ${high} groups near on High and ${low} on Low, ${first} squares merged`,
);
process.exit(0);
