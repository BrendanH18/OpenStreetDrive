"""Photograph every screen of the app in parallel, optionally beside an earlier commit.

Run it on Boat, never on the Pi or the Mac. It starts its own server (and a second one for --base):

    sfw uv run --with playwright==1.65.3 python scripts/screen_shots.py --out .shots/after
    sfw uv run --with playwright==1.65.3 python scripts/screen_shots.py --only drive,phone --base main --out .shots

Screens are named AREA-SCREEN; --only takes names or their beginnings, and --list prints them. --page adds a
screen of your own as NAME=PATH (repeatable), with --js to run in the page before the photo. With --base, the
commit's files are checked out beside this tree, and each screen is saved as NAME.before.jpg and NAME.after.jpg.
The exit status is 1 when a page raised an error, a shader failed or a screen could not be taken.
"""

import argparse
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TIMEOUT_MS = 240_000
DESKTOP, PHONE, LANDSCAPE = (1440, 900), (390, 844), (844, 390)

# Software WebGL draws a frame in seconds, so the view stops drawing once the app is up and draws one
# frame just before the photo.
STILL = "() => { const v = window.__jev.view; v.__render ||= v.render; v.render = () => {}; }"
FRAME = """() => {
  const app = window.__jev, view = app.view;
  if (app.hud) app.hud.lastUpdate = -Infinity;
  view.render = view.__render;
  app.advance(0.04, 25);
  view.render = () => {};
}"""
# A destination a few hundred metres away, and five seconds of Rules driving toward it.
DRIVE = """async () => {
  const app = window.__jev, ego = app.world.ego;
  if (app.lab?.dialog?.open) app.lab.dialog.close();
  const far = p => Math.abs(Math.hypot(p.x - ego.x, p.y - ego.y) - 420);
  const points = [...app.map.intersections.values()].sort((a, b) => far(a) - far(b));
  for (const p of points.slice(0, 6)) { await app.setDestination([p.x, p.y]); if (app.world.route) break; }
  if (app.world.route && !app.autopilot.enabled) document.querySelector('#autopilot').click();
  app.advance(5, 5);
}"""
STREET = "/?drive=manual&seed=1"


def click(selector):
    return f"() => document.querySelector({selector!r}).click()"


def settings(tab):
    return (
        "() => { document.querySelector('#settings-toggle').click();"
        f" document.querySelector('[data-settings-tab={tab}]')?.click(); }}"
    )


