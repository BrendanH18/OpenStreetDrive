// Replay Studio cuts between the driving rigs and moves on the car's orbit. Each move is a
// function of the time in its shot. Playing, scrubbing and encoding can visit frames in any order.
import { DRIVER_FOV, fovForAspect, HOOD_FOV } from "../render/camera-lens.js";
import { ChaseCamera } from "../render/chase-camera.js";
import { OrbitCamera } from "../render/orbit-camera.js";
import { openShare } from "../render/sight-line.js";
import { ViewRigs } from "../render/view-rigs.js";
import { interpolatePose } from "../sim/interpolate.js";
import { checkpointAt } from "./replay-moments.js";

export const CLIP_CAMERAS = Object.freeze({
  chase: "Chase",
  driver: "Driver",
  hood: "Hood",
  wheel: "Wheel",
  rear: "Rear",
  sweep: "Sweep",
  crane: "Crane",
  profile: "Profile",
  hero: "Hero",
  aerial: "Aerial",
  curb: "Curb",
  dolly: "Dolly",
  reveal: "Reveal",
});

// Start and end on the orbit, as [angle round the car from its nose, elevation, distance in metres].
// Curb crosses the passenger side, higher than Profile to see over the nearest parked cars.
const MOVES = {
  sweep: { from: [2.18, 0.3, 7.6], to: [3.62, 0.38, 10.4], fov: 44 },
  crane: { from: [2.48, 1.14, 22], to: [2.86, 0.38, 10], fov: 48 },
  profile: { from: [1.85, 0.36, 7.9], to: [1.29, 0.36, 7.9], fov: 35 },
  hero: { from: [0.67, 0.19, 9], to: [0.27, 0.12, 6.9], fov: 41 },
  aerial: { from: [0, 1.36, 16], to: [0, 1.36, 10.5], fov: 48, northUp: true },
  curb: { from: [-0.91, 0.53, 8.5], to: [-2, 0.5, 8.3], fov: 39, avoidCanopy: true },
  dolly: { from: [0, 0.18, 7.2], to: [0, 0.18, 16], fov: 36, holdAt: 8 },
  reveal: { from: [Math.PI, 0.12, 6.8], to: [Math.PI, 0.68, 14.5], fov: 49 },
};

function framing({ from, to }, shot, motion, offset = 0) {
  const p = Math.min(1, Math.max(0, shot.progress + offset / (shot.to - shot.at || 1)));
  // A short shot travels just the middle of the arc, keeping the camera's speed down.
  const span = motion ? Math.min(1, (shot.to - shot.at) / 3) : 0;
  const t = 0.5 + (p * p * (3 - 2 * p) - 0.5) * span;
  const mix = (i) => from[i] + (to[i] - from[i]) * t;
  return { azimuth: mix(0), elevation: mix(1), distance: mix(2) };
}

// Sample the springs without changing a checkpoint. Respect the same jumps and lane
// resets as the street's moving actors.
function carAt(track, t) {
  const { index, alpha } = checkpointAt(track, t);
  const car = track[index];
  const next = track[index + 1];
  if (!alpha || !next) return car;
  const pose = interpolatePose(next, car, alpha);
  if (pose === next) return car;
  for (const key of ["v", "r", "ax", "latAccel", "delta"]) {
    if (Number.isFinite(car[key]) && Number.isFinite(next[key])) pose[key] = car[key] + (next[key] - car[key]) * alpha;
  }
  return pose;
}

// Rebuild the springs from a short lead-in on a fixed clock. A backwards scrub, the
// preview and both export frame rates now see the same turn, braking and reverse motion.
const SAMPLE_HZ = 24;
const LOOK_AROUND = 0.5;
function sampleTrack(track, time, start, advance, ahead = 0) {
  const tick = Math.floor(time * SAMPLE_HZ);
  let at = Math.max(track[0].t, (tick - 36) / SAMPLE_HZ);
  start(carAt(track, at));
  function step(t) {
    advance(carAt(track, t), t - at, t - time);
    at = t;
  }
  for (let i = tick - 35; i <= tick; i++) {
    const t = i / SAMPLE_HZ;
    if (t > at && t < time) step(t);
  }
  step(time);
  if (ahead) {
    const end = Math.min(time + ahead, track.at(-1).t);
    for (let i = tick + 1; i / SAMPLE_HZ < end; i++) step(i / SAMPLE_HZ);
  }
}

function follow(chase, track, time, visit) {
  // On an orbit the spring only supplies the heading. Look ahead too, to pull the
  // camera in before a wall reaches it, then ease back out past the corner.
  sampleTrack(
    track,
    time,
    (car) => chase.seek(car),
    (car, dt, offset) => {
      chase.pose(car, dt);
      if (visit && Math.abs(offset) < LOOK_AROUND) visit(car, chase.heading, offset);
    },
    visit ? LOOK_AROUND : 0,
  );
}

