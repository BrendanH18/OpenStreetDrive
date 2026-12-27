// Live WebGL checks for the render pipeline: multi-draw batches, the wet-road mirror's skipped
// layers, Ultra's depth prepass and the daytime headlights. Run through runRenderTests (render-tests.js)
// from the simulator page, after a frame has been drawn.
import * as THREE from "three";
import { LAYER } from "../js/render/scene.js";
import { SHADOW_ONLY_LAYER } from "../js/render/lod.js";
import { MIRROR_SKIP_LAYER } from "../js/render/reflection.js";
import { lighting } from "../js/render/atmosphere.js";
import { checkWebGL } from "./render-light-tests.js";
import { profileDrawCalls } from "./render-profile.js";
import { AO_FADE_M } from "../js/render/post.js";
import { SceneBatch } from "../js/render/scene-batch.js";
import { FrameScene, posed, unseen } from "../js/render/frame-scene.js";

// A culled batch can reach renderBufferDirect without submitting a draw.
function frameDraws(view, draw) {
  const { renderer } = view;
  const original = renderer.renderBufferDirect;
  const main = [],
    mirror = new Set(),
    prepass = [],
    all = new Set();
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    const target = renderer.getRenderTarget(),
      calls = renderer.info.render.calls;
    const result = original.call(this, camera, scene, geometry, material, object, group);
    if (renderer.info.render.calls > calls) {
      all.add(object);
      if (camera === view.camera && target === view.post.sceneRT) main.push(object);
      if (camera === view.reflection.mirror && target === view.reflection.rt) mirror.add(object);
      if (target && target === view.post.depthRT) prepass.push([object, material]);
    }
    return result;
  };
  try {
    draw();
  } finally {
    renderer.renderBufferDirect = original;
  }
  return { main, mirror, prepass, all };
}

