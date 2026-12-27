import { spawn } from "node:child_process";
import { once } from "node:events";
import { json } from "node:stream/consumers";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MapData } from "../static/js/map/mapdata.js";
import { boxCorners, obbOverlap } from "../static/js/sim/collision.js";
import { signalPack } from "./junction_fixtures.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import { THREE, loadMap, KITSILANO, SASKATOON, meshes } from "./k2_render_world_env.mjs";

const { inspectScene, formatInspection, objectPath, ISSUE_CODES, INSPECT, GROUND_ORDERS } = await import(
  "../static/js/render/scene-inspection.js"
);
const { SceneView, LAYER, groundLayer, toThree } = await import("../static/js/render/scene.js");
const { chunkLOD } = await import("../static/js/render/lod.js");

const box = (name = "") => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  mesh.name = name;
  mesh.position.y = 2;
  return mesh;
};
function sceneWith(...objects) {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.name = "Root";
  root.add(...objects);
  scene.add(root);
  return scene;
}
const codes = (report) => Object.keys(report.counts).sort();

test("1: a sound scene inspects clean, and the report is plain data", () => {
  const report = inspectScene(sceneWith(box("a"), box("b")));
  assertFields(report, { clean: true, meshes: 2 });
  assert.deepEqual([report.errors, report.warnings, report.notes], [0, 0, 0]);
  assert.deepEqual(report.issues, []);
  assert.equal(JSON.parse(JSON.stringify(report)).meshes, 2);
  assert.equal(Object.isFrozen(ISSUE_CODES) && ISSUE_CODES.length >= 12, true);
  assertFields(GROUND_ORDERS, { grass: LAYER.grass, sky: LAYER.sky });
  assert.equal(GROUND_ORDERS.last, LAYER.marking, "the ground orders match the scene's own");
  assert.ok(LAYER.pool > GROUND_ORDERS.last, "the light pools are overlays, drawn after the ground");
});

test("2: a transform that is not finite is an error, named by its path", () => {
  const bad = box("Lamp");
  bad.position.x = NaN;
  const post = new THREE.Group();
  post.name = "Posts";
  post.add(bad);
  const report = inspectScene(sceneWith(post, box("fine")));
  assert.deepEqual(codes(report), ["nan_transform"]);
  assertFields(report, { errors: 1, clean: false });
  assertFields(report.issues[0], { object: "Root / Posts / Lamp", level: "error" });
  assert.equal(objectPath(bad), "Root / Posts / Lamp");
  const scale = box("Flat");
  scale.scale.set(Infinity, 1, 1);
  assert.equal(inspectScene(sceneWith(scale)).counts.nan_transform, 1);
});

test("3: a vertex that is not finite is an error", () => {
  const bad = box("Kerb");
  bad.geometry.computeBoundingBox(); // A cached box must not hide a later vertex fault.
  bad.geometry.attributes.position.array[7] = NaN;
  const twin = bad.clone();
  twin.name = "Kerb twin";
  const report = inspectScene(sceneWith(bad, twin));
  assert.equal(report.counts.nan_geometry, 2);
  const names = report.issues.map((issue) => issue.object);
  assert.deepEqual(names, ["Root / Kerb", "Root / Kerb twin"]);
  assert.match(report.issues[0].detail, /position\[7\]/);
});

test("4: nonfinite uniforms are reported once per uniform on a shared material", () => {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      level: { value: NaN },
      tint: { value: new THREE.Color(1, NaN, 0) },
      spray: { value: new Float32Array([1, NaN, NaN]) },
      weights: { value: [1, Infinity] },
      snow: { value: [new THREE.Vector4(), new THREE.Vector4(0, 1, 2, NaN)] },
      dir: { value: new THREE.Vector3(0, 1, 0) },
      map: { value: null },
      list: { value: [1, 2] },
      points: { value: [new THREE.Vector4()] },
      speeds: { value: new Float32Array([0, 1]) },
    },
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
  mesh.position.y = 2;
  const report = inspectScene(sceneWith(mesh, mesh.clone()));
  assert.deepEqual(
    report.issues
      .filter((issue) => issue.code === "nan_uniform")
      .map((issue) => issue.detail)
      .sort(),
    ["uniform level", "uniform snow", "uniform spray", "uniform tint", "uniform weights"],
  );
});

