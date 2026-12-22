// Culling for the extra scene passes (the wet-road mirror and Ultra's depth prepass): meshes a pass
// cannot show are hidden for that pass alone and shown again after it. The main camera's frustum
// culling still applies inside the pass; this leaves out what is in view but cannot matter there.
import * as THREE from "three";

const sphere = new THREE.Sphere();
const toCenter = new THREE.Vector3();

// A mesh's world-space bounding sphere (instanced and batched meshes by their instances), or null.
export function worldBounds(object, target = sphere) {
  let bounds = object.boundingSphere;
  if (!bounds && (object.isInstancedMesh || object.isBatchedMesh)) {
    object.computeBoundingSphere();
    bounds = object.boundingSphere;
  }
  if (!bounds) {
    if (!object.geometry) return null;
    if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
    bounds = object.geometry.boundingSphere;
  }
  const s = target.copy(bounds).applyMatrix4(object.matrixWorld);
  return Number.isFinite(s.radius) && s.radius >= 0 ? s : null;
}

// The skyline uses its own much lighter haze. Cutting a whole skyline cell
// at the street fog distance would leave a moving gap in the reflection.
export function usesSceneFog(material) {
  return Array.isArray(material) ? material.every(usesSceneFog) : material?.fog !== false;
}

function shouldCull(object, { position, forward, distance, minAngle, layers, fogLimited }) {
  // (a batch of moving things is culled one by one: its own sphere is out of date)
  if (!object.isMesh || !object.frustumCulled || object.wholeCull === false) return false;
  if (layers && !object.layers.test(layers)) return false;
  const s = worldBounds(object);
  if (!s) return false;
  toCenter.subVectors(s.center, position);
  const along = forward ? toCenter.dot(forward) : toCenter.length();
  // Perspective size and fog both use view depth. At a wide camera's edge,
  // radial distance would understate the number of pixels an object covers.
  const near = along - s.radius;
  return (near > distance && (!fogLimited || usesSceneFog(object.material))) || s.radius < minAngle * near;
}

// Three skips every descendant of an invisible object. When there are children,
// mask just this mesh. The first wet pass also builds the frame's shadow maps,
// so its culled casters must still be visible to the shadow cameras.
export function hideForPass(object, masks, shadowLayer = null) {
  const cast = shadowLayer !== null && object.castShadow;
  if (masks && (object.children.length || cast)) {
    masks.push(object, object.layers.mask);
    if (cast) object.layers.set(shadowLayer);
    else object.layers.disableAll();
  } else object.visible = false;
}

function walkVisible(object, state, underCulledAncestor = false) {
  if (object.visible === false) return;
  const culled = state.omit?.(object) || (state.limited && shouldCull(object, state));
  if (culled) {
    hideForPass(object, state.masks, state.shadowLayer);
    state.out.push(object);
  } else if (!underCulledAncestor) {
    state.visit?.(object);
  }
  const descendantsUnderCulledAncestor = underCulledAncestor || !object.visible;
  for (const child of object.children) {
    walkVisible(child, state, descendantsUnderCulledAncestor);
  }
}

// Hide the visible meshes of `scene` that a pass from `position` cannot show, pushing each onto `out`
// (the caller shows them again). A mesh is left out when its bounds lie wholly farther than `distance`,
// measured along `forward` when given (view depth, which is what fog and the occlusion fade use) or
// straight from `position` otherwise, or when it subtends less than `minAngle` (radians of bounding
// radius per meter: too small to cover a texel of the pass's target). `layers` limits it to the meshes
// the pass's camera would draw; `omit` says of any object whether to leave it out whatever its size and place;
// `visit` sees visible objects not under a cull in traversal order.
// Meshes that skip frustum culling (the sky) always stay. Supply a reusable
// masks array to preserve children, then pass it back to restoreCulled.
export function cullForPass(
  scene,
  {
    position,
    forward = null,
    distance = Infinity,
    minAngle = 0,
    layers = null,
    fogLimited = false,
    masks = null,
    shadowLayer = null,
    omit = null,
  },
  out,
  visit = null,
) {
  const limited = distance < Infinity || minAngle > 0;
  if (!limited && !visit && !omit) return out;
  walkVisible(scene, {
    position,
    forward,
    distance,
    minAngle,
    layers,
    fogLimited,
    masks,
    shadowLayer,
    omit,
    out,
    visit,
    limited,
  });
  return out;
}

// Show what cullForPass hid, and empty the list.
export function restoreCulled(out, masks = null) {
  if (masks) {
    for (let i = 0; i < masks.length; i += 2) masks[i].layers.mask = masks[i + 1];
    masks.length = 0;
  }
  for (const object of out) object.visible = true;
  out.length = 0;
}
