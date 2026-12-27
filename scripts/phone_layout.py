"""Measure and photograph every screen on phones and tablets, turning the device between photos.

Run it on Boat, never on the Pi or the Mac. It starts its own server:

    sfw uv run --with playwright==1.65.3 python scripts/phone_layout.py --shots .shots/phone
    sfw uv run --with playwright==1.65.3 python scripts/phone_layout.py --only drive,menu --size 844x390 --text 200

Each screen opens once with touch controls on Low, then takes each size in turn, so a layout that only works
from a fresh load shows. At every size the script fails on:

  - a control smaller than 44 px either way (links within a sentence and the map credit are exempt),
  - a page, sheet or dialog that scrolls sideways (a strip of tabs, cities or skills may),
  - two parts of the driving HUD over each other, or part of one off the screen,
  - a settings page left with no room to scroll in,
  - text cut off inside a button, or words that run off the screen.

It prints the share of the screen the road keeps on the driving screens. --report prints the findings without
failing, for a tree that is still being worked on.
"""

import argparse
import json
import os
import sys
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from screen_shots import (
    DRIVE,
    FAILED,
    FRAME,
    PROGRESS,
    ROOT,
    STILL,
    TIMEOUT_MS,
    broken_shader,
    click,
    positive_int,
    serve,
    shot_size,
    stop_server,
)

SIZES = ((390, 844), (844, 390), (360, 640), (820, 1180))
DRIVING = "/?drive=manual&seed=1&quality=low&touch=1"

SETTLE = "() => new Promise(done => setTimeout(done, 450))"


def lab(script):
    return f"async () => {{ {script} await new Promise(done => setTimeout(done, 700)); }}"


def settings(page):
    return f"""() => {{ const sheet = document.querySelector('#settings');
      if (sheet.hidden) document.querySelector('#settings-toggle').click();
      document.querySelector('#settings-tab-{page}')?.click(); }}"""


def hint(step):
    """One of the first drive's hints, held on screen while the device turns."""
    return f"""() => {{ const hints = window.__jev.firstDrive;
      hints.show('{step}', 'touch', performance.now()); hints.update = now => hints.place(now); }}"""


def seat():
    """The driver's own view, once the camera has settled in it."""
    return "() => { const { view } = window.__jev; view.setCamera('driver'); view.snapCamera = true; window.__jev.advance(0.5, 5); }"


# Two drivers over four challenges, so the arena has a table to show.
EVALUATE = """async () => {
  const $ = s => document.querySelector(s), wait = ms => new Promise(done => setTimeout(done, ms));
  $('#arena-subset').value = 'custom'; $('#arena-subset').dispatchEvent(new Event('change', { bubbles: true }));
  const list = $('#arena-custom');
  [...list.options].forEach((option, i) => { option.selected = i < 4; });
  list.dispatchEvent(new Event('change', { bubbles: true }));
  await wait(300); $('#arena-run').click();
  const count = () => document.querySelectorAll('#arena-results .result-button').length;
  for (let i = 0; i < 300 && count() < 8; i++) await wait(300);
  if (count() !== 8) throw Error(`Expected 8 Arena results, found ${count()}`);
  await wait(500); $('#arena-table-wrap').scrollIntoView(); }"""
BENCH_RUN = """async () => {
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const newest = document.querySelector('#bench-newest');
  for (let i = 0; i < 50 && newest.hidden; i++) await wait(200);
  if (newest.hidden) throw Error('No saved benchmark run available');
  newest.click();
  const result = () => document.querySelector('#results tbody td:is(.pass, .failed)');
  for (let i = 0; i < 50 && !result(); i++) await wait(200);
  if (!result()) throw Error('No benchmark results loaded');
  document.querySelector('.bench-table-tools').scrollIntoView(); }"""


def results(section):
    return f"""async () => {{ const wait = ms => new Promise(done => setTimeout(done, ms));
      for (let i = 0; i < 50 && !document.querySelector('#results-{section} table'); i++) await wait(200);
      document.querySelector('#results-{section} table').scrollIntoView(); }}"""


