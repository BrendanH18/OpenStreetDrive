// What a drive may show later, compiled before it starts: precompile.js `later`, and the samples
// each feature view's `warm` hands it.
import { compileLights } from "./render_actor_test_support.mjs";
import assert, { same } from "./safe_assert.mjs";
import { test } from "./named_checks.mjs";
import { throughStreet } from "./straight_roads.mjs";

const THREE = await import("three");
const { compileFrame, compileRest, laterGroup } = await import("../static/js/render/precompile.js");
const { compileViews } = await import("../static/js/render/feature-views.js");

const { atOnce } = await import("../static/js/slices.js");
const meshesOf = (root) => {
  const found = [];
  root.traverse((object) => object.isMesh && found.push(object));
  return found;
};

// A renderer that notes, for each compile, the materials it reaches and the lights it counts, as
// Three's compile does: materials on every object, lights only on visible ones.
function fakeRenderer(fail = false) {
  const calls = [];
  return {
    calls,
    shadowMap: { enabled: true },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget() {},
    compile(root, camera, scene = root) {
      const call = { materials: new Set(), kinds: [], lights: compileLights(root, camera, scene).lights.length };
      root.traverse((object) => {
        if (!object.isMesh) return;
        for (const material of [object.material].flat()) call.materials.add(material);
        call.kinds.push(object.isInstancedMesh ? "instanced" : "mesh");
      });
      calls.push(call);
      if (fail) throw new Error("context lost");
      return call.materials;
    },
  };
}

test("a later actor compiles after the scene, with its shadow, is never put in it, and adds no light", () => {
  const scene = new THREE.Scene();
  const otherLayer = new THREE.PointLight();
  otherLayer.layers.set(1);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  scene.add(new THREE.PointLight(), otherLayer, wall);
  const cones = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 1);
  cones.castShadow = true;
  const siren = new THREE.Group().add(cones, new THREE.PointLight());
  const later = laterGroup([siren]);
  const view = { scene, camera: new THREE.PerspectiveCamera(), post: null, later };
  const direct = fakeRenderer();
  direct.compile(siren, view.camera, scene);
  assert.equal(direct.calls[0].lights, 2, "compiling the entire siren would add its point light");
  const offscreen = new THREE.WebGLRenderTarget(1, 1);
  // (a change of weather, time or quality compiles again: the same samples serve)
  for (let round = 0; round < 2; round++) {
    const renderer = fakeRenderer();
    compileFrame({ ...view, renderer }, { offscreen });
    assert.equal(
      renderer.calls.some((call) => call.materials.has(cones.material)),
      false,
      "the first frame does not wait for it",
    );
    renderer.calls.length = 0;
    atOnce(compileRest({ ...view, renderer }, { offscreen }));
    const [main, shadows] = renderer.calls;
    assert.equal(main.materials.has(cones.material), true);
    assert.equal(main.lights, 1);
    assert.deepEqual(shadows.kinds, ["instanced"]);
    assert.equal(scene.children.length, 3);
    assert.equal(later.parent, null);
    same(siren.parent, later);
  }
  const lost = { ...view, renderer: fakeRenderer(true) };
  assert.throws(() => compileFrame(lost, { offscreen }), /context lost/);
  assert.throws(() => atOnce(compileRest(lost, { offscreen })), /context lost/);
  assert.equal(scene.children.length, 3, "a failed compile leaves the scene as it was");
});

// ---- What the features hand it ----
function program({ material, geometry, isInstancedMesh, castShadow }) {
  return JSON.stringify({
    attributes: Object.entries(geometry.attributes)
      .map(([name, { itemSize }]) => `${name}:${itemSize}`)
      .sort(),
    instanced: !!isInstancedMesh,
    castShadow,
    material: ["type", "transparent", "vertexColors", "side", "alphaTest"].map((key) => material[key]),
    map: !!material.map,
    emissiveMap: !!material.emissiveMap,
    shader: material.customProgramCacheKey(),
  });
}
function checkWarm(view, key, on, actor, include = () => true) {
  test(`${key} warms its real shader variants only when enabled`, () => {
    for (const world of [{}, { [key]: { count: 0, enabled: false } }])
      assert.equal(view.warm({ world, fleet: {} }).length, 0);
    const meshes = view.warm({ world: { [key]: on }, fleet: {} }).flatMap(meshesOf);
    assert.ok(meshes.every((mesh) => mesh.material && mesh.geometry.getAttribute("position").count > 0));
    const programs = (list) => new Set(list.filter(include).map(program));
    const actual = programs(meshes);
    assert.ok(actual.size > 0);
    assert.deepEqual(actual, programs(meshesOf(actor)));
  });
}

const work = await import("../static/js/render/work-zone.js");
const lane = await import("../static/js/render/lane-closure.js");
const road = await import("../static/js/render/road-closures.js");
const map = throughStreet({ east: { lane_offsets: [1.6, 4.8], asphalt: [-3.2, 6.4] } });
const zone = { id: "work", r: 30, f: 60, heading: 0 };
// The crew and truck use other programs. These hooks warm the cones and cut-out faces.
const conesAndSigns = (mesh) => mesh.isInstancedMesh || mesh.material.alphaTest > 0;
const flaggers = { closed: [-180, -4], open: [-130, 4] };
const workZone = work.createWorkZoneMesh({ ...zone, closed: "in", flaggers, signs: flaggers }, map);
checkWarm(work.view, "workZones", { count: 2 }, workZone, conesAndSigns);
const signs = { ahead: [-195, -7], merge: [-185, -7] };
const merge = lane.createLaneClosureMesh({ ...zone, edge: "in", m: 15, open: 0, closed: 1, signs }, map);
checkWarm(lane.view, "laneClosures", { count: 1 }, merge, conesAndSigns);
const ends = [0, 1].map((k) => ({ k, x: k * 100, y: 0, psi: k * Math.PI, lo: -3, hi: 3 }));
const boards = ends.map(({ k, x, y }) => ({ end: k, x, y, spec: { width: 2 } }));
const closure = road.createRoadClosureMesh({ id: "closed", edges: ["in"], ends, boards }, map);
checkWarm(road.view, "roadClosures", { enabled: true }, closure);

const { IceView, view: iceView } = await import("../static/js/render/black-ice.js");
const ice = new IceView(new THREE.Scene());
const line = { pts: Array.from([0, 12], (x) => [x, 0]), cum: [0, 12] };
ice.sync({ ice: { enabled: true, version: 1, list: [{ ...line, shape: 1, len: 12, lo: -1.5, hi: 1.5 }] } });
checkWarm(iceView, "ice", { enabled: true }, ice.group);

test("a view's warm must be a function, and the adapter collects them", () => {
  const warm = () => [];
  assert.equal(compileViews([{ key: "thing", view: { warm } }]).warm[0] === warm, true);
  assert.equal(compileViews([{ key: "thing", view: {} }]).warm.length, 0);
  assert.throws(() => compileViews([{ key: "thing", view: { warm: [] } }]), /thing: warm must be a function/);
});

process.exit(0);
