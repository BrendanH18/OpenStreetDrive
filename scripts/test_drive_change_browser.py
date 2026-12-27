"""Check in Chromium that another drive on the open street is the drive a page of its own would have.

A challenge, a retry or a free drive on the map already open takes the last one's place without the page loading
again (static/js/main.js changeDrive). Its traffic, its scene and its page must be those of a page opened on its
address, Back and Forward must go where they would, and a page must hold no more after many drives than after a few.

Usage: sfw uv run --locked --with playwright==1.65.3 python scripts/test_drive_change_browser.py --url http://127.0.0.1:8322
(the app must be running at --url)
"""

import argparse
import sys
import traceback

from browser_driving_view import MANUAL_FRAMES
from test_shader_precompile_browser import launch

TIMEOUT_MS = 60_000
MAP = "kitsilano"
# Everything goes to the graphics card but the drawing itself, which is all that software WebGL is slow at.
DRAW_NOTHING = """{
  const none = () => {};
  const gl = WebGL2RenderingContext.prototype;
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"])
    gl[name] = none;
  const getExtension = gl.getExtension;
  gl.getExtension = function (name) {
    const extension = getExtension.call(this, name);
    if (extension && name === "WEBGL_multi_draw")
      for (const key in extension) if (typeof extension[key] === "function") extension[key] = none;
    return extension;
  };
}"""
# (a page that is loaded again forgets this)
MARK = "() => { window.__page = 'the first'; }"
CLICK = """href => {
  const link = Object.assign(document.createElement("a"), { href });
  document.body.append(link);
  link.click();
  link.remove();
}"""
# Where the simulation, the scene and the page are after `seconds` more of the drive.
STATE = """async ([seconds, settled]) => {
  const { worldDigest, decisionFingerprint } = await import("/js/sim/determinism.js");
  const app = window.__jev, { world, autopilot, view, fleet } = app;
  // (not 60 frames a second: each would end just where a step does, and rounding would decide if it is taken)
  app.advance(seconds, 59.3);
  const scene = {};
  for (const child of view.scene.children) {
    const name = child.name || child.type;
    if (name.startsWith("moving traffic")) continue; // (cars share draws by what the camera has been near)
    // (the page keeps these two between drives: what shows of them is the drive's)
    const kept = ["Snow on the roofs", "overlays"].includes(name);
    let objects = 0;
    child[kept ? "traverseVisible" : "traverse"](() => objects++);
    const row = (scene[name] ??= [0, 0]);
    row[0]++;
    // (what is only made once it is near enough to see has come by the end)
    if (settled || kept) row[1] += objects;
  }
  const text = [];
  const read = element => {
    if (["SCRIPT", "STYLE", "CANVAS", "TEMPLATE"].includes(element.tagName) || element.hidden) return;
    if (element.ariaLive && element.parentElement === document.body) return; // (a drive opened here says its name)
    if (element.id === "badge") return; // (a notice goes by the wall clock)
    if (getComputedStyle(element).display === "none") return;
    const own = [...element.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).filter(Boolean).join(" ");
    const kept = ["checked", "disabled", "inert", "value"].filter(n => element[n] && element.tagName !== "LI");
    const classes = [...element.classList].sort().join(".");
    text.push(`${element.tagName}#${element.id}.${classes} ${own} ${kept.map(n => `${n}=${element[n]}`).join(" ")}`);
    for (const child of element.children) read(child);
  };
  read(document.body);
  // (and what is folded away: the city's switches, and what has been noticed so far)
  text.push(`switches ${[...document.querySelectorAll("#feature-switches input")].map(s => Number(s.checked)).join("")}`);
  for (const { text: said, count } of app.hud.noticeLog.entries) text.push(`noticed ${said} ${count}`);
  // (every car wears this drive's snow, those that arrive later too)
  const snow = new Set();
  view.scene.traverse(({ material }) => {
    for (const m of [material].flat()) if (m?.userData.surface === "car") snow.add(m.userData.snow.value);
  });
  const dressed = {}; // (how many wear what)
  view.scene.traverse((o) => {
    if (!o.userData.neck) return;
    const who = `${o.parent.name || "on foot"} ${o.userData.season}`;
    dressed[who] = (dressed[who] ?? 0) + 1;
  });
  const decision = autopilot.lastDecision;
  return {
    world: worldDigest(world).parts,
    decision: decision ? decisionFingerprint(decision) : null,
    pilot: [autopilot.brainName, autopilot.enabled, JSON.stringify(autopilot.totals)],
    drive: app.drive && JSON.stringify([app.drive.title, app.drive.driver, app.drive.distance, app.drive.incidents]),
    sight: [world.visibility.night, world.visibility.range],
    sky: [view.renderer.toneMappingExposure, view.atmosphere?.name ?? null, view.scene.background?.getHexString?.() ?? null, view.camera.position.toArray().map(m => m.toFixed(6))],
    snow: [...snow],
    dressed,
    vehicles: fleet.vehicles.length,
    scene,
    text,
    title: document.title,
  };
}"""
WHERE = """() => {
  const app = window.__jev;
  return {
    kept: window.__page === "the first",
    address: location.search,
    title: document.title,
    drive: app.drive?.title ?? null,
    finished: app.drive?.finished ?? null,
    t: app.world.t,
    paused: app.world.paused,
    screen: app.lab.view,
    open: [...document.querySelectorAll("dialog[open]")].map(d => d.className),
    banners: document.querySelectorAll(".challenge-banner").length,
    examiner: document.querySelectorAll(".road-test-start, .examiner-subtitle").length,
    seed: document.querySelector("#world-seed").value,
    traffic: document.querySelector("#traffic-density").value,
    locked: document.querySelector("#world-seed").disabled,
    focus: document.activeElement.id || document.activeElement.className,
    inert: document.querySelector("#hud").inert || document.querySelector("#view").inert,
  };
}"""


