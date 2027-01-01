// Lens and clip-plane rules the cameras share, and plain-data views of a camera for tools. Pure
// functions of numbers (and of a camera's own fields), so they are unit-testable without a renderer.
//
// A portrait window (a phone held upright) keeps the vertical field of view and so shows a narrow
// slice of the road: at 390x844 the chase lens covers under 29 degrees across. `fovForAspect` widens
// the vertical lens there so the road still fits. The hood and the driver's seat are much closer to
// the crossing and need more room to keep both kerbs between the windshield pillars.
// The cabin display needs the full width even in a square crop.
//
// The overhead camera sits more than a hundred metres up, where a 0.3 m near plane spends almost
// all of the depth buffer on empty air. `clipPlanes` moves the near plane out for the high cameras,
// and `tallRoofs` says how high the towers under the overhead one are.

// Portrait chase favours a 50° opening across the street. At very narrow
// aspect ratios the 85° vertical cap limits distortion.
export const MIN_HFOV = 50;
export const MAX_VFOV = 85;
export const HOOD_FOV = 64;
export const DRIVER_FOV = 60;
const HOOD_ACROSS = 70;
const HOOD_MAX_VFOV = 115;

const rad = (deg) => (deg * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// Degrees across for a vertical lens of `fov` degrees in a window of `aspect` (width over height).
export function horizontalFov(fov, aspect) {
  if (!(fov > 0 && fov < 180) || !(aspect > 0)) return 0;
  return deg(2 * Math.atan(Math.tan(rad(fov) / 2) * aspect));
}

// Keep the requested vertical angle where it already fits. On narrow screens
// open it just far enough to reach the horizontal target for the current rig.
export function fovForAspect(fov, aspect, mode) {
  if (!(fov > 0 && fov < 180) || !(aspect > 0) || (aspect >= 1 && mode !== "driver")) return fov;
  const hood = mode === "hood" || mode === "driver";
  // Ease into the wider view between square and 3:4. Only the lens changes,
  // leaving the driver's position and real obstructions in place.
  const across =
    mode === "driver" ? HOOD_ACROSS : hood ? fov + (HOOD_ACROSS - fov) * Math.min(1, (1 - aspect) * 4) : MIN_HFOV;
  if (horizontalFov(fov, aspect) >= across) return fov;
  const wanted = deg(2 * Math.atan(Math.tan(rad(across) / 2) / aspect));
  return Math.max(fov, Math.min(hood ? HOOD_MAX_VFOV : MAX_VFOV, wanted));
}

export const CLIP = Object.freeze({
  near: 0.3,
  far: 6000,
  driver: Object.freeze({ near: 0.2, far: 6000 }),
  // A tall window sees the underside of the roof less than 15 cm from the eye.
  driverTall: Object.freeze({ near: 0.07, far: 6000 }),
  // the overhead camera looks straight down from TOP.height (130 m) or more, and above any tower
  top: Object.freeze({ near: 20, far: 6000 }),
  // the far camera is 17 m up and 28 m back
  far_view: Object.freeze({ near: 1, far: 6000 }),
});

// The near and far planes for a camera mode. In the overhead view `room` is how far the camera is
// above the tallest roof under it: while it is still climbing over a tower (view-rigs.js top) the near
// plane moves in, so the tower is not cut open.
export function clipPlanes(mode, room = Infinity, fov = DRIVER_FOV, zoom = 1) {
  if (mode === "far") return CLIP.far_view;
  // The studio can also widen the lens by zooming out for a portrait crop.
  if (mode === "driver") return fov > DRIVER_FOV || zoom < 1 ? CLIP.driverTall : CLIP.driver;
  if (mode !== "top") return CLIP;
  if (room >= CLIP.top.near) return CLIP.top;
  return { near: Math.max(CLIP.near, room), far: CLIP.top.far };
}

// The roofs the overhead camera has to clear: a function giving the height of the tallest building
// of at least `min` metres within `reach` metres of a place (0 for none).
export function tallRoofs(buildings, { min = 100, reach = 35 } = {}) {
  const towers = [];
  for (const b of buildings ?? []) {
    if (!(b?.h >= min) || !Array.isArray(b.pts) || !b.pts.length) continue;
    const xs = b.pts.map((p) => p[0]),
      ys = b.pts.map((p) => p[1]);
    towers.push({
      h: b.h,
      x0: Math.min(...xs) - reach,
      x1: Math.max(...xs) + reach,
      y0: Math.min(...ys) - reach,
      y1: Math.max(...ys) + reach,
    });
  }
  return (x, y) => {
    let top = 0;
    for (const t of towers) if (t.h > top && x >= t.x0 && x <= t.x1 && y >= t.y0 && y <= t.y1) top = t.h;
    return top;
  };
}

// How finely a depth buffer of `bits` tells two surfaces apart at `distance` metres, in metres.
export function depthResolution(distance, near = CLIP.near, far = CLIP.far, bits = 24) {
  if (!(distance > 0) || !(near > 0) || !(far > near)) return Infinity;
  return (distance * distance * (far - near)) / (near * far * 2 ** bits);
}

// A pose every rig can place a camera from: a finite position and heading.
export function finitePose(ego) {
  return !!ego && Number.isFinite(ego.x) && Number.isFinite(ego.y) && Number.isFinite(ego.psi);
}

const round = (v, digits = 3) => (Number.isFinite(v) ? Number(v.toFixed(digits)) : null);

// A camera as plain data in sim coordinates (x east, y north, z up): where it is, where it looks,
// its heading (radians counter-clockwise from east) and pitch (negative looking down), and its lens.
export function describeCamera(camera, { mode = null, look = null } = {}) {
  const p = camera.position;
  const position = [round(p.x), round(-p.z), round(p.y)];
  const e = camera.matrixWorld?.elements;
  // the camera looks down its own -z axis: the third column of its world matrix, negated
  let heading = null,
    pitch = null;
  if (e) {
    const dx = -e[8],
      dy = -e[9],
      dz = -e[10];
    const flat = Math.hypot(dx, dz);
    heading = flat > 1e-9 ? round(Math.atan2(-dz, dx), 4) : null;
    pitch = round(Math.atan2(dy, flat), 4);
  }
  return {
    mode,
    position,
    look: look ? [round(look.x), round(-look.z), round(look.y)] : null,
    heading,
    pitch,
    fov: round(camera.fov, 2),
    horizontal_fov: round(horizontalFov(camera.fov, camera.aspect), 2),
    aspect: round(camera.aspect, 4),
    near: camera.near,
    far: camera.far,
  };
}
