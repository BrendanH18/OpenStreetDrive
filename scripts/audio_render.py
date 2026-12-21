"""Render the sound of whole drives, and of each sound alone, without an audio device, and measure them.

Run it on Boat, never on the Pi or the Mac. It starts its own server (and a second one for --base):

    sfw uv run --with playwright==1.65.3 python scripts/audio_render.py --out .shots/audio
    sfw uv run --with playwright==1.65.3 python scripts/audio_render.py --only sounds,engines
    sfw uv run --with playwright==1.65.3 python scripts/audio_render.py --only day --base main --wav

Each drive runs the app frame by frame with its sound going to an OfflineAudioContext (scripts/audio_render.js).
It saves NAME.jpg (a spectrogram, what played and each group's loudness) and metrics.json (loudness in LUFS,
peaks, clicks, octave bands, nodes made, time a frame); --wav adds NAME.wav to listen to. --cost also times the
audio thread and counts what a frame allocates, one drive at a time. The exit status is 1 when a page raised an
error, a drive clipped or the car's, street's or weather's sound clicked.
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

from screen_shots import ROOT, STREET, TIMEOUT_MS, serve

PAGE = Path(__file__).with_suffix(".js")
# The car heads for a junction a few blocks away with the Rules driver.
RULES = """async (app) => {
  const ego = app.world.ego;
  if (app.lab?.dialog?.open) app.lab.dialog.close();
  if (!app.world.route) {
    const far = (p) => Math.abs(Math.hypot(p.x - ego.x, p.y - ego.y) - 700);
    const points = [...app.map.intersections.values()].sort((a, b) => far(a) - far(b));
    for (const p of points.slice(0, 6)) { await app.setDestination([p.x, p.y]); if (app.world.route) break; }
  }
  if (!app.autopilot.enabled) document.querySelector('#autopilot').click();
}"""
RULES_HOOD = f"async (app) => {{ await ({RULES})(app); app.view.setCamera('hood'); }}"
CLEAR = "async (app) => { if (app.lab?.dialog?.open) app.lab.dialog.close(); }"
# Flat out, lifting off, hard on the brakes, away again and round a tight turn.
HARD = """(app, t, p) => {
  p.throttle = t > 1.5 && t < 9 ? 1 : t > 15 && t < 21 ? 0.8 : 0;
  p.brake = t > 11 && t < 14 ? 1 : t > 23 ? 0.5 : 0;
  p.hardBrake = t > 11 && t < 13;
  p.steer = t > 19 && t < 21.5 ? 1 : 0;
}"""
HUMPS = "(app, t, p) => { const v = app.world.ego.v; p.throttle = t > 1 && v < 11 ? 0.8 : 0; }"
REVERSE = """(app, t, p) => {
  const v = app.world.ego.v;
  p.throttle = t > 1 && t < 4 ? 0.4 : 0;
  p.brake = t > 4 && t < 14 && v > -1.4 ? 0.6 : 0;
}"""
# Every change the player can make at once: the view, a pause, the sound switched off and on, a level.
SWITCHING = """(app, t) => {
  const at = (s) => Math.abs(t - s) < 1 / 121;
  if (at(8) || at(16)) app.view.setCamera('hood');
  if (at(12) || at(20)) app.view.setCamera('chase');
  if (at(22)) app.world.paused = true;
  if (at(25)) app.world.paused = false;
  if (at(28) || at(30)) app.audio.toggle();
  if (at(33)) app.audio.setVolume(0.4);
  if (at(35)) app.audio.setVolume(1);
  if (at(37)) app.audio.setVoiceDuck(true);
  if (at(40)) app.audio.setVoiceDuck(false);
  if (at(42)) app.audio.horn();
  if (at(43)) app.audio.impact(1);
}"""


def challenge(name, seconds, setup=RULES, script="null"):
    return (f"/?challenge={name}&drive=manual&seed=1&quality=low", seconds, setup, script)


# name: (path, seconds, setup, what to do each frame)
DRIVES = {
    "day": (f"{STREET}&quality=low&time=13:00", 30, RULES, "null"),
    "dawn": (f"{STREET}&quality=low&time=07:30&map=victoria&car=compact", 30, RULES, "null"),
    "rain-hood": (f"{STREET}&quality=low&weather=rain&time=16:00", 30, RULES_HOOD, "null"),
    "night": (f"{STREET}&quality=low&map=toronto&time=22:30&car=suv", 30, RULES, "null"),
    "snow": (f"{STREET}&quality=low&map=ottawa&weather=snow&time=11:00&car=wagon", 30, RULES, "null"),
    "hard": (f"{STREET}&quality=low&car=sport&time=13:00", 27, CLEAR, HARD),
    "pickup": (f"{STREET}&quality=low&car=pickup&time=13:00&map=calgary", 27, CLEAR, HARD),
    "reverse": (f"{STREET}&quality=low&time=13:00", 16, CLEAR, REVERSE),
    "switching": (f"{STREET}&quality=low&time=13:00&weather=rain", 46, RULES, SWITCHING),
    "siren": challenge("lights-and-sirens", 30),
    "crossing": challenge("level-crossing", 40),
    "streetcar": challenge("streetcar", 30),
    "humps": challenge("speed-humps", 25, CLEAR, HUMPS),
    "geese": challenge("goose-crossing", 35),
    "doors": challenge("door-zone", 30),
    "cyclist": challenge("cyclist-pass", 35),
}
SHEETS = ("desk", "sounds", "engines", "street")
LOUD_STEMS = ("car", "street", "weather")


def save(result, path):
    if "picture" in result:
        path.with_name(f"{path.name}.jpg").write_bytes(base64.b64decode(result["picture"].split(",", 1)[1]))
    return result["metrics"]


def render(url, name, path, options):
    """Render one drive or sheet in its own browser and return its measurements."""
    # (imported here so --help and --list work where Playwright is not installed)
    from playwright.sync_api import Error, sync_playwright

    errors, began = [], time.monotonic()
    address, seconds, setup, script = DRIVES.get(name, (f"{STREET}&quality=low", 0, "null", "null"))
    with sync_playwright() as p:
        flags = ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        browser = p.chromium.launch(args=[*flags, "--js-flags=--expose-gc", "--enable-precise-memory-info"])
        page = browser.new_context(viewport={"width": 1000, "height": 700}, bypass_csp=True).new_page()
        page.set_default_timeout(TIMEOUT_MS)
        page.on("pageerror", lambda error: errors.append(str(error)))
        metrics = {}
        try:
            page.goto(url + address, wait_until="domcontentloaded")
            page.wait_for_function("!!window.__jev?.advance")
            page.evaluate("() => { window.__jev.view.render = () => {}; }")
            page.add_script_tag(path=str(PAGE))
            if name in SHEETS:
                metrics = save(page.evaluate(f"() => window.__audioRender.{name}()"), path)
            else:
                page.evaluate(
                    f"() => window.__audioRender.drive({{ seconds: {seconds}, setup: {setup}, script: {script} }})"
                )
                metrics = save(page.evaluate("(title) => window.__audioRender.report(title)", path.name), path)
                errors.extend(metrics.pop("errors"))
                if options.wav:
                    path.with_name(f"{path.name}.wav").write_bytes(
                        base64.b64decode(page.evaluate("() => window.__audioRender.wav()"))
                    )
                if options.cost:
                    metrics["cost"] = page.evaluate("() => window.__audioRender.cost()")
        except Error as error:
            errors.append(str(error).split("\n")[0])
        browser.close()
    metrics["errors"] = errors
    metrics["rendered_in_s"] = round(time.monotonic() - began)
    return metrics


def faults(name, m):
    """What is wrong with a drive's sound, in words."""
    found = [f"page error: {e}" for e in m["errors"]]
    if name in SHEETS:
        return found
    if m.get("over_ceiling"):
        found.append(f"{m['over_ceiling']} samples at the ceiling")
    known = [t for t, _ in m.get("events", [])]
    for stem in LOUD_STEMS:
        for click in m.get("stems", {}).get(stem, {}).get("clicks", []):
            # (the start of a sound that is meant to be sudden is no click)
            if not any(-0.02 < click["t"] - t < 0.4 for t in known):
                found.append(f"a click in {stem} at {click['t']} s ({click['size']})")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=Path(".shots/audio"))
    parser.add_argument("--only", default="", help="comma-separated names")
    parser.add_argument("--base", help="also render the drives as this commit sounds")
    parser.add_argument("--wav", action="store_true", help="save each drive as a WAV file too")
    parser.add_argument("--cost", action="store_true", help="time the audio thread, one drive at a time")
    parser.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--list", action="store_true", help="print the names and stop")
    args = parser.parse_args()
    names = [*SHEETS, *DRIVES]
    if args.list:
        print("\n".join(names))
        return 0
    if args.only:
        wanted = args.only.split(",")
        if unknown := [name for name in wanted if name not in names]:
            parser.error(f"no drive or sheet is called {', '.join(unknown)} (--list prints them)")
        names = wanted
    args.out.mkdir(parents=True, exist_ok=True)

    servers, failed, metrics = [], False, {}
    with tempfile.TemporaryDirectory() as temporary:
        base = Path(temporary) / "base"
        try:
            trees = [("after", ROOT)]
            if args.base:
                subprocess.run(["git", "worktree", "add", "--detach", "-f", str(base), args.base], cwd=ROOT, check=True)
                trees.append(("before", base))
            jobs = []
            for label, tree in trees:
                process, url = serve(tree)
                servers.append(process)
                for name in names:
                    if label == "before" and name in SHEETS:
                        continue
                    key = f"{name}.{label}" if args.base else name
                    jobs.append((key, name, label, (url, name, args.out / key, args)))
            with ThreadPoolExecutor(1 if args.cost else args.jobs) as pool:
                for (key, name, label, _), m in zip(jobs, pool.map(lambda job: render(*job[3]), jobs)):
                    metrics[key] = m
                    wrong = faults(name, m)
                    if name in SHEETS:
                        print(f"{key}: {len(m) - 2} sounds", flush=True)
                    else:
                        stems = ", ".join(f"{k} {v['whole']}" for k, v in m.get("stems", {}).items())
                        print(
                            f"{key}: {m.get('loudness')} LUFS (loudest {m.get('loudest')}), peak {m.get('peak')} dB; "
                            f"{stems}; {len(m.get('events', []))} sounds, {m.get('notices')} notices "
                            f"({m['rendered_in_s']} s)",
                            flush=True,
                        )
                        if "cost" in m:
                            print(f"  {json.dumps(m['cost'])} {json.dumps(m['page_ms'])} {json.dumps(m['created'])}")
                    for line in wrong[:12]:
                        print(f"  {line}", flush=True)
                    # (an earlier commit is only there to compare with)
                    failed = failed or (label == "after" and bool(wrong))
        finally:
            for process in servers:
                process.terminate()
            if args.base:
                subprocess.run(["git", "worktree", "remove", "--force", str(base)], cwd=ROOT, check=False)
    (args.out / "metrics.json").write_text(json.dumps(metrics, indent=1) + "\n")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
