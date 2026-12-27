"""Record the playable Kitsilano references from chase and hood cameras at matching sim times.

Use the local server and Playwright Chromium. For example, --drive crossing --weather rain
--at 9.5 --at 10.5 --clip 7 12 --out shots produces overlay pairs, synchronized
JPEG sequences in shots/crossing-rain-frames and a JSON trace.
Each camera runs its own drive. The simulation, actors and active camera keep
updating during the lead-in. Full rendering is the default. Use --quick
for drafts where small pixel differences in the lead-in are acceptable.
"""

import argparse
import json
import math
from pathlib import Path
from urllib.parse import urlencode

from browser_driving_view import MANUAL_FRAMES
from render_profile import TIMEOUT_MS, hide_multi_draw, parse_size

FPS = 12  # five actual 60 Hz physics ticks per frame
CAMERAS = ("chase", "hood")

START = """camera => {
  const app = window.__jev;
  if (app.world.t !== 0 || app.view.setCamera(camera) !== camera) throw Error('Unexpected initial view');
  // A fresh drive shows just the route. Capture the complete alternatives
  // in the decision stills, as in replay, without changing saved settings.
  app.overlays.showCandidates = true;
  app.overlays.setVisible(false);
  return app.view.qualityReport().multi_draw;
}"""

# A small margin keeps five physics ticks per presentation frame even after
# rounding the timestamp. Give shadows a full four-frame cycle before reading
# pixels. No camera resets, actor placement or timeline scrubbing.
FRAME = """([frame, continuous, crossing]) => {
  const app = window.__jev, {view, world, egoMesh} = app;
  const draw = view.render;
  const step = () => app.advance(1 / 12, 11.99999);
  app.overlays.setVisible(false);
  let at = Math.round(world.t * 12);
  if (!continuous && frame - at > 4) {
    view.render = (dt, photo) => {
      view.prepareFrame(dt, photo);
      view.shadowFrame++;
    };
    try {
      while (at < frame - 4) { step(); at++; }
    } finally {
      view.render = draw;
    }
  }
  if (frame === 0) app.advance(0);
  while (at < frame) {
    step();
    at++;
    // A long lead-in can queue hundreds of renders before the first
    // screenshot. On software WebGL that screenshot can spend its entire
    // timeout draining the queue. Read one pixel per uncaptured second
    // while the frame is still current, without advancing either clock.
    if (continuous && at < frame && at % 12 === 0) {
      const gl = view.renderer.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
  }
  if (app.simulationError || Math.abs(world.t - frame / 12) > 1e-5)
    throw Error(app.simulationError || 'Drive stopped or lost a tick at ' + world.t);
  const {x,y,psi,v,ax} = world.ego;
  const person = crossing && world.crowd.list.find(p => p.id === 'ped_7');
  if (crossing && !person) throw Error('The reference pedestrian is missing');
  const state = { t: frame / 12, x, y, psi, v, ax, choice: app.autopilot.lastDecision?.chosenId,
    brake: egoMesh.userData.brakeLevel, braking: !document.querySelector('#brake-status').hidden,
    pedestrianAhead: !document.querySelector('#pedestrian-status').hidden,
    targetReasons: app.autopilot.snap?.target?.reasons ?? [],
    pedestrian: person ? { id: person.id, x: person.x, y: person.y,
      range: Math.hypot(x - person.x, y - person.y), crossing: person.crossing?.marked ?? null } : null,
    collisions: world.violations.collisions, camera: view.camera.position.toArray(),
    fov: view.camera.fov, arm: view.mode === 'chase' ? view.chase.extension : null };
  if (view.renderer.getContext().getError() !== 0) throw Error('WebGL error at ' + state.t);
  return state;
}"""

# Redraw the same tick on the same shadow schedule. Frame IDs continue to
# count actual renders. The next live tick keeps its original shadow slot.
DECISIONS = """() => {
  const {view, overlays} = window.__jev;
  overlays.setVisible(true);
  view.shadowFrame--;
  view.render(0);
  if (view.renderer.getContext().getError() !== 0) throw Error('WebGL error drawing decisions');
}"""

# Capture the composited view, including the real hood pillars, wipers and
# droplets. Hide only UI outside the glass. This does not reflow the controls.
CLEAN = "body > :not(#view, .cockpit) { opacity: 0 !important; transition: none !important; }"
# Removing CLEAN starts the controls' fade-in. Capture them at full opacity on the same tick.
HUD = "#hud, .touch-controls { transition: none !important; }"


def frame_index(seconds):
    if not math.isfinite(seconds) or seconds < 0 or abs(seconds * FPS - round(seconds * FPS)) > 1e-5:
        raise ValueError(f"{seconds} must be a nonnegative multiple of 1/{FPS} s")
    return round(seconds * FPS)


