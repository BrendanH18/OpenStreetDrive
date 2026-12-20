// How the gardens, fences and parking lots are drawn (render/yards.js, yard-kit.js):
// - every shape fits the size the planner keeps clear for it, and gets plainer with distance;
// - a map's yards are one batch of ground and one of pieces, the same on every build. The batch of pieces
//   holds the groups near the car and no others, through a drive, a jump and changes to Low and back;
// - on every bundled map, with and without WEBGL_multi_draw, the packed ground stays on its plan, faces up
//   and is placed where it was planned;
// - without multi-draw, squares of pieces are merged near the car only, and freed behind it;
// - the pieces are never drawn in the wet road's mirror, and wide shadow cameras skip them;
// - the cars of a lot far away are left out and come back;
// - every shader edit still finds its text in Three and in the weather and reflection patches.
// Also: with multi-draw the distant city (surroundings.js) is one batch per material, with the same
// buildings, roofs and trees in the same places as the instanced one; and the quick water lookup gives the
// slow one's answers.
// node --experimental-default-type=module scripts/test_yards.mjs
import assert from "./safe_assert.mjs";
import { SASKATOON, THREE, loadMap, patched } from "./k2_render_world_env.mjs";

const MAPS = {
  winnipeg: "19bb885c9cae",
  edmonton: "3e794edbefcb",
  halifax: "49db0d437c8c",
  toronto: "4a96d42cb3f2",
  kitsilano: "623b012bc8b5",
  mount_pleasant: "7165f1c807a8",
  quebec_city: "8e99888cb743",
  calgary: "a53c5bcf6438",
  montreal: "bb9df59633e0",
  ottawa: "d25b07def0d2",
  victoria: "d7454a9751b7",
};

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { buildingSteps } = await import("../static/js/render/buildings.js");
const { parkedCarSteps } = await import("../static/js/render/cars.js");
const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { buildSurroundings, outskirtsOf } = await import("../static/js/render/surroundings.js");
const { inWater, waterBodies, waterFinder } = await import("../static/js/render/water.js");
const { KIT_KINDS, YardKit, shaderEdits, yardMaterialSteps } = await import("../static/js/render/yard-kit.js");
const { PIECES, YARD_TOP_M, yardPlanSteps } = await import("../static/js/render/yard-plan.js");
const { YARD_STYLES, yardStyle } = await import("../static/js/render/yard-styles.js");
const { LotCars, YARD_GROUND, groundSteps, walksOf, yardGroundMaterial, yardSteps } = await import(
  "../static/js/render/yards.js"
);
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

// --- the packed ground, unpacked: up, and where the plan put it ---
const planOf = (map, id, buildings = atOnce(buildingSteps(map, {}))) =>
  atOnce(
    yardPlanSteps(map, {
      id,
      shapes: buildings.userData.shapes,
      doors: buildings.userData.doors,
      keep: walksOf(buildings),
      water: outskirtsOf(map).water,
    }),
  );
const matrix = new THREE.Matrix4(),
  p = new THREE.Vector3();
