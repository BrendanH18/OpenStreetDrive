// The chase camera. It trails the car along a heading that follows the car's own with a little lag,
// so a turn swings the view round behind the car instead of dragging it sideways; it pulls back,
// rises and widens a touch with speed; and it looks a little way into the curve the car is driving.
// Braking, it closes in a little on the car, and lags back accelerating; backing up, it rises and
// looks down past the car at the road behind. With camera motion off (reduced motion) it keeps a
// fixed distance, height and lens, and looks straight ahead (backing up, it moves up at once). Pure geometry in sim coordinates (x east, y north, z up); it never touches the car.

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);

export const CHASE = Object.freeze({
  back: 8, // metres behind the rear axle, for a 4.5 m car
  up: 3.1, // camera height for a 1.45 m tall car
  ahead: 8, // where it looks, ahead of the rear axle
  fov: 58,
  headingRate: 4.5, // 1/s: how quickly the trailing heading catches the car's
  speedRate: 2, // 1/s: how quickly speed changes reach the camera
  pullBack: 0.07, // extra metres back per m/s, up to `maxPullBack`
  maxPullBack: 1.8,
  rise: 0.015, // extra metres up per m/s, up to `maxRise`
  maxRise: 0.4,
  widen: 0.22, // extra degrees of view per m/s, up to `maxWiden`
  maxWiden: 6,
  maxLook: 2.4, // how far into a curve the aim may move, metres
  jumpM: 15, // a car that moved further than this between frames was placed, not driven
  surge: 0.075, // metres the camera closes in per m/s^2 of braking (falls back accelerating)
  maxSurge: 0.6,
  surgeRate: 3, // 1/s
  reverseRise: 1.3, // backing up, the camera rises this much and closes in by `reverseIn`,
  reverseIn: 1.6, //   looking down past the car at the road it is backing into
  reverseRate: 2.5, // 1/s
  returnRate: 3.6, // 1/s, ease back after passing a foreground obstruction
  aimRise: 0.6, // the aim rises by this share of the vehicle's height over a car's
  minScale: 0.6, // the closest and furthest the camera may be asked to sit, as a share of its
  maxScale: 1.8, //   usual distance and height (chaseScale)
});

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

// The path's sideways drift 8 m ahead for this yaw rate (curvature r / v).
function curveAim(ego) {
  const drift = ((CHASE.ahead * CHASE.ahead) / 2) * (finite(ego.r) / Math.max(3, Math.abs(finite(ego.v))));
  return Math.max(-CHASE.maxLook, Math.min(CHASE.maxLook, drift));
}

function cameraSurge(ego) {
  return Math.max(-CHASE.maxSurge, Math.min(CHASE.maxSurge, -finite(ego.ax) * CHASE.surge));
}

export class ChaseCamera {
  constructor() {
    this.reset();
  }

  reset() {
    this.heading = null;
    this.speed = 0;
    this.look = 0;
    this.surge = 0;
    this.reverse = 0;
    this.last = null;
    this.extension = 1;
    this.canopyDrop = 0;
  }

  // A deliberate replay cut starts with the restored car's speed and lens.
  // A single frame step at cruise must not zoom back to the parked position.
  seek(ego) {
    this.reset();
    this.heading = finite(ego.psi);
    this.speed = Math.abs(finite(ego.v));
    this.reverse = finite(ego.v) < -0.5 ? 1 : 0;
    this.look = curveAim(ego);
    this.surge = cameraSurge(ego);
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
  // back and how high the camera sits, as a share of its usual place (1 leaves every number as it was).
  pose(ego, dt = 0, height = 1.45, motion = true, scale = 1) {
    const psi = finite(ego.psi);
    const x = finite(ego.x),
      y = finite(ego.y);
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    // A restart or a teleport puts the camera straight behind the car again, at its
    // resting distance and lens, from which it eases out to the car's speed.
    const jumped = this.last && Math.hypot(x - this.last[0], y - this.last[1]) > CHASE.jumpM;
    if (this.heading === null || jumped || !motion) {
      this.extension = 1;
      this.canopyDrop = 0;
      this.heading = psi;
      this.speed = 0;
      this.look = 0;
      this.surge = 0;
      this.reverse = finite(ego.v) < -0.5 ? 1 : 0;
    } else {
      this.heading = wrap(this.heading + wrap(psi - this.heading) * (1 - Math.exp(-CHASE.headingRate * dt)));
      this.speed += (Math.abs(finite(ego.v)) - this.speed) * (1 - Math.exp(-CHASE.speedRate * dt));
      this.look += (curveAim(ego) - this.look) * (1 - Math.exp(-CHASE.speedRate * dt));
      // braking, the camera's own inertia carries it a little toward the car; accelerating, it lags
      this.surge += (cameraSurge(ego) - this.surge) * (1 - Math.exp(-CHASE.surgeRate * dt));
      // backing up (faster than a crawl), it rises and looks down past the car
      const reversing = finite(ego.v) < -0.5 ? 1 : 0;
      this.reverse += (reversing - this.reverse) * (1 - Math.exp(-CHASE.reverseRate * dt));
    }
    this.last = [x, y];
    const length = finite(ego.spec?.length, 4.5),
      tall = Math.max(0, finite(height, 1.45) - 1.45);
    const speed = motion ? this.speed : 0;
    const surge = motion ? this.surge : 0,
      reverse = this.reverse;
    const k = chaseScale(scale);
    let back =
      CHASE.back +
      Math.max(0, length - 4.5) +
      Math.min(CHASE.maxPullBack, speed * CHASE.pullBack) -
      surge -
      reverse * CHASE.reverseIn;
    let up = CHASE.up + tall + Math.min(CHASE.maxRise, speed * CHASE.rise) + reverse * CHASE.reverseRise;
    if (k !== 1) {
      back *= k;
      // (the height scales from the aim's, so a close camera still looks over the car, not into it)
      up = 1.1 + tall + (up - 1.1 - tall) * k;
    }
    // (a taller vehicle's camera aims higher, at its own roof line rather than a car's)
    const aimZ = 1.1 + tall * CHASE.aimRise - reverse * 0.6;
    const aimAhead = CHASE.ahead * (1 - 0.75 * reverse);
    const fx = Math.cos(this.heading),
      fy = Math.sin(this.heading);
    // (left of the car's own heading is positive, as the yaw rate is)
    const lx = -Math.sin(psi),
      ly = Math.cos(psi);
    const look = motion ? this.look : 0;
    return {
      position: [x - fx * back, y - fy * back, up],
      look: [x + Math.cos(psi) * aimAhead + lx * look, y + Math.sin(psi) * aimAhead + ly * look, aimZ],
      fov: CHASE.fov + Math.min(CHASE.maxWiden, speed * CHASE.widen),
    };
  }
}