# name: (address, drive to a destination first, steps before the photo)
SCREENS = {
    "title": ("/?seed=1&quality=low&touch=1", False, ""),
    "library": ("/?seed=1&quality=low&touch=1", False, lab("window.__jev.lab.challenges();")),
    "practice": (
        "/?seed=1&quality=low&touch=1",
        False,
        lab("window.__jev.lab.challenges(); document.querySelector('#library-tab-practice').click();"),
    ),
    "detail": (
        "/?seed=1&quality=low&touch=1",
        False,
        lab("window.__jev.lab.challenges(); document.querySelector('[data-challenge=\"blind-left\"]').click();"),
    ),
    "drive": (DRIVING, True, ""),
    "drive-snow": (f"{DRIVING}&weather=snow&map=ottawa", True, ""),
    "drive-night": (f"{DRIVING}&weather=rain&time=22:00&map=toronto", True, ""),
    "drive-free": (DRIVING, False, "() => { window.__jev.world.paused = false; window.__jev.advance(1, 5); }"),
    "drive-challenge": (
        "/?challenge=school-bus&drive=manual&seed=1&quality=low&touch=1",
        False,
        "() => window.__jev.advance(5, 10)",
    ),
    "seat": (DRIVING, True, seat()),
    "seat-night": (f"{DRIVING}&time=22:00&map=toronto", True, seat()),
    "menu": (DRIVING, True, click("#compact-menu")),
    "insights": (DRIVING, True, "() => { const { insights } = window.__jev; insights.open(insights.tab); }"),
    "map": (DRIVING, True, click("#compact-map")),
    "rewind": (DRIVING, True, "() => document.querySelector('.replay-heading button').click()"),
    "settings": (DRIVING, False, click("#settings-toggle")),
    "settings-world": (DRIVING, False, settings("world")),
    "settings-garage": (DRIVING, False, settings("garage")),
    "settings-controls": (DRIVING, False, settings("controls")),
    "settings-features": (DRIVING, False, settings("features")),
    "keys": (DRIVING, False, click("#keys-toggle")),
    "report": ("/?challenge=flagger&drive=manual&quality=low&touch=1", False, FAILED),
    "history": (DRIVING, False, "() => window.__jev.driveReport.showHistory()"),
    "road-test": ("/?challenge=road-test-kitsilano&drive=manual&quality=low&touch=1", False, ""),
    "explore": (DRIVING, False, click("#explore-world")),
    "explore-plan": (
        DRIVING,
        False,
        lab(
            "document.querySelector('#explore-world').click(); document.querySelector('.atlas-actions .button:last-child').click();"
        ),
    ),
    "photo": (DRIVING, True, click("#photo-mode")),
    "tray": (DRIVING, True, click(".touch-more")),
    **{f"hint-{step}": (DRIVING, True, hint(step)) for step in ("go", "brake", "autopilot", "rewind")},
    "results": ("/results", False, ""),
    "results-summary": ("/results", False, results("summary")),
    "results-challenges": ("/results", False, results("challenges")),
    "results-city": ("/results", False, results("city")),
    "arena": ("/arena", False, ""),
    "arena-run": ("/arena", False, EVALUATE),
    "bench": ("/bench", False, ""),
    "bench-run": ("/bench", False, BENCH_RUN),
    "viewer-check": ("/viewer-check", False, ""),
}

# The loading page, held at a request the start waits for: before the map, with its streets lighting up, and
# when the map cannot be had.
LOADING = {
    "loading": ("**/api/map*", "hold", "!!document.querySelector('#loading-name').textContent"),
    "loading-streets": ("**/yard-worker.js*", "hold", "!!document.querySelector('#loading-streets canvas')"),
    "loading-failed": ("**/api/map*", "fail", "'failed' in document.querySelector('#loading').dataset"),
}
SCREENS |= dict.fromkeys(LOADING, (f"{DRIVING}&modules=1", False, ""))