class Street:
    """One tab, with the street of an address on it."""

    def __init__(self, browser, url, manual=True):
        self.url, self.errors = url, []
        # (the app's content security policy forbids the eval Playwright's helpers use)
        self.context = browser.new_context(viewport={"width": 1280, "height": 800}, bypass_csp=True)
        self.context.set_default_timeout(TIMEOUT_MS)
        # (as someone who has chosen Low: the links between drives leave the graphics setting out)
        self.context.add_init_script("try { localStorage.setItem('jev-fsd-quality', 'low'); } catch {}")
        # Menu entries can share a URL. Listen before main.js stops propagation on a change of drive.
        self.context.add_init_script("addEventListener('popstate', () => { window.__traversed = true; });")
        self.context.add_init_script(DRAW_NOTHING)
        if manual:
            self.context.add_init_script(MANUAL_FRAMES)
        self.page = self.context.new_page()
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))

    def __enter__(self):
        return self

    def __exit__(self, kind, *_):
        self.context.close()
        if kind is None:
            assert not self.errors, self.errors

    def open(self, address):
        self.page.goto(self.url + address, wait_until="commit")
        self.ready()
        self.page.evaluate(MARK)

    # (by a timer: while software WebGL links the shaders a page has no frames to look on)
    def until(self, condition):
        self.page.wait_for_function(condition, polling=20)

    def ready(self):
        self.until("!!window.__jev?.advance")
        self.page.evaluate("window.__jev.advance(0)")
        self.until("!window.__jev.changing")

    # By a link to it, as the report, the menu and Start new world all go; says whether the page stayed.
    def go(self, address):
        self.page.evaluate(CLICK, address)
        return self.changed()

    def changed(self):
        self.page.wait_for_load_state("domcontentloaded")
        self.ready()
        self.page.evaluate("window.__jev.advance(0)")
        return self.where()

    def back(self, steps=-1, *, after=None):
        self.page.evaluate(
            f"""([steps, href]) => {{
              window.__traversed = false;
              if (href) ({CLICK})(href);
              history.go(steps);
            }}""",
            [steps, after],
        )
        self.until("window.__traversed")
        return self.changed()

    def where(self):
        return self.page.evaluate(WHERE)

    def drive(self, seconds):
        self.page.evaluate("seconds => window.__jev.advance(seconds, 60)", seconds)


