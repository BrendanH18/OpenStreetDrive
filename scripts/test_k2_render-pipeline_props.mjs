// Check street furniture after merging meshes by material and render order.
import "./render_actor_test_support.mjs";
import { mock } from "node:test";
import { actorWorld } from "./render_actor_fixtures.mjs";
import assert, { assertFields, near } from "./safe_assert.mjs";
import { profileDrawCalls, profileScene, setProfilePose } from "../static/tests/render-profile.js";

const THREE = await import("three");
const { mergeByMaterial, setMultiDraw } = await import("../static/js/render/batching.js");

const positions = (root) => {
  const out = [];
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++)
      out.push(
        v
          .fromBufferAttribute(p, i)
          .applyMatrix4(o.matrixWorld)
          .toArray()
          .map((x) => x.toFixed(4))
          .join(","),
      );
  });
  return [...new Set(out)].sort(); // (vertices, whether a mesh shares them through an index or not)
};

// 1. mergeByMaterial: same world positions, one mesh per material and state, kept parts untouched.
{
  const red = new THREE.MeshStandardMaterial({ color: 0xff0000 });
  const blue = new THREE.MeshStandardMaterial({ color: 0x0000ff });
  const root = new THREE.Group();
  root.position.set(5, 0, -3);
  root.rotation.y = 0.7;
  const inner = new THREE.Group();
  inner.position.set(1, 2, 0);
  root.add(inner);
  const box = (material, x, parent = root) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), material);
    m.position.x = x;
    parent.add(m);
    return m;
  };
  box(red, 0);
  box(red, 2, inner);
  box(red, 4).castShadow = true; // another render state: its own mesh
  box(blue, 6);
  box(blue, 7).geometry = new THREE.CylinderGeometry().toNonIndexed(); // mixed indexing still merges
  const paddle = box(blue, 8);
  paddle.name = "paddle";
  const hidden = box(red, 9);
  hidden.visible = false;
  const before = positions(root);
  const keep = (mesh) => mesh.name === "paddle";
  mergeByMaterial(root, { keep });
  const meshes = [];
  root.traverse((o) => o.isMesh && meshes.push(o));
  const merged = meshes.filter((o) => o.userData.sources);
  assert.deepEqual(merged.map((o) => o.userData.sources).sort(), [2, 2], "two reds, two blues");
  assert.equal(meshes.includes(paddle) && paddle.parent === root, true, "a kept part stays as it was");
  assert.equal(meshes.includes(hidden), true, "a hidden part is not merged into the drawn mesh");
  assert.equal(meshes.filter((o) => o.castShadow).length, 1, "the shadow caster keeps its own mesh");
  // Every vertex where it was (the hidden part is still there, unmerged).
  assert.deepEqual(positions(root), before);
  // The inner group held only merged meshes: it is gone; the root's own place is untouched.
  assert.equal(inner.parent, null);
  assert.equal(root.position.x, 5);
  // Nothing to merge: the root comes back as it was.
  const single = new THREE.Group();
  single.add(new THREE.Mesh(new THREE.BoxGeometry(), red));
  assert.equal(mergeByMaterial(single).children.length, 1);
}

