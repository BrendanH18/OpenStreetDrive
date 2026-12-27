"""Photograph and measure the two recorded views of each neighbourhood, from one or more servers.

sfw uv run --with playwright==1.65.3 python scripts/street_views.py \\
    --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --out shots

The poses come from docs/validation/graphics-2026-12-12/cities/<map>.json, so every server is seen
from the same cameras: the residential street and the second view of each of the 12 maps. Each map
opens on a fresh page held at simulation time zero, and its views are taken one after the other. Next to the
JPEGs, views.json records each frame's draw calls, triangles and passes and the estimated GPU memory.
--jobs takes several maps at once. A page or WebGL error fails the run (exit 1).

--at MAP:X,Y,HEADING adds a pose of your own (sim metres and radians), and --camera hood changes the view.
"""

import argparse
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from browser_driving_view import MANUAL_FRAMES
from render_profile import TIMEOUT_MS, hide_multi_draw, parse_size, parse_url

ROOT = Path(__file__).resolve().parent.parent
CITIES = ROOT / "docs" / "validation" / "graphics-2026-12-12" / "cities"
MAPS = (
    "kitsilano",
    "mount_pleasant",
    "victoria",
    "toronto",
    "montreal",
    "calgary",
    "ottawa",
    "quebec_city",
    "halifax",
    "winnipeg",
    "edmonton",
    "saskatoon",
)
VIEWS = ("street", "feature")

# Place the car at rest, cut the camera to it, settle the eye and refresh every shadow map.
SHOOT = """async ([pose, camera]) => {
  const { world, view, advance, overlays } = window.__jev;
  world.paused = true;
  overlays.setVisible(false);
  Object.assign(world.ego, { x: pose.x, y: pose.y, psi: pose.psi, v: 0, ax: 0, steer: 0 });
  view.setCamera(camera);
  view.snapCamera = true;
  // (the plainer versions of a large vehicle, which a drive builds one a frame: render/coachwork.js)
  const details = [];
  view.scene.traverse((o) => o.name === 'Vehicle detail' && details.push(o));
  for (const detail of details) detail.prepare?.(true);
  advance(0);
  view.adaptExposure(10);
  for (const light of view.shadowLights()) light.userData.stale = true;
  // The pass counters need the renderer to leave its totals alone between passes.
  const { info } = view.renderer;
  info.autoReset = false;
  info.reset();
  advance(0);
  const gl = view.renderer.getContext();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  const { memory } = view.report();
  return {
    frame: view.lastFrame,
    memory,
    eye: view.camera.position.toArray(),
    multi_draw: view.qualityReport().multi_draw,
    gl: gl.getError(),
  };
}"""
# (at once: the interface fades between states, and a photo would catch it half gone)
CLEAN = "body > :not(#view, .cockpit) { opacity: 0 !important; transition: none !important; }"


def parse_pose(text):
    """MAP:X,Y,HEADING as (map, pose)."""
    name, _, numbers = text.partition(":")
    try:
        x, y, psi = (float(part) for part in numbers.split(","))
    except ValueError:
        raise argparse.ArgumentTypeError(f"pose {text!r}: use MAP:X,Y,HEADING") from None
    if name not in MAPS:
        raise argparse.ArgumentTypeError(f"pose {text!r}: unknown map {name!r}")
    return name, {"x": x, "y": y, "psi": psi}


def is_gl_problem(message):
    """Whether a console message is a WebGL warning. Reading pixels back always stalls, so that one is not."""
    return "GL" in message.text and message.type != "log" and "stall due to ReadPixels" not in message.text


def poses_for(name, views, extra):
    record = json.loads((CITIES / f"{name}.json").read_text())
    poses = [(view, {key: record[view][key] for key in ("x", "y", "psi")}) for view in views]
    own = [pose for owner, pose in extra if owner == name]
    return poses + [(f"at{i}", pose) for i, pose in enumerate(own)]


def shoot_map(job):
    """Every requested view of one map on one server. Runs in its own process with its own browser."""
    from playwright.sync_api import sync_playwright

    server, url, name, options = job
    width, height = options["size"]
    records = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True, args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        )
        page = browser.new_page(viewport={"width": width, "height": height}, bypass_csp=True)
        page.add_init_script(MANUAL_FRAMES)
        if options["no_multi_draw"]:
            hide_multi_draw(page)
        problems = []
        page.on("pageerror", lambda error: problems.append(str(error)))
        page.on("console", lambda m: problems.append(m.text) if is_gl_problem(m) else None)
        query = (
            f"map={name}&drive=manual&seed=1&traffic=0&quality={options['quality']}"
            f"&weather={options['weather']}&time={options['time']}"
        )
        page.goto(f"{url}/?{query}", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=TIMEOUT_MS)
        for view, pose in poses_for(name, options["views"], options["at"]):
            record = page.evaluate(SHOOT, [pose, options["camera"]])
            stem = "-".join([name, view, *options["suffix"], server])
            page.screenshot(
                path=Path(options["out"]) / f"{stem}.jpg", type="jpeg", quality=90, style=CLEAN, timeout=TIMEOUT_MS
            )
            record.update(server=server, map=name, view=view, pose=pose, file=f"{stem}.jpg", problems=list(problems))
            problems.clear()
            records.append(record)
        browser.close()
    return records