test("5: a ground layer out of the coplanar order is an error", () => {
  const layer = (order) => {
    const mesh = groundLayer(new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial()), order);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  };
  const sound = sceneWith(layer(LAYER.grass), layer(LAYER.asphalt), layer(LAYER.marking));
  assert.equal(inspectScene(sound).clean, true, "what groundLayer sets up passes");
  const writes = layer(LAYER.asphalt);
  writes.material.depthWrite = true;
  const lifted = layer(LAYER.marking);
  lifted.material.polygonOffset = false;
  const base = layer(LAYER.grass);
  base.material.depthWrite = false;
  const caster = layer(LAYER.sidewalk);
  caster.castShadow = true;
  const untested = layer(LAYER.curb);
  untested.material.depthTest = false;
  const report = inspectScene(sceneWith(writes, lifted, base, caster, untested));
  assert.equal(report.counts.ground_layer, 5);
  assert.deepEqual(
    report.issues.map((issue) => issue.detail),
    [
      `writes depth (order ${LAYER.asphalt})`,
      `no polygon offset (order ${LAYER.marking})`,
      `the grass base must write depth (order ${LAYER.grass})`,
      `casts a shadow (order ${LAYER.sidewalk})`,
      `not depth-tested (order ${LAYER.curb})`,
    ],
  );
  assert.equal(report.errors, 5);
});

test("6: geometry under the ground is a warning", () => {
  const sunk = box("Footing");
  sunk.position.y = 0.2; // a 1 m box centred 0.2 m up reaches 0.3 m under
  const resting = box("Planter");
  resting.position.y = 0.5;
  const report = inspectScene(sceneWith(sunk, resting));
  assert.deepEqual(codes(report), ["below_ground"]);
  assert.equal(report.warnings, 1);
  assert.match(report.issues[0].detail, /0\.30 m under/);
  assert.equal(report.issues[0].object, "Root / Footing");
  const barely = box();
  barely.position.y = 0.5 - INSPECT.belowGroundM / 2;
  assert.equal(inspectScene(sceneWith(barely)).clean, true, "within the allowance");
});

test("7: a second shadowed sun, which turns the cascades off, is an error", () => {
  const suns = (n) => {
    const scene = sceneWith(box());
    for (let i = 0; i < n; i++) {
      const light = new THREE.DirectionalLight();
      light.castShadow = true;
      scene.add(light);
    }
    return scene;
  };
  assert.equal(inspectScene(suns(3)).clean, true);
  assert.equal(inspectScene(suns(0)).clean, true, "a scene without the sun (a preview) is not judged");
  const four = inspectScene(suns(4));
  assert.equal(four.counts.cascade_lights, 1);
  assert.match(four.issues[0].detail, /4 shadowed directional lights/);
  assert.equal(four.issues[0].object, null);
  assert.equal(inspectScene(suns(4), { cascades: false }).clean, true);
  // an unshadowed fill light is fine
  const fill = suns(3);
  fill.add(new THREE.DirectionalLight());
  assert.equal(inspectScene(fill).clean, true);
});

function lodChunk() {
  const near = box(),
    far = box();
  const lod = chunkLOD(near, far, 100);
  lod.name = "Chunk";
  return lod;
}

test("8: scenery chunks the view does not switch are warnings", () => {
  const view = Object.assign(Object.create(SceneView.prototype), {
    scene: new THREE.Scene(),
    sceneryLODs: new Set(),
    applyCoverage() {},
    cascades: [],
  });
  view.addScenery(lodChunk());
  assert.equal(view.inspect().counts.lod_unregistered, undefined);
  // added the plain way: the view never updates it, so its far mesh never shows
  view.scene.add(lodChunk());
  const report = view.inspect();
  assert.equal(report.counts.lod_unregistered, 1);
  assert.equal(report.issues.find((issue) => issue.code === "lod_unregistered").level, "warning");
  // without a view, a chunk that still switches by itself in every pass
  const scene = new THREE.Scene();
  const own = lodChunk();
  scene.add(own);
  assert.equal(inspectScene(scene).counts.lod_stale, 1);
  own.autoUpdate = false;
  assert.equal(inspectScene(scene).counts.lod_stale, undefined);
});

