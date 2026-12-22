// The street as the title screen shows it: the car from behind and to one side, low, through a longer lens,
// with the road running away past the words, and a slow drift from side to side. It borrows the 360° camera
// and gives everything back when the menu closes. Only the camera moves: the drive stays paused.
const FRAME_MS = 32; // about thirty pictures a second is plenty for a drift this slow
const SLOW_MS = 70, // a device that cannot keep up holds still instead
  SLOW_FRAMES = 6;
const REST_MS = 90_000; // and so does one left alone
const GLIDE_MS = 550; // back to the driving view
const PERIOD_S = 46,
  SWAY = 0.085; // rad either side

// Where the camera looks from, for a window's shape: the car sits clear of the words, right of them on a
// wide screen and above them on a tall one, where `clear` is the share of the window above the words.
// `shift` moves the picture, in shares of the window.
export function titleFraming(aspect, clear = 0.4) {
  return aspect > 1
    ? { azimuth: Math.PI - 0.2, elevation: 0.17, distance: 7.6, fov: 38, shift: [-0.19, -0.05] }
    : {
        azimuth: Math.PI - 0.2,
        elevation: 0.13,
        distance: 10,
        fov: 50,
        shift: [0, 0.5 - Math.min(0.36, Math.max(0.16, clear * 0.62))],
      };
}

const ease = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

export class TitleView {
  // `hide(true)` takes the route, paths and sensing boxes off the street, `hide(false)` puts them back;
  // `clear()` is the share of the window above the words.
  constructor(view, { hide = () => {}, clear = () => 0.4, now = () => performance.now() } = {}) {
    Object.assign(this, { view, hide, clear, now });
    this.active = false; // the camera is borrowed
    this.showing = false; // and the title is what is on screen
    this.saved = null;
    this.leaving = -Infinity;
  }
  // `name` is the menu's screen, or null on the street (ui/lab.js onView).
  set(name) {
    if (name === null) this.leave();
    else if (name === "title") this.enter();
    this.showing = name === "title" && this.active;
    this.since = this.drawn = this.now();
    this.slow = 0;
    this.aspect = null; // (measured again, with what is on screen now)
  }
  enter() {
    if (this.active) return;
    const { view } = this;
    this.active = true;
    this.saved = { mode: view.mode, fov: view.photoFov, orbit: view.orbit.state(), turntable: view.orbit.turntable };
    this.start = this.now();
    view.setCamera("orbit");
    view.snapCamera = true; // (the menu opens on it: a cut)
    view.orbit.setTurntable(false);
    this.hide(true);
  }
  leave() {
    if (!this.active) return;
    const { view, saved } = this;
    this.active = this.showing = false;
    view.photoFov = saved.fov;
    view.orbit.restore(saved.orbit);
    view.orbit.setTurntable(saved.turntable);
    // With camera motion on, the driving view is flown to rather than cut to (render/view-blend.js).
    view.setCamera(saved.mode, { seconds: GLIDE_MS / 1000 });
    this.hide(false);
    if (view.cameraMotion !== false && saved.mode !== "cinematic") {
      this.leaving = this.now();
      this.from = this.shift ?? [0, 0];
    } else this.shiftBy([0, 0]);
  }
  get moving() {
    return (
      this.showing && this.view.cameraMotion !== false && this.slow < SLOW_FRAMES && this.now() - this.since < REST_MS
    );
  }
  // Behind the menu: true when the drift wants another picture, false between two, null when it is still.
  due() {
    if (!this.moving) return null;
    const gap = this.now() - this.drawn;
    if (gap < FRAME_MS) return false;
    this.slow = gap > SLOW_MS ? this.slow + 1 : 0;
    this.drawn = this.now();
    return true;
  }
  // Before each picture's camera is placed (main.js frame).
  update(spec) {
    if (this.active) {
      const { aspect } = this.view.camera;
      if (aspect !== this.aspect) {
        this.framing = titleFraming(aspect, this.clear());
        this.aspect = aspect;
      }
      const { azimuth, elevation, distance, fov, shift } = this.framing;
      // (reduced motion holds the middle of the drift)
      const t = this.view.cameraMotion === false ? 0 : (this.now() - this.start) / 1000;
      const sway = Math.sin((2 * Math.PI * t) / PERIOD_S);
      this.view.photoFov = fov;
      this.view.orbit.restore({ azimuth: azimuth + SWAY * sway, elevation: elevation + 0.012 * sway, distance }, spec);
      this.shiftBy(shift);
    } else if (this.from) {
      const left = 1 - ease((this.now() - this.leaving) / GLIDE_MS);
      this.shiftBy(this.from.map((v) => v * left));
      if (left <= 0) this.from = null;
    }
  }
  // Slides the picture without turning the camera, so upright things stay upright.
  shiftBy([x, y]) {
    const { camera } = this.view;
    if (this.shift?.[0] === x && this.shift?.[1] === y) return;
    this.shift = [x, y];
    camera.view =
      x || y ? { enabled: true, fullWidth: 1, fullHeight: 1, offsetX: x, offsetY: y, width: 1, height: 1 } : null;
    camera.updateProjectionMatrix();
  }
}
