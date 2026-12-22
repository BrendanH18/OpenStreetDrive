// Walking and standing. The walk's phase is distance in metres: at full stride the shoe on the ground stays
// where it landed at any frame rate. The heel lands first, the foot rolls flat, the heel lifts over the bent
// toes, and the leg swings through. Starts, stops and turns blend into that; a replay seek goes straight to
// the new step.
import * as THREE from "three";

export const HIP = 0.92;
export const SEGMENT = 0.43;
export const SOLE = HIP - 2 * SEGMENT;
export const HIP_OUT = 0.085; // each hip from the middle
export const BALL = 0.095; // the ball of the foot, ahead of the ankle
const HEEL = -0.07;
const TOE = 0.17;
const STEP = 0.67; // one step in model space, scaled to the pedestrian's height
const RUN_STRETCH = 0.65; // how much longer a running step is

const { lerp, smoothstep } = THREE.MathUtils;
const acrossAxis = new THREE.Vector3(0, 0, 1);
const upAxis = new THREE.Vector3(0, 1, 0);
const aheadAxis = new THREE.Vector3(1, 0, 0);
const untwist = new THREE.Quaternion();
const turn = new THREE.Quaternion();
const target = new THREE.Vector3();
const foot = { x: 0, y: SOLE, across: 0, pitch: 0, flex: 0 };

// `step`: how long a person's steps are for their height; `run` 0 walking to 1 running.
const stepLength = (step, run) => STEP * step * (1 + RUN_STRETCH * run);

export function gaitPhase(distance, height, step = 1, run = 0) {
  return Number.isFinite(distance) && height > 0 ? (distance * Math.PI) / (height * stepLength(step, run)) : 0;
}

// The lowest point of a shoe tipped by `pitch` (toe up positive) with its toes bent up by `flex`, from the ankle.
function lowest(pitch, flex) {
  const sin = Math.sin(pitch),
    under = -SOLE * Math.cos(pitch);
  const ball = BALL * sin + under;
  return Math.min(HEEL * sin + under, ball, ball + (TOE - BALL) * Math.sin(pitch + flex));
}

// How far the ankle moves ahead when the shoe tips about the point `at` along its sole.
const pivot = (at, pitch) => at - (at * Math.cos(pitch) + SOLE * Math.sin(pitch));

// Where a foot is `cycle` steps after its heel landed (0 to 2), from under the hips.
function footAt(cycle, length, run, spring) {
  const stance = lerp(1.2, 0.75, run),
    ahead = lerp(0.53, 0.36, run);
  const landing = lerp(0.3, 0.05, run),
    pushing = lerp(0.85, 1, run);
  if (cycle < stance) {
    const load = lerp(0.17, 0.06, run),
      rise = lerp(0.68, 0.38, run);
    let pitch = 0;
    if (cycle < load) pitch = landing * (1 - cycle / load);
    else if (cycle > rise) pitch = -pushing * ((cycle - rise) / (stance - rise)) ** 1.6;
    foot.pitch = pitch;
    foot.flex = Math.max(0, -pitch);
    foot.across = pivot(pitch > 0 ? HEEL : BALL, pitch);
    foot.x = length * (ahead - cycle);
    foot.lift = 0;
    return foot;
  }
  const k = (cycle - stance) / (2 - stance);
  const from = length * (ahead - stance) + pivot(BALL, -pushing),
    to = length * ahead + pivot(HEEL, landing);
  // (a curve that leaves slowly, passes quickest under the body and is nearly still as the heel lands)
  const k2 = k * k,
    k3 = k2 * k;
  foot.x =
    from * (2 * k3 - 3 * k2 + 1) +
    0.3 * length * (k3 - 2 * k2 + k) +
    to * (3 * k2 - 2 * k3) -
    0.12 * length * (k3 - k2);
  foot.across = 0;
  foot.pitch = lerp(-pushing, landing, smoothstep(k, 0, 0.74));
  foot.flex = pushing * (1 - smoothstep(k, 0, 0.35));
  foot.lift = lerp(spring ? 0.04 : 0.022, 0.24, run) * Math.sin(Math.PI * k ** lerp(1, 0.75, run));
  return foot;
}

