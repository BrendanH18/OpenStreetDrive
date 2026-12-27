// Compare the expected precompile set by pass. The browser check separately catches program links
// during the opening frames.
import { compileLights } from "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { compileFrame, compileObjects, compileRest, drawnIn, laterGroup, shadowLook } = await import(
  "../static/js/render/precompile.js"
);
const { passMaterials } = await import("../static/js/render/post.js");

// A renderer that records each compile: the render target and fog it ran with, and every material
// it would prepare with the object holding it, as Three's compile walks the scene.
const previous = new THREE.WebGLCubeRenderTarget(16);
function recordingRenderer(failOn) {
  let target = previous,
    face = 3,
    mip = 2;
  const calls = [];
  return {
    calls,
    shadowMap: { enabled: true },
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => mip,
    setRenderTarget(next, cubeFace = 0, mipLevel = 0) {
      target = next ?? null;
      face = cubeFace;
      mip = mipLevel;
    },
    compile(root, camera, targetScene = null) {
      const { fog = null, environment = null } = targetScene ?? root;
      const call = { target, fog, environment, root, items: [], ...compileLights(root, camera, targetScene ?? root) };
      root.traverse((object) => {
        if (!(object.isMesh || object.isPoints || object.isLine || object.isSprite) || !object.material) return;
        for (const material of [object.material].flat())
          call.items.push({ object, material, side: material.side, alphaTest: material.alphaTest, map: material.map });
      });
      calls.push(call);
      if (call.items.some(({ material }) => material === failOn)) throw new Error("compile failed");
      return new Set(call.items.map((item) => item.material));
    },
  };
}

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xffffff, 0.002);
scene.environment = new THREE.Texture();
const camera = new THREE.PerspectiveCamera();
const map = new THREE.Texture();
const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map }));
wall.castShadow = true;
const posts = new THREE.InstancedMesh(
  new THREE.BoxGeometry(),
  new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }),
  2,
);
posts.castShadow = true;
const leafMaterial = new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, alphaToCoverage: true });
const leafDepth = new THREE.MeshDepthMaterial({ alphaTest: 0.3, side: THREE.DoubleSide });
const leaves = new THREE.Mesh(new THREE.PlaneGeometry(), leafMaterial);
leaves.castShadow = true;
leaves.customDepthMaterial = leafDepth;
const glass = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({ transparent: true }));
const lamp = new THREE.Mesh(new THREE.SphereGeometry(), new THREE.MeshBasicMaterial());
lamp.castShadow = false;
scene.add(wall, posts, leaves, glass, lamp);
const materials = new Map(scene.children.map((object) => [object, object.material]));
const { fog, environment, children } = scene;
function restored(renderer) {
  assert.ok(renderer.getRenderTarget() === previous);
  assert.deepEqual([renderer.getActiveCubeFace(), renderer.getActiveMipmapLevel()], [3, 2]);
  assert.ok(scene.fog === fog && scene.environment === environment && scene.children === children);
  for (const [object, material] of materials) assert.ok(object.material === material);
  assert.deepEqual([leafDepth.side, leafDepth.alphaTest], [THREE.DoubleSide, 0.3]);
  assert.ok(leafDepth.map === null);
}

