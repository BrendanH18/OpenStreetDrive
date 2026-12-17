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

`UnrealBloomPass.js` samples the Gaussian taps separately when the horizontal
pass downsamples. A bilinear fetch can combine adjacent source texels, so the
same-size passes retain the upstream paired taps.

`build/three.module.js` draws a `BatchedMesh` that sets `_multiDrawInstances`
(an instance count per multi-draw entry) with `multiDrawElementsInstancedWEBGL` or
`multiDrawArraysInstancedWEBGL`, and counts its triangles per instance. Without
`WEBGL_multi_draw` it issues an instanced draw for each entry instead. A batch without
that array draws as upstream. `SceneBatch`
(`static/js/render/scene-batch.js`) is the only user. Verify the patch with
`node --experimental-default-type=module scripts/test_scene_batch.mjs`, and what it draws
with the renderer tests (`runRenderTests` in `static/tests/render-tests.js`).

Only the simulator runtime dependency closure is included: the WebGL build and
its core, BufferGeometryUtils, and the dependencies of GTAO, bloom, output and
SMAA postprocessing passes. Import paths mirror the upstream package.

The simulator import map resolves `three` and `three/addons/` here, so bundled
maps can start without reaching a third-party CDN. No package installation or
build step is needed.
