// The chase camera. It holds the car low in the frame with the road ahead above it, and everything it
// does is measured from the car, so the car keeps its place on screen whatever the frame rate.
//   Turning, the eye swings round behind the car a moment late while the aim moves into the curve, so
//     the street being turned into opens up before the car has finished turning.
//   With speed the lens widens as the eye moves in and down. The car stays the size it was while the
//     street rushes past it, which is what makes 50 km/h look like 50 km/h without any shake.
//   Braking, the eye eases back to show the nose go down and the road it is stopping in; pulling
//     away, it is left behind for a moment.
//   Backing up, it rises and looks down past the car at the road behind.
// Every one of those is a critically damped spring: it arrives without overshooting, and it starts as
// gently as it stops. With camera motion off (reduced motion) it keeps a fixed distance, height and
// lens straight behind the car (backing up, it moves up at once). Pure geometry in sim coordinates
// (x east, y north, z up); it never touches the car.

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const CHASE = Object.freeze({
  back: 7.2, // metres behind the rear axle, for a 4.5 m car
  up: 2.9, // camera height for a 1.45 m tall car
  ahead: 10, // where it looks, ahead of the rear axle
  aim: 1.32, // and how high above the road
  fov: 58,
  headingRate: 8, // 1/s: how quickly the eye swings round behind the car
  speedRate: 4, // 1/s: how quickly speed changes reach the lens
  closeIn: 0.045, // metres nearer per m/s, up to `maxCloseIn`
  maxCloseIn: 0.8,
  lower: 0.012, // metres lower per m/s, up to `maxLower`
  maxLower: 0.2,
  widen: 0.58, // extra degrees of view per m/s, up to `maxWiden`
  maxWiden: 12,
  lookRate: 2.5, // 1/s: gentle, or the view snaps round as the wheel goes over
  maxLook: 2.2, // how far into a curve the aim may move, metres
  jumpM: 15, // a car that moved further than this between frames was placed, not driven
  brake: 0.13, // metres the eye eases back per m/s^2 of braking,
  pull: 0.1, //   and is left behind per m/s^2 pulling away
  maxSurge: 0.7,
  surgeRate: 5, // 1/s
  reverseRise: 1.3, // backing up, the camera rises this much and closes in by `reverseIn`,
  reverseIn: 1.6, //   looking down past the car at the road it is backing into
  reverseRate: 5, // 1/s
  returnRate: 3.6, // 1/s, ease back after passing a foreground obstruction
  uprightDrop: 0.6, // metres lower the aim is in an upright window, whose lower half the controls cover
  aimRise: 0.6, // the aim rises by this share of the vehicle's height over a car's
  minScale: 0.6, // the closest and furthest the camera may be asked to sit, as a share of its
  maxScale: 1.8, //   usual distance and height (chaseScale)
});

// A value on a critically damped spring, stepped exactly, so a long frame cannot make it overshoot.
export class Eased {
  constructor(value = 0) {
    this.set(value);
  }
  set(value) {
    this.value = value;
    this.rate = 0;
  }
  // Moves toward `target`; `turn` measures the way there (the short way round, for a heading).
  step(target, rate, dt, turn = null) {
    const from = turn ? turn(this.value - target) : this.value - target;
    const pull = this.rate + rate * from,
      left = Math.exp(-rate * dt);
    this.value = target + (from + pull * dt) * left;
    this.rate = (this.rate - rate * pull * dt) * left;
    return this.value;
  }
}

// A chase distance preference brought inside its limits; anything that is not a number is 1.
export function chaseScale(scale) {
  if (!Number.isFinite(scale)) return 1;
  return Math.max(CHASE.minScale, Math.min(CHASE.maxScale, scale));
}

