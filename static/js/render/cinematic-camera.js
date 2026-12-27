// An automatic director for the "cinematic" view. It cuts between a fixed sequence of shots, the way
// a car film would: a camera planted at the roadside as the car sweeps past, a low bumper chase, a
// slow helicopter orbit, a tracking shot from ahead, a wheel-height side profile, and a low hero shot
// from ahead and to one side that the car drives toward. Chase shots follow the direction of
// travel, so a reversing car is chased from its front, and the low shots keep their height to the
// vehicle's: a pickup's bumper camera sits higher than a coupe's. Given a way to ask what stands between
// two places (`sight`), it plants the roadside camera where it can see the car come and go, passes over
// a shot that would open on a wall or a trunk, and cuts away from one that has run into it. Pure geometry
// in sim coordinates (x east, y north, z up), so it never touches vehicle state and is unit-testable.

const SHOTS = [
  { name: "trackside", min: 3, max: 9 },
  { name: "bumper", min: 6, max: 6 },
  { name: "aerial", min: 8, max: 8 },
  { name: "trackside", min: 3, max: 9 },
  { name: "lead", min: 6, max: 6 },
  { name: "profile", min: 5, max: 5 },
  { name: "hero", min: 5, max: 5 },
];

export class CinematicCamera {
  constructor() {
    this.reset();
  }

  reset() {
    this.sequence ??= SHOTS;
    this.index = -1;
    this.elapsed = 0;
    this.anchor = null;
    this.trackDirection = null;
    this.side = 1;
    this.heroSide = -1; // (flipped at each hero cut: the first comes from the left, as before)
    this.orbitStart = 0;
    this.hidden = 0; // seconds the car has been out of sight
    this.boxedIn = false; // no place beside the road sees the car
  }

  get shot() {
    return this.sequence[Math.max(0, this.index)];
  }

  // Keep the director to some of its shots, by name and in the order given (a name may repeat):
  // `setShots(["aerial"])` holds the helicopter view, `setShots()` brings the whole sequence back.
  // Unknown names are left out; a list with no known name changes nothing. Returns the names in use.
  setShots(names = null) {
    if (names === null || names === undefined) this.sequence = SHOTS;
    else {
      const picked = [...names].map((name) => SHOTS.find((shot) => shot.name === name)).filter(Boolean);
      if (!picked.length) return this.sequence.map((shot) => shot.name);
      this.sequence = picked;
    }
    this.index = -1;
    this.elapsed = 0;
    return this.sequence.map((shot) => shot.name);
  }

  // Start the next shot. Each trackside shot alternates kerb sides so consecutive passes differ.
  // A car standing still never sweeps past a trackside camera: then that shot is passed over.
  cut(ego, sight = null) {
    const shots = this.sequence;
    this.index = (this.index + 1) % shots.length;
    const still = !(Math.abs(Number(ego.v)) >= STILL_MPS);
    // (a sequence of nothing but trackside shots keeps them, car moving or not)
    if (still && shots[this.index].name === "trackside" && shots.some((shot) => shot.name !== "trackside"))
      while (shots[this.index].name === "trackside") this.index = (this.index + 1) % shots.length;
    this.elapsed = 0;
    this.hidden = 0;
    const shot = shots[this.index];
    if (shot.name === "trackside") {
      this.side = -this.side;
      const fx = Math.cos(ego.psi),
        fy = Math.sin(ego.psi);
      const speed = Number.isFinite(ego.v) ? ego.v : 0;
      const lead = Math.min(45, 18 + Math.abs(speed) * 2.5) * (speed < 0 ? -1 : 1);
      this.trackDirection = speed < 0 ? [-fx, -fy] : [fx, fy];
      const plant = (lateral) => [ego.x + fx * lead - fy * lateral, ego.y + fy * lead + fx * lateral, 1.1];
      this.anchor = plant(5.5 * this.side);
      if (sight) {
        // (the nearest place to it, on either side, that sees the car now, half way and as it passes)
        const passing = [0, 0.5, 1].map((k) => [ego.x + fx * lead * k, ego.y + fy * lead * k]);
        const places = [5.5, -5.5, 4.2, -4.2].map((lateral) => plant(lateral * this.side));
        const clear = places.find((place) => passing.every((at) => sight(place, at)));
        this.boxedIn = !clear;
        if (clear) this.anchor = clear;
      }
    } else {
      this.anchor = null;
      this.boxedIn = false;
    }
    if (shot.name === "aerial") this.orbitStart = ego.psi + Math.PI * 0.75;
    // (each hero shot comes from the other side of the car to the last)
    if (shot.name === "hero") this.heroSide = -this.heroSide;
  }

  // A trackside shot ends once the car is well past the camera (or never arrives, if it has stopped).
  finished(ego) {
    const shot = this.shot,
      pace = this.pace ?? 1;
    if (this.elapsed >= shot.max * pace) return true;
    if (this.elapsed < shot.min * pace || shot.name !== "trackside") return false;
    const [fx, fy] = this.trackDirection;
    const ahead = (this.anchor[0] - ego.x) * fx + (this.anchor[1] - ego.y) * fy;
    return ahead < -22;
  }

  // How long the shots run, as a share of their usual lengths (0.25 to 4): 2 holds each shot twice as
  // long, 0.5 cuts twice as often. Anything that is not a number is 1. Returns the pace in use.
  setPace(pace = 1) {
    this.pace = Number.isFinite(pace) ? Math.max(0.25, Math.min(4, pace)) : 1;
    return this.pace;
  }

  // End the shot now: the next pose cuts to the following one.
  skip() {
    if (this.index >= 0) this.elapsed = Infinity;
  }

