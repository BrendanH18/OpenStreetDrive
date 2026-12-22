"""Photograph one street at a list of hours in every weather, on one sheet, and measure its light.

Run it on Boat, never on the Pi or the Mac. It starts its own server (and a second one for --base):

    sfw uv run --with playwright==1.65.3 python scripts/light_sheet.py --out .shots/light
    sfw uv run --with playwright==1.65.3 python scripts/light_sheet.py --maps toronto,halifax --quality low
    sfw uv run --with playwright==1.65.3 python scripts/light_sheet.py --base main --hours 19:30,23:00

Each map gets a sheet, <out>/<map>-<quality>.jpg, a row an hour and a column a weather, and every photo is
measured: the luma (0 to 255) that 5%, 50% and 95% of the ground half of the picture stay below, and the share of
it that is black (under 10) or blown out (over 250). The numbers are under each photo and in <out>/light.json.
--check fails when a street is crushed to black or washed out (LIMITS). --cells also saves each photo on its own.
"""

import argparse
import base64
import json
import os
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from screen_shots import DRIVE, ROOT, STILL, TIMEOUT_MS, serve

HOURS = "06:30,08:00,12:00,15:30,17:45,19:30,21:00,23:00"
WEATHERS = "dry,rain,fog,snow"
# What any street at any hour must keep: at most this share of the ground half black or blown out.
LIMITS = {"black": 0.05, "white": 0.06}
HIDE_HUD = "*:not(html):not(body):not(#view):not(:has(#view)) { visibility: hidden !important; }"

# One frame at an hour, read back at once: the picture as a JPEG and its luma. The street stands still, and a
# second goes by undrawn first, for what eases from one light to the next (exposure, sun glare, the lamps).
CELL = """([hour, width]) => {
  const app = window.__jev, view = app.view;
  app.world.paused = true;
  app.setTime(hour);
  app.advance(1.2, 25);
  view.exposure = view.atmosphere.exposure;
  view.applyLook();
  view.render = view.__render;
  app.advance(0.04, 25);
  view.render = () => {};
  const canvas = document.querySelector("#view");
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const g = copy.getContext("2d", { willReadFrequently: true });
  g.drawImage(canvas, 0, 0);
  const measure = (from, to) => {
    const y = Math.round(copy.height * from), h = Math.round(copy.height * to) - y;
    const px = g.getImageData(0, y, copy.width, h).data, bins = new Uint32Array(256);
    let warmth = 0;
    for (let i = 0; i < px.length; i += 4) {
      bins[Math.round(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2])]++;
      warmth += px[i] - px[i + 2];
    }
    const n = px.length / 4, at = (share) => { let sum = 0, k = 0; while (k < 255 && (sum += bins[k]) < share * n) k++; return k; };
    const under = (k) => { let sum = 0; for (let i = 0; i < k; i++) sum += bins[i]; return sum / n; };
    return { p1: at(0.01), p5: at(0.05), p25: at(0.25), p50: at(0.5), p75: at(0.75), p95: at(0.95), p99: at(0.99),
      black: under(10), white: 1 - under(251), warmth: warmth / n };
  };
  const small = document.createElement("canvas");
  small.width = width;
  small.height = Math.round((width * copy.height) / copy.width);
  const s = small.getContext("2d");
  s.imageSmoothingQuality = "high";
  s.drawImage(copy, 0, 0, small.width, small.height);
  return { image: small.toDataURL("image/jpeg", 0.88), ground: measure(0.45, 1), all: measure(0, 1),
    sun: view.atmosphere.elevationDeg };
}"""


def street(url, key, args):
    """Every hour of one map in one weather, in one page: a list of measured cells."""
    from playwright.sync_api import sync_playwright

    label, map_key, weather, hours = key
    width, height = args.size
    cells, started = [], time.monotonic()
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": width, "height": height}, bypass_csp=True)
        page.set_default_timeout(TIMEOUT_MS)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda m: errors.append(m.text[:300]) if m.type == "error" and "THREE." in m.text else None)
        page.goto(
            f"{url}/?drive=manual&seed=1&quality={args.quality}&weather={weather}&map={map_key}&time=12:00",
            wait_until="domcontentloaded",
        )
        page.wait_for_function("!!window.__jev?.advance")
        page.add_style_tag(content=HIDE_HUD)
        page.evaluate(STILL)
        page.evaluate(DRIVE)
        if args.js:
            page.evaluate(args.js)
        loaded = time.monotonic()
        for hour in hours:
            cell = page.evaluate(CELL, [hour, args.cell])
            cells.append({"tree": label, "map": map_key, "weather": weather, "hour": hour, **cell})
        browser.close()
    done = time.monotonic()
    if args.timing:
        print(
            f"{label} {map_key} {weather}: ready in {loaded - started:.0f} s, drawn in {done - loaded:.0f} s",
            flush=True,
        )
    if errors:
        raise RuntimeError(f"{map_key} {weather}: {'; '.join(errors[:3])}")
    return cells