test("9: a visible draw of nothing is a warning", () => {
  const none = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 8);
  none.count = 0;
  none.name = "Cones";
  none.position.y = 2;
  const empty = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  empty.name = "Empty";
  const ranged = box("Ranged");
  ranged.geometry.setDrawRange(0, 0);
  const report = inspectScene(sceneWith(none, empty, ranged));
  assert.equal(report.counts.empty_draw, 3);
  // hidden, or kept only as a batch's animation target, it costs nothing
  none.visible = false;
  empty.layers.mask = 0;
  ranged.geometry.setDrawRange(0, Infinity);
  assert.equal(inspectScene(sceneWith(none, empty, ranged)).counts.empty_draw, undefined);
});

function batch(room, used) {
  const mesh = new THREE.BatchedMesh(room, 64, 96, new THREE.MeshStandardMaterial());
  const id = mesh.addGeometry(new THREE.BoxGeometry());
  for (let i = 0; i < used; i++) mesh.addInstance(id);
  mesh.name = `Batch ${used}/${room}`;
  return mesh;
}

test("10: a full batch is a warning and a mostly empty one a note", () => {
  const full = inspectScene(sceneWith(batch(4, 4)));
  assert.equal(full.counts.batch_full, 1);
  assert.match(full.issues[0].detail, /4 of 4 instances/);
  assert.equal(full.warnings, 1);
  const spare = inspectScene(sceneWith(batch(2000, 10)));
  assert.equal(spare.counts.batch_spare, 1);
  assert.equal(spare.notes, 1);
  assert.equal(spare.clean, true, "a note does not fail a scene");
  assert.equal(inspectScene(sceneWith(batch(200, 10))).counts.batch_spare, undefined, "small batches are let be");
  const active = batch(2000, 1000);
  active.geometry.setDrawRange(0, 0); // batches supply their own per-instance ranges
  assert.equal(inspectScene(sceneWith(active)).issues.length, 0);
});

test("11: textures over the GPU's size limit are warnings when a limit is given", () => {
  const big = new THREE.DataTexture(new Uint8Array(4), 8192, 2048);
  const mesh = box("Billboard");
  mesh.material.map = big;
  const sampler = box("Sampler");
  sampler.material = new THREE.ShaderMaterial({ uniforms: { image: { value: big } } });
  const array = box("Array");
  array.material = new THREE.ShaderMaterial({ uniforms: { images: { value: [big, big] } } });
  const limit = { maxTextureSize: 4096 };
  for (const user of [mesh, sampler, array])
    assert.equal(inspectScene(sceneWith(user), limit).counts.oversize_texture, 1, user.name);
  const scene = sceneWith(mesh, sampler, array);
  assert.equal(inspectScene(scene).clean, true, "not judged without a limit");
  const report = inspectScene(scene, limit);
  assert.equal(report.counts.oversize_texture, 1, "once across materials");
  assert.match(report.issues[0].detail, /8192 px \(limit 4096\)/);
  assert.equal(inspectScene(scene, { maxTextureSize: 8192 }).clean, true);
});

test("12: meshes that are never culled and unnamed roots are notes", () => {
  const always = box("Halo");
  always.frustumCulled = false;
  const sky = box("Sky");
  sky.frustumCulled = false;
  sky.renderOrder = LAYER.sky;
  const scene = sceneWith(always, sky);
  const anonymous = new THREE.Group();
  anonymous.add(box());
  scene.add(anonymous, new THREE.Group(), new THREE.AmbientLight());
  const report = inspectScene(scene);
  assert.equal(report.counts.never_culled, 1, "the sky is meant to be");
  assert.equal(report.counts.unnamed_root, 1, "an empty group and a light need no name");
  assertFields(report, { notes: 2, clean: true });
});