const NEAR = 0.05;
const spot = (x, y) => Math.round(x / NEAR) * 2097152 + Math.round(y / NEAR);
// [geometry, first index, index count, its matrix in the world] of every chunk of ground under `root`
function* chunksOf(root) {
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((mesh) => mesh.isMesh && mesh.name === "Yard ground" && meshes.push(mesh));
  for (const mesh of meshes)
    if (mesh.isBatchedMesh)
      for (let i = 0; i < mesh.instanceCount; i++) {
        mesh.getMatrixAt(i, matrix);
        const { indexStart, indexCount } = mesh.getGeometryRangeAt(mesh.getGeometryIdAt(i));
        yield [mesh.geometry, indexStart, indexCount, matrix.premultiply(mesh.matrixWorld)];
      }
    else yield [mesh.geometry, 0, mesh.geometry.index.count, mesh.matrixWorld];
}
function checkGround(id, sheets) {
  const planned = new Set();
  let area = 0;
  for (const { quads } of sheets)
    for (const [a, b, c, d] of quads) {
      for (const [x, y] of [a, b, c, d]) planned.add(spot(x, y));
      area += Math.abs((c[0] - a[0]) * (d[1] - b[1]) - (d[0] - b[0]) * (c[1] - a[1])) / 2;
    }
  const near = (x, y) => [0, -1, 1].some((m) => [0, -1, 1].some((n) => planned.has(spot(x + m * NEAR, y + n * NEAR))));
  for (const multiDraw of [true, false]) {
    setMultiDraw(multiDraw);
    const root = new THREE.Group();
    atOnce(groundSteps(root, sheets, () => false));
    const wrong = { stray: 0, down: 0, high: 0 };
    let drawn = 0,
      first = "";
    for (const [geometry, start, count, pose] of chunksOf(root)) {
      const position = geometry.getAttribute("position"),
        { array } = geometry.index;
      assert.equal(position.array.BYTES_PER_ELEMENT * position.itemSize, 8, "packed positions");
      const at = new Map();
      const corner = (v) => {
        if (!at.has(v)) {
          const { x, y, z } = p.fromBufferAttribute(position, v).applyMatrix4(pose);
          at.set(v, [x, -z]);
          if (Math.abs(y) > 1e-6) wrong.high++;
          if (!near(x, -z) && !wrong.stray++) first = `${x.toFixed(1)}, ${(-z).toFixed(1)}`;
        }
        return at.get(v);
      };
      for (let k = start; k < start + count; k += 3) {
        const [a, b, c] = [corner(array[k]), corner(array[k + 1]), corner(array[k + 2])];
        const twice = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (twice < -0.02) wrong.down++; // (rounding to the packed steps can turn a sliver over)
        drawn += twice / 2;
      }
    }
    const how = `${id}, ${multiDraw ? "with" : "without"} multi-draw`;
    assert.deepEqual(wrong, { stray: 0, down: 0, high: 0 }, `${how}: ${JSON.stringify(wrong)}, first at ${first}`);
    assert.ok(Math.abs(drawn / area - 1) < 0.005, `${how}: ${drawn.toFixed(0)} of ${area.toFixed(0)} m² is drawn`);
  }
}
function checkWater(id, bodies, reach) {
  const wet = waterFinder(bodies);
  let same = 0;
  const step = reach / 25;
  for (let i = 0; i < 2500; i++) {
    const [x, y] = [(i % 50) * step - reach + 0.37, Math.floor(i / 50) * step - reach + 0.41];
    same += wet(x, y) === inWater(bodies, x, y);
  }
  assert.equal(same, 2500, `${id}: the quick water lookup is right`);
}
const square = (r, x = 0) => [
  [x - r, -r],
  [x + r, -r],
  [x + r, r],
  [x - r, r],
];
const lakes = [{ outer: square(60), holes: [square(20, -25), square(9, 30)] }];
lakes.push({ outer: square(5, 30), holes: [] }); // (a pond on an island)
checkWater("a lake with islands", lakes, 80);
for (const [id, key] of Object.entries(MAPS)) {
  const map = loadMap(key);
  checkGround(id, planOf(map, id).ground);
  checkWater(id, waterBodies(map), 1500);
}

// --- a map with multi-draw ---
const map = loadMap(SASKATOON);
const id = "saskatoon";
const buildings = atOnce(buildingSteps(map, {}));
const plan = planOf(map, id, buildings);
checkGround(id, plan.ground);
checkWater(id, waterBodies(map), 1500);
assert.ok(plan.ground.filter(({ surface }) => surface === "asphalt").length > 50, "lots are paved");
let onLow = false;
const build = () => atOnce(yardSteps(map, { id, buildings, low: () => onLow }));
const named = (root, name) => root.children.filter((child) => child.name === name);
const camera = (x, y, z) => ({ position: new THREE.Vector3(x, y, z) });

setMultiDraw(true);
const yards = build();
const [pieces] = named(yards, "Yards");
const [ground] = named(yards, "Yard ground");
const [lod] = named(yards, "Yard detail");
assert.deepEqual([named(yards, "Yards").length, named(yards, "Yard ground").length], [1, 1], "two draws");
assert.equal(ground.renderOrder, YARD_GROUND);
assert.ok(YARD_GROUND < LAYER.sidewalk && YARD_GROUND > LAYER.water, "over the lawns, under the sidewalks");
const skipped = 1 << MIRROR_SKIP_LAYER;
assert.equal(pieces.layers.mask, skipped, "a wet road's mirror leaves the pieces out");

