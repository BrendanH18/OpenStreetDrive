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
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TIMEOUT_MS = 240_000
DESKTOP, PHONE, LANDSCAPE = (1440, 900), (390, 844), (844, 390)

# Software WebGL draws a frame in seconds, so the view stops drawing once the app is up and draws one
# frame just before the photo.
STILL = "() => { const v = window.__jev.view; v.__render ||= v.render; v.render = () => {}; }"
FRAME = """() => {
  const app = window.__jev, view = app.view;
  // (the HUD's readings change ten times a second of the page's own time, which a drive stepped by hand
  // outruns, and the page's own frames go on until the picture is taken. So they are brought up to date, then
  // held: the car's own cluster shows the HUD's speed a frame later)
  view.render = () => {};
  if (app.hud) app.hud.lastUpdate = -Infinity;
  app.advance(0.04, 25);
  if (app.hud) app.hud.lastUpdate = Infinity;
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

# Somebody who has practised for a while, for the progress- screens: clean and failed challenges, a passed road
# test and a dozen saved drives. It runs before the page's own scripts and leaves saved progress alone.
PROGRESS = """
if (!localStorage.getItem('jev-fsd-practice-v1')) {
  const day = 86400000, now = Date.now(), at = days => new Date(now - days * day).toISOString();
  const best = {
    'four-way-stop': 95, 'right-on-red': 84, 'school-bus': 96, 'blind-left': 91, 'fog-junction': 74, 'door-zone': 78,
    'curb-merge': 82, 'right-hook': 88, 'school-zone': 93, 'unprotected-left': 90, 'blind-crossing': 87,
    'on-your-bumper': 81, 'rain-crossing': 92, 'one-car-at-a-time': 85, 'make-room': 80, 'roundabout-gap': 94,
    'streetcar': 90, 'dip-your-lights': 83,
  };
  const practice = {}, version = id => id === 'rain-crossing' ? 2 : 1;
  Object.entries(best).forEach(([id, score], i) => {
    practice[id] = { version: version(id), attempts: 1 + i % 4, completed: true, best_score: score, last_at: at(1 + i) };
  });
  for (const [id, days] of [['flagger', 0.9], ['brakes-ahead', 3], ['pothole-season', 6]])
    practice[id] = { version: 1, attempts: 2, completed: false, best_score: null, last_at: at(days) };
  localStorage.setItem('jev-fsd-practice-v1', JSON.stringify(practice));
  localStorage.setItem('jev-fsd-road-tests-v1', JSON.stringify({ 'road-test-kitsilano': {
    version: 1, attempts: 2, passes: 1, best: { pass: true, demerits: 4, fails: 0, at: at(2) }, last_at: at(2) } }));
  const grade = s => s >= 90 ? 'A' : s >= 80 ? 'B' : s >= 70 ? 'C' : s >= 60 ? 'D' : 'E';
  const places = { kitsilano: 'Kitsilano, Vancouver', toronto: 'The Annex, Toronto', calgary: 'Beltline, Calgary',
    ottawa: 'Centretown, Ottawa', victoria: 'Old Town, Victoria', halifax: 'Downtown Halifax' };
  const drives = [
    ['Four-way stop', 'four-way-stop', 'toronto', 9042, 'afternoon', 95, 0.05],
    ['Right on red', 'right-on-red', 'calgary', 8042, 'afternoon', 84, 0.08],
    ['Flashing reds', 'school-bus', 'kitsilano', 15042, 'afternoon', 96, 0.2],
    ['Follow the flagger', 'flagger', 'ottawa', 22042, 'afternoon', 61, 1.1, 'Missed stop'],
    ['Blind left', 'blind-left', 'kitsilano', 27042, 'afternoon', 91, 1.2],
    ['Into the unknown', 'fog-junction', 'victoria', 2042, 'morning', 74, 1.3],
    ['Drive to Broadway', null, 'kitsilano', 1, 'day', 88, 2.1],
    ['Blind left', 'blind-left', 'kitsilano', 27042, 'afternoon', 55, 2.2, 'Collision'],
    ['Find your gap', 'roundabout-gap', 'halifax', 42042, 'afternoon', 94, 4],
    ['Drive to the beach', null, 'kitsilano', 1, 'day', 72, 5, 'Hard brake'],
    ['The door zone', 'door-zone', 'kitsilano', 1042, 'afternoon', 78, 6],
    ['Make room', 'make-room', 'kitsilano', 47042, 'afternoon', 80, 7],
  ];
  const zero = ['collisions', 'at_fault', 'red_lights', 'stop_signs', 'failed_to_yield', 'speeding_s', 'zone_speeding_s',
    'stopped_on_tracks', 'blocked_junction', 'off_road_s', 'wrong_way_s', 'close_following_s', 'danger_s',
    'hard_brakes', 'resets', 'hidden_cutoffs'];
  localStorage.setItem('jev-fsd-drives-v1', JSON.stringify(drives.map(
    ([title, challenge, map, seed, time, score, days, message]) => ({
    model_version: 1, title, map: places[map], driver: 'manual', started_at: at(days), status: 'arrived',
    score, grade: grade(score), qualified: true,
    categories: { safety: score, legality: Math.min(100, score + 3), comfort: Math.max(0, score - 6), control: 97 },
    elapsed_s: 40 + score / 3, distance_m: 260 + score * 3, moving_s: 40, max_kmh: 41.2, progress: 1,
    ...Object.fromEntries(zero.map(key => [key, 0])),
    ...(message === 'Missed stop' ? { stop_signs: 1 } : {}),
    ...(message === 'Collision' ? { collisions: 1, at_fault: 1 } : {}),
    branched: false, modified: false, tips: ['A composed drive. Keep scanning ahead and make room for people crossing.'],
    incidents: message ? [{ type: message.toLowerCase(), message, at_s: 21.4, at_m: 120 }] : [],
    config: { map, seed, weather: challenge === 'fog-junction' ? 'fog' : 'dry', time,
      ...(challenge ? { version: 1, challenge, traffic: 0, car: 'compact', clock: 0 } : {}) },
  }))));
}
"""


def progress(script):
    """A script for the progress- screens. It draws nothing while the drive is stepped."""
    return f"async () => {{ const app = window.__jev, report = app.driveReport; {script} }}"


# A finished drive of this address: held accelerator until the report opens by itself, or a Rules drive whose
# report is then shown as yours (a clean arrival nobody has to drive by hand).
FAILED = progress("""
  dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW' }));
  app.advance(9, 20);
  dispatchEvent(new KeyboardEvent('keyup', { key: 'w', code: 'KeyW' }));
  await app.finishDrive('finished');