def parts(one, two):
    """What differs between two states, in a few words."""
    found = []
    for key, value in one.items():
        other = two[key]
        if value == other:
            continue
        if key == "text":
            gone, new = [t[:200] for t in value if t not in other], [t[:200] for t in other if t not in value]
            found.append(f"page: only its own page has {gone[:4]}, only this one {new[:4]}")
        elif isinstance(value, dict):
            names = [k for k in {**value, **other} if value.get(k) != other.get(k)]
            found.append(f"{key}: {[(k, value.get(k), other.get(k)) for k in names[:5]]}")
        else:
            found.append(f"{key}: {value} / {other}")
    return found


# When a drive is looked at: seconds more of it each time, and whether all of its scene is made by then.
STEPS = [(0, False), (1, False), (3, True)]


def check_same_drive(browser, url):
    """Opened after other drives, or begun again after an attempt, a drive is the one its own page has."""
    drives = {
        "a challenge": "/?challenge=bus-pulling-out&drive=rules",
        "rain": "/?challenge=brakes-ahead&drive=rules",
        "snow at dusk": f"/?map={MAP}&seed=8&drive=manual&weather=snow&time=dusk&car=pickup",
        "a free drive": f"/?map={MAP}&seed=7&drive=manual&schoolbuses=0",
    }
    found = []
    with Street(browser, url) as street:
        street.open(f"/?map={MAP}&seed=3&drive=manual&weather=rain&time=night")
        street.drive(3)
        for name, address in drives.items():
            with Street(browser, url) as alone:
                alone.open(address)
                own = [alone.page.evaluate(STATE, at) for at in STEPS]
            if "snow" in name:  # (or both could be wrong alike)
                assert set(own[-1]["dressed"]) >= {"bicycle snow"} and "bicycle dry" not in own[-1]["dressed"], own[-1]
            for how in ("opened after another", "begun again"):
                assert street.go(address)["kept"], (name, how)
                assert not street.page.evaluate("window.__jev.autopilot.brains.rules.left"), (name, how, "same drivers")
                # (the page reads the same from the first frame, and the traffic the same from the first step)
                here = [street.page.evaluate(STATE, at) for at in STEPS]
                for (seconds, _), one, two in zip(STEPS, own, here, strict=True):
                    if differs := parts(one, two):
                        found.append(f"{name}, {how}, {seconds} s on: {differs}")
                # (and it is another hour by the time it is left, and the drivers have something to remember)
                street.page.evaluate("window.__jev.autopilot.brains.rules.left = true")
                street.page.evaluate("window.__jev.autopilot.setBrain('cautious'), window.__jev.setTime('night')")
                street.drive(6)
    assert not found, "\n".join(found)


def check_menu_and_history(browser, url):
    """From the menu into a challenge and back out of it, by the browser's own buttons."""
    with Street(browser, url) as street:
        street.open("/")
        page = street.page
        page.get_by_role("button", name="Take a challenge").click()
        page.evaluate("window.__jev.lab.drive('door-zone')")
        page.locator('[data-way="start"]').click()
        there = street.changed()
        assert there["kept"] and there["drive"] == "The door zone" and there["screen"] is None, there
        assert not there["open"] and not there["paused"] and not there["inert"] and there["focus"] == "view", there
        assert "challenge=door-zone" in there["address"] and there["title"].startswith("The door zone"), there
        menu = street.back()
        assert menu["kept"] and menu["screen"] == "drive" and menu["paused"] and not menu["banners"], menu
        assert not menu["address"] and not menu["locked"], menu
        again = street.back(1)
        assert again["kept"] and again["drive"] == "The door zone" and again["banners"] == 1, again
        street.back()
        library = street.back()
        assert library["kept"] and library["screen"] == "library", library
        # (a drive opened again from its own address takes its own place, as it does in a browser)
        length = page.evaluate("history.length")
        street.go(f"/?map={MAP}&seed=4&drive=manual")
        at = page.evaluate("history.length")
        street.go(f"/?map={MAP}&seed=4&drive=manual")
        assert page.evaluate("history.length") == at and at <= length + 1, (length, at)


