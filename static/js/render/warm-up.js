// What a drive shows later, prepared with its first frame: a shader program linked in mid-drive stops
// the frame that needs it (tens of milliseconds and more where the browser links on the main thread).
// Two kinds of thing used to link late. Parts already in the scene but hidden at the start (a wheel's
// blur, the skid marks, a ship's lights), and actors that come later (an ambulance, a road closure).
//
// Call `warmUp` right before the first frame, with the lights, the weather and the quality preset that
// frame draws with: a program depends on the number of lights and on the target it draws into, so one
// linked before the headlamps came on, or for the canvas instead of the scene target, is never used.

import * as THREE from "three";
import { retireActor } from "./actor-resources.js";

// The samples are drawn with the first frame at this scale, so they cover no pixel. Drawing them also
// makes their shadow programs, textures and shared buffers, which a compile alone does not.
export const SAMPLE_SCALE = 1e-6;

// One instance of each kind of instanced shadow caster in the scene (with instance colours or without):
// scenery that starts outside every shadow map links its depth program when it first enters one.
function instancedCasters(scene) {
  const kinds = new Map();
  scene.traverse((object) => {
    if (object.isInstancedMesh && object.castShadow) kinds.set(!!object.instanceColor, object);
  });
  return [...kinds].map(([colored, { geometry, material }]) => {
    const caster = new THREE.InstancedMesh(geometry, material, 1);
    if (colored) caster.setColorAt(0, new THREE.Color());
    caster.castShadow = true;
    return caster;
  });
}

// Link the programs of everything in the scene, hidden or not, and of `samples` (meshes of what may
// come later), and leave the samples in the scene for the frame about to be drawn. Returns a function
// to call after that frame: it takes the samples away but keeps their materials, because Three deletes
// a program with the last material that uses it.
export function warmUp(view, samples = []) {
  const { renderer, scene, camera } = view;
  const casters = instancedCasters(scene);
  const holder = new THREE.Group();
  holder.name = "warm-up";
  holder.scale.setScalar(SAMPLE_SCALE);
  for (const object of [...samples, ...casters]) holder.add(object);
  holder.traverse((object) => {
    object.visible = !object.isLight; // (one more light would change every lit program)
    object.frustumCulled = false;
  });
  scene.add(holder);
  const target = renderer.getRenderTarget?.() ?? null;
  try {
    renderer.setRenderTarget?.(view.post ? view.post.sceneRT : null);
    renderer.compile?.(scene, camera);
  } catch {
    // (what did not link here links when it is first drawn, as it would have without this)
  } finally {
    renderer.setRenderTarget?.(target);
  }
  return () => {
    holder.removeFromParent();
    for (const caster of casters) caster.dispose(); // (its geometry and material are the scenery's)
    for (const sample of samples) retireActor(sample, { keepMaterials: true });
  };
}