# name: (size, path, drive first, JavaScript, touch)
SCREENS = {
    "menu-home": (DESKTOP, "/?seed=1&quality=low", False, "", False),
    "menu-library": (DESKTOP, "/?seed=1&quality=low", False, "() => window.__jev.lab.challenges()", False),
    "menu-explore": (DESKTOP, f"{STREET}&quality=low", False, click("#explore-world"), False),
    "menu-keys": (DESKTOP, f"{STREET}&quality=low", False, click("#keys-toggle"), False),
    "menu-photo": (DESKTOP, f"{STREET}&quality=high", False, click("#photo-mode"), False),
    "settings-world": (DESKTOP, f"{STREET}&quality=low", False, settings("world"), False),
    "settings-garage": (DESKTOP, f"{STREET}&quality=low", False, settings("garage"), False),
    "settings-controls": (DESKTOP, f"{STREET}&quality=low", False, settings("controls"), False),
    "settings-agents": (DESKTOP, f"{STREET}&quality=low", False, settings("agents"), False),
    "settings-features": (DESKTOP, f"{STREET}&quality=low", False, settings("features"), False),
    "drive-day": (DESKTOP, f"{STREET}&quality=high", True, "", False),
    "drive-rain-night": (DESKTOP, f"{STREET}&quality=high&weather=rain&time=22:00", True, "", False),
    "drive-dusk": (DESKTOP, f"{STREET}&quality=high&time=19:30&map=toronto", True, "", False),
    "drive-golden": (DESKTOP, f"{STREET}&quality=high&time=17:45&map=halifax", True, "", False),
    "drive-dawn-fog": (DESKTOP, f"{STREET}&quality=high&time=07:30&weather=fog&map=victoria", True, "", False),
    "drive-snow": (DESKTOP, f"{STREET}&quality=high&weather=snow&map=ottawa", True, "", False),
    "drive-low": (DESKTOP, f"{STREET}&quality=low&map=montreal", True, "", False),
    "drive-insights": (
        DESKTOP,
        f"{STREET}&quality=low",
        True,
        "() => { const app = window.__jev; app.insights.open(app.insights.tab); app.advance(0.2, 5); }",
        False,
    ),
    "drive-map": (
        DESKTOP,
        f"{STREET}&quality=low",
        True,
        "() => { const app = window.__jev; app.minimap.setExpanded(true); app.advance(0.2, 5); }",
        False,
    ),
    "drive-challenge": (
        DESKTOP,
        "/?challenge=school-bus&drive=manual&seed=1&quality=high",
        False,
        "() => window.__jev.advance(5, 10)",
        False,
    ),
    "phone-home": (PHONE, "/?seed=1&quality=low&touch=1", False, "", True),
    "phone-drive": (PHONE, f"{STREET}&quality=low&touch=1", True, "", True),
    "phone-landscape": (LANDSCAPE, f"{STREET}&quality=low&touch=1", True, "", True),
    "phone-settings": (PHONE, f"{STREET}&quality=low&touch=1", False, settings("world"), True),
    "phone-results": (PHONE, "/results", False, "", True),
    "page-arena": (DESKTOP, "/arena", False, "", False),
    "page-bench": (DESKTOP, "/bench", False, "", False),
    "page-results": (DESKTOP, "/results", False, "", False),
}


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve(tree):
    """Start the app from a tree and return (process, address) once it answers."""
    port = free_port()
    env = {**os.environ, "PORT": str(port), "JEV_FSD_QUIET": "1"}
    process = subprocess.Popen([sys.executable, "server.py"], cwd=tree, env=env, stdout=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    for _ in range(120):
        if process.poll() is not None:
            break
        try:
            urllib.request.urlopen(url, timeout=2).close()
            return process, url
        except OSError:
            time.sleep(0.25)
    process.kill()
    raise SystemExit(f"screen_shots: the server in {tree} did not start")


def broken_shader(message):
    return message.type == "error" and ("THREE." in message.text or "WebGL" in message.text)


def shoot(url, screen, path, quality):
    """Take one photo in its own browser and return the page's errors."""
    # (imported here so --help and --list work where Playwright is not installed)
    from playwright.sync_api import Error, sync_playwright

    (width, height), address, drive, script, touch = screen
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        context = browser.new_context(
            viewport={"width": width, "height": height}, bypass_csp=True, has_touch=touch, is_mobile=touch
        )
        page = context.new_page()
        page.set_default_timeout(TIMEOUT_MS)
        page.on("pageerror", lambda error: errors.append(str(error)))
        # (a shader that does not compile leaves its meshes out of the picture and only logs an error)
        page.on("console", lambda message: errors.append(message.text[:4000]) if broken_shader(message) else None)
        try:
            page.goto(url + address, wait_until="domcontentloaded")
            app = address.startswith("/?")
            if app:
                page.wait_for_function("!!window.__jev?.advance")
                page.evaluate(STILL)
                if drive:
                    page.evaluate(DRIVE)
            else:
                page.wait_for_load_state("networkidle")
            if script:
                page.evaluate(script)
            page.wait_for_timeout(500)
            if app:
                page.evaluate(FRAME)
            page.screenshot(path=str(path), type="jpeg", quality=quality)
        except Error as error:
            errors.append(str(error).split("\n")[0])
        browser.close()
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=Path(".shots"))
    parser.add_argument("--only", default="", help="comma-separated screen names, or their beginnings")
    parser.add_argument("--page", action="append", default=[], metavar="NAME=PATH", help="a screen of your own")
    parser.add_argument("--js", default="", help="JavaScript function to run on each --page screen before its photo")
    parser.add_argument("--drive", action="store_true", help="drive a few seconds on each --page screen first")
    parser.add_argument("--phone", action="store_true", help="take each --page screen as a phone")
    parser.add_argument("--base", help="also photograph this commit")
    parser.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--jpeg", type=int, default=82, help="JPEG quality")
    parser.add_argument("--list", action="store_true", help="print the screen names and stop")
    args = parser.parse_args()
    if args.list:
        print("\n".join(SCREENS))
        return 0
    wanted = [name for name in args.only.split(",") if name]
    screens = {k: v for k, v in SCREENS.items() if any(k.startswith(name) for name in wanted)} if wanted else {}
    for entry in args.page:
        name, _, address = entry.partition("=")
        screens[name] = (PHONE if args.phone else DESKTOP, address, args.drive, args.js, args.phone)
    if not wanted and not args.page:
        screens = SCREENS
    if not screens:
        parser.error("no screen has that name (--list prints them)")
    args.out.mkdir(parents=True, exist_ok=True)

    servers, failed = [], False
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
                for name, screen in screens.items():
                    file = args.out / (f"{name}.{label}.jpg" if args.base else f"{name}.jpg")
                    jobs.append((url, screen, file, args.jpeg))
            with ThreadPoolExecutor(args.jobs) as pool:
                for job, errors in zip(jobs, pool.map(lambda job: shoot(*job), jobs)):
                    print(f"{job[2]}{': ' + '; '.join(errors) if errors else ''}", flush=True)
                    failed = failed or bool(errors)
        finally:
            for process in servers:
                process.terminate()
            if args.base:
                subprocess.run(
                    ["git", "worktree", "remove", "--force", str(Path(temporary) / "base")], cwd=ROOT, check=False
                )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