// 2. Road closures: each end and tent merges by material; the lamps still flash through their one
// material, and the ends keep their place.
{
  const { RoadClosureView } = await import("../static/js/render/road-closures.js");
  const scene = new THREE.Scene();
  const end = { k: 0, x: 3, y: 5, psi: 0.3, lo: -2, hi: 2 };
  const edge = {
    pts: [
      [0, 0],
      [80, 0],
    ],
    cum: [0, 80],
    asphalt: [-4, 4],
  };
  const closure = {
    id: 1,
    edges: ["road"],
    since: 0,
    ends: [end, { ...end, k: 1, x: 60, psi: Math.PI }],
    boards: [
      { end: 0, x: 3, y: 4, spec: { width: 2 } },
      { end: 0, x: 3, y: 6.5, spec: { width: 2 } },
      { end: 1, x: 60, y: 5, spec: { width: 2 } },
    ],
  };
  const world = { map: { edges: new Map([["road", edge]]) }, roadClosures: { list: [closure] } };
  const view = new RoadClosureView(scene);
  view.sync(world, 0.25);
  const [mesh] = scene.children;
  const [start, finish, ...tents] = mesh.children;
  assert.deepEqual([start.position.x, finish.position.x], [3, 60]);
  assert.deepEqual(
    tents.map((t) => [t.position.x, t.position.z]),
    [
      [24, 2],
      [40, -2],
      [56, 2],
    ],
  );
  for (const tent of tents) assert.deepEqual(tent.children.map((m) => m.userData.sources).sort(), [2, 5]);
  // Each end has rails, legs, lamps, posts, two sign faces, cones and bands.
  const [lamp, other] = [start, finish].map((end) => {
    const parts = end.getObjectsByProperty("isMesh", true);
    assert.ok(parts.length <= 8, `draws: ${parts.length}`);
    return parts.find((o) => o.material.emissive?.getHex() === 0xffa000);
  });
  assert.equal(lamp.userData.sources, 2, "the end's lamps are one mesh");
  assert.ok(lamp.material === other.material && lamp.material.emissiveIntensity > 0);
  view.sync(world, 0.75);
  assert.equal(lamp.material.emissiveIntensity, 0, "and flash together");
  world.roadClosures.list = [];
  view.sync(world);
  assert.equal(scene.children.length, 0);
}

// 3. Contraflow markings and signs: the lane line as one ribbon, and the symbols, post and plates as a
// mesh per material for the map.
{
  const { buildContraflow } = await import("../static/js/render/contraflow.js");
  const e = {
    id: "e",
    from: "a",
    to: "b",
    pts: [
      [0, 0],
      [120, 0],
    ],
    length: 120,
    asphalt: [-4, 4],
  };
  const map = {
    contraflow: new Map(),
    edges: new Map([["e", e]]),
    inn: new Map(),
    out: new Map(),
    headingOut: () => 0,
    turnAngle: () => 0,
  };
  const build = (side, parking, kind = "lane") => {
    e.parking = parking;
    map.contraflow.set("e", { edge: "e", side, kind });
    return buildContraflow(map);
  };
  // A material kept by road detail but never attached to a mesh would escape a scene census.
  const [group, shared] = ["lane", "shared"].map((kind) => {
    const created = mock.method(THREE.Material.prototype, "setValues").mock;
    const block = build("right", undefined, kind);
    created.restore();
    const paints = created.calls.filter((call) => call.arguments[0]?.alphaMap);
    assert.equal(paints.length, 1, `only the ${kind} symbol is allocated`);
    const symbols = block.children.find((m) => m.material === paints[0].this);
    assert.equal(symbols?.userData.sources, 4, "four symbols use the allocated material in one mesh");
    const arrow = symbols.material.alphaMap.image.trace.some(([op]) => op === "fill");
    assert.equal(arrow, kind === "lane", "a filled arrow in a lane, open chevrons on a shared street");
    return block;
  });
  assert.equal(shared.children.length, 4, "sharrows need no lane stripe");
  assert.equal(group.children.length, 5, "symbols, a line, a post and two plates");
  group.updateMatrixWorld(true);
  for (const side of [-1, 1]) {
    const ray = new THREE.Raycaster(new THREE.Vector3(4, 2.3, 4.8 + side), new THREE.Vector3(0, 0, -side));
    const hits = ray.intersectObject(group);
    assert.ok(hits[0]?.object.material.map?.isTexture, "the ONE WAY plate covers the post from either side");
    assert.ok(hits.some((hit) => hit.object.geometry.type === "CylinderGeometry"));
  }
  const parking = [1.5, 2];
  for (const [block, centre] of [
    [group, 2.5],
    [build("left"), -2.5],
    [build("right", parking), 0.5],
    [build("left", parking), -1],
  ]) {
    const line = block.children.find((o) => o.geometry.hasAttribute("aMark"));
    const { min, max } = new THREE.Box3().setFromObject(line);
    near((min.z + max.z) / 2, centre, 1e-5, "1.5 m in from the kerb or parking lane");
    assert.ok(Math.abs(min.x - 3) < 0.1 && Math.abs(max.x - 117) < 0.1, "the lane line runs the street's length");
    assert.ok(max.z - min.z < 0.3 && min.y === 0 && max.y === 0, "a thin line, flat on the road");
  }
}

