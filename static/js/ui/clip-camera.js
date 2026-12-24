// Replay Studio cuts between the driving rigs and four moves on the car's orbit. Each move is a
// function of the time in its shot. Playing, scrubbing and encoding can visit frames in any order.
import { fovForAspect, HOOD_FOV } from "../render/camera-lens.js";
import { ChaseCamera } from "../render/chase-camera.js";
import { OrbitCamera } from "../render/orbit-camera.js";
import { openShare } from "../render/sight-line.js";
import { interpolatePose } from "../sim/interpolate.js";
import { checkpointAt } from "./replay-moments.js";

export const CLIP_CAMERAS = Object.freeze({
  chase: "Chase",
  hood: "Hood",
  wheel: "Wheel",
  rear: "Rear",
  sweep: "Sweep",
  crane: "Crane",
  profile: "Profile",
  hero: "Hero",
});

// Start and end on the orbit, as [angle round the car from its nose, elevation, distance in metres].
// Look across the road from the driver's side, high enough to see over a row of parked cars.
const MOVES = {
  sweep: { from: [2.18, 0.3, 7.6], to: [3.62, 0.38, 10.4], fov: 44 },
  crane: { from: [2.48, 1.14, 22], to: [2.86, 0.38, 10], fov: 48 },
  profile: { from: [1.85, 0.36, 7.9], to: [1.29, 0.36, 7.9], fov: 35 },
  hero: { from: [0.67, 0.19, 9], to: [0.27, 0.12, 6.9], fov: 41 },
};

function framing({ from, to }, shot, motion, offset = 0) {
  const p = Math.min(1, Math.max(0, shot.progress + offset / (shot.to - shot.at || 1)));
  // A short shot travels just the middle of the arc, keeping the camera's speed down.
  const span = motion ? Math.min(1, (shot.to - shot.at) / 3) : 0;
  const t = 0.5 + (p * p * (3 - 2 * p) - 0.5) * span;
  const mix = (i) => from[i] + (to[i] - from[i]) * t;
  return { azimuth: mix(0), elevation: mix(1), distance: mix(2) };
}

// Only the camera interpolates speed and steering. The lamps and driver still use the
// recorded values. Respect the same jumps and lane resets as the street's moving actors.
function carAt(track, t) {
  const { index, alpha } = checkpointAt(track, t);
  const car = track[index];
  const next = track[index + 1];
  if (!alpha || !next) return car;
  const pose = interpolatePose(next, car, alpha);
  if (pose === next) return car;
  for (const key of ["v", "r", "ax", "delta"]) {
    if (Number.isFinite(car[key]) && Number.isFinite(next[key])) pose[key] = car[key] + (next[key] - car[key]) * alpha;
  }
  return pose;
}

// Rebuild the springs from a short lead-in on a fixed clock. A backwards scrub, the
// preview and both export frame rates now see the same turn, braking and reverse motion.
const SAMPLE_HZ = 24;
const LOOK_AROUND = 0.5;
function follow(chase, track, time, visit) {
  const tick = Math.floor(time * SAMPLE_HZ);
  let at = Math.max(track[0].t, (tick - 36) / SAMPLE_HZ);
  chase.seek(carAt(track, at));
  function step(t) {
    const car = carAt(track, t);
    chase.pose(car, t - at);
    at = t;
    if (visit && Math.abs(t - time) < LOOK_AROUND) visit(car, chase.heading, t - time);
  }
  for (let i = tick - 35; i <= tick; i++) {
    const t = i / SAMPLE_HZ;
    if (t > at && t < time) step(t);
  }
  step(time);
  // On an orbit the spring only supplies the heading. Look ahead too, to pull the
  // camera in before a wall reaches it, then ease back out past the corner.
  if (visit) {
    const end = Math.min(time + LOOK_AROUND, track.at(-1).t);
    for (let i = tick + 1; i / SAMPLE_HZ < end; i++) step(i / SAMPLE_HZ);
  }
}

const halfSpan = (degrees) => Math.tan((degrees * Math.PI) / 360);

// The driving HUD covers the base of the windshield. In a clean shot the nearest part
// of the hood must clear the 30 cm near plane even as the nose rises under acceleration.
const HOOD_LIFT = 0.2;
const HOOD_MAX_ANGLE = 80;