def check_explore_and_links(browser, url):
    """Back out of Explore finds the menu page before it, and Back past a skip link the drive it was used in."""
    with Street(browser, url) as street:
        street.open("/")
        page = street.page
        page.evaluate("window.__jev.lab.challenges(), window.__jev.lab.drive('door-zone')")
        page.locator('[data-way="start"]').click()
        assert street.changed()["drive"] == "The door zone"
        page.evaluate("window.__jev.lab.home(), window.__jev.lab.explore()")
        page.locator("dialog.explorer-dialog[open]").wait_for()
        # (one step to the title, and one to the page of the menu the challenge was started from)
        for steps in range(3):
            menu = street.back()
            if menu["screen"] == "drive":
                break
        assert menu["kept"] and menu["screen"] == "drive" and menu["paused"], (steps, menu)
        street.go("/?challenge=door-zone&drive=rules")
        page.evaluate("""() => {
          addEventListener("hashchange", () => window.__skipped = location.hash, { once: true });
          document.querySelector('a[href="#settings-toggle"]').click();
        }""")
        street.until("window.__skipped === '#settings-toggle'")
        street.go("/?challenge=brakes-ahead&drive=rules")
        skipped = street.back()
        assert skipped["kept"] and skipped["drive"] == "The door zone" and skipped["banners"] == 1, skipped
        # (Back before a drive chosen over a panel has its own address: the street has the drive the address names)
        street.go(f"/?map={MAP}&seed=9&drive=manual")
        page.evaluate("window.__jev.explorer.open()")
        page.locator("dialog.explorer-dialog[open]").wait_for()
        back = street.back(after="/?challenge=brakes-ahead&drive=rules")
        assert back["drive"] == "The door zone" and "challenge=door-zone" in back["address"], back

        street.open("/?challenge=no-left-turn&drive=manual")


def check_report(browser, url):
    """The report's links: the same drive again, and the next one to practise."""
    with Street(browser, url) as street:
        street.open("/?challenge=door-zone&drive=rules")
        for link in (":not(.report-next-other)", ".report-next-other"):
            page = street.page
            page.evaluate("window.__jev.autopilot.setEnabled(true)")
            page.evaluate("() => { for (let i = 0; i < 90 && !window.__jev.drive.finished; i++) __jev.advance(1); }")
            page.locator("dialog.report-dialog[open]").wait_for()
            there = page.locator(f"dialog.report-dialog[open] a[href*='challenge=']{link}").first
            address = there.get_attribute("href")
            there.click()
            now = street.changed()
            assert now["kept"] and address.endswith(now["address"]), (address, now)
            assert not now["open"] and now["finished"] is None and not now["paused"], now
            assert now["banners"] == 1 and now["t"] < 0.1, now

        # Store a Watch with its own traffic settings, then open it without a showcase or free-drive overrides.
        watch = page.evaluate("""async () => {
          const { graphicsDrive } = await import("/js/ui/graphics-drive.js");
          const { saveWatchReplay } = await import("/js/ui/replay-link.js");
          const replay = graphicsDrive(new URLSearchParams("showcase=crossing"))(__jev.map);
          replay.scenario.traffic_seed = 347;
          return saveWatchReplay({ ...replay, npcs: 0 });
        }""")
        assert street.go(f"/?map={MAP}&replay={watch}")["drive"] == "Replay West 8th Avenue"
        report = page.evaluate("""async () => {
          const { readHistory } = await import("/js/sim/drive-score.js");
          const { driveLink } = await import("/js/lab/share.js");
          await __jev.finishDrive("finished");
          const [{ title, config }] = readHistory();
          const query = new URL(driveLink(config)).searchParams;
          return [title, config.seed, config.traffic, query.get("seed"), query.get("traffic")];
        }""")
        assert report == ["Replay West 8th Avenue", 347, 0, "347", "0"], report


