// Static scenery keeps its detailed mesh near the camera and a cheaper silhouette farther away.
// Instances use world-space matrices. Offset both levels back from the LOD's center so they keep
// the same world positions, and pad the switch distance by the chunk's radius: every nearby
// object stays detailed, even when it sits at the closest edge of a large chunk.
import * as THREE from "three";

// Only shadow cameras enable this layer. The colour and mirror cameras must
// never draw a simplified caster on top of the visible body.
export const SHADOW_ONLY_LAYER = 2;

// At a fixed object size, projected height in pixels is proportional to
// focal length in pixels divided by distance. Calibrate the switch distances
// at the standard 900 px, 58 degree chase view. Keep a floor for small screens.
const REFERENCE_FOCAL = 900 / (2 * Math.tan((58 * Math.PI) / 360));
export function projectionScale(camera, height) {
  if (!camera.isPerspectiveCamera || !(height > 0)) return 1;
  return THREE.MathUtils.clamp((height * camera.projectionMatrix.elements[5]) / (2 * REFERENCE_FOCAL), 0.6, 2.5);
}

// A single update handles a jump across any number of limits. In photo mode
// keep full detail up to the final silhouette switch, including wheel spokes.
export function detailLevel(level, distanceSquared, limits, photo) {
  const first = photo ? Math.max(1, limits.length - 1) : 0;
  level = Math.max(first, level);
  while (level < limits.length && distanceSquared > limits[level][1] ** 2) level++;
  while (level > first && distanceSquared < limits[level - 1][0] ** 2) level--;
  return level === first ? 0 : level;
}

// Both the per-object batches and Three's chunked LODs take an absolute scale.
// Three stores the inward threshold as a fraction of the outward one.
export function setLodScale(lod, scale) {
  if (lod.setDetailScale) return lod.setDetailScale(scale);
  lod.detailScale = scale;
  for (const level of lod.levels) {
    level.baseDistance ??= level.distance;
    level.distance = level.baseDistance * scale;
  }
}

// Count logical objects at the selected detail, before per-camera frustum culling.
// A tree's trunk and leaves are one object, and a car that pulled out counts nowhere.
export function levelCounts(lod) {
  if (lod.levelCounts) return lod.levelCounts();
  return lod.levels.map(({ object }) => (object.visible ? (lod.sceneryCount ?? 1) : 0));
}

export function chunkLOD(near, far, distance = 100, lod = new THREE.LOD()) {
  const bounds = new THREE.Box3().setFromObject(near);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  lod.position.copy(sphere.center);
  near.position.sub(sphere.center);
  far.position.sub(sphere.center);
  lod.addLevel(near, 0);
  const range = Number.isFinite(distance) ? Math.max(0, distance) : 100;
  lod.addLevel(far, range + Math.max(0, sphere.radius), 0.1);
  near.visible = true;
  far.visible = false;
  // The sun's shadow patch follows the car. Distant scenery contributes its silhouette to the
  // main/reflection views, but only nearby detail casts shadows into that patch.
  far.traverse((object) => {
    if (object.isMesh) object.castShadow = false;
  });
  return freezeScenery(lod);
}

export function freezeScenery(lod) {
  lod.updateMatrixWorld(true);
  // These chunks never move. Instance-buffer edits (such as a parked car pulling out) still
  // upload normally, but neither level needs its object transforms rebuilt each render pass.
  lod.traverse((object) => {
    object.matrixAutoUpdate = false;
    object.matrixWorldAutoUpdate = false;
  });
  return lod;
}
