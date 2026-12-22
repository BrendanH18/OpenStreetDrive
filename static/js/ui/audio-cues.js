// The arithmetic behind the drive's sounds (ui/drive-audio.js), kept pure so it can be checked
// without a Web Audio device: the road's surface, wind, tyre squeal, the Doppler shift, the parking
// sensor's beep rate and the gap it measures, and stereo placement of the indicator. The engine's is
// in ui/audio-engine.js. Display only: nothing here writes simulation state.

// The road by weather: rain and fog wet it (tyres hiss and throw spray), snow swallows their roar and
// crunches under them.
const SURFACES = Object.freeze({
  dry: Object.freeze({ wet: 0, muffle: 1, crunch: 0 }),
  rain: Object.freeze({ wet: 1, muffle: 1, crunch: 0 }),
  fog: Object.freeze({ wet: 0.3, muffle: 1, crunch: 0 }),
  snow: Object.freeze({ wet: 0, muffle: 0.55, crunch: 1 }),
});
export const surfaceMix = (weather) => (Object.hasOwn(SURFACES, weather) ? SURFACES[weather] : SURFACES.dry);

// Wind noise: silent below 36 km/h, then rising faster than the speed.
export function windGain(speed) {
  const v = Number.isFinite(speed) ? Math.abs(speed) : 0;
  if (v <= 10) return 0;
  return Math.min(0.09, ((v - 10) / 20) ** 1.6 * 0.09);
}

// Tyre squeal from how much grip the car uses: the vehicle model's `slipping` (0 to 1, beyond the
// tyres' limit), or a hard lateral or braking acceleration on its own.
export function tyreSqueal(ego) {
  const slip = Number.isFinite(ego?.slipping) ? Math.max(0, ego.slipping) : 0;
  const lateral = Number.isFinite(ego?.latAccel) ? Math.abs(ego.latAccel) : 0;
  const braking = Number.isFinite(ego?.ax) && Number.isFinite(ego?.v) && Math.abs(ego.v) > 2 ? Math.max(0, -ego.ax) : 0;
  const fromSlip = Math.max(0, slip - 0.1) * 0.25;
  const fromForces = Math.max(0, lateral - 4) * 0.02 + Math.max(0, braking - 7) * 0.03;
  return Math.min(0.16, Math.max(fromSlip, fromForces));
}

// The pitch ratio for a source whose distance changes at `rate` m/s (positive: moving away), with
// sound at 343 m/s, kept within a musical third either way.
export const SPEED_OF_SOUND = 343;
export function dopplerRatio(rate) {
  if (!Number.isFinite(rate)) return 1;
  return Math.max(0.84, Math.min(1.19, SPEED_OF_SOUND / (SPEED_OF_SOUND + rate)));
}

// Tracks a sound source's distance over sim time and smooths its rate of change, for the Doppler
// shift and for captions that say whether it is approaching.
export class RangeRate {
  constructor(smoothing = 0.5) {
    this.smoothing = smoothing;
    this.reset();
  }
  reset() {
    this.distance = null;
    this.t = null;
    this.rate = 0;
  }
  // The smoothed rate after a sample at sim time `t` (seconds); a gap of over 2 s starts afresh.
  update(distance, t) {
    if (!Number.isFinite(distance) || !Number.isFinite(t)) {
      this.reset();
      return 0;
    }
    if (this.distance != null && t === this.t) return this.rate; // (the same moment: paused)
    if (this.distance != null && t > this.t && t - this.t < 2) {
      const raw = (distance - this.distance) / (t - this.t);
      this.rate += (raw - this.rate) * this.smoothing;
    } else this.rate = 0;
    this.distance = distance;
    this.t = t;
    return this.rate;
  }
  // "approaching", "leaving" or "" (holding its distance) at the last sample.
  trend(threshold = 1) {
    if (this.rate < -threshold) return "approaching";
    if (this.rate > threshold) return "leaving";
    return "";
  }
}

// The parking sensor: no beeps beyond 1.8 m, a continuous tone within 0.4 m and in between a beep
// every 0.1 to 0.6 s, faster as the gap closes. Returns null (silent), 0 (continuous) or seconds.
export const SENSOR_RANGE_M = 1.8;
export const SENSOR_CONTINUOUS_M = 0.4;
export function parkingInterval(gap) {
  if (!Number.isFinite(gap) || gap > SENSOR_RANGE_M) return null;
  if (gap <= SENSOR_CONTINUOUS_M) return 0;
  const u = (gap - SENSOR_CONTINUOUS_M) / (SENSOR_RANGE_M - SENSOR_CONTINUOUS_M);
  return 0.1 + 0.5 * u;
}

const headingOf = (o) => [o?.psi, o?.h, o?.heading].find(Number.isFinite) ?? 0;

// Points on an obstacle's outline: a vehicle's body box from its rear-axle reference, or the point
// itself for a person or a small object.
function outline(o) {
  const spec = o?.spec;
  if (!spec || !Number.isFinite(spec.length) || !Number.isFinite(spec.width)) return [[o.x, o.y]];
  const psi = headingOf(o),
    c = Math.cos(psi),
    s = Math.sin(psi);
  const back = -(Number.isFinite(spec.rearOverhang) ? spec.rearOverhang : spec.length * 0.2);
  const front = back + spec.length,
    half = spec.width / 2;
  const points = [];
  for (const along of [back, (back + front) / 2, front])
    for (const across of [-half, 0, half]) points.push([o.x + c * along - s * across, o.y + s * along + c * across]);
  return points;
}

// The gap (m) from the car's rear bumper to the nearest obstacle behind it, within its width and a
// little either side, or null when nothing is within the sensor's range. Read only.
export function rearGap(ego, obstacles, range = SENSOR_RANGE_M + 0.5) {
  if (!ego || !Number.isFinite(ego.x) || !Number.isFinite(ego.y)) return null;
  const spec = ego.spec || {};
  const psi = Number.isFinite(ego.psi) ? ego.psi : 0,
    c = Math.cos(psi),
    s = Math.sin(psi);
  const overhang = Number.isFinite(spec.rearOverhang) ? spec.rearOverhang : 0.9;
  const half = (Number.isFinite(spec.width) ? spec.width : 1.9) / 2 + 0.3;
  let best = null;
  for (const o of obstacles || []) {
    if (!o || o === ego || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
    for (const [x, y] of outline(o)) {
      const dx = x - ego.x,
        dy = y - ego.y;
      const along = dx * c + dy * s + overhang,
        across = -dx * s + dy * c;
      if (along >= 0 || -along > range || Math.abs(across) > half) continue;
      if (best == null || -along < best) best = -along;
    }
  }
  return best;
}

// Where in the stereo field an indicator ticks: its own side.
export const indicatorPan = (side) => (side === "left" ? -0.6 : side === "right" ? 0.6 : 0);