// 1. Low: the scene for the canvas, then the shadow casters, with no fog, into a target.
{
  const renderer = recordingRenderer();
  const offscreen = new THREE.WebGLRenderTarget(1, 1);
  const cache = new Map();
  compileFrame({ renderer, scene, camera, post: null }, { offscreen, depthMaterials: cache });
  const [main, ...shadows] = renderer.calls;
  assert.equal(main.target, null, "Low draws the scene onto the canvas");
  assert.deepEqual(
    main.items.map(({ object }) => scene.children.indexOf(Object.getPrototypeOf(object))),
    [0, 1, 2, 3, 4],
    "all of it",
  );
  assert.equal(
    main.items.every(({ object, material }) => materials.get(Object.getPrototypeOf(object)) === material),
    true,
    "with its own materials",
  );
  assert.ok(main.fog === fog && main.environment === environment);
  assert.equal(shadows.length, 2, "the plain casters together, then the cut-out with its own look");
  for (const call of shadows) assert.ok(call.target === offscreen && call.fog === null && call.environment === null);
  const byObject = new Map(
    shadows.flatMap((call) => call.items).map((item) => [Object.getPrototypeOf(item.object), item]),
  );
  assert.equal(byObject.size, 3, "every caster and only the casters");
  assert.equal(byObject.has(glass) || byObject.has(lamp), false);
  const wallDepth = byObject.get(wall);
  assert.equal(wallDepth.material.isMeshDepthMaterial, true);
  assert.equal(wallDepth.side === THREE.BackSide && wallDepth.map === map, true, "the look the shadow pass lends it");
  assert.equal(byObject.get(posts).side, THREE.DoubleSide);
  const postStandIn = byObject.get(posts).object;
  assert.equal(
    postStandIn.isInstancedMesh && postStandIn.geometry === posts.geometry,
    true,
    "a stand-in keeps the kind",
  );
  const leaf = byObject.get(leaves);
  assert.equal(leaf.material === leafDepth, true, "a customDepthMaterial draws its own shadow");
  assert.equal(
    leaf.side === THREE.BackSide && leaf.alphaTest === 0.5 && leaf.map === map,
    true,
    "with the caster's look while it compiles",
  );
  restored(renderer);
  const broken = recordingRenderer(leafDepth);
  assert.throws(() => compileFrame({ renderer: broken, scene, camera, post: null }, { offscreen }), /compile failed/);
  const borrowed = broken.calls.at(-1).items[0];
  assert.ok(borrowed.side === THREE.BackSide && borrowed.alphaTest === 0.5 && borrowed.map === map);
  restored(broken);
  // (the stand-in depth materials stay, so a later precompile reuses them and their programs)
  const kept = [...cache.values()].map((material) => material.id);
  assert.equal(kept.length, 2);
  compileFrame({ renderer, scene, camera, post: null }, { offscreen, depthMaterials: cache });
  assert.deepEqual(
    [...cache.values()].map((material) => material.id),
    kept,
  );
  assert.equal(shadowLook(new THREE.MeshBasicMaterial({ shadowSide: THREE.FrontSide })).side, THREE.FrontSide);
}

// 2. High and Ultra: the scene for a target; Ultra's prepass; each full-screen pass for its own target.
{
  const fake = (name) => {
    const material = new THREE.ShaderMaterial();
    material.name = name;
    return material;
  };
  const post = {
    display: fake("display"),
    bloom: {
      materialHighPassFilter: fake("bright"),
      separableBlurMaterials: [fake("blur")],
      compositeMaterial: fake("composite"),
    },
    smaa: {
      _materialEdges: fake("edges"),
      _materialWeights: fake("weights"),
      _materialBlend: fake("blend"),
      renderToScreen: true,
    },
    ao: null,
    prepassMaterial: new THREE.MeshBasicMaterial({ colorWrite: false }),
  };
  const renderer = recordingRenderer();
  const offscreen = new THREE.WebGLRenderTarget(1, 1);
  const high = [
    post.display,
    post.bloom.materialHighPassFilter,
    ...post.bloom.separableBlurMaterials,
    post.bloom.compositeMaterial,
    post.smaa._materialEdges,
    post.smaa._materialWeights,
    post.smaa._materialBlend,
  ];
  const checkPasses = (renderer, expected) => {
    const listed = passMaterials(post);
    const quads = renderer.calls.filter((call) => call.items[0]?.material.isShaderMaterial);
    assert.equal(listed.length, expected.length);
    assert.equal(quads.length, expected.length);
    for (const [i, material] of expected.entries()) {
      const screen = material === post.smaa._materialBlend;
      assert.ok(listed[i].material === material && listed[i].screen === screen, `listed ${material.name}`);
      assert.ok(quads[i].items[0].material === material, `compiled ${material.name}`);
      assert.ok(quads[i].target === (screen ? null : offscreen), `target for ${material.name}`);
    }
    restored(renderer);
  };
  compileFrame({ renderer, scene, camera, post }, { offscreen });
  assert.equal(
    renderer.calls[0].items.length === 5 && renderer.calls[0].target === offscreen,
    true,
    "High's HDR target",
  );
  checkPasses(renderer, high);
  assert.equal(
    renderer.calls.some((call) => call.items.some((item) => item.material === post.prepassMaterial)),
    false,
  );

  post.ao = {
    gtaoMaterial: fake("gtao"),
    pdMaterial: fake("denoise"),
    copyMaterial: fake("copy"),
    blendMaterial: fake("ao blend"),
  };
  const ultra = recordingRenderer();
  compileFrame({ renderer: ultra, scene, camera, post }, { offscreen });
  const prepass = ultra.calls.slice(1).filter((call) => call.fog === scene.fog && call.target === offscreen);
  const drawn = new Map(
    prepass.flatMap((call) => call.items).map((item) => [Object.getPrototypeOf(item.object), item]),
  );
  assert.equal(drawn.get(wall).material === post.prepassMaterial, true, "opaque surfaces take the override");
  assert.equal(drawn.get(lamp).material === post.prepassMaterial, true);
  assert.equal(drawn.get(leaves).material === leafDepth, true, "cut-outs draw with their depth material");
  assert.equal(drawn.has(glass), false, "transparent surfaces stay out of the prepass");
  const leafLooks = prepass.flatMap((call) => call.items).filter((item) => item.material === leafDepth);
  assert.deepEqual(
    leafLooks.map((item) => item.side),
    [THREE.DoubleSide, THREE.BackSide],
    "as it stands on the first frame, then with the look the shadow pass leaves it",
  );
  const { gtaoMaterial, pdMaterial, copyMaterial, blendMaterial } = post.ao;
  checkPasses(ultra, [...high, gtaoMaterial, pdMaterial, copyMaterial, blendMaterial]);
  const broken = recordingRenderer(post.smaa._materialBlend);
  assert.throws(() => compileFrame({ renderer: broken, scene, camera, post }, { offscreen }), /compile failed/);
  restored(broken);
}