// The clip takes a centred crop of the canvas. Match the lens to that crop even when the screen
// and clip have opposite orientations. In a narrow frame keep enough width for a pickup broadside.
// Use the camera's zoom here because a photo lens would also move the orbit and disable wall checks.
function clipZoom(mode, aspect, crop, move) {
  const fov = mode === "hood" ? HOOD_FOV : mode === "rear" || mode === "wheel" ? 64 : 58;
  const canvas = halfSpan(fovForAspect(fov, aspect, mode));
  const angle = fovForAspect(fov, crop, mode);
  const frame = move
    ? Math.max(halfSpan(move.fov), 0.56 / crop)
    : halfSpan(mode === "hood" ? Math.min(HOOD_MAX_ANGLE, angle) : angle);
  return (canvas * Math.min(1, aspect / crop)) / frame;
}

function zoom(camera, scale) {
  if (camera.zoom === scale) return;
  camera.zoom = scale;
  camera.updateProjectionMatrix();
}

// If the street narrows, widen the lens with the same clearance the orbit uses to pull the camera in.
class ClipOrbit extends OrbitCamera {
  constructor(camera) {
    super();
    this.camera = camera;
    this.fullZoom = camera.zoom;
    this.probe = new OrbitCamera();
    this.setTurntable(false);
  }

  plan(view, track, time, move, shot) {
    const motion = view.cameraMotion !== false;
    this.limit = 1;
    if (!track.length) return this.restore(framing(move, shot, motion));
    follow(view.chase, track, time, (car, heading, offset) => {
      const state = framing(move, shot, motion, offset);
      if (motion) state.azimuth += heading - car.psi;
      if (offset === 0) this.restore(state, car.spec);
      if (!view.chaseObstacles) return;
      this.probe.restore(state, car.spec);
      const pose = this.probe.pose(car, view.vehicleHeight);
      const open = openShare(view.chaseObstacles, pose.look, [pose.x, pose.y], { slim: true, pad: 0.25 });
      if (open >= 1) return;
      const room = this.probe.keepOut(open);
      const p = Math.abs(offset) / LOOK_AROUND;
      this.limit = Math.min(this.limit, room + (1 - room) * p * p * (3 - 2 * p));
    });
  }

  keepOut(open) {
    const room = Math.min(this.limit, super.keepOut(open, 0));
    zoom(this.camera, this.fullZoom * room);
    return room;
  }
}

export class ClipCamera {
  constructor(view, frames = []) {
    this.view = view;
    this.track = frames.map(({ t, state }) => {
      const { x, y, psi, v, r, ax, delta, spec } = state.world.ego;
      return { t, x, y, psi, v, r, ax, delta, spec };
    });
    this.saved = {
      mode: view.mode,
      orbit: view.orbit,
      chase: view.chase,
      hood: view.vehicleCamera,
      fov: view.photoFov,
      zoom: view.camera.zoom,
      cinematic: view.mode === "cinematic" ? { ...view.cinematic } : null,
    };
    view.chase = new ChaseCamera();
    view.orbit = new ClipOrbit(view.camera);
    if (this.saved.hood) view.vehicleCamera = { ...this.saved.hood, y: this.saved.hood.y + HOOD_LIFT };
    view.photoFov = 0;
  }

  // Before the frame's view.updateCamera(ego, 0). The shot clock supplies all camera motion.
  apply(shot, crop = this.view.camera.aspect, time = shot.at + (shot.to - shot.at) * shot.progress) {
    const { view } = this;
    const id = Object.hasOwn(CLIP_CAMERAS, shot.camera) ? shot.camera : "chase";
    const move = MOVES[id];
    const mode = move ? "orbit" : id;
    if (this.id !== id || view.mode !== mode) {
      this.id = id;
      view.setCamera(mode);
    }
    view.snapCamera = true; // copy even the aim from this frame, independent of the previous pose
    const scale = clipZoom(mode, view.camera.aspect, crop, move);
    if (move) {
      view.orbit.plan(view, this.track, time, move, shot);
      view.orbit.fullZoom = scale;
    } else if (mode === "chase") {
      if (this.track.length) follow(view.chase, this.track, time);
      else view.chase.reset();
    }
    zoom(view.camera, scale);
  }

  restore() {
    const { view, saved } = this;
    view.orbit = saved.orbit;
    view.vehicleCamera = saved.hood;
    view.photoFov = saved.fov;
    zoom(view.camera, saved.zoom);
    view.setCamera(saved.mode);
    view.chase = saved.chase;
    if (saved.cinematic) Object.assign(view.cinematic, saved.cinematic);
    view.snapCamera = true;
  }
}
