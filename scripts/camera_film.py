"""Film the cameras through a drive: a contact sheet of frames, and where the car sat in the picture all along.

A camera is judged in motion, so this drives a scene at 60 Hz, notes the camera on every tick and draws a frame
now and then. Run it on Boat, never on the Pi or the Mac. It starts its own server (and a second one for --base):

    sfw uv run --with playwright==1.65.3 python scripts/camera_film.py --scene turn --camera chase,driver --out .shots/film
    sfw uv run --with playwright==1.65.3 python scripts/camera_film.py --scene stop --base main --out .shots/film
    ... --page "swerve=/?challenge=double-parked&drive=rules&seed=1" --from 4 --to 12

Each camera gets SCENE-CAMERA.jpg and SCENE-CAMERA.json (.before and .after with --base), and a line of figures:
the car's place across and down the picture, its height, how fast the view turns and how sharply that changes.
A commit without a camera is filmed from the hood instead. --trace draws nothing and only prints the figures.
"""

import argparse
import base64
import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from browser_driving_view import MANUAL_FRAMES
from screen_shots import ROOT, TIMEOUT_MS, broken_shader, serve

# name: (address, from, to, every) in simulation seconds
SCENES = {
    "turn": ("/?showcase=turn&quality=high", 7, 15, 0.7),
    "stop": ("/?showcase=stop&quality=high", 4, 14, 0.9),
    "crossing": ("/?showcase=crossing&quality=high", 6, 14, 0.7),
    "swerve": ("/?challenge=double-parked&drive=rules&seed=1&quality=high", 15, 27, 1),
    "night": ("/?showcase=crossing&weather=dry&time=night&quality=high", 4, 11, 1),
    "sun": ("/?challenge=into-the-sun&drive=rules&seed=1&quality=high", 2, 14, 1.5),
}

START = """camera => {
  const app = window.__jev, view = app.view;
  if (view.setCamera(camera) !== camera) view.setCamera('hood');
  app.overlays.setVisible(false);
  const draw = view.render;
  window.__film = {
    trace: [],
    begun: app.world.t, // (a challenge's clock may not start at nought)
    // One tick at a time, without drawing until the last two (the shadows settle on the second).
    until(t, drawn) {
      const { world, egoMesh } = app, { camera } = view;
      const steps = Math.round((t + this.begun - world.t) * 60), from = world.t;
      for (let i = 0; i < steps; i++) {
        view.render = drawn && i >= steps - 2 ? draw : (dt, photo) => { view.prepareFrame(dt, photo); view.shadowFrame++; };
        app.advance(1 / 60, 59.99999);
        camera.updateMatrixWorld();
        const e = world.ego, spec = e.spec, c = Math.cos(e.psi), s = Math.sin(e.psi);
        const height = view.vehicleHeight || 1.45;
        const box = { x: [Infinity, -Infinity], y: [Infinity, -Infinity] };
        for (const f of [-spec.rearOverhang, spec.length - spec.rearOverhang])
          for (const l of [-spec.width / 2, spec.width / 2])
            for (const z of [0, height]) {
              const p = camera.position.clone().set(e.x + c * f - s * l, z, -(e.y + s * f + c * l)).project(camera);
              if (Math.abs(p.z) > 1) continue;
              box.x = [Math.min(box.x[0], p.x), Math.max(box.x[1], p.x)];
              box.y = [Math.min(box.y[0], -p.y), Math.max(box.y[1], -p.y)];
            }
        const d = camera.getWorldDirection(camera.position.clone());
        this.trace.push({
          t: world.t - this.begun, x: e.x, y: e.y, psi: e.psi, v: e.v, ax: e.ax, lat: e.latAccel, delta: e.delta,
          eye: camera.position.toArray(), yaw: Math.atan2(-d.z, d.x), pitch: Math.asin(d.y), fov: camera.fov,
          across: (box.x[0] + box.x[1] + 2) / 4, top: (box.y[0] + 1) / 2, foot: (box.y[1] + 1) / 2,
        });
      }
      view.render = draw;
      if (app.simulationError) throw Error(app.simulationError);
      if (steps > 30 && world.t === from) {
        const dialog = document.querySelector('dialog[open]');
        throw Error(`The drive stands still at ${from} s${dialog ? `, behind ${dialog.id || dialog.className}` : ''}`);
      }
      return { t: world.t - this.begun, v: world.ego.v, mode: view.mode };
    },
  };
}"""

CLEAN = "* { transition: none !important } body > :not(#view, .cockpit) { opacity: 0 !important; }"


def figures(trace):
    """The motion of a trace in numbers a person can compare."""
    if not trace:
        return None
    turn = [
        (b["yaw"] - a["yaw"] + 9.42477796) % 6.28318531 - 3.14159265 for a, b in zip(trace, trace[1:], strict=False)
    ]
    rate = [w * 60 for w in turn]
    jerk = [abs(b - a) * 60 for a, b in zip(rate, rate[1:], strict=False)]
    across = [s["across"] for s in trace]
    size = [s["foot"] - s["top"] for s in trace]
    return {
        "across": [round(min(across), 3), round(max(across), 3)],
        "foot": [round(min(s["foot"] for s in trace), 3), round(max(s["foot"] for s in trace), 3)],
        "height": [round(min(size), 3), round(max(size), 3)],
        "fov": [round(min(s["fov"] for s in trace), 1), round(max(s["fov"] for s in trace), 1)],
        "turn_deg_s": round(max(map(abs, rate), default=0) * 57.29578, 1),
        "turn_change_deg_s2": round(max(jerk, default=0) * 57.29578, 1),
    }