""")
CLEAN = progress("""
  const { challengeById } = await import('/js/lab/challenges.js');
  const { readHistory } = await import('/js/sim/drive-score.js');
  const challenge = challengeById(new URLSearchParams(location.search).get('challenge'));
  const { drive } = app;
  for (let t = 0; t < (challenge.limit_s ?? 300) && !drive.finished; t += 5) app.advance(5, 20);
  if (drive.finished !== 'arrived') throw Error(app.simulationError || `Rules did not arrive on ${challenge.id}`);
  await app.finishDrive('arrived');
  const [saved] = readHistory();
  if (saved?.config?.challenge !== challenge.id || saved.recording_id !== app.recorder.recordingId ||
      saved.driver !== 'rules' || saved.status !== 'arrived') throw Error(`Missing saved Rules drive for ${challenge.id}`);
  const clean = challenge.roadTest
    ? (await import('/js/lab/examiner.js')).examine(challenge, saved).pass
    : (await import('/js/lab/practice.js')).challengeFailures(challenge, saved)?.length === 0 && !saved.resets;
  if (!clean) throw Error(`Rules did not pass ${challenge.id}`);
  const mine = { ...saved, driver: 'manual', practice: { outcome: challenge.roadTest ? 'passed' : 'completed', saved: true } };
  report.remember?.();
  report.show(mine, true);