// At zero camera dt the live rig holds its last head turn. Rebuild it for this instant,
// then let updateCamera place the eye on the same suspension as the cabin being drawn.
class ClipRigs extends ViewRigs {
  constructor(track) {
    super();
    this.track = track;
  }

  driver(ego, dt, seat, motion) {
    this.reset();
    if (this.track.length) {
      const turn = (car, step, offset) => {
        // A placement starts both the head and the suspension springs afresh.
        const jumped = this.jumped(car);
        seat.sample?.(car, jumped ? undefined : step);
        if (motion) super.driver(car, step ?? 0, seat);
        if (offset === 0) seat.pose?.(car);
      };
      sampleTrack(this.track, this.time, turn, turn);
    }
    return super.driver(ego, dt, seat, motion);
  }
}

// Cuts, seeks and exports need both mirrors at the requested instant. Keep Low's
// framebuffer textures and let the normal mirror pass fill them before the cabin draws.
function refreshMirrors(view) {
  if (view.mirrors) for (const glass of view.mirrors.materials) glass.uniforms.drawn.value = 0;
}

const halfSpan = (degrees) => Math.tan((degrees * Math.PI) / 360);

// The driving HUD covers the base of the windshield. In a clean shot the nearest part
// of the hood must clear the 30 cm near plane even as the nose rises under acceleration.
const HOOD_LIFT = 0.2;
const HOOD_MAX_ANGLE = 80;
const RIG_FOV = { driver: DRIVER_FOV, hood: HOOD_FOV, rear: 64, wheel: 64 };