def check_new_world(browser, url):
    """Start new world with a setting changed, a challenge over it, and back."""
    with Street(browser, url) as street:
        street.open(f"/?map={MAP}&seed=3&drive=manual")
        page = street.page
        page.evaluate("""() => {
          const { input, assists: { captions } } = window.__jev;
          input.setSticky(true);
          captions.setEnabled(true);
          captions.show("collision", "Collision", 60_000);
          // Tap the accelerator after the old drive has released its controls, while the new one is loading.
          const tap = new MutationObserver(() => {
            if (!document.body.classList.contains("drive-changing")) return;
            tap.disconnect();
            for (const type of ["keydown", "keyup"])
              window.dispatchEvent(new KeyboardEvent(type, { key: "ArrowUp", cancelable: true }));
            window.tapped = true;
          });
          tap.observe(document.body, { attributes: true, attributeFilter: ["class"] });
          const set = (id, value, type) => {
            const control = document.querySelector(id);
            control.value = value;
            control.dispatchEvent(new Event(type, { bubbles: true }));
          };
          set("#world-seed", "12", "input");
          set("#traffic-density", "16", "change");
          document.querySelector("#restart-world").click();
        }""")
        world = street.changed()
        assert world["kept"] and (world["seed"], world["traffic"]) == ("12", "16"), world
        controls = page.evaluate("""() => {
          const { input, assists: { captions } } = window.__jev;
          return [window.tapped, input.sticky, input.rawThrottle, captions.enabled,
                  captions.el.querySelector('[data-caption="collision"]') !== null];
        }""")
        assert controls == [True, True, 0, True, False], controls
        assert page.locator(".world-settings-footer").get_attribute("data-waiting") == "false", "still to be applied"
        assert "seed=12" in world["address"] and page.evaluate("window.__jev.fleet.vehicles.length") > 0, world
        lesson = street.go("/?challenge=door-zone&drive=manual")
        assert lesson["locked"] and lesson["seed"] != "12", lesson
        world = street.back()
        assert not world["locked"] and (world["seed"], world["traffic"]) == ("12", "16") and not world["banners"], world
        for traffic in (25, 33):
            street.go(f"/?map={MAP}&seed=3&drive=manual&traffic={traffic}")
        choices = page.locator("#traffic-density option").all_text_contents()
        assert [choice for choice in choices if "Custom" in choice] == ["Custom · 33"], choices


def check_new_key(browser, url):
    """The same drive begun again takes the driver a key saved meanwhile brings, as its page would."""
    with Street(browser, url) as street:
        page = street.page
        names = ("alpha", "beta")

        # (answered here: no key reaches the server, and nothing is asked of a model)
        def saved(route):
            status = page.request.get(url + "/api/status").json()
            status["decision"]["jev"]["configured"] = True
            status["decision"]["endpoints"] = [
                {
                    "name": name,
                    "id": f"decision:{name}",
                    "label": name.title(),
                    "model": name,
                    "endpoint": "https://example.invalid",
                    "usable": True,
                }
                for name in names
            ]
            route.fulfill(
                json={"saved": "typesafe", "notes": [], **{k: status[k] for k in ("llm", "decision", "keys")}}
            )

        page.route("**/api/keys/save", saved)
        probes = [{"name": name, "status": "ready"} for name in names]
        page.route("**/api/decision/check", lambda route: route.fulfill(json={"endpoints": probes}))
        address = f"/?map={MAP}&seed=3&drive=manual"
        street.open(address)
        assert page.evaluate("window.__jev.autopilot.brainName") == "rules", "a server with a key of its own"
        page.evaluate("""() => {
          document.querySelector("#decision-menu-toggle").click();
          const items = document.querySelectorAll("#decision-menu-toggle-menu button");
          [...items].find(item => item.textContent.includes("API keys")).click();
        }""")
        key = page.locator('.key-row[data-key="typesafe"] input')
        key.fill("not-a-key")
        key.press("Enter")
        page.locator(".llm-status", has_text="Saved").wait_for()
        assert street.go(address)["kept"] and page.evaluate("window.__jev.autopilot.brainName") == "jev"
        toggle = page.locator("#decision-menu-toggle")
        menu = page.locator("#decision-menu-toggle-menu")
        toggle.click()
        for name in names:
            menu.get_by_role("menuitemradio", name=name.title()).click()
            assert page.evaluate("__jev.autopilot.brainName") == f"decision:{name}"
            assert name.title() in page.locator("#brain-decision").get_attribute("title")
            toggle.click()
            assert menu.locator('[aria-checked="true"]').all_text_contents() == [name.title()]