// what the batch draws, as sorted text: each piece's pose, colour and shape
const contents = (batch, shapes = true) => {
  const color = new THREE.Color();
  const out = [];
  for (let i = 0; i < batch.instanceCount; i++) {
    if (!batch.getVisibleAt(i)) continue;
    batch.getMatrixAt(i, matrix);
    batch.getColorAt(i, color);
    const pose = [...matrix.elements, ...color].map((v) => Math.round(v * 1000)).join();
    out.push(shapes ? `${pose}/${batch.getGeometryIdAt(i)}` : pose);
  }
  return out.sort();
};
const { x: cx, y: cy } = plan.pieces[Math.floor(plan.pieces.length / 2)];
// Every planned piece well within the reach is drawn, and none far beyond it. (A fence's end posts are left
// out of its far sketch.)
const kit = new YardKit(yardStyle(id));
const placeAt = (x, y) => `${Math.fround(x).toFixed(2)},${Math.fround(y).toFixed(2)}`;
const standing = (x, y, reach) => {
  const want = new Map();
  for (const piece of plan.pieces) {
    const away = Math.hypot(piece.x - x, piece.y - y);
    if (away < reach * 1.1 + 20)
      want.set(placeAt(piece.x, piece.y), away < reach * 0.9 - 10 && kit.levels(piece.kind, piece.v).every(Boolean));
  }
  let strangers = 0;
  const seen = new Map();
  for (let i = 0; i < pieces.instanceCount; i++) {
    if (!pieces.getVisibleAt(i)) continue;
    pieces.getMatrixAt(i, matrix);
    p.setFromMatrixPosition(matrix);
    const key = placeAt(p.x, -p.z);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (!want.has(key)) strangers++;
  }
  const missing = [...want].filter(([key, close]) => close && !seen.has(key)).length;
  return { strangers, missing, drawn: seen.size };
};
assert.equal(contents(pieces).length, 0, "nothing is placed before the first frame");
lod.update(camera(cx, 2, -cy));
const start = contents(pieces);
const near = standing(cx, cy, 210);
assert.deepEqual([near.strangers, near.missing], [0, 0], "the pieces near the car stand where they were planned");
assert.ok(near.drawn > 300 && pieces.maxInstanceCount < plan.pieces.length / 3, `${pieces.maxInstanceCount} places`);
const shown = () =>
  lod
    .levelCounts()
    .slice(0, 3)
    .reduce((a, b) => a + b, 0);
const high = shown();
assert.ok(high > 20 && high < lod.objects.length / 2, `${high} of ${lod.objects.length} groups near the car`);

const again = build();
named(again, "Yard detail")[0].update(camera(cx, 2, -cy));
assert.ok(contents(named(again, "Yards")[0]).join() === start.join(), "the same street after a restart");

// the shadow cameras: the wide ones skip the pieces
const inShadow = (half) => {
  const sun = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 500);
  sun.position.set(cx, 100, -cy);
  sun.lookAt(cx, 0, -cy);
  sun.updateMatrixWorld();
  pieces.onBeforeShadow({}, pieces, sun, sun, pieces.geometry, pieces.material, null);
  return pieces._multiDrawCount;
};
assert.ok(inShadow(20) > 0, "a near shadow map draws the pieces in it");
assert.equal(inShadow(150), 0, "a wide one leaves them out");

// a drive, with the setting changed on the way
const rooms = new Set();
for (let k = 1; k <= 300; k++) {
  if (k === 100) onLow = true;
  if (k === 200) onLow = false;
  const [x, y] = [cx + 2.5 * k, cy + 100 * Math.sin(k / 40)];
  lod.update(camera(x, 2, -y));
  rooms.add(pieces.maxInstanceCount);
  if (k % 50 && k !== 101 && k !== 201) continue;
  const { strangers, missing } = standing(x, y, onLow ? 210 * 0.42 : 210);
  assert.deepEqual([strangers, missing], [0, 0], `frame ${k} of a drive${onLow ? " on Low" : ""}`);
}
assert.ok(rooms.size <= 4 && Math.max(...rooms) < plan.pieces.length / 3, `places: ${[...rooms]}`);
lod.update(camera(cx + 1e6, 2, -cy));
assert.deepEqual([shown(), contents(pieces).length], [0, 0], "nothing far away");
assert.equal(lod.free.length, pieces.instanceCount, "every place is free again");
onLow = true;
lod.update(camera(cx, 2, -cy));
const low = shown();
assert.ok(low > 0 && low < high * 0.6, `Low draws ${low} groups where High draws ${high}`);
assert.ok(contents(pieces).length < start.length * 0.6);
onLow = false;
for (const k of [0, 1e6, 0]) lod.update(camera(cx + k, 2, -cy));
const unused = named(again, "Yard detail")[0];
for (const k of [1e6, 0]) unused.update(camera(cx + k, 2, -cy));
assert.ok(
  contents(pieces).join() === contents(named(again, "Yards")[0]).join(),
  "after all that the street is the one a new drive sees",
);
// Low holds only what it draws when the drive starts there
onLow = true;
const small = build();
named(small, "Yard detail")[0].update(camera(cx, 2, -cy));
assert.ok(named(small, "Yards")[0].maxInstanceCount < Math.min(...rooms), "a smaller table on Low");
onLow = false;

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
const close = visible();
assert.ok(close >= busy.cars.length && close < cars.length, `${close} of ${cars.length} lot cars near`);
lotCars.update(camera(busy.x + 1e5, 2, -busy.y));
assert.equal(visible(), 0);
lotCars.update(camera(busy.x, 2, -busy.y));
// (a lot between the two limits stays as it was)
assert.ok(visible() >= busy.cars.length && visible() <= close, "they come back");

