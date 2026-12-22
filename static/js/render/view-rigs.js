// The driver's seat, hood, overhead and far camera rigs. Pure geometry in sim coordinates (x east, y north, z up), so
// they never touch the vehicle and are unit-testable; render/scene.js turns their poses into the camera.
//
// Driver: the driver's eye, which rides with the body on its springs. The head turns into a curve, leans
// a little with the car and keeps half of the body's roll and pitch out of the picture, as a neck does.
// Hood: at the base of the windshield, looking down the road over the hood, and a little way into
// the curve the car is driving. Overhead (north up): it rises as the car speeds up and leads it the
// way it is going, so more of the road ahead is in view. Far: high behind the car, along a heading
// that trails the car's own like the chase camera's, so turns swing the view round smoothly. With
// camera motion off (reduced motion) each holds its plain pose.

import { Eased } from "./chase-camera.js";

const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (dt, rate) => (dt > 0 ? 1 - Math.exp(-rate * dt) : 1);

export const DRIVER = Object.freeze({
  ahead: 30, // where the eyes rest down the road, metres
  drop: 2.1, // and how far below the eye that is
  maxLook: 3.4, // how far into a curve they move, metres
  lookRate: 2.5, // and how quickly, 1/s
  rate: 5, // 1/s: how quickly the head leans
  share: 0.5, // of the body's roll and pitch that the head takes on
  sway: 0.005, // metres the head leans out per m/s^2 of cornering, up to `maxSway`
  maxSway: 0.022,
  nod: 0.006, // and forward per m/s^2 of braking, up to `maxNod`
  maxNod: 0.03,
});
export const HOOD = Object.freeze({ ahead: 30, maxLook: 4, rate: 4 });
export const TOP = Object.freeze({ height: 130, rise: 1.6, maxRise: 45, lead: 2.2, maxLead: 40, rate: 1.5, clear: 25 });
export const FAR = Object.freeze({ back: 28, up: 17, ahead: 12, headingRate: 2.5, perMetre: 1.5, maxExtra: 30 });
// Rear: at the back window, looking back down the road the car came along (the view for backing up).
// Wheel: low beside the front wheel on the driver's side, looking ahead along the car's flank.
export const REAR = Object.freeze({ behind: 30, drop: 0.5, inset: 0.35 });
export const WHEEL = Object.freeze({ out: 0.55, z: 0.5, ahead: 22, toward: 0.4, minZ: 0.3 });

export class ViewRigs {
  constructor() {
    this.head = { look: new Eased(), sway: new Eased(), nod: new Eased() };
    this.reset();
  }

  reset() {
    this.headPlaced = false;
    this.hoodLook = 0;
    this.topLead = null;
    this.topRise = 0;
    this.topClimb = null;
    this.farHeading = null;
    this.topHeading = null;
    this.last = null;
  }

  // Which way is up on screen in the overhead view, as a unit [x, y] in sim coordinates: north, or
  // with `headingUp` the way the car is going, turning after it over a moment as the far camera does
  // (at once with camera motion off).
  topUp(ego, dt, headingUp = false, motion = true) {
    if (!headingUp) {
      this.topHeading = null;
      return [0, 1];
    }
    const psi = finite(ego.psi);
    if (this.topHeading === null || !motion) this.topHeading = psi;
    else this.topHeading = wrap(this.topHeading + wrap(psi - this.topHeading) * ease(dt, FAR.headingRate));
    return [Math.cos(this.topHeading), Math.sin(this.topHeading)];
  }

  // A seek or teleport (the car moved further than a car drives in a frame): start from rest.
  jumped(ego) {
    const x = finite(ego.x),
      y = finite(ego.y);
    const far = this.last && Math.hypot(x - this.last[0], y - this.last[1]) > 15;
    this.last = [x, y];
    if (far) this.reset();
    this.last = [x, y];
    return far;
  }