  // The shot on screen as plain data: its name, place in the sequence, seconds shown and the
  // seconds it has left at most. Null before the first pose.
  info() {
    if (this.index < 0) return null;
    const length = this.shot.max * (this.pace ?? 1);
    const elapsed = Number.isFinite(this.elapsed) ? this.elapsed : length;
    return {
      shot: this.shot.name,
      index: this.index,
      of: this.sequence.length,
      elapsed,
      remaining: Math.max(0, length - elapsed),
    };
  }

  // `motion` false (reduced motion): the shots still cut, but none of them moves on its own. The
  // helicopter holds its place instead of circling, the profile holds the middle of its dolly, and
  // the camera steps with the car instead of easing after it.
  // `sight(from, to)`: whether nothing solid stands between two places on the ground ([x, y]).
  pose(ego, dt = 0, height = 1.45, motion = true, sight = null) {
    if (this.index >= 0 && Number.isFinite(dt) && dt > 0) this.elapsed += dt;
    const cut = this.index < 0 || this.finished(ego) || this.hidden > HIDDEN_S;
    if (cut) this.cut(ego, sight);
    let pose = this.frame(ego, height, motion);
    if (!sight) return { ...pose, cut, shot: this.shot.name };
    const sees = () => this.shot.name === "aerial" || sight(pose.position, pose.look);
    for (let tries = this.sequence.length; cut && tries > 0 && (this.boxedIn || !sees()); tries--) {
      this.cut(ego, sight);
      pose = this.frame(ego, height, motion);
    }
    if (sees()) this.hidden = 0;
    else if (Number.isFinite(dt) && dt > 0) this.hidden += dt;
    return { ...pose, cut, shot: this.shot.name };
  }

  // Where the shot on screen has the camera now.
  frame(ego, height, motion) {
    const fx = Math.cos(ego.psi),
      fy = Math.sin(ego.psi);
    const rx = fy,
      ry = -fx; // the car's right-hand side
    const len = ego.spec?.length ?? 4.5;
    const axleToCenter = len / 2 - (ego.spec?.rearOverhang ?? 0.9);
    const center = [ego.x + fx * axleToCenter, ego.y + fy * axleToCenter, height * 0.5];
    const at = (forward, right, z) => [center[0] + fx * forward + rx * right, center[1] + fy * forward + ry * right, z];
    const name = this.shot.name;
    // (backing up, the chase shots swap ends: the camera follows the way the car is going)
    const dir = Number.isFinite(ego.v) && ego.v < -0.5 ? -1 : 1;
    const low = Number.isFinite(height) && height > 0 ? height / 1.45 : 1;
    let pose;
    // (the trackside camera zooms as the car nears and widens as it goes, keeping it a steady size)
    if (name === "trackside")
      pose = {
        position: this.anchor.slice(),
        look: center,
        fov: tracksideFov(Math.hypot(this.anchor[0] - center[0], this.anchor[1] - center[1]), len),
        lag: 1e-4,
      };
    // Low shots sit toward the centre line (the car's left): parked cars line the right kerb.
    else if (name === "bumper")
      pose = {
        position: at(dir * (-len / 2 - 4), -0.45, 0.75 * low),
        look: at(dir * 8, -0.1, 0.7 * low),
        fov: 50,
        lag: 2e-3,
      };
    else if (name === "aerial") {
      // (a vehicle longer than a van gets a wider, higher orbit)
      const angle = this.orbitStart + (motion ? this.elapsed * 0.14 : 0),
        reach = Math.max(1, len / 7) ** 0.7;
      pose = {
        position: [center[0] + Math.cos(angle) * 30 * reach, center[1] + Math.sin(angle) * 30 * reach, 29 * reach],
        look: center,
        fov: 42,
        lag: 0.05,
      };
    } else if (name === "lead")
      pose = { position: at(dir * (len / 2 + 6.5), -0.9, 1.25 * low), look: at(0, 0, 0.85 * low), fov: 40, lag: 2e-3 };
    else if (name === "hero")
      // low, ahead and to the left, on a long lens that compresses the car's approach
      pose = {
        position: at(dir * (len / 2 + 7), -2.6 * this.heroSide, 0.5 * low),
        look: at(dir * 0.3, 0, 0.75 * low),
        fov: 30,
        lag: 3e-3,
      };
    else {
      // the profile: a slow dolly from the front wheel back along the car over the shot
      const k = motion ? Math.min(1, this.elapsed / (this.shot.max * (this.pace ?? 1))) : 0.5,
        slide = (len / 2) * 0.45 * (1 - 2 * k);
      pose = { position: at(slide, -4.3, 0.5 * low), look: at(slide + 0.5, 0, 0.62 * low), fov: 50, lag: 2e-3 };
    }
    // (never under the road, whatever the vehicle's height)
    pose.position[2] = Math.max(MIN_Z, pose.position[2]);
    if (!motion) pose.lag = 0;
    return pose;
  }
}

export const CINEMATIC_SHOTS = Object.freeze(SHOTS.map((shot) => shot.name));
const STILL_MPS = 1;
const HIDDEN_S = 0.35; // how long a wall or a trunk may stand in a shot before it is cut
const MIN_Z = 0.3;

// The trackside lens for a car `distance` metres away: about 1.7 car lengths across the frame,
// between a 14 and a 50 degree view.
export function tracksideFov(distance, length = 4.5) {
  if (!(distance > 0)) return 38;
  const fov = (2 * Math.atan((Math.max(3, length) * 0.85) / distance) * 180) / Math.PI;
  return Math.max(14, Math.min(50, fov));
}
