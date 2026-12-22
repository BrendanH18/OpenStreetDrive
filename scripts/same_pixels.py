"""Whether this tree draws the same pictures as another commit, pixel for pixel, along a drive.

Run it on Boat, never on the Pi or the Mac. It starts this tree's server and a second one for --base:

    sfw uv run --with playwright==1.65.3 python scripts/same_pixels.py --base main --case kitsilano:high:rain --out OUT

Each case opens the app from both servers and drives both with Rules from one seed, frame for frame. The
draws are skipped between the moments compared, and switched on again long enough before each for every shadow
map to be fresh. The canvas is read back and compared byte by byte. A moment that differs is saved from both
as a PNG, with how many pixels differ and by how much. It fails (exit 1) when any moment differs, unless
--allow gives the number of pixels a moment may change.

Compare Low and High. Ultra never matches itself: its ambient occlusion takes new random noise each time a page loads,
which changes about a sixth of the pixels, most of them by one or two levels of 255.

Each server's drive is a browser of its own: --jobs runs that many at once. A small canvas keeps it quick.
"""

import argparse
import base64
import json
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).parent))

from frame_costs import Side
from render_profile import parse_size, parse_url
from screen_shots import ROOT, serve

# A pass draws nothing while `__blank` is set. Every shadow cascade is redrawn within this many frames.
FRESH_FRAMES = 6
BLANK = """() => {
  const gl = window.__jev.view.renderer.getContext();
  window.__blank = true;
  const gate = (target) => {
    if (!target) return; // (an extension --no-multi-draw hides is still listed)
    const names = new Set([...Object.getOwnPropertyNames(Object.getPrototypeOf(target)), ...Object.keys(target)]);
    for (const name of names) {
      if (!/^(draw|multiDraw|clear$|clearBuffer|blitFramebuffer)/.test(name) || typeof target[name] !== 'function') continue;
      const call = target[name];
      Object.defineProperty(target, name, { configurable: true, value: (...args) => { if (!window.__blank) call.apply(target, args); } });
    }
  };
  gate(gl);
  for (const name of gl.getSupportedExtensions() ?? []) if (/multi_draw/i.test(name)) gate(gl.getExtension(name));
}"""

# Draw a few frames, then read the canvas in the same task, before the browser takes it.
SHOOT = """async ([frames, fps, camera]) => {
  const app = window.__jev, { view } = app;
  if (camera && window.__camera !== camera) { view.setCamera(camera); view.snapCamera = true; window.__camera = camera; }
  window.__blank = false;
  for (let i = 0; i < frames; i++) app.advance(1 / fps, fps - 0.00001);
  const gl = view.renderer.getContext();
  const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  view.renderer.resetState();
  window.__blank = true;
  window.__pixels = pixels;
  const { world } = app;
  return { t: world.t, x: world.ego.x, y: world.ego.y, gl: gl.getError() };
}"""

PIXELS = """() => {
  const bytes = window.__pixels;
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}"""

# A PNG of the pixels last read (WebGL reads from the bottom row up), the page's own pixels untouched by its UI.
PNG = """async () => {
  const { drawingBufferWidth: w, drawingBufferHeight: h } = window.__jev.view.renderer.getContext();
  const canvas = new OffscreenCanvas(w, h), image = new ImageData(w, h);
  for (let y = 0; y < h; y++) image.data.set(window.__pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  canvas.getContext('2d').putImageData(image, 0, 0);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}"""


def compare(before, after):
    """How many pixels differ, and the largest difference in one channel."""
    changed = largest = 0
    row = 4096
    for at in range(0, len(before), row):
        a, b = before[at : at + row], after[at : at + row]
        if a == b:
            continue
        for i in range(0, len(a), 4):
            if a[i : i + 4] != b[i : i + 4]:
                changed += 1
                largest = max(largest, *(abs(p - q) for p, q in zip(a[i : i + 4], b[i : i + 4], strict=True)))
    return changed, largest