// 4. Street lights: with multi-draw, both designs' poles, heads and lenses in a batch per material.
{
  const { buildStreetLights } = await import("../static/js/render/citylights.js");
  const { sceneryFor } = await import("../static/js/map/scenery.js");
  const fixture = { edges: new Map() };
  sceneryFor(fixture).lamps.push(
    { x: 0, y: 0, lx: 0, ly: 0, h: 7, heading: 0, tall: false },
    { x: 80, y: 0, lx: 80, ly: 0, h: 8.4, heading: 0, tall: true },
    { x: 160, y: 0, lx: 160, ly: 0, h: 8.4, heading: 1, tall: true },
  );
  setMultiDraw(true);
  const group = new THREE.Group();
  const lights = buildStreetLights(fixture, group);
  setMultiDraw(false);
  const batches = [];
  group.traverse((o) => o.isBatchedMesh && batches.push(o));
  assert.deepEqual(batches.map((b) => b.name).sort(), [
    "Street light heads",
    "Street light lenses",
    "Street light poles",
  ]);
  assert.equal(
    batches.every((b) => b.instanceCount === 3),
    true,
  );
  assert.equal(
    batches.every((b) => b.userData.geometryIds.size === 2),
    true,
    "the tall and the short design",
  );
  const lenses = batches.find((b) => b.name === "Street light lenses");
  assert.equal(lenses.castShadow, false);
  assert.equal(batches.filter((b) => b.castShadow).length, 2);
  lights.setOutage(true);
  assert.equal(lenses.parent.visible, false, "a power cut still darkens the lenses");
  lights.setOutage(false);
  assert.equal(group.children.filter((o) => o.isInstancedMesh && o.name === "").length, 0);
  // Without multi-draw the instanced designs stay.
  const plain = new THREE.Group();
  buildStreetLights(fixture, plain);
  assert.equal(plain.children.filter((o) => o.isInstancedMesh).length, 4, "two designs' poles and heads");
}

// 5. The memory estimate names its largest textures. A broken scene must fail both profile reports.
{
  const { estimateGPUMemory } = await import("../static/js/render/gpu-memory.js");
  const scene = new THREE.Scene();
  const big = new THREE.DataTexture(new Uint8Array(512 * 512 * 4), 512, 512);
  big.name = "atlas";
  const small = new THREE.DataTexture(new Uint8Array(16 * 16 * 4), 16, 16);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ map: small, alphaMap: big })));
  const { largest_textures: largest } = estimateGPUMemory(scene, { largest: 1 });
  assert.deepEqual(largest, [{ name: "atlas", width: 512, height: 512, bytes: 512 * 512 * 4 }]);
  assert.equal("largest_textures" in estimateGPUMemory(scene), false);
}

// 6. Long tasks, where the browser reports them, show in the live readout.
{
  const previous = globalThis.PerformanceObserver;
  let observer;
  globalThis.PerformanceObserver = class {
    static supportedEntryTypes = ["longtask"];
    constructor(callback) {
      this.callback = callback;
    }
    observe({ type, entryTypes }) {
      if (type === "longtask" || entryTypes?.includes("longtask")) observer = this;
    }
    disconnect() {
      this.disconnected = true;
    }
  };
  globalThis.document.body = { append() {} };
  const realCreate = globalThis.document.createElement;
  globalThis.document.createElement = () => ({ style: {}, setAttribute() {}, remove() {} });
  const { FrameStats } = await import("../static/js/render/frame-stats.js");
  const info = { autoReset: true, render: { calls: 0, triangles: 0 }, reset() {} };
  const stats = new FrameStats({ info });
  assert.ok(!!observer, "subscribed to long tasks");
  observer.callback({ getEntries: () => [{}, {}] });
  stats.begin();
  stats.end(0);
  stats.begin();
  const text = stats.end(600);
  assert.match(text.split("\n")[3], /2 long tasks$/);
  stats.dispose();
  assert.equal(observer.disconnected, true);
  globalThis.document.createElement = realCreate;
  globalThis.PerformanceObserver = previous;
}