// Sweep the segment behind the roof in horizontal metres. Building walls and trunks
// span the height of the camera. Allow extra room for the sign on a narrow post, and
// ignore hedges and porch steps below the roof. No objects in front of the car move.
const SHOULDER = 0.85;
function clearFraction(ego, x, y, index) {
  if (!index) return 1;
  const length = Math.hypot(x - ego.x, y - ego.y);
  if (length < 1e-4) return 1;
  const dx = (x - ego.x) / length,
    dy = (y - ego.y) / length;
  // A wall beside the rear axle can graze the soft margin without crossing
  // the sight line. Keep the eye behind the bumper unless the path is blocked.
  const minimum = Math.min(length, finite(ego.spec?.rearOverhang, 0.9) + 1.5);
  let reach = length;
  // As a post enters the outer part of the corridor, start pulling in before the
  // near plane could touch it. At the inner boundary the full clearance is required.
  const limit = (along, across, pad) => {
    if (along < 0 || along - pad >= length) return;
    const k = Math.max(0, Math.min(1, (pad + SHOULDER - Math.abs(across)) / SHOULDER));
    const floor = Math.abs(across) > pad ? minimum : 0;
    const pull = length - Math.max(floor, along - pad);
    reach = Math.min(reach, length - pull * k * k * (3 - 2 * k));
  };
  const obstacles = index.query([
    Math.min(ego.x, x) - 2,
    Math.min(ego.y, y) - 2,
    Math.max(ego.x, x) + 2,
    Math.max(ego.y, y) + 2,
  ]);
  for (const o of obstacles) {
    if (!o.pts && Number.isFinite(o.radius)) {
      const ox = o.x - ego.x,
        oy = o.y - ego.y;
      const post = o.kind.endsWith("_post") && o.kind !== "lamp_post";
      limit(ox * dx + oy * dy, ox * dy - oy * dx, o.radius + (post ? 0.75 : 0.42));
    } else if (o.pts?.length && (o.kind === "building" || o.kind === "porch_post")) {
      // Work in the segment's frame. A long wall can cut the whole corridor
      // even when neither endpoint is close. Clip each edge to both sides.
      const pad = 0.52;
      const ax = o.pts.at(-1)[0] - ego.x,
        ay = o.pts.at(-1)[1] - ego.y;
      let a = ax * dx + ay * dy,
        b = ax * dy - ay * dx;
      for (const [px, py] of o.pts) {
        const bx = px - ego.x,
          by = py - ego.y;
        const c = bx * dx + by * dy,
          d = bx * dy - by * dx;
        limit(c, d, pad);
        if (a < 0 !== c < 0) limit(0, b - (a * (d - b)) / (c - a), pad);
        for (const edge of [-pad, pad])
          if (b < edge !== d < edge) limit(a + ((c - a) * (edge - b)) / (d - b), edge, pad);
        a = c;
        b = d;
      }
    }
  }
  return Math.max(0, reach / length);
}

// How far the path drifts sideways by the time the car reaches the aim, metres. Half of it comes from
// the way the car is turning now and half from the way it is steering, so the view starts into a
// corner as the wheel goes over rather than after the car has answered.
function curveAim(ego) {
  const v = Math.abs(finite(ego.v));
  const turning = finite(ego.r) / Math.max(3, v);
  const steer = clamp(finite(ego.delta), -0.7, 0.7);
  const steering = Number.isFinite(ego.delta)
    ? (Math.tan(steer) / Math.max(1, finite(ego.spec?.wheelbase, 2.7))) * Math.min(1, v / 3)
    : turning;
  const drift = ((CHASE.ahead * CHASE.ahead) / 2) * 0.5 * (turning + steering);
  return clamp(drift, -CHASE.maxLook, CHASE.maxLook);
}

// How far the eye falls back for the car's acceleration, metres.
function cameraSurge(ego) {
  const ax = finite(ego.ax);
  return Math.min(CHASE.maxSurge, ax < 0 ? -ax * CHASE.brake : ax * CHASE.pull);
}

export class ChaseCamera {
  constructor() {
    this.springs = Object.fromEntries(
      ["heading", "speed", "look", "surge", "reverse"].map((name) => [name, new Eased()]),
    );
    this.reset();
  }

  // The heading the eye trails along, radians.
  get heading() {
    return this.springs.heading.value;
  }

  // How far the camera has gone over to its view for backing up, 0 to 1.
  get reverse() {
    return this.springs.reverse.value;
  }

  reset() {
    this.placed = false;
    this.last = null;
    this.extension = 1;
    this.canopyDrop = 0;
  }

  // Straight behind the car, at rest.
  settle(ego) {
    this.placed = true;
    this.extension = 1;
    this.canopyDrop = 0;
    const { heading, speed, look, surge, reverse } = this.springs;
    heading.set(finite(ego.psi));
    for (const spring of [speed, look, surge]) spring.set(0);
    reverse.set(finite(ego.v) < -0.5 ? 1 : 0);
  }

  // A deliberate replay cut starts with the restored car's speed and lens.
  // A single frame step at cruise must not zoom back to the parked position.
  seek(ego) {
    this.reset();
    this.settle(ego);
    this.springs.speed.set(Math.abs(finite(ego.v)));
    this.springs.look.set(curveAim(ego));
    this.springs.surge.set(cameraSurge(ego));
  }

  // Constrain the already eased eye. Easing a second time after this test would
  // let the lens drift through a wall. Only the return to a clear view lags.
  clearance(ego, x, y, index, dt, motion = true) {
    const limit = clearFraction(ego, x, y, index);
    if (!motion || limit <= this.extension) this.extension = limit;
    else this.extension += (limit - this.extension) * (1 - Math.exp(-CHASE.returnRate * dt));
    if (1 - this.extension < 1e-5) this.extension = 1;
    return this.extension;
  }