def check_road_test(browser, url):
    """A road test waits for you to start it, and its examiner leaves with it."""
    with Street(browser, url) as street:
        street.open(f"/?map={MAP}&seed=3&drive=manual")
        address = "/?challenge=road-test-kitsilano&drive=manual"
        for _ in range(2):
            test = street.go(address)
            assert test["kept"] and test["paused"] and test["examiner"] == 2 and test["banners"] == 1, test
            assert street.page.evaluate("document.activeElement.closest('.road-test-start') !== null"), test
        street.page.keyboard.press("Enter")
        assert not street.where()["paused"]
        free = street.go(f"/?map={MAP}&seed=5&drive=manual")
        assert not free["examiner"] and not free["banners"] and not free["paused"], free


def check_left_open(browser, url):
    """Whatever is open over a drive closes with it, and the next one sets off."""
    with Street(browser, url) as street:
        street.open("/?challenge=door-zone&drive=rules")
        page = street.page
        ways = [
            ("__jev.lab.rewind.click()", "__jev.lab.reviewing"),
            ("document.querySelector('#pause-world').click()", "__jev.world.paused"),
            (
                "document.querySelector('#settings-toggle').click()",
                "document.querySelector('#settings').checkVisibility()",
            ),
            ("__jev.lab.challenges()", "__jev.lab.dialog.open && __jev.lab.view === 'library'"),
            ("__jev.explorer.open()", "__jev.explorer.dialog.open"),
            ("__jev.photo.enter()", "__jev.photo.active"),
        ]
        for i, (way, opened) in enumerate(ways):
            street.drive(2)
            page.evaluate(way)
            assert page.evaluate(opened), way
            now = street.go(f"/?challenge={('brakes-ahead', 'door-zone')[i % 2]}&drive=rules")
            assert now["kept"] and not now["open"] and not now["paused"] and not now["inert"], (way, now)
            assert not page.evaluate(
                "__jev.lab.reviewing || !document.querySelector('#settings').hidden || __jev.photo.active"
            ), way
        street.drive(1)
        assert street.where()["t"] > 0.9, street.where()
        # (of two asked for at once the last is the one that opens, and it opens once)
        page.evaluate(CLICK, "/?challenge=brakes-ahead&drive=rules")
        last = street.go(f"/?map={MAP}&seed=9&drive=manual")
        assert last["kept"] and last["seed"] == "9" and last["drive"] is None and not last["banners"], last
        first = street.back(-2)
        assert first["kept"] and "challenge=" in first["address"] and first["banners"] == 1, first


def check_elsewhere(browser, url):
    """An address the open street cannot have opens a page of its own."""
    with Street(browser, url) as street:
        for address in ("/?map=saskatoon&drive=manual", f"/?map={MAP}&drive=manual&stats=1"):
            street.open(f"/?map={MAP}&seed=3&drive=manual")
            street.page.evaluate(CLICK, address)
            street.until("window.__page !== 'the first' && !!window.__jev?.advance")
            assert street.where()["address"] == address[1:], address
    # (and nothing can open on a page that could not start)
    with Street(browser, url, manual=False) as street:
        page = street.page
        page.add_init_script("""{
          window.__workers = [];
          window.Worker = class extends Worker {
            constructor(url, options) {
              super(url, options);
              this.record = { name: new URL(url).pathname.split('/').pop(), stopped: false };
              window.__workers.push(this.record);
            }
            postMessage(data, ...rest) {
              super.postMessage(data, ...rest);
              if (data.pack?.edges?.length) this.record.pack = true;
            }
            terminate() {
              super.terminate();
              this.record.stopped = true;
            }
          };
          const { getContext } = HTMLCanvasElement.prototype;
          HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
            return kind.startsWith("webgl") ? null : getContext.call(this, kind, ...rest);
          };
        }""")
        page.route("**/api/status", lambda route: route.fulfill(status=503, json={"error": "Status failed"}), times=1)
        for failure in ("Status failed", "3D graphics could not start"):
            page.goto(street.url + "/?seed=3&drive=rules", wait_until="commit")
            page.locator("#loading[data-failed]").wait_for()
            assert failure in page.locator("#loading-text").inner_text()
            workers = page.evaluate("window.__workers")
            assert any(w["name"] == "paint-worker.js" for w in workers), workers
            yards = [w for w in workers if w["name"] == "yard-worker.js"]
            if failure == "Status failed":
                assert not yards, workers
            else:
                assert len(yards) == 1 and yards[0].get("pack"), workers
            assert all(w["stopped"] for w in workers), workers
        page.evaluate(MARK)
        page.locator("#start-free-drive").click()
        street.until("window.__page !== 'the first'")