AUDIT = """name => {
  const seen = el => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const sheets = '#hud[data-tools=open] #drive-menu, #insights[data-open=true], .hud-top-right[data-map-view=overview]';
  const top = [...document.querySelectorAll(`#loading:not([hidden]), dialog[open], #settings:not([hidden]), #keys-help:not([hidden]), .photo-panel:not([hidden]), ${sheets}`)]
    .filter(el => el.checkVisibility() && (!el.matches(sheets) || getComputedStyle(el).position === 'fixed')).at(-1);
  const scope = top || document.body;
  const label = el => (el.id ? '#' + el.id : '') || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 32)
    || el.className || el.tagName;
  const found = [];
  const px = n => Math.round(n * 10) / 10;

  // Controls a finger can reach now, by the area that takes the press.
  const controls = scope.querySelectorAll('button, a[href], input, select, textarea, summary, [role=slider], [role=tab], [role=switch]');
  for (const el of controls) {
    if (!seen(el) || el.disabled || el.closest('.skip-link, .sr-only') || el.classList.contains('sr-only')) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom < 1 || r.top > innerHeight - 1) continue;
    const inline = el.tagName === 'A' && getComputedStyle(el).display === 'inline';
    // (the map's credit, and the marks of a chart whose every mark is also a row or a button beside it)
    const caption = el.matches('#compact-credit, #map-credit, .strip-route, .strip-mark, .replay-tick, .published-replay-marker');
    const wrap = el.closest('label') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
    const boxes = [r, ...(wrap && seen(wrap) ? [wrap.getBoundingClientRect()] : [])];
    const width = Math.max(...boxes.map(b => b.width)), height = Math.max(...boxes.map(b => b.height));
    if (!inline && !caption && (width < 43.5 || height < 43.5)) found.push(`small ${label(el)} ${px(width)}×${px(height)}`);
    if (el.matches('button, summary') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible')
      found.push(`cut ${label(el)} ${el.scrollWidth}>${el.clientWidth}`);
    if (r.left < -1 || r.right > innerWidth + 1) {
      const scroller = (() => { for (let p = el.parentElement; p; p = p.parentElement)
        if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return p; })();
      if (!scroller) found.push(`off ${label(el)} ${px(r.left)}..${px(r.right)}`);
    }
  }
  for (const el of [document.scrollingElement, ...scope.querySelectorAll('*'), scope]) {
    if (el !== document.scrollingElement && !(el instanceof HTMLElement && seen(el))) continue;
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const flow = getComputedStyle(el).overflowX;
    // (a strip to swipe through: tabs, cities, skills, the columns to sort by)
    if (el.matches('[role=tablist], .library-skills, .atlas-tiles, .title-cities ol, .results-jumps, .stacked thead tr')) continue;
    if (el === document.scrollingElement || /auto|scroll/.test(flow))
      found.push(`sideways ${el === document.scrollingElement ? 'page' : label(el).slice(0, 40)} .${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
  }

  // Settings keeps room for its settings, between the bar and what waits at the foot.
  const page = scope.matches('#settings') && [...scope.querySelectorAll('.settings-panel')].find(seen);
  if (page && page.getBoundingClientRect().height < 120) found.push(`squeezed ${label(page)} ${px(page.getBoundingClientRect().height)}`);

  // Words stay on the screen.
  const words = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  for (let node = words.nextNode(); node; node = words.nextNode()) {
    const el = node.parentElement;
    if (!node.data.trim() || !seen(el) || el.closest('.sr-only, .skip-link, script, style, svg, canvas')) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.bottom < 1 || r.top > innerHeight - 1 || (r.left > -2 && r.right < innerWidth + 2)) continue;
    let p = el; // (what scrolls sideways is judged above, and a line may end in an ellipsis)
    while (p && !(getComputedStyle(p).overflowX !== 'visible' && p.clientWidth <= innerWidth)) p = p.parentElement;
    if (!p || p === document.body || p === scope) found.push(`words off ${node.data.trim().slice(0, 32)} ${px(r.left)}..${px(r.right)}`);
  }

  // The HUD's parts keep to themselves, and the road keeps the screen.
  let road = null;
  if ((!top || top.matches(sheets)) && document.querySelector('#hud') && !document.querySelector('#hud').hidden) {
    const parts = [...document.querySelectorAll(`#trip-panel, .challenge-banner, #hud .cluster, .cluster-line > *, #hud .replay-deck, #compact-credit,
      #badge, #pause-veil, .first-hint, .touch-tray, .touch-steer, .touch-pedal, .touch-button, ${sheets}`)].filter(seen);
    // (enlarged, the trip card scrolls: what it hides of its words lies over nothing)
    const card = document.querySelector('#trip-panel');
    const box = new Map(parts.map(el => {
      const r = el.getBoundingClientRect();
      if (!card.contains(el) || getComputedStyle(card).overflowY === 'visible') return [el, r];
      return [el, new DOMRect(r.x, r.y, r.width, Math.max(0, Math.min(r.bottom, card.getBoundingClientRect().bottom) - r.y))];
    }));
    for (const [i, a] of parts.entries()) {
      const p = box.get(a);
      if (p.left < -1 || p.top < -1 || p.right > innerWidth + 1 || p.bottom > innerHeight + 1) found.push(`off ${label(a)}`);
      for (const b of parts.slice(i + 1)) {
        if (a.contains(b) || b.contains(a) || top) continue; // (a sheet lies over the rest)
        const q = box.get(b);
        const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), t = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
        if (w > 1 && t > 1) found.push(`overlap ${label(a)} + ${label(b)} ${px(w)}×${px(t)}`);
      }
    }
    let clear = 0, all = 0, middle = 0, middles = 0;
    for (let x = 3; x < innerWidth; x += 6) for (let y = 3; y < innerHeight; y += 6) {
      const open = !parts.some(el => { const r = box.get(el); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
      all++; clear += open;
      if (x > innerWidth * 0.2 && x < innerWidth * 0.8 && y > innerHeight * 0.25 && y < innerHeight * 0.65) { middles++; middle += open; }
    }
    road = { clear: Math.round(1000 * clear / all) / 10, middle: Math.round(1000 * middle / middles) / 10 };
  }
  return { found: [...new Set(found)], road };
}"""