// Put the ankle at (x, y, z) in the person's space, the shoe turned `yaw` out and tipped `pitch`, its toes
// bent `flex`. Both links of the leg are as long, and the knee bends forward.
function placeFoot(u, { hip, knee, ankle, toe }, x, y, z, yaw, pitch, flex) {
  target.set(x, y, z).sub(u.body.position).applyQuaternion(untwist).sub(hip.position);
  const splay = Math.atan2(-target.z, -target.y);
  const down = Math.hypot(target.y, target.z);
  const half = Math.acos(Math.min(1, Math.hypot(target.x, down) / (2 * SEGMENT)));
  const thigh = Math.atan2(target.x, down) + half;
  hip.quaternion.setFromAxisAngle(aheadAxis, splay).multiply(turn.setFromAxisAngle(acrossAxis, thigh));
  knee.rotation.set(0, 0, -2 * half);
  ankle.quaternion
    .setFromAxisAngle(acrossAxis, 2 * half - thigh)
    .multiply(turn.setFromAxisAngle(aheadAxis, -splay))
    .multiply(untwist)
    .multiply(turn.setFromAxisAngle(upAxis, yaw))
    .multiply(turn.setFromAxisAngle(acrossAxis, pitch));
  if (toe) toe.rotation.z = flex;
}

// Place the hips and legs: `stride` 0 standing to 1 at full stride, `run` as above, `lean` (rad) the body's
// own tilt forward, `weight` -1 to 1 which foot someone standing rests on.
export function poseSteps(u, phase, stride, run, down, lean = 0, weight = 0) {
  const { body } = u;
  if (down) {
    body.position.set(0, HIP, 0);
    body.rotation.set(0, 0, 0);
    for (const { hip, knee, ankle, toe, side } of u.legs) {
      hip.rotation.set(-side * 0.22, 0, 0);
      knee.rotation.set(0, 0, -0.55);
      ankle.rotation.set(0, 0, 0);
      if (toe) toe.rotation.z = 0;
    }
    return;
  }
  const step = u.step ?? 1;
  const steps = phase / Math.PI + 0.5;
  const walk = stride * (1 - run),
    rest = 1 - stride;
  // The hips are lowest as the weight passes from one foot to the other, and highest over a flat foot; a
  // runner's are highest in the air. They shift and tip toward the foot that carries them.
  const spread = Math.sin(phase - 0.1 * Math.PI);
  const over = Math.cos(phase - 0.1 * Math.PI);
  const dip = (u.child ? 0.068 : 0.05) * step * step;
  body.position.set(
    0,
    HIP -
      walk * (0.008 + dip * spread * spread) -
      stride * run * (0.055 - 0.03 * Math.cos(2 * Math.PI * (steps - 0.875))) -
      0.003 * rest,
    0.02 * walk * over + 0.018 * rest * weight,
  );
  body.rotation.set(-0.045 * walk * over - 0.024 * rest * weight, -0.075 * stride * Math.sin(phase), lean);
  untwist.copy(body.quaternion).invert();
  const length = stepLength(step, run);
  for (const leg of u.legs) {
    const { side } = leg;
    // standing, one foot a little ahead and turned out
    const front = side === (u.lead ?? 1) ? 0.045 : -0.02;
    let x = front * rest,
      z = side * lerp(0.098, lerp(0.058, 0.035, run), stride),
      pitch = 0,
      flex = 0,
      lift = 0;
    const yaw = -side * lerp(front > 0 ? 0.3 : 0.14, 0.1 * (1 - run), stride);
    if (stride > 0) {
      const at = footAt(THREE.MathUtils.euclideanModulo(steps + (side < 0 ? 1 : 0), 2), length, run, u.child);
      pitch = at.pitch * stride;
      flex = at.flex * stride;
      lift = at.lift * stride;
      x += (at.x + at.across * Math.cos(yaw)) * stride;
      z -= at.across * Math.sin(yaw) * stride;
    }
    placeFoot(u, leg, x, lift - lowest(pitch, flex), z, yaw, pitch, flex);
  }
}
