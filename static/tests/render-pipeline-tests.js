// Live WebGL checks for the render pipeline: multi-draw batches, the wet-road mirror's skipped
// layers, Ultra's depth prepass and the daytime headlights. Run through runRenderTests (render-tests.js)
// from the simulator page, after a frame has been drawn.
import * as THREE from "three";
import { LAYER } from "../js/render/scene.js";
import { SHADOW_ONLY_LAYER } from "../js/render/lod.js";
import { MIRROR_SKIP_LAYER } from "../js/render/reflection.js";
import { lighting } from "../js/render/atmosphere.js";
import { profileDrawCalls } from "./render-profile.js";
import { AO_FADE_M } from "../js/render/post.js";

const drainErrors = (gl) => {
  for (let i = 0; i < 10 && gl.getError() !== gl.NO_ERROR; i++) {
    /* drain earlier errors */
  }
};

// Draw calls that reach the given pass, as [object, material] pairs, for one frame.
function drawsIn(view, pass) {
  const renderer = view.renderer,
    original = renderer.renderBufferDirect,
    draws = [];
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    if (pass(camera, renderer.getRenderTarget())) draws.push([object, material]);
    return original.call(this, camera, scene, geometry, material, object, group);
  };
  try {
    view.render(0);
  } finally {
    renderer.renderBufferDirect = original;
  }
  return draws;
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

export function runRenderPipelineTests(check, app = window.__jev) {
  const view = app?.view;
  if (!view) return;
  const gl = view.renderer.getContext();
  const quality = view.quality,
    wet = lighting.wet.value,
    paused = app.world.paused;
  app.world.paused = true;
  try {
    drainErrors(gl);
    // The breakdown accounts for every draw the renderer counts.
    const info = view.renderer.info;
    // Every row: finer labels can push the trees out of a short top list.
    const breakdown = profileDrawCalls(app, { top: 100000 });
    const frame = view.lastFrame;
    check(
      "the frame's calls and triangles agree by camera, render target and pass boundary",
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

    // Wet roads: the mirror never draws a ground layer, which faces away from it.
    const groundMeshes = [];
    view.scene.traverse((o) => {
      if (
        o.isMesh &&
        o.renderOrder >= LAYER.grass &&
        o.renderOrder <= LAYER.pool &&
        o.layers.mask === 1 << MIRROR_SKIP_LAYER
      )
        groundMeshes.push(o);
    });
    view.setQuality("high");
    lighting.wet.value = 1;
    const mirrorDraws = drawsIn(view, (_camera, target) => target === view.reflection.rt);
    lighting.wet.value = wet;
    check(
      "the wet-road mirror skips every ground layer and still draws the street",
      groundMeshes.length > 0 &&
        mirrorDraws.length > 0 &&
        !mirrorDraws.some(([o]) => o.layers.mask === 1 << MIRROR_SKIP_LAYER) &&
        view.camera.layers.isEnabled(MIRROR_SKIP_LAYER) &&
        view.reflection.mirror.layers.mask === 1,
    );
    check("wet High frame with the skipped layers draws without GL errors", gl.getError() === gl.NO_ERROR);

    // Ultra: multisampled colour beside a half-size depth prepass, with no shadow pass of its own.
    view.setQuality("ultra");
    checkBloomHighlights(check, view);
    const prepass = drawsIn(view, (_camera, target) => target === view.post.depthRT);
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
    check("Ultra frame with the depth prepass draws without GL errors", gl.getError() === gl.NO_ERROR);
    // (what lies wholly deeper than the occlusion's fade, or is narrower than half a prepass texel,
    // stays out of the depth pass alone)
    const eye = view.camera.getWorldPosition(new view.camera.position.constructor()),
      forward = view.camera.getWorldDirection(new view.camera.position.constructor());
    const tooDeep = prepass.filter(([o]) => {
      if (!o.frustumCulled || !o.geometry?.boundingSphere || o.isInstancedMesh || o.isBatchedMesh) return false;
      const sphere = o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld);
      return sphere.center.clone().sub(eye).dot(forward) - sphere.radius > AO_FADE_M[1];
    });
    check("the depth prepass leaves out what lies beyond the occlusion's fade", tooDeep.length === 0);
    check("the prepass's culled meshes come back for the colour pass", view.post.prepassCulled.length === 0);

    // Moving road users: bicycles' rigid parts, brake glows and the driven car's wipers draw through
    // the fleet's batches (each source mesh leaves every camera's layers). A bike's blinking rear lamp
    // and its transparent lamp pool keep their own draws.
    if (hasMultiDraw) {
      let bikeParts = 0,
        unbatched = 0;
      view.scene.traverse((o) => {
        if (!o.userData?.bike) return;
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
    // (a glow counts when the batches took its car and it shows: every object above it visible)
    const shownSprites = [];
    view.scene.traverse((o) => {
      if (!o.isSprite) return;
      let car = o.parent;
      while (car && !car.userData?.brake?.includes(o)) car = car.parent;
      if (!car?.userData.brakesBatched) return;
      let shown = o.visible;
      for (let p = o.parent; shown && p; p = p.parent) shown = p.visible;
      if (shown) shownSprites.push(o);
    });
    check(
      "lit brake glows draw as one instanced batch, not a sprite each",
      shownSprites.every((sprite) => sprite.layers.mask === 0),
      { lit: shownSprites.length },
    );
    if (hasMultiDraw) {
      const paints = [];
      view.scene.traverse((o) => o.isBatchedMesh && o.material.userData?.batchTinted === "car-paint" && paints.push(o));
      check("every colour of moving traffic's paint draws through one batch", paints.length <= 1);
    }
    check(
      "the road furniture's sign faces share one atlas mesh",
      view.scene.getObjectsByProperty("name", "Sign faces").length <= 1,
    );
  } finally {
    view.setQuality(quality);
    lighting.wet.value = wet;
    app.world.paused = paused;
  }
}