// --- without multi-draw ---
setMultiDraw(false);
const plain = build();
assert.equal(plain.userData.cars.length, 0, "no lot cars where each would cost draws");
const [squares] = named(plain, "Yard detail");
const [wide] = named(plain, "Yard ground detail");
const filled = () => squares.children.filter((mesh) => mesh.visible);
assert.equal(filled().length, 0, "nothing is merged before the first frame");
assert.ok(
  squares.children.every((mesh) => mesh.layers.mask === skipped),
  "nor does the mirror draw these",
);
squares.update(camera(cx, 2, -cy));
// (Three frees a geometry's buffers only when told to)
let merged = 0,
  freed = 0;
const watch = (mesh) => {
  merged++;
  mesh.geometry.addEventListener("dispose", () => freed++);
};
filled().forEach(watch);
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
  added.forEach(watch);
  assert.ok(added.length <= 1, "at most one square is merged in a frame while driving");
}
squares.update(camera(cx + 1e5, 2, -cy));
assert.equal(filled().length, 0);
assert.ok(
  squares.children.every((mesh) => !mesh.geometry.getAttribute("position")),
  "and dropped behind it",
);
assert.ok(merged > first && freed === merged, `${freed} of ${merged} merged squares are freed`);
wide.update(camera(cx, 2, -cy));
const tiles = wide.children.filter((mesh) => mesh.visible).length;
assert.ok(tiles > 0 && tiles < wide.children.length, `${tiles} of ${wide.children.length} squares of ground`);

// --- the shader edits ---
const warnings = [];
const { warn } = console;
console.warn = (text) => warnings.push(text);
assert.equal(shaderEdits("a b", [["b", "$&c"]]), "a $&c");
shaderEdits("a", [["z", "b"]]);
assert.equal(warnings.splice(0).length, 1, "an edit that finds nothing says so");
const { material, depth } = atOnce(yardMaterialSteps());
const groundMaterial = yardGroundMaterial();
const [shader, plants, shadows] = [patched(groundMaterial), patched(material), patched(depth, "depth")];
console.warn = warn;
assert.deepEqual(warnings, [], "every edit finds its text");
assert.match(shader.vertexShader, /vec3 objectNormal = vec3\( 0\.0, 1\.0, 0\.0 \)/);
assert.match(shader.vertexShader, /yardAt = batchingMatrix \* yardAt/);
assert.match(shader.fragmentShader, /diffuseColor\.rgb \*= yardTone/);
assert.match(shader.fragmentShader, /yardHard \* border \* reflStrength/, "only hard ground mirrors the sky in rain");
assert.match(shader.fragmentShader, /max\( roughnessFactor, 0\.84 \), roughnessFactor, yardHard/);
// (the weather reads this define, and needs the name it stands for)
assert.equal(groundMaterial.defines.SNOW_TRACK, "yardTrack");
const order = [/float yardTrack/, /#ifdef SNOW_TRACK\s/, /snowCover \* SNOW_TRACK\b/].map((text) =>
  shader.fragmentShader.search(text),
);
assert.ok(order[0] > 0 && order[1] > order[0] && order[2] > order[1], "snow lies on the surface, thinner on paving");
for (const { vertexShader } of [plants, shadows]) assert.match(vertexShader, /transformed\.y \*= .* uSnow.* \* soft;/);
assert.match(plants.fragmentShader, /diffuseColor\.rgb \*= vColor\.rgb/);
assert.ok(!plants.fragmentShader.includes("#include <color_fragment>"), "the tint is applied once");
for (const name of ["faceDirection", "nonPerturbedNormal"])
  assert.ok(THREE.ShaderChunk.normal_fragment_begin.includes(name), `Three still has ${name}`);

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
