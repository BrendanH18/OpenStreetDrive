"""Check the drive picker, the menu before the street, the instruments, the school bus sightline and a crossing replay."""

import argparse
import json
import math
from contextlib import contextmanager
from pathlib import Path

import frame_spikes


def browser_main(check):
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    args = parser.parse_args()
    return 0 if check(args.url.rstrip("/"), args.chromium) else 1


@contextmanager
def checked_page(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        yield
        assert not errors, errors
    finally:
        page.close()


def click_download(locator):
    with locator.page.expect_download() as download:
        locator.click()
    return download.value


BUS_URL = "/?challenge=school-bus&drive=rules&seed=1&quality=high&touch=1"

# main.js queues its loop immediately after publishing advance(). Skip that first
# request only, leaving other animations, focus and resize observers untouched.
MANUAL_FRAMES = """{
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = callback => {
    if (!window.__jev?.advance) return raf.call(window, callback);
    window.requestAnimationFrame = raf;
    return 0;
  };
}"""

# Draws the first picture and only counts the frames after it (window.__draws). A processor takes seconds over each
# picture, and the browser hands out no animation frame while several are waiting: a count that starts once the
# loading page has gone finds up to nine of them already sent.
ONE_PICTURE = """{
  let app;
  Object.defineProperty(window, '__jev', { configurable: true, get: () => app, set(value) {
    app = value;
    const { view } = app, { render } = view;
    view.render = (...args) => {
      window.__draws = 0;
      view.render = () => { window.__draws++; };
      return render.apply(view, args);
    };
  } });
}"""

# Waits until the page has had `n` more frames: a busy machine takes as long as it needs.
FRAMES = """n => new Promise(done => {
  const next = () => (n-- > 0 ? requestAnimationFrame(next) : done());
  next();
})"""

BUS_APPROACH = """() => {
  const { view, advance } = window.__jev;
  const draw = view.render;
  view.render = () => {};
  try {
    advance(6, 12);
  } finally {
    view.render = draw;
  }
  view.snapCamera = true;
  view.adaptExposure(10);
}"""

BUS_VIEW = """() => {
  const { world, view, fleet } = window.__jev;
  view.resize();
  view.snapCamera = true;
  view.updateCamera(world.ego, 0);
  view.camera.updateMatrixWorld();
  const bus = fleet.vehicles.find(v => v.id === world.challenge.schoolBusId);
  const canvas = document.querySelector('#view').getBoundingClientRect();
  const project = (x, y, height) => {
    const p = view.camera.position.clone().set(x, height, -y).project(view.camera);
    if (Math.abs(p.z) > 1) throw new Error('Bus outside the camera depth range');
    return [canvas.left + (1 + p.x) * canvas.width / 2, canvas.top + (1 - p.y) * canvas.height / 2];
  };
  // Bound the whole body from the wheels to the roof, including the front nearest the camera.
  const corners = bus.corners().flatMap(([x, y]) => [project(x, y, 0), project(x, y, 3.12)]);
  const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  const overlaps = r => r.width && r.height && r.right > left && r.left < right && r.top < bottom && r.bottom > top;
  const panels = [...document.querySelectorAll('#hud .panel, #badge, .challenge-banner, #compact-credit, .touch-controls > *')];
  // Restoring a notice to the upper dock on rotation restarts its animation.
  // Check the first frame and the resting position regardless of machine speed.
  const badge = document.querySelector('#badge');
  badge.style.animationName = 'none';
  badge.getBoundingClientRect();
  badge.style.removeProperty('animation-name');
  const entering = overlaps(badge.getBoundingClientRect());
  for (const animation of badge.getAnimations()) animation.finish();
  const blocked = panels.filter(e => overlaps(e.getBoundingClientRect())).map(e => e.id || e.className);
  if (entering) blocked.push('badge on entry');
  const point = project(bus.x, bus.y, 1.5);
  const hit = document.elementFromPoint(...point);
  const missing = [];
  // (an upright phone says who is driving on the Auto button alone)
  const shown = selector => document.querySelector(selector).getClientRects().length;
  const driver = shown('#drive-mode') ? '#drive-mode' : '.touch-quick [data-action="autopilot"][aria-pressed="true"]';
  for (const selector of ['.challenge-banner summary', '#speed', '#limit', driver, '#nav-distance', '#compact-credit',
    '#compact-map', '#compact-menu', '#badge', '.touch-signals button', '.touch-quick button', '.touch-steer', '.touch-pedal']) {
    const elements = document.querySelectorAll(selector);
    if (!elements.length) missing.push(selector);
    for (const el of elements) {
      const r = el.getBoundingClientRect();
      if (!(r.width && r.height && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth)
        || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
        missing.push(el.id || el.ariaLabel || selector);
    }
  }
  return { time: world.t, point: point.map(Math.round), box: [left, top, right, bottom].map(Math.round), missing,
    inside: left > 0 && right < innerWidth && top > 0 && bottom < innerHeight,
    hit: hit?.id || hit?.className, blocked };
}"""


# Hold the reference frame while checking both live status lines. Seeing 9 instead of 10
# should not change the line wrapping or move a button under someone's finger.
INSTRUMENT_LAYOUT = """() => {
  const speed = document.getElementById('speed');
  const fields = ['drive-mode', 'brake-status', 'pedestrian-status', 'set-speed'].map(id => document.getElementById(id));
  const hidden = fields.map(e => e.hidden);
  const old = speed.textContent;
  try {
    const [driver, brake, person, target] = fields;
    const sample = (value, braking, crossing) => {
      speed.textContent = value;
      brake.hidden = !braking;
      person.hidden = !crossing;
      target.hidden = braking;
      const required = [speed];
      // At standard text size an upright phone puts the driver's name on the Auto button.
      if (innerWidth > 540 || document.body.classList.contains('ui-scaled')) required.push(driver);
      if (braking) required.push(brake);
      if (crossing) required.push(person);
      return required.map(field => {
        const r = field.getBoundingClientRect();
        if (!field.checkVisibility({visibilityProperty: true, opacityProperty: true}) || !r.width || !r.height)
          throw Error('Missing active instrument: ' + field.id);
        return [r.x, r.y, r.width, r.height].map(Math.round);
      });
    };
    return [sample("10",true,true), sample("9",true,true), sample("10",false,true),
      sample("10",true,false), sample("10",false,false)];
  } finally {
    speed.textContent = old;
    fields.forEach((e, i) => { e.hidden = hidden[i]; });
  }
}"""


NOTICE_LAYOUT = """() => {
  const popups = ['badge', 'pause-veil'].map(id => document.getElementById(id));
  const hidden = popups.map(el => el.hidden);
  const rects = state => {
    popups.forEach((el, i) => { el.hidden = state !== i; });
    const rewind = document.querySelector('.replay-heading button').getClientRects().length ? '.replay-heading button' : '.touch-more';
    return ['#speed', rewind].map(selector => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return [r.left, r.top, r.width, r.height];
    });
  };
  try {
    return [rects(-1), rects(0), rects(1)];
  } finally {
    popups.forEach((el, i) => { el.hidden = hidden[i]; });
  }
}"""


def check_compact_turn(page):
    page.evaluate("""() => window.__jev.hud.updateNav({
      next_turn: 'sharp_right', turn_street: 'West 8th Avenue', turn_in_m: 8, remaining_m: 133
    }, false, true)""")
    assert page.locator("#nav").inner_text().startswith("Now · Sharp right")
    assert page.locator("#nav-announce").inner_text() == "Turn sharply right onto West 8th Avenue"
    assert page.locator("#nav-arrow svg").is_visible()
    assert page.locator("#nav-card").evaluate("""card => {
      const bounds = card.getBoundingClientRect();
      return ["#nav-action", "#nav-distance"].every(selector => {
        const r = card.querySelector(selector).getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= bounds.left && r.right <= bounds.right &&
          r.top >= bounds.top && r.bottom <= bounds.bottom && r.bottom < innerHeight;
      }) && card.querySelector("#nav").scrollWidth <= card.querySelector("#nav").clientWidth + 1;
    }"""), page.viewport_size
    page.evaluate("() => window.__jev.hud.updateNav(null, false, false)")


def check_way_left_open(page):
    """A page kept while another street opened (the browser's Back) can choose a street again."""
    left = page.evaluate("""async () => {
      const { lab, explorer } = window.__jev;
      const back = () => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const current = () => [...document.querySelectorAll('.title-cities [aria-current], .title-cities [aria-busy]')]
        .map((a) => `${a.dataset.city} ${a.getAttribute('aria-current')} ${a.getAttribute('aria-busy')}`).join(', ');
      const seen = {}, onCity = lab.onCity, onMap = explorer.onMap;
      lab.onCity = () => {}; explorer.onMap = async () => {};
      lab.home();
      seen.here = current();
      for (const id of ['toronto', 'montreal']) document.querySelector(`.title-cities [data-city="${id}"]`).click();
      seen.leaving = current();
      back();
      seen.returned = current();
      lab.dialog.close();
      explorer.open();
      while (explorer.mapsLoading) await new Promise((r) => setTimeout(r, 20));
      const going = () => [explorer.mapsView.getAttribute('aria-busy'), explorer.driveHere.disabled,
        explorer.mapsView.querySelectorAll('[aria-disabled]').length > 0, explorer.mapStatus.textContent].join();
      seen.open = going();
      await explorer.leave('toronto', { drive: 'manual' });
      seen.gone = going();
      back();
      seen.stayed = going();
      explorer.close();
      lab.onCity = onCity; explorer.onMap = onMap;
      return seen;
    }""")
    assert left["leaving"] == "montreal true true", left
    assert left["here"] == left["returned"] == "kitsilano true null", left
    assert left["gone"].startswith("true,true,true,Opening ") and left["open"].startswith("false,false,false"), left
    assert left["stayed"].startswith("false,false,false") and "Opening" not in left["stayed"], left


def check_menu_first(browser, url):
    """Drive Lab takes a choice while the street is still being built. The street drifts past behind its title
    and holds still behind its library."""
    page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
    held = []
    page.add_init_script(ONE_PICTURE)
    page.route("**/api/map*", lambda route: held.append(route))
    with checked_page(page):
        with page.expect_request("**/api/map*"):
            page.goto(url.rstrip("/") + "/?quality=low", wait_until="domcontentloaded")
        lab = page.locator(".lab-dialog")
        lab.get_by_role("button", name="Drive A local route").wait_for()
        scenic, watch = lab.locator('[data-way="drive"]'), lab.locator('[data-way="watch"]')
        page.wait_for_function("document.activeElement?.dataset.way === 'drive'")  # the first press drives
        page.keyboard.press("Enter")
        assert scenic.get_attribute("aria-busy") == "true" and "when the street is ready" in scenic.inner_text()
        height = scenic.bounding_box()["height"]
        # The library opens meanwhile, and the title takes the choice again.
        lab.get_by_role("button", name="Take a challenge").click()
        assert lab.locator(".challenge-grid [data-challenge]").count() == 60
        page.keyboard.press("Escape")
        page.wait_for_function("document.activeElement?.dataset.way === 'challenges'")
        assert scenic.get_attribute("aria-busy") is None
        scenic.click()
        # The last choice wins, and the first card reads as it did.
        watch.click()
        assert watch.get_attribute("aria-busy") == "true" and scenic.get_attribute("aria-busy") is None
        assert "golden hour" in scenic.inner_text() and scenic.bounding_box()["height"] == height
        assert lab.get_by_role("progressbar", name="Preparing the street").is_visible()
        assert page.evaluate("!window.__jev")
        assert held, "the menu opened without holding the map request"
        for route in held:
            route.continue_()
        page.unroute("**/api/map*")
        page.wait_for_function(
            "!!window.__jev?.autopilot?.enabled && !document.querySelector('dialog[open]')",
            polling=100,
            timeout=240_000,
        )
        assert page.evaluate("!window.__jev.world.paused")
        # (the loading page stays over the street until its first picture is drawn: seconds in software)
        page.wait_for_function("document.querySelector('#loading').hidden", polling=100, timeout=120_000)

        def still_once_settled(message):
            # A paused street has a few frames to settle, then nothing draws it or steps the drive.
            page.evaluate(FRAMES, 4)
            before = page.evaluate("[window.__draws, window.__jev.world.tick]")
            page.evaluate(FRAMES, 12)
            assert page.evaluate("[window.__draws, window.__jev.world.tick]") == before, message
            return before[0]

        # Observe the drift from the first frame. The title intentionally stops after six slow frames.
        tick = page.evaluate("""() => {
          const { view, lab, world } = window.__jev;
          window.__draws = 0;
          window.__drift = new Set();
          view.render = () => {
            if (++window.__draws <= 6) window.__drift.add(view.orbit.state().azimuth);
          };
          lab.home();
          return world.tick;
        }""")
        page.wait_for_function("window.__drift.size >= 5", polling=50)
        assert page.evaluate("window.__jev.world.tick") == tick, "the drive advanced behind the title"
        lab.get_by_role("button", name="Take a challenge").click()
        still = still_once_settled("the street was redrawn behind the library")
        page.set_viewport_size({"width": 1200, "height": 800})
        page.wait_for_function("n => window.__draws > n", arg=still, polling=50)
        still_once_settled("the street kept being redrawn after a resize behind the library")
        lab.get_by_role("button", name="Back to street").click()
        moving = page.evaluate("window.__draws")
        page.wait_for_function("n => window.__draws > n + 3", arg=moving, polling=50)
        # With reduced motion the title's street stands still too.
        page.evaluate("() => { window.__jev.view.cameraMotion = false; window.__jev.lab.home(); }")
        still_once_settled("the title drifted with reduced motion")
        check_way_left_open(page)
        # The person's own drive starts by hand: the driving model never takes the wheel on the way there.
        page.evaluate("""() => { const { hud } = window.__jev, badge = hud.badge.bind(hud);
          window.__badges = []; hud.badge = (text, ...rest) => { window.__badges.push(text); badge(text, ...rest); }; }""")
        page.evaluate("window.__jev.lab.home()")
        scenic.click()
        page.wait_for_function("!document.querySelector('dialog[open]') && !window.__jev.world.paused", polling=100)
        started = page.evaluate("""() => ({ badges: window.__badges, on: window.__jev.autopilot.enabled,
          driver: window.__jev.drive.driver, route: !!window.__jev.world.route })""")
        assert started["route"] and not started["on"] and started["driver"] == "manual", started
        assert not [text for text in started["badges"] if text.startswith("AUTOPILOT")], started


def check_loading_page(browser, url):
    """Nothing behind the loading page answers a key or takes the focus until the street is on screen."""
    page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
    # The graphics card never says the first picture is done, and frames come slowly, until told otherwise.
    page.add_init_script("""{
      const wait = WebGL2RenderingContext.prototype.clientWaitSync, next = requestAnimationFrame.bind(window);
      window.__drawn = false;
      WebGL2RenderingContext.prototype.clientWaitSync = function (...args) {
        return window.__drawn ? wait.apply(this, args) : this.TIMEOUT_EXPIRED; };
      window.requestAnimationFrame = draw => window.__drawn ? next(draw) : setTimeout(() => next(draw), 200);
    }""")
    behind = """() => { const { world, view, layout, lab } = window.__jev, q = s => document.querySelector(s);
      return { up: !q('#loading').hidden, paused: world.paused, camera: view.mode, insights: layout.get().insights,
        settings: !q('#settings').hidden, waiting: !!q('.road-test-start'), menu: lab.dialog.open,
        within: !!document.activeElement.closest('#hud, #view, .road-test-start') }; }"""
    with checked_page(page):
        page.goto(url.rstrip("/") + "/?challenge=road-test-kitsilano&quality=low", wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=50, timeout=120_000)
        page.evaluate("window.__jev.view.render = () => {}")
        before = page.evaluate(behind)
        assert before["up"] and before["waiting"] and before["paused"] and not before["within"], before
        page.keyboard.down("w")
        for key in ("g", "c", "t", "p", "Tab"):
            page.keyboard.press(key)
        assert page.evaluate(behind) == before
        page.evaluate("window.__drawn = true")
        page.wait_for_function("document.querySelector('#loading').hidden", polling=50)
        page.evaluate(FRAMES, 2)
        seen = page.evaluate(behind)
        assert seen["waiting"] and seen["paused"], seen  # (W was held from before the card could be read)
        assert page.evaluate("document.activeElement.closest('.road-test-start') !== null")
        page.keyboard.up("w")
        page.keyboard.press("Enter")
        page.wait_for_function("!window.__jev.world.paused", polling=50)


def check_stuck_page(browser, url):
    """A page whose first script never arrives says so by itself, also with reduced motion; one that starts does not."""
    stuck = "document.querySelector('[data-page-stuck]')"
    for motion in ("no-preference", "reduce"):
        page = browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion=motion)
        page.route(
            "**/*", lambda route: route.abort() if route.request.resource_type == "script" else route.continue_()
        )
        try:
            for path in ("/", "/arena"):
                page.goto(url.rstrip("/") + path, wait_until="domcontentloaded")
                assert page.evaluate(f"getComputedStyle({stuck}).visibility") == "hidden", path
                page.evaluate(f"{stuck}.getAnimations()[0].finish()")
                assert page.evaluate(f"getComputedStyle({stuck}).visibility") == "visible", path
                assert page.get_by_role("link", name="reload the page").is_visible(), path
        finally:
            page.close()
    page = browser.new_page()
    try:
        page.goto(url.rstrip("/") + "/arena")
        page.wait_for_function(f"!{stuck}", timeout=30_000)
    finally:
        page.close()


