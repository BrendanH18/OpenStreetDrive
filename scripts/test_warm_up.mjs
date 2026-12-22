// What a drive may show later, compiled before it starts: precompile.js `later`, and the samples
// each feature view's `warm` hands it.
// node --experimental-default-type=module scripts/test_warm_up.mjs
import "./render_actor_test_support.mjs";
import assert, { same } from "./safe_assert.mjs";

const THREE = await import("three");
const { compileFrame, compileRest, laterGroup } = await import("../static/js/render/precompile.js");
const { compileViews } = await import("../static/js/render/feature-views.js");

let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};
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
    compile(root, _camera, scene = root) {
      const call = { materials: new Set(), kinds: [], lights: 0 };
      root.traverse((object) => {
        if (!object.isMesh) return;
        for (const material of [object.material].flat()) call.materials.add(material);
        call.kinds.push(object.isInstancedMesh ? "instanced" : "mesh");
      });
      scene.traverseVisible((object) => object.isLight && call.lights++);
      calls.push(call);
      if (fail) throw new Error("context lost");
      return call.materials;
    },
  };
}

test("a later actor compiles after the scene, with its shadow, is never put in it, and adds no light", () => {
  const scene = new THREE.Scene();
  scene.add(new THREE.PointLight(), new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
  const cones = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 1);
  cones.castShadow = true;
  const siren = new THREE.Group().add(cones, new THREE.PointLight());
  const later = laterGroup([siren]);
  const view = { scene, camera: new THREE.PerspectiveCamera(), post: null, later };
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
    assert.equal(scene.children.length, 2);
    assert.equal(later.parent, null);
    same(siren.parent, later);
  }
  const lost = { ...view, renderer: fakeRenderer(true) };
  assert.throws(() => compileFrame(lost, { offscreen }), /context lost/);
  assert.throws(() => atOnce(compileRest(lost, { offscreen })), /context lost/);
  assert.equal(scene.children.length, 2, "a failed compile leaves the scene as it was");
});

// ---- What the features hand it ----
const options = {
  "work-zone": { workZones: { count: 2 } },
  "lane-closure": { laneClosures: { count: 1 } },
  "road-closures": { roadClosures: { enabled: true } },
  "black-ice": { ice: { enabled: true } },
};
for (const [module, on] of Object.entries(options)) {
  const { view } = await import(`../static/js/render/${module}.js`);
  test(`${module}: nothing while it is off, its materials once it is on`, () => {
    for (const world of [{}, ...Object.keys(on).map((key) => ({ [key]: { count: 0, enabled: false } }))])
      assert.equal(view.warm({ world, fleet: {} }).length, 0);
    const meshes = view.warm({ world: on, fleet: {} }).flatMap(meshesOf);
    assert.ok(meshes.length >= 1);
    assert.equal(
      meshes.every((mesh) => mesh.material && mesh.geometry.getAttribute("position").count > 0),
      true,
    );
  });
}

const { IceView, view: iceView } = await import("../static/js/render/black-ice.js");
test("the black ice sample asks for the program a real patch does", () => {
  const ice = new IceView(new THREE.Scene());
  const line = { pts: Array.from([0, 12], (x) => [x, 0]), cum: [0, 12] };
  ice.sync({ ice: { enabled: true, version: 1, list: [{ ...line, shape: 1, len: 12, lo: -1.5, hi: 1.5 }] } });
  const [patch] = meshesOf(ice.group);
  const [sample] = iceView.warm({ world: { ice: { enabled: true } } });
  const look = ({ material, geometry }) => ({
    attributes: Object.entries(geometry.attributes)
      .map(([name, { itemSize }]) => `${name}:${itemSize}`)
      .sort(),
    material: ["type", "transparent", "vertexColors", "side", "alphaTest"].map((key) => material[key]),
  });
  assert.deepEqual(look(sample), look(patch));
});

test("a view's warm must be a function, and the adapter collects them", () => {
  const warm = () => [];
  assert.equal(compileViews([{ key: "thing", view: { warm } }]).warm[0] === warm, true);
  assert.equal(compileViews([{ key: "thing", view: {} }]).warm.length, 0);
  assert.throws(() => compileViews([{ key: "thing", view: { warm: [] } }]), /thing: warm must be a function/);
});

console.log(`${checks} checks passed`);
process.exit(0);