def check_chosen_early(browser, url):
    """A drive chosen while the street is still being built is the one it opens with."""
    with Street(browser, url, manual=False) as street:
        page = street.page
        held = []
        page.route("**/api/map", lambda route: held.append(route))
        with page.expect_request("**/api/map"):
            page.goto(street.url + "/", wait_until="commit")
        page.get_by_role("button", name="Take a challenge").wait_for()
        page.evaluate(MARK)
        address = "/?challenge=door-zone&drive=rules"
        page.evaluate(CLICK, address)
        assert held and page.evaluate("[!!window.__jev, location.search]") == [False, address[1:]], page.url
        for route in held:
            route.continue_()
        page.unroute("**/api/map")
        street.until("document.querySelector('#loading').hidden && window.__jev?.world.t > 0.2")
        now = street.where()
        assert now["kept"] and now["drive"] == "The door zone" and not now["open"] and now["banners"] == 1, now


def check_nothing_kept(browser, url):
    """Round after round of the same drives leaves no more on the page or the graphics card."""
    held = """() => {
      const { renderer, scene } = window.__jev.view;
      let objects = 0;
      scene.traverse(() => objects++);
      const { geometries, textures } = renderer.info.memory;
      return { geometries, textures, objects, elements: document.getElementsByTagName("*").length };
    }"""
    drives = [
        "/?challenge=door-zone&drive=rules",
        f"/?map={MAP}&seed=7&drive=manual&weather=rain&time=night",
        f"/?map={MAP}&seed=8&drive=manual&weather=snow",
        f"/?map={MAP}&seed=7&drive=manual",
    ]
    with Street(browser, url) as street:
        street.open(f"/?map={MAP}&seed=3&drive=manual")
        rounds = []
        for _ in range(4):
            for address in drives:
                assert street.go(address)["kept"], address
                street.drive(1)
            rounds.append(street.page.evaluate(held))
        # (the first round makes what the street then keeps: snow on the roofs, a pickup's shape)
        assert rounds[1] == rounds[2] == rounds[3], rounds


CHECKS = (
    check_same_drive,
    check_menu_and_history,
    check_explore_and_links,
    check_report,
    check_new_world,
    check_new_key,
    check_road_test,
    check_left_open,
    check_elsewhere,
    check_chosen_early,
    check_nothing_kept,
)


def check(url, chromium=None, only=None):
    from playwright.sync_api import Error, sync_playwright

    failed = 0
    with sync_playwright() as p:
        browser = launch(p, chromium)
        for run in CHECKS:
            if only and run.__name__.removeprefix("check_") not in only:
                continue
            try:
                run(browser, url)
            except (AssertionError, Error):
                failed += 1
                print(f"FAIL {run.__doc__.splitlines()[0]}\n{traceback.format_exc()}", flush=True)
            else:
                print(f"✓ {run.__doc__.splitlines()[0]}", flush=True)
        browser.close()
    return not failed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    parser.add_argument(
        "--only",
        nargs="*",
        choices=[run.__name__.removeprefix("check_") for run in CHECKS],
        help="names of checks, without check_",
    )
    args = parser.parse_args()
    sys.exit(0 if check(args.url.rstrip("/"), args.chromium, args.only) else 1)