def check_practice_glance(page, lab):
    """The figures stand open where Practice would be bare below them, and stay as someone leaves them."""
    page.evaluate("window.__jev.lab.challenges()")
    lab.get_by_role("tab", name="Practice").click()
    figures = lab.locator(".practice-summary")
    assert figures.get_attribute("open") is None  # (a phone has no room)
    lab.get_by_role("tab", name="Challenges").click()
    page.set_viewport_size({"width": 1440, "height": 1000})
    lab.get_by_role("tab", name="Practice").click()
    page.wait_for_function("document.querySelector('.practice-summary').open", polling=100)
    figures.locator("> summary").click()
    lab.get_by_role("tab", name="Challenges").click()
    lab.get_by_role("tab", name="Practice").click()
    page.wait_for_timeout(200)
    assert figures.get_attribute("open") is None
    lab.get_by_role("tab", name="Challenges").click()
    lab.locator(".lab-back").click()


def check_way_forward(page, lab):
    """The browser's forward button returns to Explore after its back button has left it, and only then."""
    explore, title = page.locator(".explorer-dialog"), lab.get_by_role("button", name="Explore cities")
    title.click()
    explore.wait_for()
    for _ in range(2):
        page.go_back()
        title.wait_for()
        page.wait_for_function("!document.querySelector('.explorer-dialog').open", polling=50)
        page.go_forward()
        explore.wait_for()
        assert page.evaluate("window.__jev.world.paused")
    page.keyboard.press("Escape")
    title.wait_for()
    page.go_back()  # (that entry is the street now)
    moving = "!document.querySelector('dialog[open]') && !window.__jev.world.paused"
    page.wait_for_function(moving, polling=50)
    # Back and on again before Explore has said it closed: the street is not left paused.
    page.evaluate("window.__jev.explorer.open()")
    page.evaluate("window.__jev.lab.follow([{ view: 'title' }]); window.__jev.lab.follow([])")
    page.wait_for_function(moving, polling=50)
    page.evaluate("window.__jev.lab.home()")


def check_explore_fits(page, lab):
    """On a laptop every suggested drive shows, and no neighbourhood's name is cut."""
    lab.get_by_role("button", name="Explore cities").click()
    for width, height in ((1280, 720), (1024, 768), (1440, 900)):
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_function(
            """() => {
              const e = window.__jev.explorer;
              return e.dialog.open && !e.loading && !e.mapsLoading && e.drives.length === 3;
            }""",
            polling=100,
        )
        lost = page.evaluate("""async () => {
          const dialog = document.querySelector('.explorer-dialog');
          await Promise.allSettled(dialog.getAnimations({subtree: true})
            .filter(a => a.animationName === 'lab-fade').map(a => a.finished));
          const bounds = dialog.querySelector('.atlas-words').getBoundingClientRect();
          const cards = [...document.querySelectorAll('.mission-card')];
          const names = [...document.querySelectorAll('.city-card :is(strong, span)')];
          const lost = [];
          if (cards.length !== 3) lost.push(cards.length + ' drive cards');
          if (!names.length || names.length !== 2 * __jev.explorer.maps.length) lost.push(names.length + ' city labels');
          for (const el of [...cards, ...names]) {
            const r = el.getBoundingClientRect();
            if (!el.checkVisibility({visibilityProperty: true, opacityProperty: true}) || !r.width || !r.height ||
                !el.textContent.trim() || (el.matches('.mission-card')
                  ? r.top < bounds.top - 1 || r.bottom > bounds.bottom + 1
                  : el.scrollWidth > el.clientWidth)) lost.push(el.textContent || el.tagName);
          }
          return lost;
        }""")
        assert not lost, (width, height, lost)
    page.keyboard.press("Escape")
    page.set_viewport_size({"width": 390, "height": 844})