test("13: a flood of one fault is counted in full but listed in part", () => {
  const many = Array.from({ length: 40 }, (_, i) => {
    const mesh = box(`m${i}`);
    mesh.position.y = -3;
    return mesh;
  });
  const report = inspectScene(sceneWith(...many));
  assert.equal(report.counts.below_ground, 40);
  assert.equal(report.warnings, 40);
  assert.equal(report.issues.length, INSPECT.maxListed);
  assert.equal(report.listed.warnings, INSPECT.maxListed);
  const lines = formatInspection(report);
  assert.equal(lines[0], "40 meshes: 0 errors, 40 warnings, 0 notes");
  assert.equal(lines.at(-1), `(${40 - INSPECT.maxListed} more below_ground not listed)`);
});

test("14: the report prints errors first", () => {
  const sunk = box("Sunk");
  sunk.position.y = -1;
  const lost = box("Lost");
  lost.position.z = NaN;
  const always = box("Always");
  always.frustumCulled = false;
  const lines = formatInspection(inspectScene(sceneWith(always, sunk, lost)));
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^error nan_transform Root \/ Lost: /);
  assert.match(lines[2], /^warning below_ground Root \/ Sunk: /);
  assert.match(lines[3], /^note never_culled Root \/ Always: /);
});

test("15: inspecting changes nothing it looks at", () => {
  const mesh = box("Still");
  mesh.position.set(3, 4, 5);
  const scene = sceneWith(mesh);
  scene.updateMatrixWorld();
  const before = JSON.stringify([mesh.matrixWorld.elements, mesh.visible, mesh.layers.mask, mesh.material.depthWrite]);
  const first = JSON.stringify(inspectScene(scene));
  assert.equal(JSON.stringify(inspectScene(scene)), first, "twice gives the same report");
  assert.equal(
    JSON.stringify([mesh.matrixWorld.elements, mesh.visible, mesh.layers.mask, mesh.material.depthWrite]),
    before,
  );
});

const { buildingOptions } = await import("./render_inspect.mjs");
const { buildBuildings } = await import("../static/js/render/buildings.js");
const kitsilano = loadMap(KITSILANO);
const buildings = buildBuildings(kitsilano, buildingOptions(kitsilano));

test("16: Kitsilano's scenery inspects without errors and the CLI drains JSON to a slow reader", async () => {
  assert.ok(buildings.userData.counts.streetShops > 0, "inspect the West Broadway shops");
  // Fill the pipe with valid JSON whitespace. Start reading only after the CLI queues its report.
  const script = fileURLToPath(new URL("./render_inspect.mjs", import.meta.url));
  const run = 'process.stdout.write(" ".repeat(2 << 20)); await import(process.argv[1]); process.disconnect();';
  const child = spawn(process.execPath, ["--experimental-default-type=module", "--eval", run, script, "--json"], {
    stdio: ["ignore", "pipe", "inherit", "ipc"],
    timeout: 60_000,
  });
  const closed = once(child, "close");
  await once(child, "disconnect");
  const { inspection: report, failed } = await json(child.stdout);
  assert.equal((await closed)[0], 0, JSON.stringify(failed));
  assert.ok(report.meshes > 50, `${report.meshes} meshes`);
  const lines = formatInspection(report);
  assert.equal(report.errors, 0, lines.slice(0, 12).join("\n"));
  // (printed for the record: what the inspection notes on the real scene)
  console.log(lines.slice(0, 16).join("\n"));
});

test("17: top-level objects that share a name are noted", () => {
  const scene = new THREE.Scene();
  for (const name of ["Signs", "Signs", "Trees"]) {
    const group = new THREE.Group();
    group.name = name;
    group.add(box());
    scene.add(group);
  }
  const report = inspectScene(scene);
  assert.equal(report.counts.duplicate_root, 1);
  assert.match(report.issues[0].detail, /2 top-level objects are named "Signs"/);
  assert.equal(report.issues[0].level, "note");
  assert.equal(report.clean, true);
});