// 7. Count surviving batch instances separately in the driver's mirrors and the main view.
{
  const scene = new THREE.Scene();
  const batch = new THREE.BatchedMesh(8, 24, 36, new THREE.MeshStandardMaterial());
  batch.name = "Street trees crown";
  batch._multiDrawCount = 5;
  scene.add(batch);
  let target;
  const renderer = {
    info: { render: { calls: 0, triangles: 0 } },
    getRenderTarget: () => target,
    renderBufferDirect() {
      this.info.render.calls++;
      this.info.render.triangles += 10;
    },
  };
  const camera = new THREE.PerspectiveCamera();
  const mirrors = { centre: { camera: camera.clone() }, left: { camera: camera.clone() } };
  const draw = (eye, rt) => {
    target = rt;
    renderer.renderBufferDirect(eye, scene, batch.geometry, batch.material, batch, null);
  };
  for (const post of [null, { sceneRT: {} }]) {
    for (const due of [mirrors.centre, null, mirrors.left]) {
      const render = () => {
        if (due) draw(due.camera, post ? {} : null);
        draw(camera, post?.sceneRT ?? null);
      };
      const view = { renderer, scene, post, mirrors, render };
      const { passes, top } = profileDrawCalls({ world: { paused: false }, view });
      assert.equal(top[0].instances, due ? 10 : 5);
      assert.equal(passes.main.instances, 5);
      assert.equal(passes.mirrors?.draws ?? 0, due ? 1 : 0);
      assert.equal(passes.mirrors?.triangles ?? 0, due ? 10 : 0);
    }
  }
}

// 8. What a feature mounts without a name takes its key, so profiles can say whose draws they are;
// named objects keep their names.
{
  const { mountFeatureViews } = await import("../static/js/render/feature-views.js");
  const scene = new THREE.Scene();
  const named = new THREE.Group();
  named.name = "Roads";
  scene.add(named);
  const view = { scene, camera: new THREE.PerspectiveCamera(), addScenery: (g) => scene.add(g) };
  const world = {
    map: { edges: new Map(), scrambles: new Map() },
    t: 0,
    pxo: true, // (pedestrian crossovers mount an unnamed group, even with none on the map)
    npcs: [],
    crowd: { pxo: true, marked: [], list: [] },
    contraflow: { enabled: false },
    driveways: { enabled: false },
    geese: { enabled: false },
    potholes: { enabled: false },
    sunGlare: { enabled: false },
  };
  const mounted = mountFeatureViews(view, world);
  assert.ok(mounted.pxo, "the crossover view mounted");
  assert.equal(named.name, "Roads", "what was there keeps its name");
  assert.deepEqual(
    scene.children.slice(1).map((o) => o.name),
    ["feature pxo"],
  );
}

// 9. Resolution that follows the device: long frames step the pixel ratio down to 60% of the preset's
// at most, quick ones step it back, and a quality change starts again from the preset.
{
  const { AdaptiveResolution, presetPixelRatio, ADAPTIVE } = await import("../static/js/render/adaptive-resolution.js");
  assert.equal(presetPixelRatio("ultra", 2), 2);
  assert.equal(presetPixelRatio("ultra", 1.5), 1.5);
  assert.equal(presetPixelRatio("high", 2), 1);
  assert.equal(presetPixelRatio("nonsense", 2), 1);
  let ratio = 2,
    resized = 0;
  const view = {
    quality: "ultra",
    renderer: { getPixelRatio: () => ratio, setPixelRatio: (r) => (ratio = r) },
    resize: () => resized++,
  };
  globalThis.devicePixelRatio = 2;
  const adaptive = new AdaptiveResolution(view);
  const run = (ms, seconds) => {
    for (let t = 0; t < seconds * 1000; t += ms) adaptive.update(ms);
  };
  run(60, ADAPTIVE.startS - 0.1);
  run(16.7, 3);
  assert.equal(resized, 0, "the street's first seconds decide nothing");
  run(19, 5);
  assert.equal(ratio, 2, "frames near the goal change nothing");
  for (let i = 0; i < 6; i++) {
    adaptive.update(400);
    run(16.7, 3);
  }
  assert.equal(resized, 0, "nor does a long frame now and then");
  // (a graphics chip that is behind: its frames take as long as they have pixels)
  const chip = (ms, seconds) => {
    for (let t = 0; t < seconds; ) {
      const length = Math.max(16.7, ms * (ratio / 2) ** 2);
      adaptive.update(length);
      t += length / 1000;
    }
  };
  chip(26, 4);
  assert.equal(adaptive.scale, 0.85);
  assert.equal(ratio, 1.7);
  assert.equal(resized, 1);
  assert.equal(view.resolutionScale, 0.85);
  chip(90, 20);
  assert.equal(adaptive.scale, 0.6, "never below 60% of the preset's");
  assert.equal(adaptive.scale, Math.min(...ADAPTIVE.scales));
  assert.ok(Math.abs(ratio - 1.2) < 1e-9);
  adaptive.update(5000); // (a hidden tab's jump)
  assert.equal(adaptive.scale, 0.6);
  chip(16, ADAPTIVE.fastS + 2);
  assert.equal(adaptive.scale, 0.7, "quick frames step back up");
  chip(16, 40);
  assert.equal(adaptive.scale, 1);
  assert.equal(ratio, 2);
  // Someone else (a quality change) sets the ratio: start again from the preset.
  chip(26, 4);
  assert.equal(ratio, 1.7);
  ratio = 1;
  view.quality = "high";
  adaptive.update(16);
  assert.equal(adaptive.scale, 1);
  assert.equal(view.resolutionScale, 1);
  delete globalThis.devicePixelRatio;
}

