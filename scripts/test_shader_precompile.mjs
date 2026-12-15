// What the startup precompile compiles for each pass (render/precompile.js): the scene for its main
// target, every shadow caster with the depth material its shadow pass draws with (and no fog), Ultra's
// prepass with its override and cut-out materials, and the full-screen passes for the target each
// draws into, leaving the scene, its materials and the renderer as they were. The browser check
// (scripts/browser_shader_precompile.py) confirms the first frame then links no program of its own.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { compileFrame, shadowLook } = await import("../static/js/render/precompile.js");
const { passMaterials } = await import("../static/js/render/post.js");

// A renderer that records each compile: the render target and fog it ran with, and every material
// it would prepare with the object holding it, as Three's compile walks the scene.
function recordingRenderer() {
  let target = "canvas";
  const calls = [];
  return {
    calls,
    shadowMap: { enabled: true },
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(next) {
      target = next ?? null;
    },
    compile(root, _camera, targetScene = null) {
      const call = { target, fog: (targetScene ?? root).fog ?? null, root, items: [] };
      root.traverse((object) => {
        if (!(object.isMesh || object.isPoints || object.isLine || object.isSprite) || !object.material) return;
        for (const material of [object.material].flat())
          call.items.push({ object, material, side: material.side, alphaTest: material.alphaTest, map: material.map });
      });
      calls.push(call);
      return new Set(call.items.map((item) => item.material));
    },
  };
}

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xffffff, 0.002);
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
const leafDepth = new THREE.MeshDepthMaterial({ map, alphaTest: 0.3, side: THREE.DoubleSide });
const leaves = new THREE.Mesh(new THREE.PlaneGeometry(), leafMaterial);
leaves.castShadow = true;
leaves.customDepthMaterial = leafDepth;
const glass = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({ transparent: true }));
const lamp = new THREE.Mesh(new THREE.SphereGeometry(), new THREE.MeshBasicMaterial());
lamp.castShadow = false;
scene.add(wall, posts, leaves, glass, lamp);
const materials = new Map(scene.children.map((object) => [object, object.material]));

// 1. Low: the scene for the canvas, then the shadow casters, with no fog, into a target.
{
  const renderer = recordingRenderer();
  const offscreen = new THREE.WebGLRenderTarget(1, 1);
  const cache = new Map();
  compileFrame({ renderer, scene, camera, post: null }, { offscreen, depthMaterials: cache });
  const [main, ...shadows] = renderer.calls;
  assert.equal(main.root === scene && main.target === null, true, "Low draws the scene onto the canvas");
  assert.equal(main.fog === scene.fog, true);
  assert.equal(shadows.length, 2, "the plain casters together, then the cut-out with its own look");
  for (const call of shadows) assert.equal(call.target === offscreen && call.fog === null, true);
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
    leaf.side === THREE.BackSide && leaf.alphaTest === 0.5,
    true,
    "with the caster's look while it compiles",
  );
  assert.deepEqual([leafDepth.side, leafDepth.alphaTest], [THREE.DoubleSide, 0.3], "and its own settings after");
  assert.equal(renderer.getRenderTarget(), "canvas", "the render target is restored");
  assert.equal(scene.fog?.isFogExp2, true, "the fog is restored");
  for (const [object, material] of materials) assert.equal(object.material === material, true);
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
  assert.deepEqual(
    passMaterials(post).map(({ material, screen }) => `${material.name}${screen ? " (canvas)" : ""}`),
    ["display", "bright", "blur", "composite", "edges", "weights", "blend (canvas)"],
  );
  const renderer = recordingRenderer();
  const offscreen = new THREE.WebGLRenderTarget(1, 1);
  compileFrame({ renderer, scene, camera, post }, { offscreen });
  assert.equal(renderer.calls[0].root === scene && renderer.calls[0].target === offscreen, true, "High's HDR target");
  const quads = renderer.calls.filter((call) => call.items[0]?.material.isShaderMaterial);
  assert.deepEqual(
    quads.map((call) => call.target === null),
    [false, false, false, false, false, false, true],
  );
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
  const prepass = ultra.calls.filter(
    (call) => call.fog === scene.fog && call.root !== scene && call.target === offscreen,
  );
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
  assert.equal(passMaterials(post).length, 11, "and the ambient occlusion's four passes");
}

console.log("Shader precompile checks passed.");