  // A tree beside the car can overhang a clear line between trunks. Duck
  // under the lower branches along the shortened arm, including any lift
  // around a post. Ease in through a margin and recover after the last leaf.
  underCanopy(ego, x, y, z, roof, canopy, dt, motion) {
    if (!canopy) return z;
    const dx = x - ego.x,
      dy = y - ego.y;
    const length = Math.max(0.01, Math.hypot(dx, dy));
    const margin = 1.75;
    const nearby = canopy.near(ego.x + dx / 2, ego.y + dy / 2, length / 2 + canopy.reach + margin);
    let drop = 0;
    for (const tree of nearby) {
      if (tree.bottom > z + 0.15) continue;
      const ox = tree.x - ego.x,
        oy = tree.y - ego.y;
      const along = Math.min(1, Math.max(0, (ox * dx + oy * dy) / (length * length)));
      const distance = Math.hypot(ox - dx * along, oy - dy * along);
      const weight = Math.min(1, (tree.radius + margin - distance) / margin);
      if (weight <= 0) continue;
      // The highest point under this crown is towards the camera end of
      // the segment. Only the last portion of a long arm rises above the roof.
      const exit = Math.min(1, along + tree.radius / length);
      const limit = roof + Math.max(0.35, tree.bottom - 0.15 - roof) / exit;
      drop = Math.max(drop, (z - limit) * weight * weight * (3 - 2 * weight));
    }
    this.canopyDrop = motion ? Math.max(drop, this.canopyDrop * Math.exp(-CHASE.returnRate * dt)) : drop;
    return Math.min(z, Math.max(roof + 0.35, z - this.canopyDrop));
  }

  // `height`: the vehicle's height; `motion`: false when camera motion is reduced; `scale`: how far
  // back and how high the camera sits, as a share of its usual place (1 leaves every number as it was);
  // `aspect`: the window's width over its height. In an upright one the aim drops, which lifts the car and
  // the road ahead clear of the panels and touch controls (all the way by 3:4, as the lens opens).
  pose(ego, dt = 0, height = 1.45, motion = true, scale = 1, aspect = 1) {
    const psi = finite(ego.psi);
    const x = finite(ego.x),
      y = finite(ego.y);
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    // A restart or a teleport puts the camera straight behind the car again, at its
    // resting distance and lens, from which it eases out to the car's speed.
    const jumped = this.last && Math.hypot(x - this.last[0], y - this.last[1]) > CHASE.jumpM;
    const springs = this.springs;
    if (!this.placed || jumped || !motion) this.settle(ego);
    else {
      springs.heading.step(psi, CHASE.headingRate, dt, wrap);
      springs.speed.step(Math.abs(finite(ego.v)), CHASE.speedRate, dt);
      springs.look.step(curveAim(ego), CHASE.lookRate, dt);
      springs.surge.step(cameraSurge(ego), CHASE.surgeRate, dt);
      // backing up (faster than a crawl), it rises and looks down past the car
      springs.reverse.step(finite(ego.v) < -0.5 ? 1 : 0, CHASE.reverseRate, dt);
    }
    this.last = [x, y];
    const length = finite(ego.spec?.length, 4.5),
      tall = Math.max(0, finite(height, 1.45) - 1.45);
    const speed = Math.max(0, springs.speed.value),
      reverse = this.reverse;
    const k = chaseScale(scale);
    let back =
      CHASE.back +
      Math.max(0, length - 4.5) -
      Math.min(CHASE.maxCloseIn, speed * CHASE.closeIn) +
      springs.surge.value -
      reverse * CHASE.reverseIn;
    let up = CHASE.up + tall - Math.min(CHASE.maxLower, speed * CHASE.lower) + reverse * CHASE.reverseRise;
    if (k !== 1) {
      back *= k;
      // (the height scales from the aim's, so a close camera still looks over the car, not into it)
      up = CHASE.aim + tall + (up - CHASE.aim - tall) * k;
    }
    // (a taller vehicle's camera aims higher, at its own roof line rather than a car's)
    const upright = clamp((1 - finite(aspect, 1)) * 4, 0, 1) * CHASE.uprightDrop * (1 - reverse);
    const aimZ = CHASE.aim + tall * CHASE.aimRise - reverse * 0.7 - upright;
    const aimAhead = CHASE.ahead * (1 - 0.8 * reverse);
    const fx = Math.cos(this.heading),
      fy = Math.sin(this.heading);
    // (left of the car's own heading is positive, as the yaw rate is)
    const lx = -Math.sin(psi),
      ly = Math.cos(psi);
    const look = springs.look.value * (1 - reverse);
    return {
      position: [x - fx * back, y - fy * back, up],
      look: [x + Math.cos(psi) * aimAhead + lx * look, y + Math.sin(psi) * aimAhead + ly * look, aimZ],
      fov: CHASE.fov + Math.min(CHASE.maxWiden, speed * CHASE.widen),
    };
  }
}