def change(before, after):
    return f"{(after - before) / before * 100:+.1f}%" if before else "new"


def table(records):
    """Markdown rows comparing the last server with the first for each view."""
    cases = {}
    for record in records:
        cases.setdefault((record["map"], record["view"]), []).append(record)
    lines = [
        "| Map | View | Draws | Triangles | Estimated GPU memory |",
        "| --- | --- | ---: | ---: | ---: |",
    ]
    for (name, view), group in cases.items():
        first, last = group[0], group[-1]
        draws, triangles = ([r["frame"][key] for r in (first, last)] for key in ("draw_calls", "triangles"))
        memory = [r["memory"]["total_bytes"] / 2**20 for r in (first, last)]
        lines.append(
            f"| {name} | {view} | {draws[0]} → {draws[1]} ({draws[1] - draws[0]:+d}) "
            f"| {triangles[0]:,} → {triangles[1]:,} ({change(*triangles)}) "
            f"| {memory[0]:.1f} → {memory[1]:.1f} MiB ({change(*memory)}) |"
        )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", type=parse_url, action="append", help="NAME=http://host:port (repeatable)")
    parser.add_argument("--map", choices=MAPS, action="append", help="one neighbourhood (repeatable); all by default")
    parser.add_argument("--view", choices=VIEWS, action="append", help="one recorded view; both by default")
    parser.add_argument("--at", type=parse_pose, action="append", default=[], metavar="MAP:X,Y,HEADING")
    parser.add_argument("--only-at", action="store_true", help="skip the recorded views")
    parser.add_argument("--camera", default="chase")
    parser.add_argument("--quality", choices=("low", "high", "ultra"), default="high")
    parser.add_argument("--weather", choices=("dry", "rain", "fog", "snow"), default="dry")
    parser.add_argument("--time", default="afternoon")
    parser.add_argument("--no-multi-draw", action="store_true", help="exercise the fallback renderer")
    parser.add_argument("--size", type=parse_size, default=(864, 540))
    parser.add_argument("--jobs", type=int, default=1, help="maps photographed at the same time")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.only_at and not args.at:
        parser.error("--only-at needs at least one --at")
    if args.only_at and args.view:
        parser.error("--only-at cannot be combined with a recorded --view")
    servers = args.url or [("after", "http://127.0.0.1:8322")]
    custom = [name for name, _ in args.at]
    maps = args.map or (custom if args.only_at else MAPS)
    if set(custom).difference(maps):
        parser.error("each --at must name a map selected by --map")
    if args.only_at and set(maps).difference(custom):
        parser.error("with --only-at, each --map needs a matching --at")
    suffix = [
        part
        for part, usual in (
            (args.weather, "dry"),
            (args.time, "afternoon"),
            (args.quality, "high"),
            (args.camera, "chase"),
            ("fallback" if args.no_multi_draw else "", ""),
            ("x".join(map(str, args.size)), "864x540"),
            ("poses" if args.only_at else "", ""),
        )
        if part != usual
    ]
    options = dict(
        views=() if args.only_at else tuple(args.view or VIEWS),
        at=args.at,
        camera=args.camera,
        quality=args.quality,
        weather=args.weather,
        time=args.time,
        size=args.size,
        no_multi_draw=args.no_multi_draw,
        suffix=suffix,
        out=str(args.out),
    )
    args.out.mkdir(parents=True, exist_ok=True)
    jobs = [(server, url, name, options) for name in dict.fromkeys(maps) for server, url in servers]
    with ProcessPoolExecutor(max_workers=max(1, args.jobs)) as pool:
        records = [record for group in pool.map(shoot_map, jobs) for record in group]
    if not records:
        print("street_views: no views photographed", file=sys.stderr)
        return 1
    stem = "-".join(["views", *suffix])
    (args.out / f"{stem}.json").write_text(json.dumps(records, indent=1) + "\n")
    print(table(records))
    failed = [f"{r['file']}: {r['problems'] or r['gl']}" for r in records if r["problems"] or r["gl"]]
    for line in failed:
        print(line, file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