// Exercise the road, a lamp, the reflection measured on the West 8th hood
// at night and a highlight that overflowed a half-float render target.
export function checkBloomHighlights(check, view) {
  const { renderer, post } = view;
  const bloom = post.bloom;
  const source = new THREE.DataTexture(
    new Float32Array([0.5, 0.5, 0.5, 1, 6, 4, 2, 1, 640, 320, 160, 1, Infinity, 320, 160, 1]),
    4,
    1,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  source.needsUpdate = true;
  const target = new THREE.WebGLRenderTarget(4, 1, { type: THREE.FloatType, depthBuffer: false });
  const quad = bloom._fsQuad,
    tex = bloom.highPassUniforms.tDiffuse;
  const previous = renderer.getRenderTarget(),
    material = quad.material,
    input = tex.value;
  try {
    tex.value = source;
    quad.material = bloom.materialHighPassFilter;
    renderer.setRenderTarget(target);
    quad.render(renderer);
    const light = new Float32Array(16);
    renderer.readRenderTargetPixels(target, 0, 0, 4, 1, light);
    check(
      "overflowed highlights cannot poison the blur",
      light.every(Number.isFinite) && light[12] > 15 && light[12] <= 16,
    );
    check(
      "bloom skips the road and preserves an ordinary lamp",
      light[0] === 0 && light[4] === 6 && light[5] === 4 && light[6] === 2,
    );
    check(
      "a bright paint reflection has limited glow in its original colour",
      light[8] > 15 && light[8] <= 16 && Math.abs(light[8] - 4 * light[10]) < 0.05,
    );
  } finally {
    renderer.setRenderTarget(previous);
    quad.material = material;
    tex.value = input;
    source.dispose();
    target.dispose();
  }
}

// Compare the pixels and triangle count with a mesh per instance. The two halves of the grid use
// different shape orders, so reading the first batch's list for the second changes the picture.
export function checkBatchedInstances(check, view) {
  const { renderer } = view;
  const SIZE = 96,
    COUNT = 24;
  const indexed = [new THREE.PlaneGeometry(1.4, 1.4), new THREE.CircleGeometry(0.8, 5)];
  const unindexed = indexed.map((shape) => shape.toNonIndexed());
  const frame = new FrameScene();
  const camera = new THREE.OrthographicCamera(-6, 6, 6, -6, 0.1, 50);
  camera.position.z = 20;
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE);
  const previous = renderer.getRenderTarget(),
    tone = renderer.toneMapping;
  const read = (scene) => {
    renderer.setRenderTarget(target);
    renderer.clear();
    const before = renderer.info.autoReset ? 0 : renderer.info.render.triangles;
    renderer.render(scene, camera);
    const pixels = new Uint8Array(SIZE * SIZE * 4);
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
    return { pixels, triangles: renderer.info.render.triangles - before };
  };
  const owned = [...indexed, ...unindexed, target, frame.lists];
  try {
    renderer.toneMapping = THREE.NoToneMapping;
    for (const { kind, shapes = indexed, perBatch = COUNT, transparent = false } of [
      { kind: "opaque" },
      { kind: "blended", transparent: true },
      { kind: "shared non-indexed", shapes: unindexed, perBatch: COUNT / 2 },
    ]) {
      const shared = perBatch < COUNT;
      const look = { transparent, opacity: transparent ? 0.5 : 1, depthWrite: !transparent };
      const together = new THREE.Scene(),
        apart = new THREE.Scene();
      const offsets = [];
      for (let start = 0; start < COUNT; start += perBatch) {
        const batch = new SceneBatch(perBatch, 64, 256, new THREE.MeshBasicMaterial(look));
        const ids = shapes.map((shape) => batch.addGeometry(shape));
        batch.material.onBeforeRender = () => {
          offsets[start / perBatch] = batch.batchingIdStart;
        };
        together.add(batch);
        owned.push(batch, batch.material);
        for (let i = start; i < start + perBatch; i++) {
          // (a grid whose neighbours overlap, so the blended ones show their order)
          const matrix = new THREE.Matrix4()
            .makeRotationZ(i)
            .setPosition(((i % 6) - 2.5) * 1.2, (Math.floor(i / 6) - 1.5) * 1.2, i * 0.1);
          const color = new THREE.Color().setHSL(i / COUNT, 0.8, 0.5);
          const shape = (i * 5) % 7 > 3 ? 1 : 0;
          const id = batch.addInstance(ids[shape]);
          batch.setMatrixAt(id, matrix);
          batch.setColorAt(id, color);
          const mesh = new THREE.Mesh(shapes[shape], new THREE.MeshBasicMaterial({ ...look, color }));
          mesh.applyMatrix4(matrix);
          mesh.renderOrder = i;
          apart.add(mesh);
          owned.push(mesh.material);
        }
      }
      const batches = together.children;
      if (shared) frame.enter(together);
      const { pixels: got, triangles } = read(together);
      frame.exit();
      const { pixels: want, triangles: separate } = read(apart);
      let off = 0,
        covered = 0;
      for (let i = 0; i < got.length; i++) {
        if (Math.abs(got[i] - want[i]) > 2) off++;
        if (i % 4 === 0 && want[i] + want[i + 1] + want[i + 2] > 30) covered++;
      }
      check(
        `${kind} batch instances draw like separate meshes`,
        off === 0 && covered > SIZE * SIZE * 0.2 && batches.every((b) => b.drawnInstances === perBatch),
        { off, covered, offsets },
      );
      check(`${kind} triangle totals match`, triangles === separate && separate > 0, { triangles, separate });
      if (!transparent)
        check(
          `${kind} batches send one entry per shape`,
          batches.every((b) => b._multiDrawCount === shapes.length),
        );
      if (shared) check("the second batch reads its own list", offsets[0] === 0 && offsets[1] > 0, { offsets });
    }
  } finally {
    frame.exit();
    renderer.toneMapping = tone;
    renderer.setRenderTarget(previous);
    for (const item of owned) item.dispose();
  }
}