def look(url, name, screen, sizes, text, shots):
    """Open one screen, take it through every size and return its findings."""
    from playwright.sync_api import Error, sync_playwright

    address, drive, script = screen
    lines, errors = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        (width, height), *_ = sizes
        context = browser.new_context(
            viewport={"width": width, "height": height},
            bypass_csp=True,
            has_touch=True,
            is_mobile=True,
            device_scale_factor=2,
        )
        if name in ("practice", "history", "title"):
            context.add_init_script(PROGRESS)
        if text != 100:
            context.add_init_script(
                f"localStorage.getItem('jev-fsd-ui-text-size') ?? localStorage.setItem('jev-fsd-ui-text-size', '{text}')"
            )
        page = context.new_page()
        page.set_default_timeout(TIMEOUT_MS)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda message: errors.append(message.text[:2000]) if broken_shader(message) else None)
        try:
            app = address.startswith("/?") and name not in LOADING
            if name in LOADING:
                request, answer, _ = LOADING[name]
                page.route(request, lambda route: route.abort() if answer == "fail" else None)
            page.goto(url + address, wait_until="domcontentloaded")
            if name in LOADING:
                page.wait_for_function(LOADING[name][2])
            elif app:
                page.wait_for_function("!!window.__jev?.advance")
                page.evaluate(STILL)
                if drive:
                    page.evaluate(DRIVE)
            else:
                page.wait_for_load_state("networkidle")
            if script:
                page.evaluate(script)
            for width, height in sizes:
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate(SETTLE)
                if app:
                    page.evaluate(FRAME)
                result = page.evaluate(AUDIT, name)
                lines.append((name, width, height, result))
                if shots:
                    page.screenshot(path=str(shots / f"{name}-{width}x{height}.jpg"), type="jpeg", quality=80)
        except Error as error:
            errors.append(str(error).split("\n")[0])
        browser.close()
    return lines, errors


def contact_sheet(shots, name, sizes):
    from playwright.sync_api import sync_playwright

    pictures = [shots / f"{name}-{w}x{h}.jpg" for w, h in sizes]
    images = "".join(
        f'<img src="data:image/jpeg;base64,{b64encode(p.read_bytes()).decode()}">' for p in pictures if p.exists()
    )
    style = (
        "body{margin:0;display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start;background:#777;width:max-content}"
    )
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox"])
        page = browser.new_page(viewport={"width": 1600, "height": 900})
        page.set_content(f"<style>{style}img{{zoom:.42}}</style>{images}", wait_until="load")
        page.locator("body").screenshot(path=str(shots / f"{name}.jpg"), type="jpeg", quality=82)
        browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--only", default="", help="comma-separated screens, or their beginnings")
    parser.add_argument(
        "--size", type=shot_size, action="append", metavar="WxH", help="a size of your own (repeatable)"
    )
    parser.add_argument("--text", type=int, default=100, help="the text size setting, 100 to 200 percent")
    parser.add_argument("--shots", type=Path, help="save a photo of every screen and size here")
    parser.add_argument("--sheet", action="store_true", help="also put each screen's sizes together in NAME.jpg")
    parser.add_argument("--jobs", type=positive_int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--report", action="store_true", help="print the findings and succeed")
    parser.add_argument("--tree", type=Path, default=ROOT, help="serve another checkout of the app")
    parser.add_argument("--json", type=Path, help="write the findings here")
    args = parser.parse_args()
    wanted = [name for name in args.only.split(",") if name]
    screens = {k: v for k, v in SCREENS.items() if not wanted or any(k.startswith(name) for name in wanted)}
    sizes = args.size or SIZES
    if not screens:
        parser.error("no screen has that name: " + ", ".join(SCREENS))
    if args.shots:
        args.shots.mkdir(parents=True, exist_ok=True)
    process, url = serve(args.tree)
    failed, rows = False, []
    try:
        with ThreadPoolExecutor(args.jobs) as pool:
            runs = pool.map(lambda item: look(url, *item, sizes, args.text, args.shots), screens.items())
            for name, (lines, errors) in zip(screens, runs):
                for screen, width, height, result in lines:
                    road = result["road"]
                    share = f" · road {road['clear']}% (middle {road['middle']}%)" if road else ""
                    print(f"{screen} {width}×{height}{share}: {len(result['found']) or 'ok'}", flush=True)
                    for line in result["found"]:
                        print(f"    {line}", flush=True)
                    failed = failed or bool(result["found"])
                    rows.append({"screen": screen, "width": width, "height": height, **result})
                for error in errors:
                    print(f"{name}: error: {error}", flush=True)
                failed = failed or bool(errors)
                if args.sheet and args.shots and len(lines) == len(sizes):
                    contact_sheet(args.shots, name, sizes)
    finally:
        stop_server(process)
    if args.json:
        args.json.write_text(json.dumps(rows, indent=1))
    return 1 if failed and not args.report else 0


if __name__ == "__main__":
    sys.exit(main())