test("18: an instanced mesh with far more room than instances is noted", () => {
  const mesh = (room, used) => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), room);
    m.count = used;
    m.name = "Cones";
    m.position.y = 2;
    return m;
  };
  const spare = inspectScene(sceneWith(mesh(4000, 12)));
  assert.equal(spare.counts.instances_spare, 1);
  assert.match(spare.issues[0].detail, /12 of 4000 instances/);
  assert.equal(inspectScene(sceneWith(mesh(4000, 1000))).issues.length, 0);
  assert.equal(inspectScene(sceneWith(mesh(100, 4))).issues.length, 0, "small ones are let be");
  assert.equal(inspectScene(sceneWith(mesh(4000, 0))).counts.instances_spare, undefined);
});

test("19: only visible draws and lit lamps count, but hidden uniforms are still checked", () => {
  const group = new THREE.Group();
  const scene = sceneWith(group);
  for (let i = 0; i < 8; i++) group.add(i % 2 ? new THREE.PointLight() : new THREE.SpotLight());
  const ninth = new THREE.PointLight(0xffffff, 0);
  group.add(ninth);
  assert.equal(inspectScene(scene).counts.many_lights, undefined, "eight lit and one off");
  ninth.intensity = 1;
  ninth.layers.mask = 0;
  assert.equal(inspectScene(scene).counts.many_lights, undefined, "one masked lamp");
  ninth.layers.set(0);
  const many = inspectScene(scene);
  assert.equal(many.counts.many_lights, 1);
  assert.match(many.issues.find((issue) => issue.code === "many_lights").detail, /9 point and spot lights are lit/);
  assert.equal(many.clean, true);
  const mesh = box();
  mesh.frustumCulled = false;
  mesh.geometry.setDrawRange(0, 0);
  mesh.material = new THREE.ShaderMaterial({ uniforms: { level: { value: NaN } } });
  group.add(mesh);
  group.visible = false;
  assert.deepEqual(codes(inspectScene(scene)), ["nan_uniform"]);
  group.visible = true;
  group.layers.mask = 0; // layers, unlike visibility, are not inherited
  assert.deepEqual(codes(inspectScene(scene)), ["empty_draw", "many_lights", "nan_uniform", "never_culled"]);
});

const saskatoon = loadMap(SASKATOON);
const furniture = await import("../static/js/render/furniture.js");
const parks = await import("../static/js/render/parks.js");
const { waterBodies, inWater } = await import("../static/js/render/water.js");
const items = furniture.streetFurniture(kitsilano);

test("20: a signalled junction gets one controller cabinet where a corner is free", () => {
  const cabinets = (pieces) => pieces.filter((item) => item.kind === "cabinet");
  const corner = cabinets(furniture.streetFurniture(new MapData(signalPack(60, 54))));
  assert.equal(corner.length, 1);
  assert.ok(Math.hypot(corner[0].x, corner[0].y) < 12, "beside the crossing at the origin");
  const placed = cabinets(items);
  const unserved = new Map([...kitsilano.intersections].map(([id, j]) => [`${id}:cabinet`, j.approaches]));
  assert.ok(placed.length > unserved.size * 0.6, `${placed.length} of ${unserved.size}`);
  for (const { key, edge, x, y } of placed) {
    const onApproach = unserved.get(key)?.some((a) => a.edge === edge);
    assert.ok(onApproach, `${key} on ${edge}`);
    unserved.delete(key);
    assert.ok(kitsilano.roadDistance(x, y).distance > 0.5);
  }
});

test("21: some residential blocks have a little free library", () => {
  const libraries = items.filter((item) => item.kind === "library");
  assert.ok(libraries.length >= 5, `${libraries.length} libraries`);
  for (const { x, y, edge } of libraries) {
    assert.ok(["residential", "unclassified", "living_street"].includes(kitsilano.edges.get(edge).cls));
    assert.ok(kitsilano.roadDistance(x, y).distance > 0.5);
  }
});