// 3. What the first frame does not show, and what may come later, afterwards and one at a time.
{
  const street = new THREE.Scene();
  street.fog = scene.fog;
  const mesh = (visible) => {
    const made = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    made.visible = visible;
    return made;
  };
  const [house, smoke, sign, gone] = [mesh(true), mesh(false), mesh(true), mesh(false)];
  smoke.castShadow = true;
  // (a signal's glow is hidden until the first frame lights it: it counts as shown)
  const glow = mesh(false);
  glow.userData.drawsSoon = true;
  assert.deepEqual([drawnIn(glow).shown.length, drawnIn(glow).hidden.length], [1, 0]);
  const closed = new THREE.Group().add(sign);
  closed.visible = false;
  const sun = new THREE.DirectionalLight();
  street.add(house, smoke, closed, gone, sun);
  const siren = mesh(true);
  const later = laterGroup([new THREE.Group().add(siren, new THREE.PointLight())]);
  const { shown, hidden } = drawnIn(street);
  const at = (objects) => objects.map((object) => [house, smoke, sign, gone].indexOf(object));
  assert.deepEqual([at(shown), at(hidden)], [[0], [1, 2, 3]], "what stands in something hidden is hidden");
  const renderer = recordingRenderer();
  const view = { renderer, scene: street, camera, post: null, later };
  const targets = { offscreen: new THREE.WebGLRenderTarget(1, 1), depthMaterials: new Map() };
  compileFrame(view, targets);
  const real = (call) => call.items.map(({ object }) => Object.getPrototypeOf(object));
  assert.deepEqual(at(renderer.calls.flatMap(real)), [0], "the first frame's own come first");
  assert.equal(
    renderer.calls.every((call) => call.lights.join() === "DirectionalLight" && call.searched === 2),
    true,
    "with the scene's lights, and nothing else to look through",
  );
  assert.equal(street.children.length === 5 && later.parent === null, true, "the scene is as it was");
  renderer.calls.length = 0;
  const rest = compileRest(view, targets);
  const steps = [];
  for (let step = rest.next(); !step.done; step = rest.next()) {
    steps.push(renderer.calls.splice(0).flatMap(real));
    if (steps.length === 1) gone.removeFromParent();
  }
  assert.deepEqual(
    steps.map((objects) => objects.map((object) => [smoke, sign, siren].indexOf(object))),
    [[0, 0], [1], [2]],
    "then the hidden ones, with their shadows, and what may come later, but nothing that has gone",
  );
  // (while the street is built: lights it does not have yet are counted, and are not left in it)
  compileObjects(view, { ...targets, coming: [new THREE.PointLight(), new THREE.PointLight()] }, [house]);
  assert.equal(renderer.calls[0].lights.join(), "DirectionalLight,PointLight,PointLight");
  assert.equal(street.children.length, 4);
  assert.equal(compileObjects(view, targets, []).size, 0);
}
