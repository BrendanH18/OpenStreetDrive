// Culling for the extra scene passes: the shared pass culler (distance straight or along the view,
// sub-texel props, layers, never the sky), the wet-road mirror built on it, and Ultra's depth
// prepass leaving out what the ambient occlusion cannot use.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { cullForPass, restoreCulled, worldBounds } = await import("../static/js/render/pass-culling.js");
const { GroundReflection, MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { PostFX, AO_FADE_M } = await import("../static/js/render/post.js");

const box = (size, x, y, z) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial());
  mesh.position.set(x, y, z);
  return mesh;
};
const scene = new THREE.Scene();
const near = box(2, 0, 1, -20); // ahead, close
const side = box(2, 150, 1, -10); // 150 m to the side, only 10 m deep in the view
const deep = box(2, 0, 1, -400); // far ahead
const speck = box(0.01, 0, 1, -60); // a tiny prop at mid distance
const sky = box(2, 0, 1, -900);
sky.frustumCulled = false;
const skipped = box(2, 0, 1, -400);
skipped.layers.set(MIRROR_SKIP_LAYER);
scene.add(near, side, deep, speck, sky, skipped);
scene.updateMatrixWorld(true);
const origin = new THREE.Vector3(0, 1, 0),
  forward = new THREE.Vector3(0, 0, -1);

// worldBounds: geometry bounds in world space.
assert.equal(worldBounds(deep).center.z, -400);
assert.ok(Math.abs(worldBounds(deep).radius - Math.sqrt(3)) < 1e-9);

// Straight distance: the far box and the side box go; the sky always stays.
let out = cullForPass(scene, { position: origin, distance: 120 }, []);
assert.deepEqual(
  out.map((o) => [near, side, deep, speck, sky, skipped].indexOf(o)),
  [1, 2, 5],
);
assert.equal(side.visible || deep.visible, false);
restoreCulled(out);
assert.equal(out.length, 0);
assert.equal(
  [near, side, deep, speck, sky, skipped].every((o) => o.visible),
  true,
  "everything comes back",
);

// Along the view: the side box is shallow, so it stays; a camera's layers leave out what it cannot draw.
const mirrorLayers = new THREE.Layers();
mirrorLayers.set(0);
out = cullForPass(scene, { position: origin, forward, distance: 120, layers: mirrorLayers }, []);
assert.deepEqual(
  out.map((o) => [near, side, deep, speck, sky, skipped].indexOf(o)),
  [2],
);
restoreCulled(out);

// Sub-texel props: a 1 cm box 60 m away covers less than a 1 mrad texel.
out = cullForPass(scene, { position: origin, minAngle: 0.001 }, []);
assert.equal(out.includes(speck) && !out.includes(near), true);
restoreCulled(out);
assert.equal(cullForPass(scene, { position: origin }, []).length, 0, "no limits, nothing culled");

// The mirror culls through the same path: beyond the fog's reach and narrower than a texel.
const camera = new THREE.PerspectiveCamera(60, 1.6, 0.3, 6000);
const mirror = new GroundReflection({}, scene, camera);
const culled = mirror.cullBeyond(origin, 120, 0.001);
assert.equal(culled.includes(deep) && culled.includes(speck) && culled.includes(side), true);
assert.equal(culled.includes(skipped), false, "the mirror never draws a skipped layer, so it needs no culling");
for (const o of culled) o.visible = true;
culled.length = 0;
assert.equal(mirror.cullBeyond(origin, Infinity, 0).length, 0);

// Ultra's prepass: deeper than the occlusion's fade, or narrower than half a prepass texel, stays out
// of the depth pass alone.
assert.deepEqual(AO_FADE_M, [60, 160]);
camera.position.copy(origin);
camera.lookAt(0, 1, -10);
camera.layers.enableAll();
camera.updateMatrixWorld();
const seen = [];
const renderer = {
  shadowMap: { autoUpdate: true },
  setRenderTarget() {},
  clear() {},
  render(s) {
    s.traverseVisible((o) => o.isMesh && seen.push(o));
  },
};
const post = Object.assign(Object.create(PostFX.prototype), {
  scene,
  camera,
  depthRT: { height: 450 },
  prepassMaterial: new THREE.MeshBasicMaterial({ colorWrite: false }),
  prepassHidden: [],
  prepassSwapped: [],
});
post.depthPrepass(renderer);
assert.equal(seen.includes(near) && seen.includes(side), true, "what the occlusion can shade is drawn");
assert.equal(seen.includes(deep), false, "400 m deep: occlusion has faded to nothing there");
assert.equal(seen.includes(speck), false, "a 1 cm prop is far below half a prepass texel at 60 m");
assert.equal(seen.includes(sky), true, "never-culled objects stay");
assert.equal(
  [near, side, deep, speck, sky, skipped].every((o) => o.visible),
  true,
  "the main pass sees them all",
);
assert.equal(post.prepassCulled.length, 0);

