// Walk phase is distance in metres. At full stride, a straight walk plants a
// shoe at the same spot at any frame rate. Starts, stops and changes of heading
// blend into that pose. A replay seek goes directly to the new step.
import * as THREE from "three";

export const HIP = 0.92;
export const SEGMENT = 0.43;
export const SOLE = HIP - 2 * SEGMENT;
const STEP = 0.67; // one step in model space, scaled to the pedestrian's height
const forwardBend = new THREE.Vector3(0, 0, 1);
const untwist = new THREE.Quaternion();
const swing = new THREE.Quaternion();

export function gaitPhase(distance, height) {
  return Number.isFinite(distance) && height > 0 ? (distance * Math.PI) / (height * STEP) : 0;
}

export function poseSteps(u, phase, stride, run, down) {
  const steps = phase / Math.PI + 0.5;
  // The hips are highest over a flat foot, lower when the legs spread.
  const spread = Math.sin(phase) * stride;
  u.body.position.y = HIP - (u.child ? 0.103 : 0.078) * spread * spread;
  untwist.copy(u.body.quaternion).invert();
  for (const { hip, knee, ankle, side } of u.legs) {
    hip.position.set(0, 0, side * 0.085);
    if (down) {
      hip.rotation.set(-side * 0.22, 0, 0);
      knee.rotation.z = -0.55;
      ankle.rotation.z = 0;
      continue;
    }
    // From heel strike to toe-off the shoe travels backwards by exactly
    // the distance the body travels forwards. Bring it through the air
    // with the same fore-aft velocity at both ends of the swing.
    const cycle = THREE.MathUtils.euclideanModulo(steps + (side < 0 ? 1 : 0), 2);
    const t = cycle % 1;
    const planted = cycle < 1;
    const sweep = Math.sin(2 * Math.PI * t);
    const x = STEP * stride * (planted ? 0.5 - t : t - 0.5 - sweep / Math.PI);
    const pitch = planted ? 0 : -0.27 * stride * sweep;
    const lift = planted ? 0 : stride * (0.12 + 0.14 * run) * Math.sin(Math.PI * t);
    // Solve the two equal leg segments in the sagittal plane. Counter the
    // shoulder turn and upper-body lean at the hip. Keep the sole horizontal
    // during support and let the toe trail the lifted heel in early swing.
    const drop = u.body.position.y - SOLE - lift;
    const half = Math.acos(Math.min(1, Math.hypot(x, drop) / (2 * SEGMENT)));
    const thigh = Math.atan2(x, drop) + half;
    hip.position.applyQuaternion(untwist);
    hip.quaternion.copy(untwist).multiply(swing.setFromAxisAngle(forwardBend, thigh));
    knee.rotation.z = -2 * half;
    ankle.rotation.z = pitch - thigh + 2 * half;
  }
}