def check_drive_picker(browser, url):
    """A first drive and the library are usable from small phones through desktop."""
    page = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True, bypass_csp=True)
    results = []
    page.route("**/api/results", lambda route: results.append(route), times=1)
    page.add_init_script(MANUAL_FRAMES)
    with checked_page(page):
        page.goto(url.rstrip("/") + "/?touch=1", wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        assert page.evaluate("window.__jev.view.quality") == "low"  # a touch device's first visit
        page.evaluate("window.__jev.view.render = () => {}")
        assert page.locator(".drive-timing").count() == 0
        lab = page.locator(".lab-dialog")
        for width, height in ((390, 844), (320, 568), (1440, 900)):
            page.set_viewport_size({"width": width, "height": height})
            buttons = lab.locator(".title-way, .title-crossing a, .title-place button, .title-view .lab-close")
            assert buttons.count() == 7
            assert lab.locator('.title-cities [aria-current="true"]').inner_text().startswith("Vancouver")
            assert buttons.evaluate_all("""buttons => buttons.every(button => {
              const box = button.getBoundingClientRect(), dialog = button.closest('dialog').getBoundingClientRect();
              return box.left >= dialog.left && box.right <= dialog.right && box.bottom <= dialog.bottom &&
                box.top >= dialog.top && button.scrollWidth <= button.clientWidth + 1 &&
                button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
            })"""), (width, height)

        page.set_viewport_size({"width": 390, "height": 844})
        for name, conditions in (("Afternoon", "weather=dry"), ("Rain at night", "weather=rain")):
            href = lab.get_by_role("link", name=f"{name} on West 8th").get_attribute("href")
            assert "showcase=crossing" in href and conditions in href, href
        scenes = lab.get_by_role("button", name="All scenes")
        scenes.tap()
        panel = lab.get_by_role("region", name="Watch in Kitsilano, Vancouver")
        panel.get_by_label("Weather").select_option("snow")
        panel.get_by_label("Time of day").select_option("dawn")
        links = panel.get_by_role("link")
        assert links.count() == 3
        for scene in ("crossing", "stop", "turn"):
            link = panel.locator(f'a[href*="showcase={scene}"]')
            href = link.get_attribute("href")
            assert "weather=snow" in href and "time=dawn" in href and "touch=1" in href, href
            assert link.get_attribute("aria-label").endswith("Snow · Dawn")
        links.last.press("Escape")
        assert panel.is_hidden() and scenes.evaluate("el => el === document.activeElement")
        cities = lab.get_by_role("navigation", name="Choose a city").get_by_role("link")
        assert cities.count() == 12 and "map=toronto" in cities.filter(has_text="Toronto").get_attribute("href")
        with page.expect_request("**/api/results"):
            lab.get_by_role("button", name="Take a challenge").tap()
        search = lab.get_by_role("searchbox")
        assert search.bounding_box()["y"] < 460
        # Choose a driver while results are pending. Both the selection and focus survive a redraw.
        lab.locator(".challenge-grid [data-challenge]").first.tap()
        driver = lab.get_by_role("combobox", name="AI driver to watch")
        driver.select_option("cautious")
        driver.focus()
        results.pop().continue_()
        lab.locator(".detail-drivers").wait_for()
        assert driver.evaluate("el => el === document.activeElement")
        step = lab.locator('.detail-step[data-step="1"]:enabled')
        step.focus()
        page.evaluate("window.__jev.lab.redrawDrive()")
        assert step.evaluate("el => el === document.activeElement")
        assert driver.input_value() == "cautious"
        assert "drive=cautious" in lab.get_by_role("link", name="Watch an AI").get_attribute("href")
        lab.get_by_role("button", name="Back to the library").tap()
        search.fill("door zone")
        card = lab.locator('[data-challenge="door-zone"]')
        assert card.is_visible()
        lab.get_by_role("button", name="Filters", exact=True).tap()
        assert lab.get_by_role("combobox", name="Sort challenges").is_visible()
        lab.get_by_role("combobox", name="Filter by weather").select_option("dry")
        lab.get_by_role("button", name="Filters · 1").tap()
        lab.get_by_role("combobox", name="Challenge driver").select_option("rules")
        lab.get_by_role("tab", name="Challenges").press("ArrowRight")
        assert lab.locator("[role=tab]:focus").inner_text().startswith("Road tests")
        assert "drive=rules" in lab.locator("[data-road-test]").first.get_attribute("href")
        page.keyboard.press("End")
        assert lab.get_by_role("region", name="Your practice goal").is_visible()
        page.keyboard.press("/")
        assert search.evaluate("el => el === document.activeElement") and search.input_value() == "door zone"
        assert "drive=rules" in card.get_attribute("href")
        # One drive up close and back, by touch, keys and the browser's own back button.
        for back in ("tap", "Escape", "history"):
            card.tap()
            detail = lab.locator('.drive-detail[data-drive="door-zone"]')
            assert detail.get_by_role("heading", name="The door zone").is_visible()
            assert "drive=manual" in detail.get_by_role("link", name="Start").get_attribute("href")
            assert "drive=rules" in detail.get_by_role("link", name="Watch an AI").get_attribute("href")
            assert "challenges-query=door-zone" in detail.get_by_role("link", name="Compare").get_attribute("href")
            if back == "tap":
                lab.get_by_role("button", name="Back to the library").tap()
            elif back == "Escape":
                page.keyboard.press("Escape")
            else:
                page.go_back()
            page.wait_for_function("document.activeElement?.dataset.challenge === 'door-zone'")
        lab.get_by_role("tab", name="Road tests").tap()
        lab.get_by_role("button", name="Back to Drive Lab").tap()
        lab.get_by_role("button", name="Take a challenge").tap()
        assert lab.get_by_role("tab", name="Road tests").get_attribute("aria-selected") == "true"
        lab.get_by_role("tab", name="Challenges").tap()
        assert lab.get_by_role("button", name="Filters · 1").get_attribute("aria-expanded") == "false"
        assert search.input_value() == "door zone" and card.is_visible()
        lab.locator(".lab-back").tap()

        check_practice_glance(page, lab)
        check_way_forward(page, lab)
        check_explore_fits(page, lab)

        # Move directly between the two pausing dialogs and restore both possible starting states.
        for paused, way in ((False, "Escape"), (False, "back"), (True, "Escape"), (True, "back")):
            page.evaluate("paused => { window.__jev.world.paused = paused; window.__jev.lab.home(); }", paused)
            lab.get_by_role("button", name="Explore cities").tap()
            page.wait_for_selector(".explorer-dialog[open]")
            assert page.evaluate("window.__jev.world.paused")
            # Escape and the browser's back button go back to the title it was opened from, with the street held
            # behind it, and the street is as it was after that.
            if way == "back":
                page.go_back()
            else:
                page.keyboard.press("Escape")
            page.wait_for_selector(".explorer-dialog[open]", state="detached")
            page.wait_for_function("document.activeElement?.textContent === 'Explore cities'", polling=100)
            assert page.evaluate("window.__jev.world.paused")
            lab.get_by_role("button", name="Back to street").tap()
            page.wait_for_function("paused => window.__jev.world.paused === paused", arg=paused, polling=100)

        page.evaluate("""() => {
          const { hud, world, advance } = window.__jev;
          world.paused = false;
          hud.lastUpdate = -Infinity;
          advance(0.02);
        }""")
        check_compact_turn(page)
        page.locator("#compact-menu").tap()
        page.locator("#insights-toggle").press("Enter")
        assert page.locator("#insights-tab-pilot:focus").is_visible()
        page.keyboard.press("End")
        assert page.locator("#insights-tab-trip:focus").is_visible()
        page.keyboard.press("Escape")
        assert page.locator("#insights-toggle:focus").is_visible()
        # The whole Settings sheet, including the part above the pedals, must take taps.
        page.set_viewport_size({"width": 320, "height": 568})
        page.locator("#settings-toggle").tap()
        # Keyboard focus alone can reach the inspector even when Settings covers it.
        page.locator("#settings-tab-agents").tap()
        page.locator("#settings-inspect").tap()
        page.locator("#inspector-questions").tap()
        assert page.locator("#inspector-questions").get_attribute("aria-selected") == "true"
        page.locator("#panel-close").tap()
        assert page.locator("#panel").is_hidden() and page.locator("#settings-inspect:focus").is_visible()
        page.locator("#settings-back").tap()
        tabs = page.locator("[data-settings-tab]").evaluate_all("tabs => tabs.map(tab => tab.dataset.settingsTab)")
        assert len(tabs) == 13, tabs
        for tab in tabs:
            page.locator(f"#settings-tab-{tab}").tap()
            assert page.locator(f"#settings-panel-{tab}").is_visible(), tab
            assert not page.locator("#settings-tab-world").is_visible(), tab
            page.locator("#settings-back").tap()
        page.locator("#settings-tab-accessibility").tap()
        size = page.locator('[id^="a11y-"][id$="-text"]')
        size.select_option("150")
        page.locator('[id^="a11y-"][id$="-spacing"]').check()

        def settings_page(name):
            # (the list and its pages take turns wherever the sheet is narrow)
            if page.locator("#settings-back").is_visible():
                page.locator("#settings-back").tap()
            page.locator(f"#settings-tab-{name}").tap()

        for width, height in ((320, 568), (568, 320), (1081, 768)):
            page.set_viewport_size({"width": width, "height": height})
            assert page.locator("#settings").evaluate("""sheet => {
              const rect = sheet.getBoundingClientRect();
              return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
                sheet.scrollWidth <= sheet.clientWidth + 1;
            }"""), (width, height)
            page.locator("#settings-close").tap(trial=True)
            settings_page("world")
            page.locator("#restart-world").tap(trial=True)
            settings_page("controls")
        page.locator("#settings-close").tap()
        assert page.locator("#settings").is_hidden()
        if page.locator("#compact-menu").get_attribute("aria-expanded") == "true":
            page.locator("#menu-close").tap()
        for width, height in ((568, 320), (320, 568), (390, 844)):
            page.set_viewport_size({"width": width, "height": height})
            check_compact_turn(page)
        size.select_option("100", force=True)
        page.locator('[id^="a11y-"][id$="-spacing"]').evaluate("el => el.click()")
        # Closing focus mode hides its own button on a compact street, even
        # when the desktop More preference is open.
        page.evaluate("window.__jev.hud.toggleTripMore(true, false)")
        page.evaluate("window.__jev.extras.setFocusMode(true, false)")
        page.locator("#focus-mode").press("Enter")
        assert page.locator("#compact-menu:focus").is_visible()
    # The desktop's own layout is for a mouse: a finger keeps the sheets at any width.
    page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
    page.add_init_script(MANUAL_FRAMES)
    with checked_page(page):
        page.goto(url.rstrip("/") + "/?drive=manual&quality=low", wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        page.evaluate("window.__jev.view.render = () => {}")
        page.evaluate("window.__jev.advance(0)")
        page.evaluate("window.__jev.hud.toggleTripMore(false, false)")
        page.locator("#settings-toggle").focus()
        page.evaluate("window.__jev.extras.setFocusMode(true, false)")
        assert page.locator("#focus-mode:focus").is_visible()
        page.locator("#nav-pick").press("Enter")
        assert page.locator("#minimap:focus").is_visible()
        page.keyboard.press("Escape")
        assert page.locator("#nav-pick:focus").is_visible() and not page.locator("#minimap").is_visible()
        page.locator("#focus-mode").press("Enter")
        assert page.locator("#trip-more-toggle:focus").is_visible()
        page.keyboard.press("Enter")
        for pressed in ("true", "false"):
            page.locator("#focus-mode").press("Enter")
            assert page.locator("#focus-mode:focus").get_attribute("aria-pressed") == pressed
        assert page.locator("#drive-lab").is_visible()


def check_startup_sample(page):
    """Keep the original load's timings for comparison with the export, even across a device check reload."""
    sample = page.evaluate("window.__jev.view.frameStats.startup.timing")
    phases, parts = sample["phases_ms"], sample["scenery_ms"]
    keys = "scene buildings plans walls signs trees ground parks furniture surroundings shore sky roads yards finish"
    assert isinstance(parts, dict) and parts.keys() == set(keys.split()), parts
    assert phases.keys().isdisjoint(parts), phases
    for times in (phases, parts):
        assert all(type(ms) is int and ms >= 0 for ms in times.values()), times
    assert sum(parts.values()) == phases["scenery"] > 0, (parts, phases)
    assert sum(phases.values()) == sample["first_frame_ms"] > 0, phases

    peak, at, frame = sample["heap_peak_bytes"], sample["heap_peak_at"], sample["heap_at_frame_bytes"]
    if peak is None:
        assert at is None and frame is None, (at, frame)
    else:
        assert type(peak) in (int, float) and math.isfinite(peak) and peak > 0, peak
        assert isinstance(at, str) and (at in phases or at in parts), at
        # A browser can stop reporting heap size before the last reading.
        if frame is not None:
            assert type(frame) in (int, float) and 0 < frame <= peak, (frame, peak)
        if at == "frame_ui":
            assert frame == peak, (frame, peak)
    return sample


def check_startup_panel(panel, sample):
    def rows(selector, times):
        labels = panel.locator(f"{selector} > dt:visible").all_inner_texts()
        values = panel.locator(f"{selector} > dd:visible").all_inner_texts()
        assert len(labels) == len(set(labels)) == len(values) == len(times), (selector, labels, values)
        assert all(labels) and all(values), (selector, labels, values)
        assert panel.locator(selector).evaluate("el => el.scrollWidth <= el.clientWidth + 1"), selector
        return labels, values

    summary = panel.locator(".timing-startup > summary")
    assert "First frame submitted" in summary.inner_text()
    summary.tap()
    assert panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    viewport = panel.page.viewport_size
    panel.page.set_viewport_size({"width": 320, "height": 568})
    scenery = panel.locator(".timing-scenery > summary")
    assert "Scenery breakdown" in scenery.inner_text()
    scenery.tap()
    # Opening the breakdown must leave a single Build scenery row in the phase list.
    phases, _ = rows(".timing-startup > dl", sample["phases_ms"])
    parts, shares = rows(".timing-scenery > dl", sample["scenery_ms"])
    assert phases.count("Build scenery") == 1 and set(phases).isdisjoint(parts), (phases, parts)
    assert all("%" in value for value in shares), shares
    details = panel.inner_text()
    assert ("Sampled JS heap" in details) == (sample["heap_peak_bytes"] is not None), details
    assert panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    scenery.tap()
    summary.tap()
    panel.page.set_viewport_size(viewport)
    return details


def check_drive_timing(browser, url):
    """Draw the first frame, then exercise the drive controls with synthetic timestamps."""
    from jev.bundle import Bundler

    page = browser.new_page(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, accept_downloads=True, bypass_csp=True
    )
    page.add_init_script(MANUAL_FRAMES)
    path = "/?drive=manual&quality=low&seed=21&stats=1&touch=1&unused=private-sentinel"
    timing = page.get_by_role("region", name="Drive timing")
    start = timing.get_by_role("button", name="Start timing")

    def settings():
        page.locator("#compact-menu").tap()
        page.locator("#settings-toggle").tap()
        page.locator("#settings-tab-graphics").tap()
        timing.scroll_into_view_if_needed()
        assert timing.evaluate("el => el.scrollWidth <= el.clientWidth + 1")

    def save_json():
        with page.expect_download() as download:
            timing.get_by_role("button", name="Save JSON").tap()
        saved = download.value.path().read_text()
        assert "private-sentinel" not in saved
        document = json.loads(saved)
        assert document["format"] == "openstreetdrive-timing/1"
        return document

    def measure(seconds):
        timing.get_by_role("combobox").select_option(str(seconds))
        start.tap()
        assert page.locator("#settings").is_hidden() and page.locator("#view:focus").is_visible()
        assert page.locator("#compact-menu").get_attribute("aria-expanded") == "false"
        assert not page.evaluate("window.__jev.view.frameStats.visible")
        page.evaluate(
            """seconds => {
          const stats = window.__jev.view.frameStats;
          const base = stats.previous ?? 0;
          for (const dt of [0, 20, seconds * 1000]) {
            stats.begin();
            stats.end(base + dt, dt / 1000, 'dry', 15.5);
          }
        }""",
            seconds,
        )
        settings()
        assert "Timing complete" in timing.get_by_role("status").inner_text()

    with checked_page(page):
        page.goto(url.rstrip("/") + path, wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        page.evaluate("window.__jev.advance(0)")
        # A scripted second advances every physics tick, even when drawing fewer than twelve frames.
        cadence = page.evaluate("""() => {
          const {advance, view, world} = window.__jev;
          let draws = 0;
          view.render = () => { draws++; };
          const sample = (seconds, fps) => {
            draws = 0;
            const tick = world.tick;
            advance(seconds, fps);
            return [world.tick - tick, draws];
          };
          const samples = [sample(1), sample(1, 5), sample(0)];
          world.paused = true;
          return samples;
        }""")
        assert cadence == [[60, 30], [60, 5], [0, 1]], cadence
        settings()
        sample = check_startup_sample(page)
        details = check_startup_panel(timing, sample)
        assert "Controls ready" in details and "stepped by hand" in details
        assert "Keep the screen awake in Driving" in details
        timing.get_by_role("textbox").fill("Phone · battery · West 8th")
        initial = save_json()
        assert not initial["runs"]
        startup = initial["startup"]
        assert startup["viewport"]["width"] == 390 and startup["seed"] == 21
        assert startup["notes"] == "Phone · battery · West 8th"
        assert startup["timing"] == sample
        assert sample["frame_source"] == "manual" and not sample["paused"]
        assert sample["quality"]["quality"] == "low" and sample["weather"] == "dry"
        assert sample["first_frame_ms"] >= sample["controls_ready_ms"] > 0
        assert sample["buffers"]["upload_bytes"] > 0 and sample["programs_after_draw"] > 0
        before, after = sample["programs_before_draw"], sample["programs_after_draw"]
        assert f"{before} before the first draw, {after} after" in details
        if not sample["precompile_completed"]:
            assert "Shader preparation may have continued" in details
        elif after > before:
            assert "grew even after precompilation" in details
        if sample["buffers"]["cpu_ms"] > 0:
            assert "WebGL calls took about" in details
        else:
            assert "clock could not time" in details
        assert page.evaluate("""() => {
          const gl = window.__jev.view.renderer.getContext();
          return gl.bufferData === WebGL2RenderingContext.prototype.bufferData &&
            gl.bufferSubData === WebGL2RenderingContext.prototype.bufferSubData;
        }""")
        # An ordinary drive offers the device check and loads none of it.
        link = page.get_by_role("link", name="Check this device")
        assert link.is_visible() and link.get_attribute("href") == "?check=1"
        loaded = page.evaluate("performance.getEntriesByType('resource').map(entry => entry.name)")
        assert loaded and not [name for name in loaded if "device-check" in name]
        bundle = Bundler(Path(__file__).resolve().parents[1] / "static").current()
        assert "/js/main.js" in bundle.modules and "/js/ui/device-check.js" not in bundle.modules
        start.tap()
        assert "resume" in timing.get_by_role("status").inner_text()
        assert not page.evaluate("!!window.__jev.view.frameStats.measurement")
        page.evaluate("window.__jev.world.paused = false")
        measure(60)
        assert timing.get_by_role("checkbox").is_checked()
        timing.get_by_role("checkbox").uncheck()
        page.set_viewport_size({"width": 320, "height": 568})
        measure(600)
        assert not timing.get_by_role("checkbox").is_checked()
        start.tap()
        settings()
        timing.get_by_role("button", name="Cancel timing").tap()
        assert "cancelled" in timing.get_by_role("status").inner_text()
        assert not page.evaluate("!!window.__jev.view.frameStats.measurement")
        start.tap()
        page.evaluate("window.__jev.advance(0.02)")
        settings()
        assert "interrupted" in timing.get_by_role("status").inner_text()
        assert timing.locator("li").count() == 2
        document = save_json()
        page.locator("#settings-back").tap()
        page.locator("#settings-tab-driving").tap()
        driving = page.locator("#settings-panel-driving")
        assert driving.get_by_role("checkbox", name="Keep the screen awake").is_visible()
        assert document["startup"] == startup
        runs = document["runs"]
        assert [run["requested_s"] for run in runs] == [60, 600]
        assert [run["viewport"]["width"] for run in runs] == [390, 320]
        for run in runs:
            assert run["notes"] == "Phone · battery · West 8th" and run["seed"] == 21
            result = run["timing"]
            assert result["elapsed_s"] == run["requested_s"] and result["quality"]["quality"] == "low"
            assert result["intervals"] == 2 and result["stalls_over_50_ms"] == 1


def check_instruments(page):
    double, single, *states = page.evaluate(INSTRUMENT_LAYOUT)
    assert single == double, (page.viewport_size, double, single)
    assert all(rects[0][0] == double[0][0] for rects in states), (page.viewport_size, double, states)
    quiet, notice, paused = page.evaluate(NOTICE_LAYOUT)
    assert quiet == notice == paused, (page.viewport_size, quiet, notice, paused)


REPLAY_CROSSING = """() => {
  const { advance, world, view, recorder, lab, egoMesh, overlays, photo, assists } = window.__jev;
  const u = egoMesh.userData;
  const read = () => ({
    t: world.t, speed: world.ego.v, ax: world.ego.ax, lit: u.stop.material.emissiveIntensity > 0,
    braking: !document.querySelector('#brake-status').hidden,
    crossing: !document.querySelector('#pedestrian-status').hidden,
    mode: document.querySelector('#drive-mode').textContent
  });
  const draw = view.render, blink = assists.blink;
  view.render = () => {};
  let live, coasting, held, before, after, step, indicators;
  try {
    advance(10.5, 12);
    live = read();
    advance(1, 12);
    if (!overlays.routeMesh || overlays.candidateMeshes.length || overlays.showCandidates)
      throw Error("Expected live guidance with no decision alternatives");
    const at = t => recorder.frames.findIndex(frame => Math.abs(frame.t - t) < 1e-5);
    const braking = at(10.5);
    if (braking < 0 || at(9) < 0) throw Error('Missing crossing checkpoints');
    // The paused checkpoint at 0.5 s is dark, but at 0.9 s all three displays must be lit.
    lab.openReplay(at(0.5));
    world.ego.signal = "left";
    assists.blink = () => { throw Error("Indicator sounded in paused replay"); };
    view.setCamera("driver");
    indicators = [0, 0.8].map(alpha => {
      lab.replayAlpha = alpha;
      advance(0);
      const cluster = egoMesh.getObjectByName("instruments").material.map.image.getContext("2d");
      const green = cluster.getImageData(84, 142, 1, 1).data[1]; // centre of the left arrow
      return [u.blinkers.left.visible, document.querySelector('#left-indicator').classList.contains('active'), green > 128];
    });
    view.setCamera("chase");
    lab.jump(at(9));
    advance(0);
    coasting = read();
    lab.jump(braking);
    advance(0);
    held = read();
    if (!overlays.routeMesh || !overlays.candidateMeshes.length || !overlays.showCandidates)
      throw Error("Replay is missing the saved decision alternatives");
    // Advance the real replay clock by 160 ms at half speed. The car
    // moves between checkpoints, even though its saved speed is held.
    before = u.spin;
    lab.replaySpeed = 0.5;
    lab.togglePlayback();
    lab.update(recorder, lab.lastTick + 160);
    const alpha = lab.replayAlpha;
    photo.enter();
    photo.setWeather("snow");
    lab.update(recorder, lab.lastTick + 2000);
    advance(0);
    if (lab.playing || lab.replayAlpha !== alpha || Number(lab.slider.value) !== braking || world.weather === "snow")
      throw Error("Photo mode moved the replay or changed its recorded weather");
    photo.exit();
    if (!lab.playing || lab.replayAlpha !== alpha)
      throw Error("Exiting photo mode did not resume the replay at the same instant");
    lab.togglePlayback();
    advance(0);
    after = { ...read(), wheelMetres: (u.spin - before) * u.tire };
    lab.stepFrame(-1);
    advance(0);
    step = read();
    lab.stepFrame(1);
  } finally {
    view.render = draw;
    assists.blink = blink;
  }
  advance(0);
  return {live, coasting, held, after, step, indicators, again: read()};
}"""


REPLAY_PERSON = """async () => {
  const { world, view, egoMesh } = window.__jev;
  const { Raycaster } = await import('three');
  const ray = new Raycaster();
  const { sceneryFor } = await import('/js/map/scenery.js');
  const person = world.crowd.list.find(p => p.id === 'ped_7');
  const sign = sceneryFor(world.map).crosswalkSigns.find(s => s.id === 'crosswalk_post:x8523090445:e149');
  const trim = document.querySelector('.cockpit-frame');
  if (view.mode === "hood" && innerWidth === 390) {
    // The 113° vertical lens used to show the asphalt again through the nose
    // below the hood. Probe both ends of that band in the cockpit's viewBox.
    if (![240, 800, 1360].every(x => trim.isPointInFill(new DOMPoint(x, 740))) ||
        trim.isPointInFill(new DOMPoint(800, 580))) throw Error('Portrait dashboard misses the hood');
  }
  const cowlHits = [];
  if (view.mode === "hood") {
    // The cowl and frit drawn above the dashboard cover only the driven car's own hood: a ray
    // through the top of them meets a drawn part of the car's body (beyond the near plane) first.
    const cowl = [...document.querySelectorAll('.cockpit-cowl path')];
    for (let x = 200; x <= 1400; x += 100) {
      let top = null;
      for (let y = 900; y > 760; y -= 0.5) {
        const p = new DOMPoint(x, y);
        if (cowl.some(path => path.isPointInFill(p) || path.isPointInStroke(p))) top = y;
      }
      const s = new DOMPoint(x, top - 1).matrixTransform(cowl[0].getScreenCTM());
      ray.setFromCamera({ x: s.x / innerWidth * 2 - 1, y: 1 - s.y / innerHeight * 2 }, view.camera);
      const forward = view.camera.getWorldDirection(ray.ray.direction.clone());
      ray.near = view.camera.near / forward.dot(ray.ray.direction);
      ray.far = Infinity;
      const hits = [];
      egoMesh.traverseVisible(part => {
        if (part.isMesh && ![part.material].flat().every(mat => mat.transparent)) part.raycast(ray, hits);
      });
      hits.sort((a, b) => a.distance - b.distance);
      if (!hits.length) throw Error('The cowl covers more than the hood at ' + Math.round(s.x) + ', ' + Math.round(s.y));
      const part = hits[0].object;
      cowlHits.push([Math.round(s.x), Math.round(s.y), part.name || part.parent?.name || part.type]);
    }
  }
  const project = (item, height) => {
    const target = view.camera.position.clone().set(item.x, height, -item.y);
    const p = target.clone().project(view.camera);
    if (Math.abs(p.z) > 1) throw Error('Crossing outside the camera depth range');
    ray.setFromCamera(p, view.camera);
    const forward = view.camera.getWorldDirection(target.clone());
    ray.near = view.camera.near / forward.dot(ray.ray.direction);
    ray.far = target.distanceTo(ray.ray.origin);
    const hits = [];
    // Each opaque part keeps the pose used by its batch even when the source
    // mesh has left the camera layers. Test its triangles directly.
    egoMesh.traverseVisible(part => {
      if (part.isMesh && ![part.material].flat().every(mat => mat.transparent)) part.raycast(ray, hits);
    });
    if (hits.length) throw Error('Driven car obscures crossing at ' + height + ' m: ' + hits[0].object.name);
    const x = (1 + p.x) * innerWidth / 2, y = (1 - p.y) * innerHeight / 2;
    // The windshield pillars are opaque, but allow pointer events through.
    const inTrim = view.mode === 'hood' && trim.isPointInFill(
      new DOMPoint(x, y).matrixTransform(trim.getScreenCTM().inverse()));
    return [Math.round(x), Math.round(y), inTrim ? 'pillar' : document.elementFromPoint(x, y)?.id];
  };
  const points = [0.15, 0.95, 1.65].map(height => project(person, height));
  points.push(project(sign, 2.67));
  return { points, camera: view.mode, fov: view.camera.fov, cowl: cowlHits };
}"""


# A gamepad moves through the replay's controls, and B returns to the drive (main.js navigationRoot).
REPLAY_PAD = """() => {
  const { advance, lab, view } = window.__jev;
  const pad = { id: 'Test pad (STANDARD GAMEPAD)', index: 0, mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
  const press = i => {
    for (const pressed of [true, false]) { pad.buttons[i] = { value: Number(pressed), pressed }; advance(0.02); }
  };
  const [UP, LEFT, RIGHT, B] = [12, 14, 15, 1];
  const draw = view.render;
  view.render = () => {};
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad], configurable: true });
  try {
    advance(0.02);
    advance(0.02);
    lab.play.focus();
    press(UP);
    const from = Number(lab.slider.value);
    press(from ? LEFT : RIGHT);
    const scrubbed = document.activeElement === lab.slider && Number(lab.slider.value) === (from ? from - 1 : 1);
    press(B);
    const returned = !lab.reviewing;
    lab.rewind.click();
    return { scrubbed, returned, again: lab.reviewing };
  } finally {
    delete navigator.getGamepads;
    view.render = draw;
  }
}"""


# What the HUD covers of the car's own wheel, mirrors and cluster, from where their triangles land on screen.
SEAT_VIEW = """() => {
  const { view, egoMesh } = window.__jev;
  view.resize();
  view.camera.updateMatrixWorld();
  const canvas = document.querySelector('#view').getBoundingClientRect();
  const boxOf = name => {
    const part = egoMesh.getObjectByName(name), at = part.geometry.attributes.position;
    part.updateWorldMatrix(true, false);
    const xs = [], ys = [], p = view.camera.position.clone();
    for (let i = 0; i < at.count; i++) {
      p.fromBufferAttribute(at, i).applyMatrix4(part.matrixWorld).project(view.camera);
      xs.push(canvas.left + (1 + p.x) * canvas.width / 2);
      ys.push(canvas.top + (1 - p.y) * canvas.height / 2);
    }
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  // (by touch the map's credit is one line along the bottom edge, under the thumbs' controls)
  const touch = document.querySelector('#hud').dataset.touch === 'on';
  const panels = [...document.querySelectorAll(touch ? '#hud .panel' : '#hud .panel, #compact-credit')]
    .filter(e => e.checkVisibility() && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)');
  const over = name => {
    const box = boxOf(name);
    return panels.filter(e => {
      const r = e.getBoundingClientRect();
      return r.right > box.left && r.left < box.right && r.top < box.bottom && r.bottom > box.top;
    }).map(e => e.id || e.className);
  };
  const size = id => Math.round(document.querySelector(id).getBoundingClientRect().width);
  return { seat: document.querySelector('#hud').dataset.seat, wheel: over('steering-wheel'),
    mirrors: [...over('centre-mirror'), ...over('left-mirror')], cluster: over('instruments'),
    speed: size('#speed-readout'), limit: size('.cluster-limit'), mode: size('#drive-mode') };
}"""


# A drive with somewhere to go, 1.5 s along it: it is recorded, and can be finished.
START_DRIVE = """async () => {
  const { view, advance, map, world, setDestination } = window.__jev, { ego } = world;
  view.render = () => {};
  const far = p => Math.abs(Math.hypot(p.x - ego.x, p.y - ego.y) - 420);
  for (const p of [...map.intersections.values()].sort((a, b) => far(a) - far(b)).slice(0, 6)) {
    await setDestination([p.x, p.y]);
    if (world.route) break;
  }
  advance(1.5, 10);
}"""
OPEN_REPLAY = """() => {
  const { lab, recorder } = window.__jev;
  lab.update(recorder, performance.now());
  lab.openReplay(0);
}"""


def check_hud_views(browser, url):
    """What the HUD shows and covers in one drive, without drawing the street."""
    page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
    with checked_page(page):
        page.add_init_script(MANUAL_FRAMES)
        page.goto(url.rstrip("/") + "/?drive=manual&seed=1&quality=low", wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        page.evaluate(START_DRIVE)
        check_driver_seat(page)
        check_limit_change(page)
        check_covered_controls(page)
        check_settings_key(page)
        check_escape_from_replay(page)


def check_driver_seat(page):
    """The car's own cluster takes over the panel's figures, and the wheel and the mirrors stay clear."""
    page.evaluate("() => { window.__jev.view.setCamera('driver'); window.__jev.view.snapCamera = true; }")

    def seen():
        page.evaluate("window.__jev.advance(0.1, 10)")
        return page.evaluate(SEAT_VIEW)

    for width, height, touch in ((1440, 900, False), (1024, 768, False), (844, 390, True)):
        page.set_viewport_size({"width": width, "height": height})
        setting = page.locator("#touch-setting")
        setting.select_option("show" if touch else "hide", force=True)
        view = seen()
        assert view["seat"] == "on" and view["mode"] > 80, (width, view)
        assert not view["wheel"] and not view["mirrors"], (width, view)
        assert view["speed"] <= 1 and view["limit"] <= 1, (width, view)
        # A screen reader still finds both figures.
        for group, figure in (("#speed-readout", "#speed"), ("#limit-sign", "#limit")):
            assert page.locator(figure).text_content() in page.locator(group).aria_snapshot(), (width, group)
    # Upright, what the pilot says stands in the strip between the thumbs' buttons.
    page.set_viewport_size({"width": 390, "height": 844})
    seen()  # (the lens widens for a portrait window a frame later)
    view = seen()
    assert view["seat"] == "on" and not view["wheel"] and not view["mirrors"], view
    words = page.locator(".cluster-mode").bounding_box()
    strip = page.locator('.touch-controls [data-action="signalLeft"]').bounding_box()
    assert words["y"] + words["height"] <= strip["y"] + strip["height"] + 1, (words, strip)
    page.set_viewport_size({"width": 1440, "height": 900})
    page.locator("#touch-setting").select_option("hide", force=True)
    # The sign returns for what the car's own does not say.
    zone = page.evaluate("""() => {
      const sign = document.querySelector('#limit-sign');
      sign.classList.add('zone');
      const { width } = sign.getBoundingClientRect();
      sign.classList.remove('zone');
      return width;
    }""")
    assert zone > 40, zone
    # More contrast keeps the panel whole, and so do the replay's controls, which cover the car's cluster.
    page.emulate_media(contrast="more")
    whole = seen()
    assert whole["seat"] == "off" and whole["speed"] > 80 and whole["limit"] > 40, whole
    page.emulate_media(contrast="no-preference")
    assert seen()["seat"] == "on"
    page.evaluate(OPEN_REPLAY)
    replay = seen()
    assert replay["seat"] == "off" and replay["speed"] > 80, replay
    page.evaluate("window.__jev.lab.live()")
    # The warning is never cut, in this view or any other.
    for camera in ("driver", "chase"):
        page.evaluate("camera => window.__jev.view.setCamera(camera)", camera)
        for _ in range(6):  # (the glide between them)
            page.evaluate("window.__jev.advance(0.1, 10)")
        assert seen()["seat"] == ("on" if camera == "driver" else "off")
        fits = page.evaluate("""() => {
          const warning = document.querySelector('#speed-warning'), was = [warning.hidden, warning.textContent];
          warning.hidden = false;
          warning.textContent = '12 km/h over the limit';
          const fits = warning.clientWidth > 80 && warning.scrollWidth <= warning.clientWidth;
          [warning.hidden, warning.textContent] = was;
          return fits;
        }""")
        assert fits, camera
    # Photo mode sits there too, and hands back the view it was opened from.
    page.evaluate("window.__jev.photo.enter()")
    page.locator('[data-photo-camera="driver"]').click()
    for _ in range(6):
        page.evaluate("window.__jev.advance(0.1, 10)")
    seat = "() => [window.__jev.view.mode, window.__jev.egoMesh.getObjectByName('steering-wheel').visible]"
    assert page.evaluate(seat) == ["driver", True]
    page.evaluate("window.__jev.photo.exit()")
    assert page.evaluate("window.__jev.view.mode") == "chase"


# The controls Tab still reaches though an open panel lies over their middle.
COVERED = """() => {
  const panels = ['#settings', '[data-map-view="overview"]', '#insights'].map(p => document.querySelector(p)).filter(Boolean);
  const targets = ':is(#hud, #touch-controls) :is(a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"]))';
  return [...document.querySelectorAll(targets)].filter(control => {
    const r = control.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (!r.width || !r.height || !control.checkVisibility() || control.closest('[inert]')) return false;
    const over = document.elementFromPoint(x, y);
    return over && !control.contains(over) && panels.some(panel => panel.contains(over) && !panel.contains(control));
  }).map(control => control.id || control.className);
}"""


# (a sheet slides in, and what it covers is known once it rests)
SHEET_AT_REST = """() => Promise.allSettled(document.querySelector('#hud').getAnimations({ subtree: true })
  .filter(animation => animation.animationName === 'sheet-in').map(animation => animation.finished))"""


def check_limit_change(page):
    """The limit it was is large enough to read, and moves neither the new one nor the panel."""
    for width, height, text in ((1440, 900, 100), (844, 390, 100), (390, 844, 100), (390, 844, 150)):
        page.set_viewport_size({"width": width, "height": height})
        found = page.evaluate(
            """text => {
          const q = s => document.querySelector(s), sign = q('#limit-sign'), was = q('#limit-was');
          const kept = [document.body.className, document.body.style.getPropertyValue('--ui-scale')];
          document.body.classList.toggle('ui-scaled', text > 100);
          document.body.style.setProperty('--ui-scale', text / 100);
          const box = e => e.getBoundingClientRect(), before = box(sign).height;
          sign.classList.add('limit-changed'); was.hidden = false; was.textContent = 'was 100';
          const words = document.createRange(); words.selectNodeContents(was);
          const number = document.createRange(); number.selectNodeContents(q('#limit'));
          const zoom = box(was).height / was.offsetHeight, w = words.getBoundingClientRect(), s = box(sign);
          const found = { size: parseFloat(getComputedStyle(was).fontSize) * zoom, grown: box(sign).height - before,
            inside: w.left >= s.left && w.right <= s.right, clear: box(was).bottom <= number.getBoundingClientRect().top + 4 };
          sign.classList.remove('limit-changed'); was.hidden = true;
          document.body.className = kept[0]; document.body.style.setProperty('--ui-scale', kept[1]);
          return found;
        }""",
            text,
        )
        assert found["size"] >= 9.9 and abs(found["grown"]) <= 2, (width, text, found)
        assert width > 1100 or (found["inside"] and found["clear"]), (width, text, found)
    page.set_viewport_size({"width": 1440, "height": 900})


def check_map_credits(page):
    """The two Kitsilano credits fit and remain separate links, even on a rotated phone."""
    credits = page.locator(".minimap-footer .note > a:visible, #compact-credit a:visible")
    links = credits.evaluate_all("""links => links.map(a => {
      const r = a.getBoundingClientRect();
      const inside = r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return [a.textContent, a.href, inside && a.contains(hit)];
    })""")
    assert links == [
        ["© OpenStreetMap contributors", "https://www.openstreetmap.org/copyright", True],
        ["Vancouver (OGL)", "https://opendata.vancouver.ca/pages/licence/", True],
    ], (page.viewport_size, links)


def check_covered_controls(page):
    """What Settings, the full map or Insights lies over can't take the focus; Rewind and Finish stay in reach."""
    hud = page.locator("#hud")

    def check_open(panel):
        page.locator(panel).wait_for(state="visible")
        page.evaluate(SHEET_AT_REST)
        page.evaluate(FRAMES, 3)
        covered = page.evaluate(COVERED)
        assert not covered, (page.viewport_size, panel, covered)

    in_reach = """id => {
      const button = [...document.querySelectorAll(id)].find(b => b.checkVisibility());
      if (!button || button.closest('[inert]')) return false;
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }"""
    for width, height in ((1440, 900), (1280, 720), (1024, 768), (900, 1000), (390, 844), (844, 390)):
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate(FRAMES, 2)
        check_map_credits(page)
        for toggle, panel, close in (
            ("#settings-toggle", "#settings", "#settings-close"),
            ("#map-view-toggle", '[data-map-view="overview"]', "#map-view-toggle"),
        ):
            page.evaluate("id => document.querySelector(id).click()", toggle)
            check_open(panel)
            if toggle == "#map-view-toggle":
                assert not page.locator(".minimap-footer .parcel-credit").is_visible()
                credit = "Contains information licensed under the Open Government Licence – Vancouver."
                assert page.locator("#map-note").inner_text().endswith(credit)
            if toggle == "#map-view-toggle" and width > 760 and height > 500:
                assert page.evaluate(in_reach, ".replay-heading button"), (width, height)
                if width != 1024:
                    assert page.evaluate(in_reach, "#insights-finish"), (width, height)
                else:  # (in the Menu there, which puts the map away; and the map the Menu)
                    page.locator("#compact-menu").click()
                    page.evaluate(FRAMES, 3)
                    assert page.evaluate(in_reach, "#compact-finish"), (width, height)
                    page.locator("#compact-map").click()
                    check_open(panel)
                    assert hud.get_attribute("data-tools") == "closed" and hud.get_attribute("data-map") == "overview"
                    continue  # Opening Insights below must close the compact map.
            page.evaluate("id => document.querySelector(id).click()", close)
            page.evaluate(FRAMES, 3)
        page.evaluate("window.__jev.insights.open('pilot')")
        check_open("#insights-body")
        assert hud.get_attribute("data-insights") == "open" and hud.get_attribute("data-map") == "follow"
        if width == 390:  # The portrait sheet covers the map credit at the bottom of the screen.
            assert page.locator("#compact-credit a[inert]").count() == 2
        page.evaluate("window.__jev.insights.close()")
        page.evaluate(FRAMES, 3)
        assert not page.locator("#hud :is(button, a)[inert]").count(), (width, height)
    # Closing the map with the keyboard returns to the button it covered.
    toggle = page.locator("#compact-map")
    toggle.press("Enter")
    page.evaluate(FRAMES, 3)
    assert page.locator("#minimap:focus").count() == 1
    page.keyboard.press("Escape")
    assert page.locator("#compact-map:focus").is_visible()
    page.set_viewport_size({"width": 1440, "height": 900})


def check_settings_key(page):
    """G opens Settings with the focus in it, and the focus goes back as it closes."""
    page.locator("#view").focus()
    page.keyboard.press("g")
    assert page.locator('#settings [role="tab"]:focus').get_attribute("aria-selected") == "true"
    page.keyboard.press("g")
    assert not page.locator("#settings").is_visible() and page.locator("#view:focus").count() == 1
    page.keyboard.press("g")
    page.keyboard.press("Escape")
    assert not page.locator("#settings").is_visible() and page.locator("#view:focus").count() == 1


def check_escape_from_replay(page):
    """Escape closes what lies over a replay first, then returns to the drive."""
    page.evaluate(OPEN_REPLAY)
    page.locator(".replay-controls button").first.focus()
    page.keyboard.press("g")
    page.keyboard.press("Escape")
    assert not page.locator("#settings").is_visible() and page.evaluate("window.__jev.lab.reviewing")
    page.keyboard.press("Escape")
    assert not page.evaluate("window.__jev.lab.reviewing || window.__jev.world.paused")
    assert page.get_by_role("button", name="Rewind", exact=True).evaluate("el => el === document.activeElement")


def check_drive_replay(browser, url, shots=None):
    page = browser.new_page(viewport={"width": 960, "height": 600}, bypass_csp=True)
    page.add_init_script(MANUAL_FRAMES)
    with checked_page(page):
        path = "/?showcase=crossing&weather=rain&time=night&quality=high"
        page.goto(url.rstrip("/") + path, wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        result = page.evaluate(REPLAY_CROSSING)
        print(f"West 8th replay {result}", flush=True)
        live, coast, held, after = (result[key] for key in ("live", "coasting", "held", "after"))
        assert result["indicators"] == [[False] * 3, [True] * 3], result
        assert live["braking"] and live["crossing"] and live["lit"] and live["ax"] < -1, live
        assert not coast["braking"] and coast["crossing"] and not coast["lit"], coast
        assert live | {"mode": "REPLAY"} == held == result["again"], result
        assert held | {"wheelMetres": after["wheelMetres"]} == after, after
        assert abs(after["wheelMetres"] - held["speed"] * 0.08) < 1e-6, after
        assert abs(result["step"]["t"] - 10) < 1e-5, result
        assert page.locator("#slider").is_visible()
        for camera in ("chase", "hood"):
            if camera == "hood":
                for _ in range(2):
                    page.locator("#camera-view").click()
                page.evaluate("() => { window.__jev.view.snapCamera = true; }")  # (time stands still here)
            for width, height in ((1280, 600), (1024, 768), (960, 600), (390, 844)):
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate("() => { window.__jev.view.resize(); window.__jev.advance(0); }")
                projection = page.evaluate(REPLAY_PERSON)
                print(f"Crossing and sign at {width} × {height} {projection}", flush=True)
                assert projection["camera"] == camera and all(p[2] == "view" for p in projection["points"]), projection
                assert len(projection["cowl"]) == (13 if camera == "hood" else 0), projection
                for selector in ("#brake-status", "#pedestrian-status"):
                    assert page.locator(selector).is_visible(), (camera, selector)
                if shots:
                    page.screenshot(path=Path(shots) / f"replay-{width}-{camera}.jpg", quality=92)

        # Live and review are independent, even if both use the inspector.
        def paths_visible():
            return page.evaluate("""() => {
                const {overlays} = window.__jev;
                return [document.querySelector("#show-candidates").checked,
                  !!overlays.candidateMeshes.length, !!overlays.routeMesh];
            }""")

        candidates = page.locator("#show-candidates")
        assert paths_visible() == [True, True, True]
        candidates.evaluate("el=>el.click()")
        assert paths_visible() == [False, False, True]
        page.get_by_role("button", name="Return to drive").click()
        assert paths_visible() == [False, False, True]
        candidates.evaluate("el=>el.click()")
        assert paths_visible() == [True, True, True]
        rewind = page.get_by_role("button", name="Rewind", exact=True)
        # The same button changes action. A double click should still enter replay once.
        rewind.dblclick()
        assert paths_visible() == [False, False, True]
        assert page.locator("#slider").is_visible()
        assert page.get_by_role("button", name="Play replay").evaluate("el => el === document.activeElement")
        pad = page.evaluate(REPLAY_PAD)
        assert pad == {"scrubbed": True, "returned": True, "again": True}, pad
        # Holding Enter across the move from Rewind to Play must leave the
        # first frame paused. A fresh press can still start playback.
        page.get_by_role("button", name="Return to drive").press("Enter")
        assert paths_visible() == [True, True, True]
        rewind.focus()
        page.keyboard.down("Enter")
        page.keyboard.down("Enter")
        page.keyboard.up("Enter")
        assert page.get_by_role("button", name="Play replay").evaluate("el => el === document.activeElement")
        page.keyboard.down("Enter")
        assert page.get_by_role("button", name="Pause replay").is_visible()
        # Keep Enter held across the transfer of focus to Reload graphics.
        lost = page.evaluate("""() => {
          const {lab, view} = window.__jev;
          const ext = view.renderer.getContext().getExtension('WEBGL_lose_context');
          if (!ext) return null;
          ext.loseContext();
          return {index: lab.slider.value};
        }""")
        if lost:
            recovery = page.get_by_role("button", name="Reload graphics")
            recovery.wait_for(state="visible", timeout=10_000)
            assert recovery.evaluate("el => document.activeElement === el")
            page.keyboard.down("Enter")
        page.keyboard.up("Enter")
        if lost:
            page.locator("#view").focus()
            page.keyboard.press("Space")
            assert page.evaluate(
                """index => {
              const {lab, view, world, advance} = window.__jev;
              lab.slider.focus();
              advance(0.1);
              return view.renderer.getContext().isContextLost() && lab.replay.inert &&
                document.activeElement === view.canvas && lab.slider.value === index &&
                lab.reviewing && !lab.playing && world.paused;
            }""",
                lost["index"],
            )
            print("WebGL loss stopped replay and blocked seek, Space and held Enter", flush=True)


def check_bus_view(browser, url, shots=None):
    page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, bypass_csp=True)
    page.add_init_script(MANUAL_FRAMES)
    with checked_page(page):
        page.goto(url.rstrip("/") + BUS_URL, wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        page.evaluate(BUS_APPROACH)
        # Keep a real notice on screen through the viewport changes. The
        # startup notice used to expire partway through slower runs.
        page.evaluate("""async () => {
            const { hud, fleet, world, autopilot } = window.__jev;
            const { default: feature } = await import('/js/sim/features/school-buses.js');
            const warning = feature.notice.read(world,autopilot,null,null,fleet);
            hud.showBadge(warning?.text ?? 'SCHOOL BUS · RED LIGHTS FLASHING · STOP', 'safety', 120000, 2);
        }""")
        cases = [
            (390, 844, 100, "standard"),
            (320, 568, 100, "standard"),
            (568, 320, 100, "standard"),
            (844, 390, 100, "standard"),
            (600, 960, 100, "large"),
            (640, 400, 100, "compact"),
            (740, 360, 100, "compact"),
            (844, 390, 150, "standard"),
            (320, 568, 150, "standard"),
            (375, 667, 150, "standard"),
            (768, 1024, 150, "standard"),
            (1024, 1366, 150, "standard"),
            (390, 844, 150, "standard"),
        ]
        for width, height, size, controls in cases:
            page.set_viewport_size({"width": width, "height": height})
            page.evaluate("size => window.__jev.touch.setSize(size)", controls)
            if size == 150:
                page.locator('select[id^="a11y-"][id$="-text"]').select_option(str(size), force=True)
                page.locator("#left-handed-touch").evaluate("el => { if (!el.checked) el.click() }")
            # Deliver this rotation's media-query events before sampling
            # the notice. Geometry alone can reflect the previous dock.
            page.evaluate("new Promise(resolve => requestAnimationFrame(resolve))")
            result = page.evaluate(BUS_VIEW)
            check_map_credits(page)
            if shots and width in (320, 390, 568, 844):
                page.evaluate("window.__jev.view.render(0)")
                page.screenshot(path=Path(shots) / f"school-bus-{width}-{size}.jpg", quality=90)
            print(f"School bus at {width} × {height}, {size}% {result}", flush=True)
            assert abs(result["time"] - 6) < 0.001 and result["inside"]
            assert page.locator("#badge .badge-repeat").evaluate(
                "el => el.textContent.trim() === '×2' && el.offsetHeight < parseFloat(getComputedStyle(el).fontSize) * 2"
            ), (width, height, size)
            if width == 320 and size == 150:
                assert page.locator("#hud-left #badge").evaluate("el => getComputedStyle(el).zoom === '1'")
                assert page.locator("#hud-left").evaluate("el => getComputedStyle(el).zoom === '1.5'")
            assert page.evaluate("""() => {
              const bounds = id => document.getElementById(id).getBoundingClientRect();
              return bounds('speed-readout').left >= bounds('limit-sign').right &&
                (!bounds('drive-mode').width || bounds('speed-readout').right <= bounds('drive-mode').left) &&
                bounds('badge').bottom <= innerHeight;
            }"""), (width, height, size)
            assert not result["blocked"] and not result["missing"] and result["hit"] == "view", result
            assert page.locator("#nav").evaluate(
                "el => el.textContent === 'Continue' && el.scrollWidth <= el.clientWidth"
            ), (width, height, size)
            check_instruments(page)
            if width == 640:
                for w, h in ((960, 700), (1024, 768), (1060, 850)):
                    page.set_viewport_size({"width": w, "height": h})
                    check_instruments(page)
                page.set_viewport_size({"width": width, "height": height})
            if width > height:
                for focus in [False, True]:
                    page.evaluate("focus => window.__jev.extras.setFocusMode(focus, false)", focus)
                    toggle = page.locator("#compact-map")
                    toggle.tap(timeout=5000)
                    assert page.locator("#minimap:focus").is_visible()
                    assert toggle.get_attribute("aria-label") == "Close map"
                    assert page.evaluate("""() => {
                      const box = id => document.getElementById(id).getBoundingClientRect();
                      const close = box("map-view-toggle"), m = box("minimap");
                      const at = r => document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
                      return document.getElementById("map-view-toggle").contains(at(close)) && m.width > 100 &&
                        m.top >= 0 && m.right <= innerWidth && m.top + m.height / 2 < innerHeight && at(m).id === "minimap";
                    }"""), (width, height, size, focus)
                    page.locator("#map-view-toggle").tap(timeout=5000)
                    assert not page.locator("#minimap").is_visible()
                page.evaluate("window.__jev.extras.setFocusMode(false, false)")
        assert page.evaluate("document.body.classList.contains('left-handed-touch')")
        assert page.evaluate("getComputedStyle(document.querySelector('#hud-left')).zoom") == "1.5"
        position = page.locator("#notice-position")
        position.select_option("top", force=True)
        assert page.locator("#hud-left #badge").evaluate("el => getComputedStyle(el).zoom === '1'")
        top = page.evaluate(BUS_VIEW)
        assert not top["blocked"] and not top["missing"], top
        position.select_option("auto", force=True)
        summary = page.locator(".challenge-banner summary")
        assert summary.inner_text() == "Stop for the school bus"
        summary.click()
        assert "check for children" in page.locator(".challenge-banner").inner_text()
        summary.click()
        page.locator("#compact-menu").click()
        assert page.locator("#settings-toggle").is_visible()
        assert page.locator("#compact-finish").is_visible()
        page.locator("#menu-close").tap(timeout=5000)
        page.locator("#compact-map").click()
        assert page.locator("#minimap:focus").is_visible()
        page.locator("#map-view-toggle").tap(timeout=5000)
        assert not page.locator("#minimap").is_visible()
        page.locator("#compact-map").click()
        page.keyboard.press("Escape")
        assert page.locator("#compact-map:focus").is_visible() and not page.locator("#minimap").is_visible()
        # A thumb can drift across the canvas as the deck moves between taps.
        page.locator(".touch-more").tap()
        rect = page.locator('.touch-tray [data-action="rewind"]').bounding_box()
        x, y = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2
        page.touchscreen.tap(x, y)
        # Wait for the deck to move. A fixed delay plus browser latency can exceed the double-tap window.
        page.locator("#slider").wait_for(state="visible")
        page.touchscreen.tap(x - 20, y)
        assert page.get_by_role("button", name="Play replay").evaluate("el => el === document.activeElement")
        assert page.locator("#camera-view").is_visible()
        assert not page.locator("#touch-controls").is_visible()
        # Return to drive opens under the thumb, where the second tap of a double tap is ignored (380 ms).
        page.wait_for_timeout(400)
        page.get_by_role("button", name="Return to drive").click()
        assert not page.locator("#slider").is_visible()
        assert page.locator("#touch-controls").is_visible()


# Short drives, a screen lock the browser can refuse or delay, and a share sheet. A page that says it is
# hidden stands in for a locked screen. (Only a script like this one can shorten the check, and it says so.)
DEVICE_CHECK = """{
  globalThis.__deviceCheckSeconds = { warm: 1, short: 3, long: 4 };
  const asked = (globalThis.__asked = { locks: 0, released: [], shared: [], refuseShare: true });
  // As in MANUAL_FRAMES, hold only the app's first request. Here the real loop resumes on demand.
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = callback => {
    if (!window.__jev?.advance) return raf.call(window, callback);
    window.requestAnimationFrame = raf;
    asked.draw = () => raf.call(window, callback);
    return 0;
  };
  const store = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    if (key === 'jev-fsd-device-check') {
      if (asked.crashed) return; // A killed tab gets no chance to save on its way out.
      if (asked.full) throw new DOMException('Storage full', 'QuotaExceededError');
      const saved = JSON.parse(value);
      if (saved.running) asked.firstLeg ??= saved;
    }
    return store.call(this, key, value);
  };
  const request = async () => {
    const id = asked.locks++;
    if (id === 0 && !asked.allow) {
      if (!asked.delay) throw new DOMException('Low battery', 'NotAllowedError');
      await new Promise(resolve => { asked.grant = resolve; });
    }
    const lock = new EventTarget();
    lock.release = async () => {
      asked.released.push(id);
      lock.dispatchEvent(new Event('release'));
    };
    return lock;
  };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
  navigator.canShare = ({ files }) => files[0].name.endsWith('.txt');
  navigator.share = async ({ files: [file] }) => {
    if (asked.refuseShare) throw new DOMException('Permission denied', 'NotAllowedError');
    asked.shared.push([file.name, file.type, await file.text()]);
  };
}"""

LOCK_SCREEN = """() => new Promise((resolve, reject) => {
  const giveUp = performance.now() + 120_000;
  const wait = () => {
    const title = document.querySelector('#device-check-title').textContent;
    if (performance.now() > giveUp) return reject(new Error(`No second drive to interrupt: ${title}`));
    if (!title.startsWith('2 of 3') || window.__jev.world.paused) return requestAnimationFrame(wait);
    const at = new Date().toISOString();
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    resolve(at);
  };
  wait();
})"""


def check_device_check(browser, url):
    """The device check on a phone: a refused screen lock, a locked screen, a reload, and the result it shares."""
    page = browser.new_page(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, accept_downloads=True, bypass_csp=True
    )
    page.add_init_script(DEVICE_CHECK)
    check = page.get_by_role("dialog")
    button = lambda name: check.get_by_role("button", name=name, exact=True)  # noqa: E731

    def ready():
        page.wait_for_selector(".device-check[open]", timeout=240_000)
        page.evaluate("window.__asked.draw()")
        page.wait_for_function("!!window.__jev.view.frameStats.startup", polling=100, timeout=240_000)
        page.evaluate("() => { window.__jev.view.render = () => {}; }")

    def state(name):
        page.wait_for_selector(f'.device-check[data-state="{name}"]', timeout=120_000)
        for width, height in [(320, 568), (390, 844)] if name != "driving" else []:
            page.set_viewport_size({"width": width, "height": height})
            assert check.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), (name, width)
        return check.inner_text()

    def save():
        with page.expect_download() as download:
            button("Save").tap()
        assert "Download requested. Check that the file was saved." in check.inner_text()
        return Path(download.value.path())

    with checked_page(page):
        # Whatever else the address asks for, the drive is the same one.
        page.goto(
            url.rstrip("/") + "/?check=1&map=victoria&seed=9&traffic=0&weather=snow&quality=ultra&adaptive=1",
            wait_until="domcontentloaded",
        )
        page.wait_for_selector(".device-check[open]", timeout=240_000)
        assert page.evaluate("""() => {
          const { world, fleet, view, autopilot } = window.__jev;
          return [document.querySelector('#current-city').textContent, Number(world.seed), world.weather,
            fleet.vehicles.length > 0, view.quality, view.mode, autopilot.brainName, world.paused, world.t];
        }""") == ["Kitsilano, Vancouver", 1, "dry", True, "low", "chase", "rules", True, 0]
        first = state("start")
        assert "30 frames a second on Low" in first and "Nothing is uploaded" in first, first
        assert page.evaluate("document.activeElement.id") == "device-check-title"
        page.keyboard.press("Tab")
        assert button("Start").evaluate("el => el === document.activeElement")
        # The gesture must request the screen lock immediately, but the drive waits for the first picture.
        page.evaluate("window.__asked.allow = true")
        page.keyboard.press("Enter")
        assert check.get_attribute("data-state") == "starting"
        assert page.evaluate("""() => {
          const { world, view } = window.__jev;
          return window.__asked.locks === 1 && !window.__asked.firstLeg && !view.frameStats.startup && world.paused;
        }""")
        ready()
        sample = check_startup_sample(page)
        assert sample["paused"] is True and sample["quality"]["quality"] == "low"
        assert "1 of 3" in state("driving") and not page.evaluate("window.__jev.view.frameStats.visible")
        first_leg = page.evaluate("window.__asked.firstLeg")
        assert first_leg["running"] == "low" and first_leg["startup"]["timing"] == sample

        hidden_at = page.evaluate(LOCK_SCREEN)
        text = state("interrupted")
        hidden_by = page.evaluate("new Date().toISOString()")
        assert "screen locked" in text and "Kept: Low graphics" in text, text
        assert page.evaluate("window.__jev.world.paused && window.__asked.locks === 1")
        assert page.evaluate("window.__asked.released") == [0]

        # The disk fills up on the retry. A partial result must still be available before leaving this page.
        page.evaluate("window.__asked.full = true")
        button("Try this drive again").tap()
        assert "only on this page" in state("driving")
        button("Stop").tap()
        assert "only on this page" in state("interrupted")
        assert button("Try this drive again").is_visible()
        button("See the result so far").tap()
        assert "only on this page" in state("result") and button("Copy").is_visible()
        partial = json.loads(save().read_text())
        assert [run["leg"] for run in partial["runs"]] == ["low"]
        assert len(partial["check"]["interruptions"]) == 2

        # Space is available again, but this time the tab closes in the middle of the drive.
        page.evaluate("window.__asked.full = false")
        button("Finish the missing drives").tap()
        page.wait_for_function("window.__jev.world.t > 0.5 && !window.__jev.world.paused", timeout=120_000)
        page.evaluate("window.__asked.crashed = true")
        page.reload(wait_until="domcontentloaded")
        ready()
        text = state("interrupted")
        reloaded, closed_by = page.evaluate(
            "[new Date(performance.timeOrigin).toISOString(), new Date().toISOString()]"
        )
        assert "High graphics" in text and "Kept: Low graphics" in text, text
        page.evaluate("window.__asked.delay = true")
        button("Try this drive again").tap()
        assert "would not keep the screen on" in state("refused")
        assert check.get_by_role("alert").count() == 1 and page.evaluate("window.__jev.world.t") == 0
        button("Ask again").tap()
        assert "2 of 3" in state("driving")
        # The first grant arrives after timeout, while the second lock is in use.
        page.evaluate("window.__asked.grant()")
        assert page.evaluate("window.__asked.released") == [0]
        text = state("result")
        assert text.startswith("Not valid evidence") and text.count("not valid evidence") == 3, text
        assert "shortened for a test" in text and "Nothing is uploaded" in text, text
        assert "3 earlier interruptions" in text and "only on this page" not in text, text
        check_startup_panel(check, sample)
        check.get_by_role("textbox").fill("Test phone, plugged in")
        saved = save()
        document = json.loads(saved.read_text())
        assert document["format"] == "openstreetdrive-timing/1" and document["summary"][0] == "Not valid evidence"
        about = document["check"]
        assert (about["device"], about["verdict"], about["page_loads"]) == ("mobile", "invalid", 2), about
        events = about["interruptions"]
        causes = [(event["leg"], event["reason"]) for event in events]
        assert causes == [("high", "hidden"), ("high", "stopped"), ("high", "closed")], events
        assert events[:2] == partial["check"]["interruptions"], events
        assert all(set(event) == {"leg", "reason", "at"} for event in events), events
        assert page.evaluate(
            """events => events.every(({at}) => typeof at === 'string' && Number.isFinite(Date.parse(at))
              && new Date(at).toISOString() === at)""",
            events,
        ), events
        assert hidden_at <= events[0]["at"] <= hidden_by <= events[1]["at"] <= reloaded, events
        assert reloaded <= events[2]["at"] <= closed_by, events
        assert document["startup"]["timing"] == sample
        runs = document["runs"]
        assert [run["timing"]["quality"]["quality"] for run in runs] == ["low", "high", "low"]
        assert all(run["shortened"] and run["notes"] == "Test phone, plugged in" for run in runs)
        assert all((run["seed"], run["traffic"], run["driver"]) == (1, 40, "rules") for run in runs)
        # (the same simulated start, however many frames each setting took to reach it)
        starts = [run["drive"]["from_t"] for run in runs]
        assert max(starts) - min(starts) < 0.1 and min(starts) >= 1, starts
        frame_spikes.rank(argparse.Namespace(files=[saved]))

        button("Share").tap()
        check.get_by_text("Sharing did not work.", exact=False).wait_for()
        page.evaluate("window.__asked.refuseShare = false")
        button("Share").tap()
        check.get_by_text("Shared.", exact=True).wait_for()
        [[name, kind, body]] = page.evaluate("window.__asked.shared")
        assert (name, kind) == ("openstreetdrive-device-check.txt", "text/plain") and json.loads(body) == document

        # A restored result describes the completed drive without requesting another lock.
        assert about["screen_lock"] == "held" and page.evaluate("window.__asked.released") == [0, 1]
        page.reload(wait_until="domcontentloaded")
        ready()
        state("result")
        restored = json.loads(save().read_text())
        assert restored["check"] == about | {"page_loads": 3}, restored["check"]
        assert restored["startup"]["timing"] == sample
        assert page.evaluate("window.__asked.locks") == 0

        # Power and cache notes and the interruption history belong to the previous run.
        button("Start over").tap()
        state("start")
        page.evaluate("window.__asked.full = true")
        button("Start").tap()
        state("refused")
        button("Start anyway").tap()
        text = state("result")
        assert "only on this page" in text and "earlier interruptions" not in text, text
        assert check.get_by_role("textbox").input_value() == ""
        clean = json.loads(save().read_text())
        assert clean["check"]["interruptions"] == [] and len(clean["runs"]) == 3

        # Lost graphics require a reload, which cannot carry on a drive with storage still full.
        button("Start over").tap()
        state("start")
        button("Start").tap()
        assert "1 of 3" in state("driving")
        page.evaluate("window.__jev.view.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))")
        text = state("interrupted")
        assert "only on this page" in text and button("Reload and start over").is_visible(), text
        assert not button("Reload and carry on").is_visible()