""")
# (the library fades in)
PRACTICE = """async () => { window.__jev.lab.challenges(); document.querySelector('#library-tab-practice')?.click();
  await new Promise(done => setTimeout(done, 700)); }"""


def click(selector):
    return f"() => document.querySelector({selector!r}).click()"


def settings(tab):
    return (
        "() => { document.querySelector('#settings-toggle').click();"
        f" document.querySelector('[data-settings-tab={tab}]')?.click(); }}"
    )


# The garage's turntable loads its own script, then adds one thing a frame: the car, then the six small pictures.
GARAGE = """async () => {
  const app = window.__jev, view = app.view, canvas = document.querySelector('#garage-view');
  document.querySelector('#settings-toggle').click();
  document.querySelector('[data-settings-tab=garage]')?.click();
  for (let i = 0; canvas && i < 12; i++) {
    await new Promise(done => setTimeout(done, 200));
    view.render = view.__render;
    app.advance(0.04, 25);
    view.render = () => {};
  }
}"""


# name: (size, path, drive first, JavaScript, touch)
SCREENS = {
    "menu-home": (DESKTOP, "/?seed=1&quality=low", False, "", False),
    "menu-library": (DESKTOP, "/?seed=1&quality=low", False, "() => window.__jev.lab.challenges()", False),
    "menu-explore": (DESKTOP, f"{STREET}&quality=low", False, click("#explore-world"), False),
    "menu-keys": (DESKTOP, f"{STREET}&quality=low", False, click("#keys-toggle"), False),
    "menu-photo": (DESKTOP, f"{STREET}&quality=high", False, click("#photo-mode"), False),
    "settings-world": (DESKTOP, f"{STREET}&quality=low", False, settings("world"), False),
    "settings-garage": (DESKTOP, f"{STREET}&quality=low", False, GARAGE, False),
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
    "progress-title": (DESKTOP, "/?seed=1&quality=low", False, "", False),
    "progress-practice": (
        DESKTOP,
        "/?seed=1&quality=low",
        False,
        PRACTICE,
        False,
    ),
    "progress-history": (DESKTOP, f"{STREET}&quality=low", False, progress("report.showHistory();"), False),
    "progress-report-failed": (DESKTOP, "/?challenge=flagger&drive=manual&quality=low", False, FAILED, False),
    "progress-report-clean": (DESKTOP, "/?challenge=right-on-red&drive=rules&quality=low", False, CLEAN, False),
    "progress-road-test-hud": (
        DESKTOP,
        "/?challenge=road-test-kitsilano&drive=manual&quality=low",
        False,
        progress(""),
        False,
    ),
    "progress-road-test-slip": (
        DESKTOP,
        "/?challenge=road-test-kitsilano&drive=rules&quality=low",
        False,
        CLEAN,
        False,
    ),
    "progress-phone-report": (PHONE, "/?challenge=flagger&drive=manual&quality=low&touch=1", False, FAILED, True),
    "progress-phone-practice": (
        PHONE,
        "/?seed=1&quality=low&touch=1",
        False,
        PRACTICE,
        True,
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


def stop_server(process):
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def serve(tree):
    """Start the app from a tree and return (process, address) once it answers."""
    port = free_port()
    env = {**os.environ, "PORT": str(port), "JEV_FSD_QUIET": "1"}
    process = subprocess.Popen([sys.executable, "server.py"], cwd=tree, env=env, stdout=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    try:
        for _ in range(120):
            if process.poll() is not None:
                break
            try:
                urllib.request.urlopen(url, timeout=2).close()
                return process, url
            except OSError:
                time.sleep(0.25)
        raise SystemExit(f"screen_shots: the server in {tree} did not start")
    except BaseException:
        stop_server(process)
        raise


@contextmanager
def serve_revisions(versions):
    """Serve ordered (label, checkout Path or Git ref) pairs, closing each server before its tree."""
    with tempfile.TemporaryDirectory() as temporary, ExitStack() as stack:
        urls = []
        for index, (label, ref) in enumerate(versions):
            if isinstance(ref, Path):
                tree = ref
            else:
                tree = Path(temporary) / f"tree-{index}"
                subprocess.run(["git", "worktree", "add", "--detach", "-f", str(tree), ref], cwd=ROOT, check=True)
                stack.callback(
                    subprocess.run, ["git", "worktree", "remove", "--force", str(tree)], cwd=ROOT, check=False
                )
            process, url = serve(tree)
            stack.callback(stop_server, process)
            urls.append((label, url))
        yield urls, Path(temporary)


@contextmanager
def comparison_servers(base, *, after_first=False, allow_checkout=False):
    """Yield ordered (label, URL) pairs for this tree and an optional baseline."""
    versions = [("after", ROOT)]
    if base:
        before = Path(base).resolve() if allow_checkout and Path(base, "server.py").exists() else str(base)
        versions.append(("before", before))
        if not after_first:
            versions.reverse()
    with serve_revisions(versions) as (urls, _):
        yield urls


def broken_shader(message):
    return message.type == "error" and ("THREE." in message.text or "WebGL" in message.text)


def shoot(url, name, screen, path, quality):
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
        if name.startswith("progress-"):
            context.add_init_script(PROGRESS)
        page = context.new_page()
        page.set_default_timeout(TIMEOUT_MS)
        page.on("pageerror", lambda error: errors.append(str(error)))
        # (a shader that does not compile leaves its meshes out of the picture and only logs an error)
        page.on("console", lambda message: errors.append(message.text[:4000]) if broken_shader(message) else None)
        try:
            response = page.goto(url + address, wait_until="domcontentloaded")
            if response is None:
                raise Error(f"{address}: no response")
            if not response.ok:
                raise Error(f"{address}: HTTP {response.status}")
            app = urllib.parse.urlsplit(address).path == "/"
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


def positive_int(text):
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be positive")
    return value


def shot_size(text):
    width, height = map(positive_int, text.lower().split("x"))
    return width, height


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=Path(".shots"))
    parser.add_argument("--only", default="", help="comma-separated screen names, or their beginnings")
    parser.add_argument("--page", action="append", default=[], metavar="NAME=PATH", help="a screen of your own")
    parser.add_argument("--js", default="", help="JavaScript function to run on each --page screen before its photo")
    parser.add_argument("--drive", action="store_true", help="drive a few seconds on each --page screen first")
    parser.add_argument("--phone", action="store_true", help="take each --page screen as a phone")
    parser.add_argument("--base", help="also photograph this commit")
    parser.add_argument("--jobs", type=positive_int, default=max(1, (os.cpu_count() or 2) // 2))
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
        if not name.strip() or Path(name).name != name or not address.startswith(("/", "?")):
            parser.error("--page needs NAME=PATH, for example bench=/bench")
        if name in screens:
            parser.error(f"duplicate screen name: {name}")
        screens[name] = (PHONE if args.phone else DESKTOP, address, args.drive, args.js, args.phone)
    if not wanted and not args.page:
        screens = SCREENS
    if not screens:
        parser.error("no screen has that name (--list prints them)")
    args.out.mkdir(parents=True, exist_ok=True)

    failed = False
    with comparison_servers(args.base) as servers:
        jobs = []
        for label, url in servers:
            for name, screen in screens.items():
                file = args.out / (f"{name}.{label}.jpg" if args.base else f"{name}.jpg")
                jobs.append((url, name, screen, file, args.jpeg))
        with ThreadPoolExecutor(args.jobs) as pool:
            for job, errors in zip(jobs, pool.map(lambda job: shoot(*job), jobs)):
                print(f"{job[3]}{': ' + '; '.join(errors) if errors else ''}", flush=True)
                failed = failed or bool(errors)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