  // `seat`: the driver's eye in the car's frame ({ x, y, z }: forward, up, right), the point the body
  // turns about (`pivot`: [x, y]) and its pitch and roll now (driver-seat.js seatOf). `up` is the way up
  // in the same axes as a pose's position.
  driver(ego, dt, seat, motion = true) {
    const { look, sway, nod } = this.head;
    const v = Math.max(3, Math.abs(finite(ego.v)));
    const drift = ((DRIVER.ahead * DRIVER.ahead) / 2) * (finite(ego.r) / v);
    const clamp = (value, most) => Math.max(-most, Math.min(most, value));
    const want = [
      [look, clamp(drift, DRIVER.maxLook), DRIVER.lookRate],
      [sway, clamp(finite(ego.latAccel) * DRIVER.sway, DRIVER.maxSway), DRIVER.rate],
      [nod, clamp(-finite(ego.ax) * DRIVER.nod, DRIVER.maxNod), DRIVER.rate],
    ];
    for (const [spring, target, rate] of want) {
      if (!motion) spring.set(0);
      else if (!this.headPlaced || !(dt > 0)) spring.set(this.headPlaced ? spring.value : target);
      else spring.step(target, rate, dt);
    }
    this.headPlaced = motion;
    // (with camera motion off the cabin is held level round the eye: driver-seat.js)
    const pitch = motion ? finite(seat.pitch) : 0,
      roll = motion ? finite(seat.roll) : 0;
    const [px, py] = seat.pivot;
    const x0 = seat.eye.x + nod.value - px,
      y0 = seat.eye.y - py,
      z0 = seat.eye.z + sway.value;
    // (the body pitches about its cross axis first, then rolls: cars.js syncCar)
    const x1 = x0 * Math.cos(pitch) - y0 * Math.sin(pitch),
      y1 = x0 * Math.sin(pitch) + y0 * Math.cos(pitch);
    const y2 = y1 * Math.cos(roll) - z0 * Math.sin(roll),
      z2 = y1 * Math.sin(roll) + z0 * Math.cos(roll);
    const psi = finite(ego.psi),
      c = Math.cos(psi),
      s = Math.sin(psi);
    // (a car's right is negative sim-left: forward f and right r lie at [f c + r s, f s - r c])
    const at = (f, r, up) => [finite(ego.x) + f * c + r * s, finite(ego.y) + f * s - r * c, up];
    const eye = at(px + x1, z2, py + y2);
    const lean = roll * DRIVER.share;
    return {
      position: eye,
      look: at(px + x1 + DRIVER.ahead, z2 - look.value, py + y2 - DRIVER.drop + pitch * DRIVER.share * DRIVER.ahead),
      up: [Math.sin(lean) * s, -Math.sin(lean) * c, Math.cos(lean)],
    };
  }

  // `camera`: { x, y } along the car's axis (forward) and height, the vehicle's hood camera.
  hood(ego, dt, camera = { x: 2.05, y: 1.32 }, motion = true) {
    const psi = finite(ego.psi),
      fx = Math.cos(psi),
      fy = Math.sin(psi);
    const v = Math.max(3, Math.abs(finite(ego.v)));
    const drift = ((HOOD.ahead * HOOD.ahead) / 2) * (finite(ego.r) / v);
    const aim = motion ? Math.max(-HOOD.maxLook, Math.min(HOOD.maxLook, drift)) : 0;
    this.hoodLook = motion ? this.hoodLook + (aim - this.hoodLook) * ease(dt, HOOD.rate) : 0;
    const lx = -fy,
      ly = fx; // (left of the heading, the way a positive yaw rate turns)
    const x = finite(ego.x),
      y = finite(ego.y);
    return {
      position: [x + fx * camera.x, y + fy * camera.x, camera.y],
      look: [x + fx * HOOD.ahead + lx * this.hoodLook, y + fy * HOOD.ahead + ly * this.hoodLook, camera.y - 0.42],
    };
  }