// The cars and bicycles the batches have placed are not placed again for the frame, so nothing may
// move them in between. Compare each with a fresh update as the render begins.
export function checkPosedActors(check, app) {
  const { view } = app;
  if (!app.advance || !view.frameScene) return;
  let placed = 0;
  const moved = [];
  view.frameScene.enter = function (scene) {
    for (const root of posed) {
      const before = [];
      root.traverseVisible((o) => before.push([o, o.matrixWorld.clone()]));
      root.updateMatrixWorld(true);
      for (const [o, matrix] of before) if (!o.matrixWorld.equals(matrix)) moved.push(o.name || o.type);
      placed += before.length;
    }
    return FrameScene.prototype.enter.call(this, scene);
  };
  try {
    app.advance(1 / 60);
  } finally {
    delete view.frameScene.enter;
  }
  check("nothing moves a batched car or bicycle between its batch and the frame", placed > 0 && moved.length === 0, {
    placed,
    moved: moved.slice(0, 5),
  });
}

// A paused frame keeps the driven car's brake level. Place both lamps through the live fleet update.
function checkWetStreet(check, { view, egoMesh, advance }) {
  const { brake, brakeLevel } = egoMesh.userData;
  const wet = lighting.wet.value;
  try {
    lighting.wet.value = 1;
    egoMesh.userData.brakeLevel = 1;
    const { main, mirror } = frameDraws(view, () => advance(0));
    const ground = [],
      lit = [],
      glares = [];
    view.scene.traverse((o) => {
      const order = o.renderOrder;
      if (o.isMesh && ((order >= LAYER.grass && order <= LAYER.marking) || order === LAYER.pool)) ground.push(o);
      // The fleet gets headlamp glare at creation. A parked car can also have brake sprites.
      if (o !== egoMesh && !o.userData.glare) return;
      if (o.userData.glare) glares.push(...o.userData.glare);
      if (!Array.isArray(o.userData.brake) || unseen.has(o)) return;
      for (const sprite of o.userData.brake) {
        let shown = sprite.visible;
        for (let p = sprite.parent; shown && p; p = p.parent) shown = p.visible;
        if (shown) lit.push(sprite);
      }
    });
    const batches = main.filter((o) => o.name === "moving traffic brake glows");
    const [batch] = batches;
    const positions = [];
    if (batch?.isInstancedMesh) {
      const matrix = new THREE.Matrix4();
      const strength = batch.geometry.getAttribute("signalStrength");
      for (let i = 0; i < batch.count; i++) {
        if (!(strength?.getX(i) > 0)) continue;
        batch.getMatrixAt(i, matrix);
        positions.push(new THREE.Vector3().setFromMatrixPosition(matrix));
      }
    }
    const missing = lit.filter((sprite) => {
      const at = sprite.getWorldPosition(new THREE.Vector3());
      return sprite.layers.mask !== 0 || !positions.some((p) => p.distanceTo(at) < 0.001);
    });
    check(
      "lit brake glows draw as one instanced batch, not a sprite each",
      brake.length === 2 && brake.every((s) => lit.includes(s)) && batches.length === 1 && !missing.length,
      { lit: lit.length, draws: batches.length, instances: positions.length, missing: missing.length },
    );
    check(
      "headlamps' glare never draws a sprite of its own",
      glares.every((sprite) => !sprite.visible),
      { marks: glares.length },
    );
    const skipped = 1 << MIRROR_SKIP_LAYER;
    const leaks = ground.filter((o) => o.layers.mask !== skipped || mirror.has(o));
    check(
      "the wet-road mirror draws the car's brake lights and skips the ground under them",
      [LAYER.grass, LAYER.asphalt].every((order) => ground.some((o) => o.renderOrder === order && main.includes(o))) &&
        leaks.length === 0 &&
        mirror.has(batch) &&
        [...mirror].every((o) => o.layers.mask !== skipped) &&
        view.camera.layers.isEnabled(MIRROR_SKIP_LAYER) &&
        view.reflection.mirror.layers.mask === 1,
      { ground: ground.length, leaks: leaks.slice(0, 5).map((o) => o.renderOrder), reflected: mirror.has(batch) },
    );
  } finally {
    lighting.wet.value = wet;
    egoMesh.userData.brakeLevel = brakeLevel;
    if (brakeLevel !== 1) advance(0);
  }
}

