// The warm-up before the first frame (render/warm-up.js) and what each feature hands it.
// node --experimental-default-type=module scripts/test_warm_up.mjs
import "./render_actor_test_support.mjs";
import assert, { same } from "./safe_assert.mjs";

const THREE = await import("three");
const { SAMPLE_SCALE, warmUp } = await import("../static/js/render/warm-up.js");
const { compileViews } = await import("../static/js/render/feature-views.js");

let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};

// A renderer that notes the target bound and what the scene held when it was asked to compile.
function fakeView({ post = null, bound = null, compile = () => {} } = {}) {
  const calls = [];
  const renderer = {
    target: bound,
    getRenderTarget: () => renderer.target,
    setRenderTarget: (target) => (renderer.target = target),
    compile(scene, camera) {
      calls.push({ target: renderer.target, camera, holder: scene.getObjectByName("warm-up") });
      compile();
    },
  };
  return { renderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), post, calls };
}
const meshesOf = (root) => {
  const found = [];
  root.traverse((object) => object.isMesh && found.push(object));
  return found;
};
// How many times each thing is disposed of.
const disposals = (...things) => {
  const counts = things.map(() => 0);
  things.forEach((thing, i) => thing.addEventListener("dispose", () => counts[i]++));
  return counts;
};

test("the scene compiles for the target the frame draws into, and the old target comes back", () => {
  const sceneRT = { name: "sceneRT" },
    elsewhere = { name: "elsewhere" };
  const high = fakeView({ post: { sceneRT }, bound: elsewhere });
  warmUp(high)();
  assert.equal(high.calls.length, 1);
  same(high.calls[0].target, sceneRT);
  same(high.calls[0].camera, high.camera);
  same(high.renderer.target, elsewhere);
  const low = fakeView({ bound: elsewhere });
  warmUp(low)();
  assert.equal(low.calls[0].target, null); // (without post-processing the frame draws to the canvas)
  same(low.renderer.target, elsewhere);
});

test("samples are drawn, hidden or not, but too small to see and without another light", () => {
  const view = fakeView();
  const sample = new THREE.Group(),
    hidden = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial()),
    lamp = new THREE.PointLight();
  hidden.visible = false;
  sample.add(hidden, lamp);
  const settle = warmUp(view, [sample]);
  const { holder } = view.calls[0];
  assert.equal(holder.parent === view.scene, true);
  assert.deepEqual([sample.visible, hidden.visible, hidden.frustumCulled], [true, true, false]);
  assert.equal(lamp.visible, false);
  view.scene.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(hidden).getSize(new THREE.Vector3());
  assert.ok(size.length() < 2 * 2 * SAMPLE_SCALE);
  // (they stay for the frame, whose draw makes their shadow programs and textures)
  assert.equal(view.scene.children.length, 1);
  settle();
  assert.equal(view.scene.children.length, 0);
});

test("afterwards the samples' geometry goes and their materials, which hold the programs, stay", () => {
  const view = fakeView();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const gone = disposals(mesh.geometry, mesh.material);
  const settle = warmUp(view, [mesh]);
  assert.deepEqual(gone, [0, 0]);
  settle();
  assert.deepEqual(gone, [1, 0]);
});

test("each kind of instanced shadow caster is drawn once, and the scenery keeps its resources", () => {
  const view = fakeView();
  const instanced = (colored, casts) => {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 5);
    if (colored) mesh.setColorAt(0, new THREE.Color(1, 0, 0));
    mesh.castShadow = casts;
    view.scene.add(mesh);
    return mesh;
  };
  const scenery = [instanced(false, true), instanced(false, true), instanced(true, true), instanced(true, false)];
  const gone = disposals(...scenery.flatMap((mesh) => [mesh, mesh.geometry, mesh.material]));
  const settle = warmUp(view);
  const casters = meshesOf(view.calls[0].holder);
  assert.deepEqual(casters.map((mesh) => !!mesh.instanceColor).sort(), [false, true]);
  assert.equal(
    casters.every((mesh) => mesh.castShadow && mesh.count === 1),
    true,
  );
  const released = disposals(...casters);
  settle();
  assert.deepEqual(released, [1, 1]);
  assert.deepEqual(
    gone,
    gone.map(() => 0),
  );
  assert.deepEqual(
    scenery.map((mesh) => mesh.count),
    [5, 5, 5, 5],
  );
  assert.equal(view.scene.children.length, 4);
});

test("a compile that fails leaves the frame to draw as it would have", () => {
  const bound = { name: "bound" };
  const view = fakeView({
    post: { sceneRT: { name: "sceneRT" } },
    bound,
    compile() {
      throw new Error("context lost");
    },
  });
  const settle = warmUp(view, [new THREE.Mesh()]);
  same(view.renderer.target, bound);
  settle();
  assert.equal(view.scene.children.length, 0);
});

// ---- What the features hand it ----
const options = {
  "work-zone": { workZones: { count: 2 } },
  "lane-closure": { laneClosures: { count: 1 } },
  "road-closures": { roadClosures: { enabled: true } },
};
for (const [module, on] of Object.entries(options)) {
  const { view } = await import(`../static/js/render/${module}.js`);
  test(`${module}: nothing while it is off, its materials once it is on`, () => {
    for (const world of [{}, ...Object.keys(on).map((key) => ({ [key]: { count: 0, enabled: false } }))])
      assert.equal(view.warm({ world, fleet: {} }).length, 0);
    const made = view.warm({ world: on, fleet: {} });
    const meshes = made.flatMap(meshesOf);
    assert.ok(meshes.length >= 3, `${meshes.length} meshes`);
    assert.equal(
      meshes.every((mesh) => mesh.material && mesh.geometry.getAttribute("position").count > 0),
      true,
    );
  });
}

test("a view's warm must be a function, and the adapter collects them", () => {
  const warm = () => [];
  assert.equal(compileViews([{ key: "thing", view: { warm } }]).warm[0] === warm, true);
  assert.equal(compileViews([{ key: "thing", view: {} }]).warm.length, 0);
  assert.throws(() => compileViews([{ key: "thing", view: { warm: [] } }]), /thing: warm must be a function/);
});

console.log(`${checks} checks passed`);
process.exit(0);