  // `roofAt(x, y)`: the tallest tower by a place (camera-lens.js tallRoofs). The camera keeps TOP.clear
  // metres above it, so the street beside a tower is in view and not the inside of the tower.
  top(ego, dt, motion = true, roofAt = null) {
    const x = finite(ego.x),
      y = finite(ego.y),
      v = finite(ego.v);
    const psi = finite(ego.psi);
    const lead = motion ? Math.max(-TOP.maxLead, Math.min(TOP.maxLead, v * TOP.lead)) : 0;
    const want = [Math.cos(psi) * lead, Math.sin(psi) * lead];
    const k = ease(dt, TOP.rate);
    if (!this.topLead || !motion) this.topLead = want;
    else
      this.topLead = [
        this.topLead[0] + (want[0] - this.topLead[0]) * k,
        this.topLead[1] + (want[1] - this.topLead[1]) * k,
      ];
    const rise = motion ? Math.min(TOP.maxRise, Math.abs(v) * TOP.rise) : 0;
    this.topRise = motion ? this.topRise + (rise - this.topRise) * k : 0;
    const cx = x + this.topLead[0],
      cy = y + this.topLead[1];
    const roof = roofAt?.(cx, cy) ?? 0;
    const climb = Math.max(TOP.height, roof > 0 ? roof + TOP.clear : 0);
    this.topClimb = this.topClimb === null || !motion ? climb : this.topClimb + (climb - this.topClimb) * k;
    return { position: [cx, cy, Math.max(TOP.height + this.topRise, this.topClimb)], look: [cx, cy, 0], roof };
  }

  // The rear-window view. `height`: the vehicle's height.
  rear(ego, height = 1.45) {
    const psi = finite(ego.psi),
      fx = Math.cos(psi),
      fy = Math.sin(psi);
    const x = finite(ego.x),
      y = finite(ego.y);
    const overhang = finite(ego.spec?.rearOverhang, 0.9),
      z = Math.max(0.9, finite(height, 1.45) * 0.86);
    // just inside the rear bumper, at the top of the back window
    const back = Math.max(0, overhang - REAR.inset);
    return {
      position: [x - fx * back, y - fy * back, z],
      look: [x - fx * (back + REAR.behind), y - fy * (back + REAR.behind), z - REAR.drop],
    };
  }

  // The front-wheel view, on the left (the driver's side).
  wheel(ego) {
    const psi = finite(ego.psi),
      fx = Math.cos(psi),
      fy = Math.sin(psi),
      lx = -fy,
      ly = fx;
    const x = finite(ego.x),
      y = finite(ego.y);
    const wheelbase = finite(ego.spec?.wheelbase, 2.7),
      side = finite(ego.spec?.width, 1.9) / 2 + WHEEL.out;
    // a little behind the front axle, so the wheel and the road ahead of it are both in the frame
    const along = wheelbase - 1.6;
    return {
      position: [x + fx * along + lx * side, y + fy * along + ly * side, Math.max(WHEEL.minZ, WHEEL.z)],
      look: [
        x + fx * (wheelbase + WHEEL.ahead) + lx * (side - WHEEL.toward),
        y + fy * (wheelbase + WHEEL.ahead) + ly * (side - WHEEL.toward),
        WHEEL.z,
      ],
    };
  }

  far(ego, dt, motion = true) {
    const psi = finite(ego.psi);
    // a vehicle longer than a car is watched from further back and higher, so all of it is in view
    const extra = Math.min(FAR.maxExtra, Math.max(0, finite(ego.spec?.length, 4.5) - 4.5) * FAR.perMetre);
    if (this.farHeading === null || !motion) this.farHeading = psi;
    else this.farHeading = wrap(this.farHeading + wrap(psi - this.farHeading) * ease(dt, FAR.headingRate));
    const hx = Math.cos(this.farHeading),
      hy = Math.sin(this.farHeading);
    const x = finite(ego.x),
      y = finite(ego.y);
    return {
      position: [x - hx * (FAR.back + extra), y - hy * (FAR.back + extra), FAR.up + extra * 0.6],
      look: [x + Math.cos(psi) * FAR.ahead, y + Math.sin(psi) * FAR.ahead, 0.5],
    };
  }
}