// The clip takes a centred crop of the canvas. Match the lens to that crop even when the screen
// and clip have opposite orientations. In a narrow frame keep enough width for a pickup broadside.
// Use the camera's zoom here because a photo lens would also move the orbit and disable wall checks.
function clipZoom(mode, aspect, crop, move) {
  const fov = RIG_FOV[mode] ?? 58;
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

// Keep north at the top through a turn. The obstacle probe and the rendered frame each
// have their own interpolated car, so take the heading from the pose being drawn.
class ShotOrbit extends OrbitCamera {
  pose(ego, ...args) {
    if (this.northUp) this.azimuth = -Math.PI / 2 - ego.psi;
    return super.pose(ego, ...args);
  }
}

// Work in horizontal metres. The street signs finish below 3.2 m and the widest board
// reaches 1.1 m to either side of its post. A steep sight line can clear the whole sign.
const SIGNS = new Set(["sign_post", "stop_post", "yield_post", "crosswalk_post", "zone_post"]);
function clearance(index, pose, canopy, speed = 0) {
  const [x, y, z] = pose.look;
  const ground = Math.hypot(pose.x - x, pose.y - y);
  const signReach = ((3.2 - z) * ground) / (pose.z - z) + 1.1;
  const obstacles = {
    query(bounds) {
      const nearby = index.query(bounds).filter((o) => !SIGNS.has(o.kind) || Math.hypot(o.x - x, o.y - y) <= signReach);
      // Curb runs at branch height along the parking lane. The crown can hide the
      // whole car even when the trunk is well beyond the camera's sweep.
      if (canopy) {
        for (const tree of canopy.near(x, y, ground + canopy.reach + pad)) {
          if (tree.bottom <= pose.z + pad) nearby.push(tree);
        }
      }
      return nearby;
    },
  };
  // Include the gap to the nearest sample when passing a narrow post at speed.
  const pad = 0.25 + Math.abs(speed) / (2 * SAMPLE_HZ);
  const open = openShare(obstacles, pose.look, [pose.x, pose.y], { slim: true, pad });
  return open >= 1 ? 1 : Math.max(0.001, open - 0.5 / ground);
}

// With a wall close by, the nearest corners project much larger than the centre of
// the car. Bound their image by the width and height at the closest possible depth.
function fitZoom(ego, azimuth, flat, rise, z, aspect, crop) {
  const length = ego.spec?.length ?? 4.5;
  const width = ego.spec?.width ?? 1.9;
  const c = Math.abs(Math.cos(azimuth));
  const s = Math.abs(Math.sin(azimuth));
  const along = (length * c + width * s) / 2;
  const across = (width * c + length * s) / 2;
  const distance = Math.hypot(flat, rise);
  const depth = distance - (along * flat + z * rise) / distance;
  const vertical = (along * rise + z * flat) / distance;
  const lens = halfSpan(fovForAspect(58, aspect, "orbit")) * Math.min(1, aspect / crop);
  return (0.96 * lens * depth) / Math.max(vertical, across / crop);
}

// Pull the eye in ahead of a wall, climbing over the car as the street narrows.
class ClipOrbit extends ShotOrbit {
  constructor(camera) {
    super();
    this.camera = camera;
    this.fullZoom = camera.zoom;
    this.probe = new ShotOrbit();
    this.setTurntable(false);
  }

  plan(view, track, time, move, shot, crop) {
    const motion = view.cameraMotion !== false;
    this.crop = crop;
    this.obstacles = view.chaseObstacles;
    this.canopy = move.avoidCanopy && this.obstacles?.canopy;
    this.northUp = this.probe.northUp = move.northUp;
    this.limit = 1;
    if (!track.length) return this.restore(framing(move, shot, motion));
    follow(view.chase, track, time, (car, heading, offset) => {
      const state = framing(move, shot, motion, offset);
      if (motion) state.azimuth += heading - car.psi;
      if (offset === 0) return this.restore(state, car.spec);
      if (!this.obstacles) return;
      this.probe.restore(state, car.spec);
      const pose = this.probe.pose(car, view.vehicleHeight);
      const room = clearance(this.obstacles, pose, this.canopy, car.v);
      const p = Math.abs(offset) / LOOK_AROUND;
      this.limit = Math.min(this.limit, room + (1 - room) * p * p * (3 - 2 * p));
    });
  }

  pose(ego, ...args) {
    const pose = super.pose(ego, ...args);
    const room = this.obstacles ? Math.min(this.limit, clearance(this.obstacles, pose, this.canopy)) : 1;
    const [x, y, z] = pose.look;
    if (room < 1) {
      pose.x = x + (pose.x - x) * room;
      pose.y = y + (pose.y - y) * room;
      // Keep the height of a high view. A low view rises toward six metres above
      // the car so tight spaces never force the eye inside the body or through a wall.
      pose.z += Math.max(0, 6 - (pose.z - z)) * (1 - room);
    }
    // Apply the same framing limit on both sides of the transition into open space.
    const flat = Math.hypot(pose.x - x, pose.y - y);
    const rise = pose.z - z;
    const scale = room < 1 ? (this.fullZoom * Math.hypot(flat, rise)) / this.distance : this.fullZoom;
    zoom(this.camera, Math.min(scale, fitZoom(ego, this.azimuth, flat, rise, z, this.camera.aspect, this.crop)));
    return pose;
  }
}

export class ClipCamera {
  constructor(view, frames = []) {
    this.view = view;
    this.track = frames.map(({ t, state }) => {
      const { x, y, psi, v, r, ax, latAccel, delta, spec } = state.world.ego;
      return { t, x, y, psi, v, r, ax, latAccel, delta, spec };
    });
    this.saved = {
      mode: view.mode,
      orbit: view.orbit,
      chase: view.chase,
      rigs: view.rigs,
      hood: view.vehicleCamera,
      fov: view.photoFov,
      zoom: view.camera.zoom,
      cinematic: view.mode === "cinematic" ? { ...view.cinematic } : null,
    };
    view.chase = new ChaseCamera();
    view.rigs = new ClipRigs(this.track);
    view.orbit = new ClipOrbit(view.camera);
    if (this.saved.hood) view.vehicleCamera = { ...this.saved.hood, y: this.saved.hood.y + HOOD_LIFT };
    view.photoFov = 0;
  }

  // Before the frame's view.updateCamera(ego, 0). The shot clock supplies all camera motion.
  apply(shot, crop = this.view.camera.aspect, time = shot.at + (shot.to - shot.at) * shot.progress, exact = true) {
    const { view } = this;
    const id = Object.hasOwn(CLIP_CAMERAS, shot.camera) ? shot.camera : "chase";
    const move = MOVES[id];
    const mode = move ? "orbit" : id;
    if (this.id !== id || view.mode !== mode) {
      this.id = id;
      view.setCamera(mode);
    }
    view.snapCamera = true; // copy even the aim from this frame, independent of the previous pose
    let scale = clipZoom(mode, view.camera.aspect, crop, move);
    if (move) {
      view.orbit.plan(view, this.track, time, move, shot, crop);
      // Dolly zoom holds the plane through the car's centre at its size from holdAt metres.
      // Only perspective changes as the camera retreats and the lens lengthens.
      if (move.holdAt) scale *= view.orbit.distance / move.holdAt;
      view.orbit.fullZoom = scale;
    } else if (mode === "chase") {
      if (this.track.length) follow(view.chase, this.track, time);
      else view.chase.reset();
    } else if (mode === "driver") {
      view.rigs.time = time;
      if (exact) refreshMirrors(view);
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
    view.rigs = saved.rigs;
    refreshMirrors(view);
    if (saved.cinematic) Object.assign(view.cinematic, saved.cinematic);
    view.snapCamera = true;
  }
}