def run_side(job):
    """One server's drive: what the canvas held at each moment."""
    from playwright.sync_api import sync_playwright

    case, name, url, options = job
    *scene, camera = case.split(":") if case.count(":") == 4 else [*case.split(":"), None]
    look = SimpleNamespace(size=options.size, fps=options.fps, slice=options.fps)
    shots = []
    with sync_playwright() as p:
        side = Side(p, name, url, ":".join(scene), look, skip=BLANK, multi_draw=not options.no_multi_draw)
        try:
            for moment in range(options.moments):
                side.drive(options.every)
                shot = side.page.evaluate(SHOOT, [FRESH_FRAMES, options.fps, camera])
                if side.errors or shot["gl"]:
                    raise RuntimeError(f"{case} {name}: {side.errors or shot}")
                shot["pixels"] = base64.b64decode(side.page.evaluate(PIXELS))
                stem = f"{case.replace(':', '-')}-{moment}-{name}.png"
                (options.out / stem).write_bytes(base64.b64decode(side.page.evaluate(PNG)))
                shot["file"] = stem
                shots.append(shot)
        finally:
            side.browser.close()
    return shots


def compare_case(case, sides, out):
    rows = []
    for moment, shots in enumerate(zip(*sides, strict=True)):
        first, last = shots[0], shots[-1]
        changed, largest = compare(first["pixels"], last["pixels"])
        rows.append(
            {
                "case": case,
                "moment": moment,
                "t": round(last["t"], 2),
                "changed": changed,
                "largest": largest,
                "same_drive": all(first[key] == last[key] for key in ("t", "x", "y")),
            }
        )
        if not changed:
            for shot in shots:
                (out / shot["file"]).unlink()
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", help="the commit to compare with, served beside this tree")
    parser.add_argument("--url", type=parse_url, action="append", help="NAME=http://host:port (instead of --base)")
    parser.add_argument(
        "--case", action="append", required=True, help="MAP:QUALITY:WEATHER[:TIME[:CAMERA]] (repeatable)"
    )
    parser.add_argument("--moments", type=int, default=4, help="frames compared")
    parser.add_argument("--every", type=float, default=4, help="seconds driven before each")
    parser.add_argument("--fps", type=int, default=20)
    parser.add_argument("--size", type=parse_size, default=(576, 360))
    parser.add_argument("--allow", type=int, default=0, help="pixels a moment may change")
    parser.add_argument("--no-multi-draw", action="store_true", help="exercise the fallback renderer")
    parser.add_argument("--jobs", type=int, default=2, help="browsers at the same time")
    parser.add_argument("--out", type=Path, required=True)
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    servers, work = [], None
    try:
        if not options.url:
            if not options.base:
                parser.error("give --base or two --url")
            work = tempfile.mkdtemp(prefix="same-pixels-")
            subprocess.run(["git", "-C", ROOT, "worktree", "add", "--detach", work, options.base], check=True)
            started = [("before", serve(Path(work))), ("after", serve(ROOT))]
            servers = [process for _, (process, _) in started]
            options.url = [(name, url) for name, (_, url) in started]
        jobs = [(case, name, url, options) for case in options.case for name, url in options.url]
        with ThreadPoolExecutor(options.jobs) as pool:
            sides = list(pool.map(run_side, jobs))
    finally:
        for process in servers:
            process.terminate()
        if work:
            subprocess.run(["git", "-C", ROOT, "worktree", "remove", "--force", work], check=False)
    count = len(options.url)
    rows = [
        row
        for i, case in enumerate(options.case)
        for row in compare_case(case, sides[i * count : (i + 1) * count], options.out)
    ]
    (options.out / "pixels.json").write_text(json.dumps(rows, indent=1))
    print("| Case | At | Pixels changed | Largest change |\n| --- | ---: | ---: | ---: |")
    for row in rows:
        note = "" if row["same_drive"] else " (the drives differ)"
        print(f"| {row['case']} | {row['t']} s{note} | {row['changed']:,} | {row['largest']} |")
    bad = [row for row in rows if row["changed"] > options.allow or not row["same_drive"]]
    print(f"{len(rows) - len(bad)} of {len(rows)} moments match")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
