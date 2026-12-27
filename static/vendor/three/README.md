# Three.js runtime

Three.js **0.187.0** (upstream release r187), distributed under the MIT license in
[LICENSE](LICENSE). Copyright notices in the original files are preserved.

Source repository: https://github.com/mrdoob/three.js/tree/r187

Exact package source: https://registry.npmjs.org/three/-/three-0.187.0.tgz

Archive integrity (verified before extraction):

```
sha512-Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==
```

Downloaded on 2026-11-23. The integrity value above describes the upstream archive.
`generateUUID()` in `build/three.core.js`
uses Web Crypto's `getRandomValues()` instead of `Math.random()`. The upstream
UUID version, variant and string format are preserved. This requires Web Crypto
in the browser and avoids a weak randomness fallback. Verify the patch with
`node --experimental-default-type=module scripts/test_vendor_uuid.mjs` from the
repository root.

`BatchedMesh.copy` in the same file gives the copy its own texture sources for matrices,
colours and indirect draw indices. Otherwise editing one batch changes both. The copy check
in `scripts/test_scene_batch.mjs` mutates all three and checks the original.

`UnrealBloomPass.js` samples the Gaussian taps separately when the horizontal
pass downsamples. A bilinear fetch can combine adjacent source texels, so the
same-size passes retain the upstream paired taps. Disposing the pass also releases
its bright-pass material when the driver switches to Low graphics.

`PoissonDenoiseShader.js` rotates the occlusion samples in pixel space before
converting their offsets to texture coordinates. The two axes stay perpendicular
and the radius stays constant on rectangular targets.

`build/three.module.js` draws a `BatchedMesh` that sets `_multiDrawInstances`
(an instance count per multi-draw entry) with `multiDrawElementsInstancedWEBGL` or
`multiDrawArraysInstancedWEBGL`, and counts its triangles per instance. Without
`WEBGL_multi_draw` it issues an instanced draw for each entry instead. A batch without
that array draws as upstream. `SceneBatch`
(`static/js/render/scene-batch.js`) is the only user. Verify the patch with
`node --experimental-default-type=module scripts/test_scene_batch.mjs`, and what it draws
with the renderer tests (`runRenderTests` in `static/tests/render-tests.js`).

The same file also sets the `batchingIdStart` uniform when the batching shader declares it, so
that batches can keep their lists of instances in one texture
(`static/js/render/batch-lists.js`).

`WebGLShadowMap` in that file differs from upstream in three ways. It keeps a depth material for each kind
of caster (a mesh, a batch and an instanced mesh, each with and without colours of its own), where
upstream shares one and looks its program up again whenever the kind changes. A shadow map's colour
texture takes one byte a texel instead of four. And outside `VSMShadowMap`, which reads that texture,
casters write no colour, and the texture is discarded after a pass for lights other than point lights.
Verify these patches with
`node --experimental-default-type=module scripts/test_batch_lists.mjs`, and that a picture is the same
with `scripts/same_pixels.py`.

Only the simulator runtime dependency closure is included: the WebGL build and
its core, BufferGeometryUtils, and the dependencies of GTAO, bloom, output and
SMAA postprocessing passes. Import paths mirror the upstream package.

The simulator import map resolves `three` and `three/addons/` here, so bundled
maps can start without reaching a third-party CDN. No package installation or
build step is needed.