def record(browser, args, camera, stills, clip, work):
    width, height = args.size
    page = browser.new_page(
        viewport={"width": width, "height": height}, has_touch=args.touch, is_mobile=args.touch, bypass_csp=True
    )
    page.add_init_script(MANUAL_FRAMES)
    if args.no_multi_draw:
        hide_multi_draw(page)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    query = dict(
        showcase=args.drive,
        quality=args.quality,
        weather=args.weather,
        time=args.time,
    )
    if args.touch:
        query["touch"] = "1"
    trace = []
    try:
        page.goto(f"{args.url.rstrip('/')}/?{urlencode(query)}", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=TIMEOUT_MS)
        multi_draw = page.evaluate(START, camera)
        if args.no_multi_draw and multi_draw:
            raise RuntimeError("Failed to select the instanced renderer")
        for frame in sorted(stills.union(clip)):
            state = page.evaluate(FRAME, [frame, not args.quick, args.drive == "crossing"])
            trace.append(state)
            image = page.screenshot(quality=93, type="jpeg", style=CLEAN, timeout=TIMEOUT_MS)
            if frame in clip:
                (work / f"{camera}-{frame - clip.start:04d}.jpg").write_bytes(image)
            if frame in stills:
                stem = f"{args.drive}-{args.weather}-{frame / FPS:g}-{camera}"
                (args.out / f"{stem}.jpg").write_bytes(image)
                page.evaluate(DECISIONS)
                page.screenshot(
                    path=args.out / f"{stem}-decisions.jpg", quality=93, type="jpeg", style=CLEAN, timeout=TIMEOUT_MS
                )
                if args.hud:
                    page.screenshot(
                        path=args.out / f"{stem}-hud.jpg", quality=92, type="jpeg", style=HUD, timeout=TIMEOUT_MS
                    )
            if errors:
                raise RuntimeError(errors)
            if frame in stills or frame % FPS == 0:
                print(f"{camera} {frame / FPS:g}s {state['v']:.2f} m/s", flush=True)
    finally:
        page.close()
    return trace, multi_draw


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--drive", choices=("crossing", "stop", "turn"), default="crossing")
    parser.add_argument("--weather", choices=("dry", "rain", "fog", "snow"), default="dry")
    parser.add_argument("--time", choices=("afternoon", "night"), help="default night in rain and afternoon otherwise")
    parser.add_argument("--no-multi-draw", action="store_true", help="exercise the instanced fallback")
    parser.add_argument("--quality", choices=("low", "high", "ultra"), default="high")
    parser.add_argument("--size", type=parse_size, default=(1080, 675))
    parser.add_argument("--touch", action="store_true")
    parser.add_argument(
        "--quick", action="store_true", help="skip early draws for a draft, preserving four shadow frames"
    )
    parser.add_argument("--hud", action="store_true", help="save a full screenshot with decisions at each still")
    parser.add_argument("--at", type=float, action="append", help="still time in sim seconds (repeatable)")
    parser.add_argument(
        "--clip",
        type=float,
        nargs=2,
        metavar=("START", "END"),
        help="write numbered JPEGs from START up to but excluding END, in simulation seconds",
    )
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.time = args.time or ("night" if args.weather == "rain" else "afternoon")
    try:
        stills = {frame_index(t) for t in (args.at or ([] if args.clip else [10.5]))}
        clip = range(*(frame_index(t) for t in args.clip)) if args.clip else range(0)
    except ValueError as error:
        parser.error(str(error))
    if args.clip and not clip:
        parser.error("clip end must follow start")
    from playwright.sync_api import sync_playwright

    args.out.mkdir(parents=True, exist_ok=True)
    stem = f"{args.drive}-{args.weather}"
    work = args.out / f"{stem}-frames"
    if clip:
        work.mkdir(exist_ok=True)
        if any(work.glob("*.jpg")):
            parser.error(f"{work} already contains frames, choose a fresh --out directory")
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True, args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        )
        try:
            trace = {}
            paths = set()
            for camera in CAMERAS:
                trace[camera], multi_draw = record(browser, args, camera, stills, clip, work)
                paths.add(multi_draw)
            if len(paths) != 1:
                raise RuntimeError("Cameras used different rendering paths")
        finally:
            browser.close()
        for left, right in zip(*trace.values(), strict=True):
            if any(
                left[key] != right[key]
                for key in (
                    "t",
                    "x",
                    "y",
                    "psi",
                    "v",
                    "ax",
                    "brake",
                    "choice",
                    "pedestrian",
                    "collisions",
                    "braking",
                    "pedestrianAhead",
                    "targetReasons",
                )
            ):
                raise RuntimeError(f"Cameras disagree at {left['t']}s")
        info = dict(
            drive=args.drive,
            weather=args.weather,
            time=args.time,
            multi_draw=multi_draw,
            quality=args.quality,
            viewport=args.size,
            touch=args.touch,
            browser=browser.version,
            continuous=not args.quick,
            fps=FPS,
            clip=args.clip,
            trace=trace,
        )
        (args.out / f"{stem}.json").write_text(json.dumps(info, indent=2) + "\n")


if __name__ == "__main__":
    main()