test("22: crows sit on the overhead wires", () => {
  const crows = furniture.wireBirds(furniture.wireSpans(items));
  const group = furniture.buildStreetFurniture(kitsilano, items);
  assert.ok(crows.length >= 20, `${crows.length} crows`);
  assert.equal(group.userData.counts.crow, crows.length);
  const wires = group.children.find((o) => o.isLineSegments).geometry.attributes.position;
  const segment = new THREE.Line3();
  const nearest = new THREE.Vector3();
  for (const { x, y, z } of crows) {
    assert.ok(z < furniture.POLE_H && z > furniture.POLE_H - 1.6, `${z} m up`);
    const perch = toThree(x, y, z);
    let gap = Infinity;
    for (let i = 0; i < wires.count; i += 2) {
      segment.start.fromBufferAttribute(wires, i);
      segment.end.fromBufferAttribute(wires, i + 1);
      gap = Math.min(gap, segment.closestPointToPoint(perch, true, nearest).distanceTo(perch));
    }
    // The straight segments pass just above the sagging curve.
    assert.ok(gap < 0.012, `${gap} m from the segmented wire`);
  }
});

test("23: parks have playgrounds and picnic tables where there is room", () => {
  for (const map of [kitsilano, saskatoon]) {
    const areas = parks.parkAreas(map),
      water = waterBodies(map);
    const [x0, y0, x1, y1] = map.extent;
    const placed = [];
    for (const { x: cx, y: cy, ux, uy, hl, hw, key, kind } of parks.parkGrounds(map, areas, water)) {
      const area = areas.find(({ id }) => key.startsWith(`${id}:${kind}:`));
      const footprint = { center: [cx, cy], heading: Math.atan2(uy, ux), halfLength: hl, halfWidth: hw, key };
      for (const [x, y] of [footprint.center, ...boxCorners(footprint)]) {
        assert.ok(area && parks.inPark(area, x, y), `${key} is inside its park`);
        assert.ok(!inWater(water, x, y) && map.roadDistance(x, y).distance > 2);
        assert.ok(x >= x0 && x <= x1 && y >= y0 && y <= y1, `${key} is clear of the filler city`);
      }
      for (const other of placed) assert.ok(!obbOverlap(footprint, other), `${key} and ${other.key}`);
      placed.push(footprint);
    }
  }
  const counts = parks.buildParks(saskatoon).userData.counts;
  assert.ok(counts.playgrounds >= 3 && counts.tables >= 8, JSON.stringify(counts));
  assert.ok(parks.buildParks(kitsilano).userData.counts.playgrounds >= 1);
});

test("24: reeds grow along the banks of mapped water, in the wet strip and not on the water", () => {
  const water = waterBodies(saskatoon),
    open = parks.openBank(saskatoon),
    reeds = parks.reedBeds(water, open);
  assert.ok(reeds.length > 200 && reeds.length <= parks.REEDS_MAX, `${reeds.length} clumps`);
  const wet = reeds.filter(([x, y]) => inWater(water, x, y)).length;
  assert.ok(wet < reeds.length * 0.02, `${wet} stand in the water`);
  // and they reach all along the bank, not only where the outline starts
  const xs = reeds.map(([x]) => x);
  const bank = water[0].outer.map(([x]) => x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.6 * (Math.max(...bank) - Math.min(...bank)));
  assert.equal(parks.reedBeds([]).length, 0);
  // none through a bridge's deck
  assert.ok(parks.reedBeds(water).some(([x, y]) => !open(x, y)));
  assert.ok(reeds.every(([x, y]) => open(x, y)));
});

test("25: ducks paddle on mapped water and gulls wheel over the coastal cities", async () => {
  const birds = await import("../static/js/render/birds.js");
  const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
  const water = waterBodies(saskatoon),
    ducks = birds.duckCircles(water, parks.openBank(saskatoon));
  assert.ok(ducks.length >= 4, `${ducks.length} ducks`);
  for (const { x, y, r } of ducks)
    for (let a = 0; a < 6.28; a += 0.4) assert.ok(inWater(water, x + Math.cos(a) * r, y + Math.sin(a) * r));
  assert.equal(birds.buildBirds(saskatoon).userData.counts.gulls, 0, "no gulls on the prairie");
  const coast = Object.keys(CITY_STYLES).filter((id) => CITY_STYLES[id].coast);
  assert.deepEqual(coast.sort(), ["halifax", "kitsilano", "mount_pleasant", "victoria"]);
  const group = birds.buildBirds(kitsilano, { gulls: true });
  assert.ok(group.userData.counts.gulls > 10);
  const [mesh] = meshes(group);
  assert.equal(meshes(group).length, 1, "a map's birds are one draw");
  // culled by where they fly, not by where they are modelled
  assert.ok(mesh.geometry.boundingSphere.radius > 300);
  assert.equal(inspectScene(sceneWith(group)).errors, 0);
});

