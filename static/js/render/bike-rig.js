// Contact points in bicycle space (metres from the back axle). The rigid
// parts and the rider use the same dimensions at every crank and steering angle.
import * as THREE from "three";
import { gripAt } from "./people.js";
import { HIP, SEGMENT, SOLE } from "./walk-cycle.js";

export const BIKE_CRANK = [0.45, 0.3];
export const BIKE_SEAT = [0.3, 0.85];
export const BIKE_BAR = [0.82, 1];
export const CRANK_M = 0.17;
export const PEDAL_Z = 0.12;
export const PEDAL_H = 0.022;
const HAND_Z = 0.23;
const grip = new THREE.Vector3();
const FOOT_DOWN_Z = -0.23;
const bank = new THREE.Quaternion();
const forward = new THREE.Vector3(1, 0, 0);
const across = new THREE.Vector3(0, 0, 1);

const FOOT_AHEAD = 0.14;
const SHIFT_SECONDS = 0.26;

// Start in the saved pose on the first frame and after a seek. Hold the
// exact amount of weight on the pedal when the animation clock is paused.
function shift(current, active, dt) {
  const target = Number(active);
  if (dt == null) return target;
  const step = dt / SHIFT_SECONDS;
  return current + THREE.MathUtils.clamp(target - current, -step, step);
}

export function poseRider(mesh, bars, crank, state = "pedalling", signal = null, roll = 0, dt = null) {
  const u = mesh.userData;
  const s = mesh.scale.y;
  u.dismount = shift(u.dismount, state === "stopped", dt);
  u.rise = shift(u.rise, state === "standing", dt);
  const stopped = THREE.MathUtils.smoothstep(u.dismount, 0, 1);
  const standing = THREE.MathUtils.smoothstep(u.rise, 0, 1);
  const lean = -0.58 + 0.22 * stopped - 0.03 * standing;
  const reach = 2 * SEGMENT * s;
  // Short riders step forward off the saddle to reach the road. The same
  // step leaves a taller rider with a bent knee, clear of the front wheel.
  const ankleY = (SOLE * s + Math.sin(roll) * FOOT_DOWN_Z) / Math.cos(roll);
  const out = FOOT_DOWN_Z + Math.abs(u.legs[0].hip.position.z) * s;
  const saddle = BIKE_SEAT[1] + 0.02;
  const low = Math.min(saddle, ankleY + Math.sqrt(Math.max(0, reach ** 2 - out ** 2 - FOOT_AHEAD ** 2)));
  const height = THREE.MathUtils.lerp(saddle, low, stopped) + 0.08 * standing;
  const x = BIKE_SEAT[0] + 0.01 + 0.12 * stopped + 0.07 * standing;
  mesh.position.set(x, height - HIP * s, 0);
  // (the back curves: two thirds of the lean at the hips, the rest at the waist)
  const hips = 0.68 * lean;
  u.body.rotation.z = hips;
  u.chest.rotation.z = lean - hips;
  const dx = CRANK_M * Math.sin(crank);
  const dy = CRANK_M * Math.cos(crank);
  for (const { hip, knee, ankle, side } of u.legs) {
    // The left shoe lifts off and swings out before descending beside the
    // pedal. On takeoff it reverses that path onto the moving platform.
    const step = side < 0 ? u.dismount : 0;
    const down = THREE.MathUtils.smoothstep(step, 0.25, 1);
    const z = THREE.MathUtils.lerp(side * PEDAL_Z, FOOT_DOWN_Z, THREE.MathUtils.smoothstep(step, 0, 0.36));
    const ahead = THREE.MathUtils.lerp(BIKE_CRANK[0] + side * dx - 0.05 * s - x, FOOT_AHEAD, down);
    const heel = BIKE_CRANK[1] + side * dy + PEDAL_H / 2 + SOLE * s;
    const drop = height - THREE.MathUtils.lerp(heel, ankleY, down) - 0.14 * step * (1 - step);
    // Rotate the plane of the knee towards the target, then solve the two
    // equal segments in that plane. The hip stays in the pelvis.
    const acrossLeg = hip.position.z * s - z;
    const splay = Math.atan2(acrossLeg, drop);
    const vertical = Math.hypot(drop, acrossLeg);
    const half = Math.acos(Math.min(1, Math.hypot(ahead, vertical) / reach));
    const thigh = Math.atan2(ahead, vertical) + half;
    hip.quaternion
      .setFromAxisAngle(across, -hips)
      .multiply(bank.setFromAxisAngle(forward, splay))
      .multiply(bank.setFromAxisAngle(across, thigh));
    knee.rotation.z = -2 * half;
    ankle.rotation.set(-splay - roll * down, 0, 2 * half - thigh, "ZXY");
  }
  bars.updateMatrix();
  for (const arm of u.arms) {
    const { shoulder, elbow, side } = arm;
    if ((signal === "left" && side < 0) || (signal === "right" && side > 0)) {
      shoulder.rotation.set((-side * Math.PI) / 2, 0, 0);
      elbow.rotation.set(0, 0, 0);
      continue;
    }
    grip
      .set(0, 0, side * HAND_Z)
      .applyMatrix4(bars.matrix)
      .sub(mesh.position)
      .divideScalar(s);
    gripAt(mesh, arm, grip.x, grip.y, grip.z);
  }
  u.neck.rotation.z = -lean - 0.13;
  u.neck.rotation.y = signal === "left" ? 0.65 : signal === "right" ? -0.65 : 0;
  mesh.geometry.setDrawRange(0, u.umbrellaStart);
}