// 10. People far from the camera stop casting shadows, with a margin so they do not flicker; their
// carried things follow, and their own non-casting parts stay as they were.
{
  const { setShadowCasting, PEOPLE_SHADOW_M } = await import("../static/js/render/feature-views.js");
  const person = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  body.castShadow = true;
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
  decal.castShadow = false;
  person.add(body, decal);
  assert.equal(setShadowCasting(person, false), true);
  assert.equal(body.castShadow || decal.castShadow, false);
  assert.equal(setShadowCasting(person, false), false, "no work when nothing changes");
  setShadowCasting(person, true);
  assert.equal(body.castShadow, true);
  assert.equal(decal.castShadow, false, "a part that never cast stays so");
  assert.ok(PEOPLE_SHADOW_M[0] < PEOPLE_SHADOW_M[1]);
  // Through the adapter: a far pedestrian casts none, a near one does.
  const { mountActorViews } = await import("../static/js/render/feature-views.js");
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const view = { scene, camera, addScenery: (g) => scene.add(g) };
  const near = { id: "near", look: "a", x: 10, y: 0, psi: 0, v: 1, phase: 0 };
  const far = { id: "far", look: "b", x: 100, y: 0, psi: 0, v: 1, phase: 0 }; // (drawn: within 130 m)
  const world = actorWorld({ crowd: { list: [near, far] } });
  const actors = mountActorViews(view, world, { vehicles: [] });
  actors.updatePeople(1, null, 0);
  const casts = (id) => {
    let any = false;
    actors.people.get(id).traverse((o) => o.isMesh && o.castShadow && (any = true));
    return any;
  };
  assert.equal(casts("near"), true);
  assert.equal(casts("far"), false);
  far.x = PEOPLE_SHADOW_M[0] + 4; // inside the outer distance, outside the inner: no change
  actors.updatePeople(1, null, 0);
  assert.equal(casts("far"), false);
  far.x = PEOPLE_SHADOW_M[0] - 4;
  actors.updatePeople(1, null, 0);
  assert.equal(casts("far"), true, "close again, it casts again");
}