test("26: Maple Leaf flags fly from some rooftops", async () => {
  const { buildFlags, flagPoles } = await import("../static/js/render/flags.js");
  const poles = flagPoles(kitsilano);
  assert.ok(poles.length >= 4, `${poles.length} flags`);
  for (const { z } of poles) assert.ok(z >= 8 && z <= 60);
  const [mesh] = meshes(buildFlags(kitsilano));
  const { aCloth: cloth, color } = mesh.geometry.attributes;
  const parts = new Set();
  const tint = new THREE.Color();
  for (let i = 0; i < cloth.count; i++) {
    const u = cloth.getX(i);
    const middle = u > 0.75 && u < 2.25;
    const { r, g, b } = tint.fromBufferAttribute(color, i);
    if (r > 0.5 && Math.max(g, b) < 0.1) parts.add(middle ? "leaf" : "stripe");
    if (middle && Math.min(r, g, b) > 0.8) parts.add("white");
    if (u === 0 && cloth.getY(i) === 0 && Math.min(r, g, b) > 0.5 && Math.max(r, g, b) < 0.8) parts.add("pole");
  }
  assert.deepEqual(parts, new Set(["leaf", "stripe", "white", "pole"]));
});

test("27: chimneys smoke while it snows, and in no other weather", async () => {
  const { buildChimneySmoke, tintChimneySmoke, PUFFS } = await import("../static/js/render/chimney-smoke.js");
  const { atmosphereFor } = await import("../static/js/render/atmosphere.js");
  const { chimneys, counts } = buildings.userData;
  assert.ok(chimneys.length > 100 && chimneys.every((c) => c.length === 3 && c.every(Number.isFinite)));
  const smoke = buildChimneySmoke(chimneys);
  const { plumes } = smoke.userData.counts;
  assert.ok(plumes > chimneys.length * 0.2 && plumes < chimneys.length * 0.5, `${plumes} of ${chimneys.length}`);
  assert.equal(smoke.children[0].geometry.index.count, plumes * PUFFS * 6);
  assert.equal(smoke.visible, false);
  for (const weather of ["snow", "dry", "rain", "fog"]) {
    tintChimneySmoke(smoke, atmosphereFor(12, weather));
    assert.equal(smoke.visible, weather === "snow", weather);
  }
  const none = buildChimneySmoke([]);
  tintChimneySmoke(none, atmosphereFor(12, "snow"));
  assert.equal(none.visible, false);
  // (the same build: skylights on the lower flat roofs)
  assert.ok(counts.skylights > 50, `${counts.skylights} skylights`);
});

test("28: ships lie at anchor in English Bay, afloat and clear of one another", async () => {
  const { anchoredShips, buildSurroundings, isWater } = await import("../static/js/render/surroundings.js");
  const { ships, boxes, lights } = anchoredShips((x, y) => [x, y]);
  assert.ok(ships >= 4, `${ships} ships`);
  for (const { x, y } of boxes) assert.ok(isWater(x, y));
  const hulls = boxes.filter((b) => b.sy === 8);
  assert.equal(hulls.length, ships);
  for (const [i, a] of hulls.entries())
    for (const b of hulls.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.sx / 2 + b.sx / 2 + 50);
  assert.equal(lights.length, ships * 5);
  assert.equal(buildSurroundings(kitsilano).userData.counts.ships, ships);
  assert.equal(buildSurroundings(saskatoon).userData.counts.ships, 0, "none on the prairie");
});