def sheet(browser, frames, path, columns, width):
    """Lay the frames out on one page and photograph it."""
    cells = "".join(
        f'<figure><img src="data:image/jpeg;base64,{base64.b64encode(image).decode()}"><figcaption>{note}</figcaption></figure>'
        for image, note in frames
    )
    page = browser.new_page(viewport={"width": columns * width, "height": 200})
    page.set_content(
        "<style>body{margin:0;display:grid;gap:4px;background:#0b0f14;grid-template-columns:repeat("
        f"{columns},1fr)}}figure{{margin:0;position:relative}}img{{width:100%;display:block}}"
        "figcaption{position:absolute;left:6px;top:4px;font:600 13px sans-serif;color:#fff;text-shadow:0 0 4px #000}"
        f"</style>{cells}"
    )
    page.screenshot(path=str(path), type="jpeg", quality=84, full_page=True)
    page.close()


def film(url, address, camera, window, path, args):
    from playwright.sync_api import Error, sync_playwright

    start, end, every = window
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": args.size[0], "height": args.size[1]}, bypass_csp=True)
        page.set_default_timeout(TIMEOUT_MS)
        page.add_init_script(MANUAL_FRAMES)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda message: errors.append(message.text[:2000]) if broken_shader(message) else None)
        try:
            page.goto(url + address, wait_until="domcontentloaded")
            page.wait_for_function("!!window.__jev?.advance", polling=100)
            page.evaluate(START, camera)
            if args.js:
                page.evaluate(args.js)
            frames = []
            steps = 0 if args.trace else int((end - start) / every + 1e-6) + 1
            for i in range(steps):
                state = page.evaluate("([t, drawn]) => window.__film.until(t, drawn)", [start + i * every, True])
                image = page.screenshot(type="jpeg", quality=88, style="" if args.hud else CLEAN)
                frames.append((image, f"{state['mode']} {state['t']:.1f} s · {state['v'] * 3.6:.0f} km/h"))
            page.evaluate("([t, drawn]) => window.__film.until(t, drawn)", [end, False])
            trace = page.evaluate("() => window.__film.trace")
            seen = [s for s in trace if s["t"] >= start - 1e-6]
            path.with_suffix(".json").write_text(json.dumps({"figures": figures(seen), "trace": trace}))
            if frames:
                sheet(browser, frames, path, args.columns, args.width or args.size[0] // 2)
            return figures(seen), errors
        except Error as error:
            errors.append(str(error).split("\n")[0])
            return None, errors
        finally:
            browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--scene", default="", help=f"comma-separated, of {', '.join(SCENES)}")
    parser.add_argument("--page", action="append", default=[], metavar="NAME=PATH", help="a scene of your own")
    parser.add_argument("--add", default="", help="more for every address, such as &weather=rain&time=night")
    parser.add_argument("--js", default="", help="JavaScript function to run on each page before the drive")
    parser.add_argument("--camera", default="chase", help="comma-separated camera modes")
    parser.add_argument("--from", dest="start", type=float, help="seconds into the drive")
    parser.add_argument("--to", dest="end", type=float)
    parser.add_argument("--every", type=float, help="seconds between frames")
    parser.add_argument("--size", type=lambda v: tuple(map(int, v.split("x"))), default=(960, 600))
    parser.add_argument("--columns", type=int, default=4)
    parser.add_argument("--width", type=int, help="pixels across for each frame in the sheet (half its size)")
    parser.add_argument("--hud", action="store_true", help="keep the interface in the frames")
    parser.add_argument("--trace", action="store_true", help="only the figures, no frames")
    parser.add_argument("--base", help="also film this commit, or a checkout in this folder")
    parser.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--out", type=Path, default=Path(".shots/film"))
    args = parser.parse_args()
    scenes = {name: SCENES[name] for name in args.scene.split(",") if name}
    for entry in args.page:
        name, _, address = entry.partition("=")
        scenes[name] = (address, 0, 10, 1)
    if not scenes:
        parser.error("name a --scene or give a --page")
    args.out.mkdir(parents=True, exist_ok=True)

    servers, failed = [], False
    with tempfile.TemporaryDirectory() as temporary:
        before = Path(temporary) / "base"
        try:
            trees = [("after", ROOT)]
            if args.base and Path(args.base, "server.py").exists():
                trees.insert(0, ("before", Path(args.base).resolve()))
            elif args.base:
                subprocess.run(
                    ["git", "worktree", "add", "--detach", "-f", str(before), args.base], cwd=ROOT, check=True
                )
                trees.insert(0, ("before", before))
            jobs = []
            for label, tree in trees:
                process, url = serve(tree)
                servers.append(process)
                for name, (address, start, end, every) in scenes.items():
                    window = (
                        start if args.start is None else args.start,
                        end if args.end is None else args.end,
                        args.every or every,
                    )
                    for camera in args.camera.split(","):
                        file = args.out / f"{name}-{camera}{f'.{label}' if args.base else ''}.jpg"
                        jobs.append((url, address + args.add, camera, window, file, args))
            with ThreadPoolExecutor(args.jobs) as pool:
                for job, (result, errors) in zip(jobs, pool.map(lambda job: film(*job), jobs), strict=True):
                    print(f"{job[4].stem}: {json.dumps(result)}{' ' + '; '.join(errors) if errors else ''}", flush=True)
                    failed = failed or bool(errors)
        finally:
            for process in servers:
                process.terminate()
            if before.exists():
                subprocess.run(["git", "worktree", "remove", "--force", str(before)], cwd=ROOT, check=False)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