export function runRenderPipelineTests(check, app = window.__jev) {
  const view = app?.view;
  if (!view) return;
  const gl = view.renderer.getContext();
  const quality = view.quality,
    paused = app.world.paused;
  app.world.paused = true;
  try {
    // The breakdown accounts for every draw the renderer counts.
    const info = view.renderer.info;
    const nextFrame = view.frameId + 1;
    // Every row: finer labels can push the trees out of a short top list.
    const breakdown = profileDrawCalls(app, { top: 100000 });
    const frame = view.lastFrame;
    check(
      "the frame's calls and triangles agree by camera, render target and pass boundary",
      frame.frame_id === nextFrame &&
        frame.frame_id === breakdown.frame_id &&
        frame.cascade_mask === breakdown.cascade_mask &&
        breakdown.draw_calls === info.render.calls &&
        breakdown.triangles === info.render.triangles &&
        breakdown.passes.main?.draws > 0 &&
        Object.values(frame.passes).reduce((n, pass) => n + pass.draws, 0) === info.render.calls &&
        Object.values(frame.passes).reduce((n, pass) => n + pass.triangles, 0) === info.render.triangles,
    );

    // Multi-draw batches replace the instanced chunks wherever the extension exists.
    const batched = [];
    view.scene.traverse((o) => {
      if (o.isBatchedMesh) batched.push(o);
    });
    const hasMultiDraw = !!gl.getExtension("WEBGL_multi_draw");
    check(
      "scenery batches follow WEBGL_multi_draw support",
      view.multiDraw === hasMultiDraw && (hasMultiDraw ? batched.length > 0 : batched.length === 0),
    );
    if (hasMultiDraw) {
      check(
        "street trees and parked cars draw through multi-draw batches",
        batched.some((o) => o.name.startsWith("Street trees")) &&
          (app.world.parked.list.length === 0 || batched.some((o) => o.name.startsWith("Parked cars"))),
      );
      // A handful per camera: a material per tree part for each 2 km cell in view, in the main view,
      // the mirror, the prepass and each shadow cascade (a wet Ultra frame has all of them).
      const treeRows = breakdown.top.filter((row) => row.label.startsWith("Street trees"));
      const perPass = {};
      for (const row of treeRows)
        for (const [pass, n] of Object.entries(row.passes)) perPass[pass] = (perPass[pass] ?? 0) + n;
      let cascades = 0;
      view.scene.traverse((o) => {
        if (o.isLight && o.castShadow && o.shadow?.camera) cascades++;
      });
      const perCamera = Object.entries(perPass).map(([pass, n]) => (pass === "shadow" ? n / Math.max(1, cascades) : n));
      check("batched trees take a handful of draws per pass", treeRows.length > 0 && perCamera.every((n) => n <= 16), {
        perPass,
        cascades,
      });
    }

    // Daylight: the driven car's unlit headlamps neither light nor shadow the scene.
    const lamps = app.egoMesh.userData.headlights ?? [];
    const casters = [];
    view.scene.traverse((o) => {
      if (o.isMesh && o.layers.isEnabled(SHADOW_ONLY_LAYER)) casters.push(o);
    });
    const lights = [...view.cascades, ...lamps.filter((lamp) => lamp.castShadow)];
    check(
      "parked silhouettes are visible to every shadow camera and neither colour camera",
      (!app.world.parked.list.length || casters.length > 0) &&
        casters.every(
          (o) =>
            o.castShadow &&
            !view.camera.layers.test(o.layers) &&
            !view.reflection.mirror.layers.test(o.layers) &&
            lights.every((light) => light.shadow.camera.layers.test(o.layers)),
        ),
    );
    check(
      "unlit headlamps are left out of the frame",
      lamps.length > 0 && lamps.every((l) => l.visible === l.intensity > 0),
    );

    checkWebGL(check, gl, "after profiling the live frame");
    view.setQuality("high");
    checkWetStreet(check, app);
    checkWebGL(check, gl, "after the wet High frame");

    // Ultra: multisampled colour beside a half-size depth prepass, with no shadow pass of its own.
    view.setQuality("ultra");
    checkBloomHighlights(check, view);
    const { prepass, all } = frameDraws(view, () => view.render(0));
    check(
      "Ultra keeps MSAA beside the occlusion's depth prepass",
      view.post.sceneRT.samples > 0 &&
        !!view.post.depthRT &&
        view.post.ao.depthTexture === view.post.depthRT.depthTexture &&
        view.post.depthRT.width === Math.ceil(view.post.sceneRT.width / 2),
    );
    check(
      "the depth prepass draws opaque geometry only",
      prepass.length > 0 && prepass.every(([, m]) => !m.transparent && m.depthWrite !== false),
    );
    checkWebGL(check, gl, "after the Ultra depth prepass and colour frame");
    // (what lies wholly deeper than the occlusion's fade, or is narrower than half a prepass texel,
    // stays out of the depth pass alone)
    const eye = view.camera.getWorldPosition(new THREE.Vector3()),
      forward = view.camera.getWorldDirection(new THREE.Vector3());
    const tooDeep = prepass.filter(([o]) => {
      if (!o.frustumCulled || !o.geometry?.boundingSphere || o.isInstancedMesh || o.isBatchedMesh) return false;
      const sphere = o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld);
      return sphere.center.clone().sub(eye).dot(forward) - sphere.radius > AO_FADE_M[1];
    });
    check("the depth prepass leaves out what lies beyond the occlusion's fade", tooDeep.length === 0);
    check("the prepass's culled meshes come back for the colour pass", view.post.prepassCulled.length === 0);

    // Moving road users: bicycles' rigid parts, brake glows and the driven car's wipers draw through
    // the fleet's batches (each source mesh leaves every camera's layers). A bike's blinking rear lamp
    // and its transparent lamp pool keep their own draws. One no camera could show is in no batch, and is
    // passed over whole (`unseen`).
    if (hasMultiDraw) {
      let bikeParts = 0,
        unbatched = 0;
      view.scene.traverse((o) => {
        if (!o.userData?.bike || unseen.has(o)) return;
        o.traverse((part) => {
          if (!part.isMesh || part.isSkinnedMesh || part === o.userData.blob) return;
          if (part === o.userData.rear || part.material.transparent) return;
          bikeParts++;
          if (part.layers.mask !== 0) unbatched++;
        });
      });
      check("every bicycle's rigid parts draw through the traffic batches", unbatched === 0, { bikeParts });
      const wipers = app.egoMesh.userData.wipers ?? [];
      check(
        "the driven car's wipers draw through the traffic batches",
        wipers.length === 2 && wipers.every((arm) => arm.layers.mask === 0),
      );
    }
    let passedOver = 0;
    for (const root of unseen) root.traverse((o) => (passedOver += all.has(o)));
    check("a road user no camera could show draws nothing", passedOver === 0, { unseen: unseen.size, passedOver });
    if (hasMultiDraw) {
      const paints = [];
      view.scene.traverse((o) => o.isBatchedMesh && o.material.userData?.batchTinted === "car-paint" && paints.push(o));
      check("every colour of moving traffic's paint draws through one batch", paints.length <= 1);
      checkBatchedInstances(check, view);
      checkPosedActors(check, app);
    }
    check(
      "the road furniture's sign faces share one atlas mesh",
      view.scene.getObjectsByProperty("name", "Sign faces").length <= 1,
    );
  } finally {
    app.world.paused = paused;
    view.setQuality(quality);
  }
  checkWebGL(check, gl, "after restoring the render pipeline");
}