def sheet(cells, title, path, args):
    """The cells as one picture: a row an hour, a column a weather (before and after beside each other)."""
    from playwright.sync_api import sync_playwright

    columns = list(dict.fromkeys((c["weather"], c["tree"]) for c in cells))
    at = {(c["hour"], c["weather"], c["tree"]): c for c in cells}
    rows = []
    for hour in args.hours:
        for column in columns:
            cell = at[(hour, *column)]
            m = cell["ground"]
            name = " ".join(filter(None, [hour, column[0], column[1] if args.base else ""]))
            rows.append(
                f'<figure><img src="{cell["image"]}"><figcaption><b>{name}</b> sun {cell["sun"]:.0f}° &nbsp; '
                f"{m['p5']} · {m['p50']} · {m['p95']} &nbsp; black {m['black']:.0%}</figcaption></figure>"
            )
    html = (
        "<style>body{margin:8px;background:#777;font:12px sans-serif;color:#fff}h1{font-size:15px;margin:0 0 6px}"
        f"main{{display:grid;grid-template-columns:repeat({len(columns)},{args.cell}px);gap:6px}}figure{{margin:0}}"
        f"img{{display:block}}</style><h1>{title}</h1><main>{''.join(rows)}</main>"
    )
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox"])
        page = browser.new_page(viewport={"width": len(columns) * (args.cell + 6) + 16, "height": 600})
        page.set_content(html)
        page.screenshot(path=str(path), type="jpeg", quality=84, full_page=True)
        browser.close()


def faults(cells):
    """What breaks LIMITS, as lines to print."""
    out = []
    for c in cells:
        for name, most in LIMITS.items():
            if c["ground"][name] > most:
                where = f"{c['map']} {c['hour']} {c['weather']} {c['quality']}"
                out.append(f"FAIL {where}: {c['ground'][name]:.1%} of the ground half is {name} (at most {most:.0%})")
    return out


def size(text):
    width, _, height = text.partition("x")
    return int(width), int(height)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=Path(".shots/light"))
    parser.add_argument("--maps", default="kitsilano", help="comma-separated map keys, or all")
    parser.add_argument("--hours", default=HOURS)
    parser.add_argument("--weathers", default=WEATHERS)
    parser.add_argument("--quality", default="high", choices=("low", "high", "ultra"))
    parser.add_argument("--base", help="also photograph this commit, beside this tree")
    parser.add_argument("--js", default="", help="JavaScript function to run on each page before its photos")
    parser.add_argument("--size", type=size, default=(720, 450), help="the size to draw at (default 720x450)")
    parser.add_argument("--cell", type=int, default=480, help="how wide each photo is on the sheet")
    parser.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--timing", action="store_true", help="print how long each page took")
    parser.add_argument("--cells", action="store_true", help="also save each photo on its own")
    parser.add_argument("--check", action="store_true", help="fail when a street is crushed or washed out")
    args = parser.parse_args()
    args.hours = args.hours.split(",")
    maps = args.maps.split(",")
    if args.maps == "all":
        sys.path.insert(0, str(ROOT))
        from jev.maps import MAP_CATALOG

        maps = [entry["id"] for entry in MAP_CATALOG]
    args.out.mkdir(parents=True, exist_ok=True)

    servers = []
    with tempfile.TemporaryDirectory() as temporary:
        try:
            trees = [("after", ROOT)]
            if args.base:
                before = Path(temporary) / "base"
                subprocess.run(
                    ["git", "worktree", "add", "--detach", "-f", str(before), args.base], cwd=ROOT, check=True
                )
                trees.insert(0, ("before", before))
            jobs = []
            for label, tree in trees:
                process, url = serve(tree)
                servers.append(process)
                # (half the hours to a page, so a sheet takes half as long)
                parts = [part for part in (args.hours[::2], args.hours[1::2]) if part]
                jobs += [(url, (label, m, w, p), args) for m in maps for w in args.weathers.split(",") for p in parts]
            with ThreadPoolExecutor(args.jobs) as pool:
                cells = [cell for part in pool.map(lambda job: street(*job), jobs) for cell in part]
        finally:
            for process in servers:
                process.terminate()
            if args.base:
                subprocess.run(
                    ["git", "worktree", "remove", "--force", str(Path(temporary) / "base")], cwd=ROOT, check=False
                )
    order = {weather: i for i, weather in enumerate(args.weathers.split(","))}
    for map_key in maps:
        own = sorted(
            (c for c in cells if c["map"] == map_key), key=lambda c: (order[c["weather"]], c["tree"] == "after")
        )
        path = args.out / f"{map_key}-{args.quality}.jpg"
        sheet(own, f"{map_key}, {args.quality}: ground luma p5 · p50 · p95", path, args)
        print(path, flush=True)
    for cell in cells:
        cell["quality"] = args.quality
        image = base64.b64decode(cell.pop("image").partition(",")[2])
        if args.cells:
            name = f"{cell['map']}-{cell['hour'].replace(':', '')}-{cell['weather']}-{cell['quality']}"
            (args.out / f"{name}{'.' + cell['tree'] if args.base else ''}.jpg").write_bytes(image)
        m = cell["ground"]
        print(
            f"{cell['tree']:6} {cell['map']:12} {cell['hour']} {cell['weather']:4} {args.quality:5}"
            f" p5 {m['p5']:3} p50 {m['p50']:3} p95 {m['p95']:3} black {m['black']:6.1%} white {m['white']:5.1%}"
            f" warmth {m['warmth']:+.0f}",
            flush=True,
        )
    (args.out / "light.json").write_text(json.dumps(cells, indent=1) + "\n")
    failed = faults([c for c in cells if c["tree"] == "after"]) if args.check else []
    print("\n".join(failed) if failed else "light sheet: ok" if args.check else "")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