// 11. Past the detail distance a car's and a bicycle's contact shadows are left out.
{
  const { TrafficCarBatches, TRAFFIC_DETAIL_M } = await import("../static/js/render/traffic-cars.js");
  const { createCarMesh, createBikeMesh, syncCar, syncBike } = await import("../static/js/render/cars.js");
  const { CAR } = await import("../static/js/sim/vehicle.js");
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const batches = new TrafficCarBatches(scene, { multiDraw: true, camera });
  const car = createCarMesh(0x335577, "car_1"),
    bike = createBikeMesh(0x2b6cb0, "rider_1");
  scene.add(car, bike);
  const place = (x) => {
    syncCar(car, { x, y: 0, psi: 0, v: 5, ax: 0, spec: CAR }, 0.1, 0, 0);
    syncBike(bike, { x, y: 4, psi: 0, v: 4, latAccel: 0 }, 0.1);
    batches.add(car);
    batches.addBike(bike);
    batches.flush();
  };
  const decals = () => {
    let n = 0;
    for (const b of scene.children.filter((o) => o.isBatchedMesh && o.material.depthWrite === false && o.material.map))
      for (let i = 0; i < b.maxInstanceCount; i++) if (b.getVisibleAt(i)) n++;
    return n;
  };
  place(20);
  assert.equal(decals(), 2, "both contact shadows near the camera");
  place(TRAFFIC_DETAIL_M + 40);
  assert.equal(decals(), 0);
  assert.equal(car.userData.blob.layers.mask === 0 && bike.userData.blob.layers.mask === 0, true, "drawn by nothing");
  place(20);
  assert.equal(decals(), 2);
}

// 12. Each matched pose draws the snapped eye once, after any running start.
{
  const ego = { x: 1, y: 2, psi: 0 };
  const world = { ego, paused: false, t: 0, crowd: { list: [{ id: "ped_1", x: 20, y: 3, psi: 0 }] } };
  const obstacles = {};
  const view = {
    camera: new THREE.PerspectiveCamera(),
    chaseObstacles: obstacles,
    mode: "chase",
    setCamera(mode) {
      this.mode = mode;
      return mode;
    },
    renderer: { info: { autoReset: true } },
  };
  const draws = [];
  const app = {
    world,
    view,
    fleet: {
      vehicles: [
        { id: "car_1", kind: "car", x: 5, y: 5, psi: 0, v: 1 },
        { id: "bike_1", kind: "bike", x: 40, y: 2, psi: Math.PI / 2 },
      ],
    },
    advance(seconds) {
      if (!world.paused) world.t += seconds;
      else {
        draws.push([seconds, view.chaseClearance, view.snapCamera]);
        view.camera.position.set(ego.x, 3, -ego.y);
        view.snapCamera = false;
      }
    },
  };
  for (const [pose, x, y] of [
    ["spawn", 1, 2],
    ["cyclist", 40, -8],
    ["pedestrian", 8, 3],
    ["traffic", -7, 5],
  ]) {
    const ref = setProfilePose(app, pose);
    assert.deepEqual(draws.splice(0), [[1 / 30, false, true]], pose);
    assert.equal(ref.pose, pose);
    assert.equal(ref.t, pose === "traffic" ? 1 : 0);
    assert.deepEqual(ref.camera.eye, [x, 3, -y], pose);
    assert.equal(view.chaseClearance, undefined);
    assert.ok(view.chaseObstacles === obstacles);
  }
  app.fleet.vehicles = [];
  assert.throws(() => setProfilePose(app, "cyclist"), /No bicycle/);
  assert.throws(() => setProfilePose(app, "traffic"), /No ordinary moving car/);
  assert.equal(world.paused, true);
}

// 13. The census counts batch capacity and keeps the shadow lights in scene order.
{
  const scene = new THREE.Scene();
  const batch = new THREE.BatchedMesh(16, 8, 8, new THREE.MeshBasicMaterial());
  const id = batch.addGeometry(new THREE.PlaneGeometry());
  for (let i = 0; i < 3; i++) batch.addInstance(id);
  const sun = new THREE.DirectionalLight();
  const lamp = new THREE.SpotLight();
  sun.castShadow = lamp.castShadow = true;
  lamp.name = "Headlamp";
  lamp.visible = false;
  lamp.shadow.mapSize.set(1024, 1024);
  scene.add(batch, sun, new THREE.AmbientLight(), lamp);
  const census = profileScene({ view: { scene, renderer: { info: { memory: {}, programs: [] } }, multiDraw: true } });
  assertFields(census, { batched_instances: 3, batched_capacity: 16, lights: 3 });
  assert.deepEqual(census.shadow_lights, [
    { name: "DirectionalLight", map: 512, visible: true },
    { name: "Headlamp", map: 1024, visible: false },
  ]);
}

process.exit(0);
