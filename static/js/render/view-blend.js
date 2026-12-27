// The move from one camera view to the next. It keeps the picture that was on screen, measured from the
// car, and carries the camera from there to the new view while both keep up with the car, so a change of
// view at speed is a short glide and not a cut or a chase across the map. Between two views that look at
// the car from outside the camera goes round it; into or out of a view that sits on the car it rises over
// the roof. The new view's own rig runs underneath from the first frame, so the glide ends on it exactly.

import * as THREE from "three";

export const BLEND = Object.freeze({
  seconds: 0.45,
  high: 0.65, // to or from the overhead and far views, a hundred metres off
  over: 0.9, // metres of extra height at the middle of a glide into the car
  near: 3, // an eye closer to the car's rear axle than this sits on it (metres, on the ground)
});
const HIGH = ["top", "far"];
export const ONBOARD = Object.freeze(["hood", "driver", "rear", "wheel"]);

const UP = new THREE.Vector3(0, 1, 0);
const smoother = (t) => t * t * t * (t * (6 * t - 15) + 10);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// The car's place as a transform: local +X forward and +Y up from the middle of its rear axle.
function carFrame(ego, matrix) {
  return matrix.makeRotationAxis(UP, ego.psi).setPosition(ego.x, 0, -ego.y);
}

// The way from one angle to another, kept to the side it set out on: the short way round may change
// sides while both ends move.
function way(from, to, last) {
  const short = wrap(to - from);
  return last === null ? short : last + wrap(short - last);
}

export class ViewBlend {
  constructor() {
    this.frame = new THREE.Matrix4();
    this.inverse = new THREE.Matrix4();
    this.turn = new THREE.Quaternion();
    this.eye = new THREE.Vector3();
    this.aim = new THREE.Vector3();
    this.point = new THREE.Vector3();
    this.sight = new THREE.Vector3();
    this.held = new THREE.Euler(0, 0, 0, "YXZ"); // (yaw, pitch and roll of the picture left behind)
    this.facing = new THREE.Euler(0, 0, 0, "YXZ");
    this.active = false;
    this.progress = 1; // 0 as the glide starts, 1 on the new view
  }

  stop() {
    this.active = false;
    this.progress = 1;
  }

  // Hold the picture `camera` shows now of the car at `ego`, looking at `look`, to leave from.
  start(camera, look, ego, from, to, seconds = null) {
    carFrame(ego, this.inverse).invert();
    this.eye.copy(camera.position).applyMatrix4(this.inverse);
    this.turn.setFromRotationMatrix(this.inverse).multiply(camera.quaternion);
    // Mid-glide the rig's target can be behind the picture still on screen.
    this.aim.set(0, 0, -camera.position.distanceTo(look)).applyQuaternion(this.turn).add(this.eye);
    this.held.setFromQuaternion(this.turn);
    this.fov = camera.fov;
    this.near = camera.near;
    this.from = from;
    this.to = to;
    const either = (views) => views.includes(from) || views.includes(to);
    this.onboard = either(ONBOARD);
    this.down = either(["top"]) || (this.active && this.down);
    this.seconds = seconds ?? (either(HIGH) ? BLEND.high : BLEND.seconds);
    this.time = 0;
    this.round = null;
    this.yaw = null;
    this.progress = 0;
    this.active = true;
  }

  // How far along the glide will be once `dt` more has passed.
  after(dt) {
    return this.active ? smoother(Math.min(1, (this.time + dt) / this.seconds)) : 1;
  }

  // `camera` stands where the new view puts it, looking at `look`: move it back along the way by what is
  // left of the glide. Returns the lens and near plane for this frame.
  apply(camera, look, ego, dt, fov, near) {
    this.time += dt;
    const t = Math.min(1, this.time / this.seconds),
      k = smoother(t);
    this.progress = k;
    if (t >= 1) {
      this.stop();
      return { fov, near };
    }
    const { held, facing, eye: from } = this;
    carFrame(ego, this.frame);
    this.inverse.copy(this.frame).invert();
    this.turn.setFromRotationMatrix(this.inverse).multiply(camera.quaternion);
    facing.setFromQuaternion(this.turn);
    const to = this.point.copy(camera.position).applyMatrix4(this.inverse);
    const a = Math.hypot(from.x, from.z),
      b = Math.hypot(to.x, to.z);
    let x = from.x + (to.x - from.x) * k,
      y = from.y + (to.y - from.y) * k,
      z = from.z + (to.z - from.z) * k;
    if (this.onboard) y += BLEND.over * 4 * k * (1 - k);
    else if (a > BLEND.near && b > BLEND.near) {
      const start = Math.atan2(from.z, from.x);
      this.round = way(start, Math.atan2(to.z, to.x), this.round);
      const angle = start + this.round * k,
        radius = a + (b - a) * k;
      x = Math.cos(angle) * radius;
      z = Math.sin(angle) * radius;
    }
    camera.position.set(x, y, z).applyMatrix4(this.frame);
    // From outside, the lens turns to what the new view looks at before the eye gets there, so the car
    // is in the picture all the way. A view from the car, or straight down, turns angle by angle.
    if (!this.onboard) {
      const early = smoother(Math.min(1, t * 1.5));
      const sight = this.sight.copy(this.aim).applyMatrix4(this.frame).lerp(look, early);
      camera.up.copy(UP);
      if (!this.down) camera.lookAt(sight);
      sight.sub(camera.position);
      facing.x = Math.atan2(sight.y, Math.hypot(sight.x, sight.z));
    } else facing.x = held.x + (facing.x - held.x) * k;
    if (this.onboard || this.down) {
      this.yaw = way(held.y, facing.y, this.yaw);
      facing.y = held.y + this.yaw * k;
      facing.z = held.z + wrap(facing.z - held.z) * k;
      camera.quaternion.setFromEuler(facing).premultiply(this.turn.setFromRotationMatrix(this.frame));
    }
    return { fov: this.fov + (fov - this.fov) * k, near: Math.min(this.near, near) };
  }
}