// The fade the shader applies is the same constant.
const gl = {
  capabilities: { maxSamples: 4 },
  getDrawingBufferSize: (v) => v.set(160, 90),
};
globalThis.Image ??= class {};
const real = new PostFX(gl, new THREE.Scene(), camera, { ao: true });
assert.ok(
  real.ao.gtaoMaterial.fragmentShader.includes(
    `smoothstep(${AO_FADE_M[0].toFixed(1)}, ${AO_FADE_M[1].toFixed(1)}, -viewPos.z)`,
  ),
);
// It fades with the fog as well, which lies in front of what is occluded.
real.setOcclusion(0.8, 0.02);
assert.equal(real.ao.gtaoMaterial.uniforms.fogDensity.value, 0.02);
assert.ok(real.ao.gtaoMaterial.fragmentShader.includes("exp(-2.0 * pow2(fogDensity * viewPos.z))"));
real.dispose();

// A visit-only pass follows traverseVisible order without culling anything.
const visibleOrder = [];
scene.traverseVisible((object) => visibleOrder.push(object));
const visited = [],
  uncullable = [];
cullForPass(scene, { position: origin }, uncullable, (object) => visited.push(object));
assert.deepEqual(
  visited.map((object) => visibleOrder.indexOf(object)),
  visibleOrder.map((_, index) => index),
);
assert.equal(uncullable.length, 0);

// Culled descendants are still culled, but neither they nor their subtree are visited.
const farParent = box(2, 0, 1, -400);
const farChild = box(2, 0, 0, -400);
farParent.add(farChild);
scene.add(farParent);
scene.updateMatrixWorld(true);
const options = { position: origin, distance: 120 };
const oldOut = cullForPass(scene, options, []);
const expectedCulled = [...oldOut];
restoreCulled(oldOut);
const order = [];
scene.traverseVisible((object) => order.push(object));
visited.length = 0;
const actualOut = cullForPass(scene, options, [], (object) => visited.push(object));
const actualVisited = [...visited];
visited.length = 0;
assert.deepEqual(
  actualOut.map((object) => order.indexOf(object)),
  expectedCulled.map((object) => order.indexOf(object)),
);
assert.deepEqual(
  [actualOut.indexOf(farParent) >= 0, actualOut.indexOf(farChild) > actualOut.indexOf(farParent)],
  [true, true],
  "a culled mesh's children are still culled, after it",
);
assert.equal(actualVisited.includes(farParent) || actualVisited.includes(farChild), false);
const expectedVisited = order.filter((object) => {
  if (expectedCulled.includes(object)) return false;
  for (let ancestor = object.parent; ancestor; ancestor = ancestor.parent) {
    if (expectedCulled.includes(ancestor)) return false;
  }
  return true;
});
assert.deepEqual(
  actualVisited.map((object) => order.indexOf(object)),
  expectedVisited.map((object) => order.indexOf(object)),
);
restoreCulled(actualOut);
assert.equal(farParent.visible && farChild.visible, true);
scene.remove(farParent);

// A transparent child under a culled opaque mesh is not added to the prepass hide list.
const distantOpaque = box(2, 0, 1, -400);
const distantGlass = box(2, 0, 0, -400);
distantGlass.material.transparent = true;
const closeChild = box(2, 0, 0, 370);
const closeGlass = box(2, 0, 0, 365);
closeGlass.material.transparent = true;
const nested = box(2, 0, 0, 1);
closeGlass.add(nested);
distantOpaque.add(distantGlass, closeChild, closeGlass);
scene.add(distantOpaque);
scene.updateMatrixWorld(true);
let hiddenDuringRender;
const captureRenderer = {
  shadowMap: { autoUpdate: true },
  setRenderTarget() {},
  clear() {},
  render() {
    hiddenDuringRender = [...post.prepassHidden];
    const visible = [];
    scene.traverseVisible((o) => {
      if (o.layers.test(camera.layers)) visible.push(o);
    });
    assert.ok(visible.includes(closeChild) && visible.includes(nested), "near children still supply depth");
    assert.ok(!visible.includes(distantOpaque) && !visible.includes(closeGlass), "hidden parents stay out");
  },
};
post.depthPrepass(captureRenderer);
assert.equal(hiddenDuringRender.includes(distantGlass), false);
assert.equal(distantOpaque.visible && distantGlass.visible, true);
assert.equal(distantOpaque.layers.mask, 1);
assert.equal(closeGlass.layers.mask, 1);
const broken = box(2, 0, 0, -5);
broken.geometry = new THREE.BoxGeometry();
broken.geometry.computeBoundingSphere = () => {
  throw new Error("bad bounds");
};
scene.add(broken);
assert.throws(() => post.depthPrepass(captureRenderer), /bad bounds/);
assert.equal(distantOpaque.layers.mask, 1);
assert.equal(post.prepassCulled.length + post.prepassSwapped.length + post.prepassHidden.length, 0);
assert.ok(distantGlass.visible && closeGlass.visible && nested.visible);
scene.remove(broken);
scene.remove(distantOpaque);

console.log("Pass culling checks passed.");
