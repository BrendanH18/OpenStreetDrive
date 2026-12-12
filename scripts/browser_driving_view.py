"""Check the school bus sightline, driving instruments and a recorded crossing in rain."""

from pathlib import Path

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

BUS_APPROACH = """() => {
  const { view, advance } = window.__jev;
  const draw = view.render;
  view.render = () => {};
  try {
    // At 10 Hz each call steps exactly five physics ticks, the app's catch-up cap.
    for (let i = 0; i < 72; i++) advance(0.1, 10);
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
  const blocked = panels.filter(e => overlaps(e.getBoundingClientRect())).map(e => e.id || e.className);
  const point = project(bus.x, bus.y, 1.5);
  const hit = document.elementFromPoint(...point);
  const missing = [];
  for (const selector of ['.challenge-banner summary', '#speed', '#limit', '#drive-mode', '#nav-distance', '#compact-credit',
    '#compact-map', '#compact-menu', '#badge', '.replay-heading button', '.touch-button', '.touch-steer', '.touch-pedal']) {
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
      const rects = [speed,driver,brake,person].map(field => {
        const r = field.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map(Math.round);
      });
      return rects;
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
    return ['#speed', '.replay-heading button'].map(selector => {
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


def check_instruments(page):
    double, single, *states = page.evaluate(INSTRUMENT_LAYOUT)
    assert single == double and all(w > 0 and h > 0 for _, _, w, h in single), (page.viewport_size, double, single)
    assert all(rects[0][0] == double[0][0] for rects in states), (page.viewport_size, double, states)
    quiet, notice, paused = page.evaluate(NOTICE_LAYOUT)
    assert quiet == notice == paused, (page.viewport_size, quiet, notice, paused)


REPLAY_CROSSING = """() => {
  const { advance, world, view, recorder, lab, egoMesh, overlays, photo } = window.__jev;
  const u = egoMesh.userData;
  const read = () => ({
    t: world.t, speed: world.ego.v, ax: world.ego.ax, lit: u.stop.material.emissiveIntensity > 0,
    braking: !document.querySelector('#brake-status').hidden,
    crossing: !document.querySelector('#pedestrian-status').hidden,
    mode: document.querySelector('#drive-mode').textContent
  });
  const draw = view.render;
  view.render = () => {};
  let live, coasting, held, before, after, step;
  try {
    for (let frame = 1; frame <= 138; frame++) {
      advance(1 / 12, 11.99999);
      if (frame === 126) live = read();
    }
    if (!overlays.routeMesh || overlays.candidateMeshes.length || overlays.showCandidates)
      throw Error("Expected live guidance with no decision alternatives");
    const at = t => recorder.frames.findIndex(frame => Math.abs(frame.t - t) < 1e-5);
    const braking = at(10.5);
    if (braking < 0 || at(9) < 0) throw Error('Missing crossing checkpoints');
    lab.openReplay(at(9));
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
  }
  advance(0);
  return {live, coasting, held, after, step, again: read()};
}"""


REPLAY_PERSON = """async () => {
  const { world, view, egoMesh } = window.__jev;
  const { Raycaster } = await import('three');
  const ray = new Raycaster();
  const { sceneryFor } = await import('/js/map/scenery.js');
  const person = world.crowd.list.find(p => p.id === 'ped_7');
  const sign = sceneryFor(world.map).crosswalkSigns.find(s => s.id === 'crosswalk_post:x8523090445:e149');
  const trim = document.querySelector('.cockpit > path');
  if (view.mode === "hood" && innerWidth === 390) {
    // The 113° vertical lens used to show the asphalt again through the nose
    // below the hood. Probe both ends of that band in the cockpit's viewBox.
    if (![240, 800, 1360].every(x => trim.isPointInFill(new DOMPoint(x, 740))) ||
        trim.isPointInFill(new DOMPoint(800, 580))) throw Error('Portrait dashboard misses the hood');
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
  return { points, camera: view.mode, fov: view.camera.fov };
}"""


def check_drive_replay(browser, url, shots=None):
    page = browser.new_page(viewport={"width": 960, "height": 600}, bypass_csp=True)
    page.add_init_script(MANUAL_FRAMES)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        path = "/?showcase=crossing&weather=rain&time=night&quality=high"
        page.goto(url.rstrip("/") + path, wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        result = page.evaluate(REPLAY_CROSSING)
        print(f"West 8th replay {result}", flush=True)
        live, coast, held, after = (result[key] for key in ("live", "coasting", "held", "after"))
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
            for width, height in ((1280, 600), (1024, 768), (960, 600), (390, 844)):
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate("() => { window.__jev.view.resize(); window.__jev.advance(0); }")
                projection = page.evaluate(REPLAY_PERSON)
                print(f"Crossing and sign at {width} × {height} {projection}", flush=True)
                assert projection["camera"] == camera and all(p[2] == "view" for p in projection["points"]), projection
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
        assert not errors, errors
    finally:
        page.close()


def check_bus_view(browser, url, shots=None):
    page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, bypass_csp=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script(MANUAL_FRAMES)
    try:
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
            (390, 844, 150, "standard"),
        ]
        for width, height, size, controls in cases:
            page.set_viewport_size({"width": width, "height": height})
            page.evaluate("size => window.__jev.touch.setSize(size)", controls)
            if size == 150:
                page.locator('.a11y-settings select[id$="-text"]').select_option(str(size), force=True)
                page.locator("#left-handed-touch").evaluate("el => { if (!el.checked) el.click() }")
            # Deliver this rotation's media-query events before sampling
            # the notice. Geometry alone can reflect the previous dock.
            page.evaluate("new Promise(resolve => requestAnimationFrame(resolve))")
            result = page.evaluate(BUS_VIEW)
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
                bounds('speed-readout').right <= bounds('drive-mode').left &&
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
                      const button = box("compact-map");
                      const target = document.elementFromPoint(button.x + button.width/2, button.y + button.height/2);
                      const m = box("minimap"), bottom = box("touch-controls").top;
                      return target.id === "compact-map" && box("map-view-toggle").bottom <= bottom &&
                        m.width > 100 && m.bottom <= bottom && document.elementFromPoint(m.x+m.width/2, m.y+m.height/2).id === "minimap";
                    }""")
                    toggle.tap(timeout=5000)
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
        page.locator("#compact-menu").click()
        page.locator("#compact-map").click()
        assert page.locator("#minimap:focus").is_visible()
        page.locator("#map-view-toggle").tap(timeout=5000)
        assert not page.locator("#minimap").is_visible()
        page.locator("#compact-map").click()
        page.keyboard.press("Escape")
        assert page.locator("#compact-map:focus").is_visible() and not page.locator("#minimap").is_visible()
        # A thumb can drift across the canvas as the deck moves between taps.
        rect = page.locator(".replay-heading button").bounding_box()
        x, y = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2
        page.touchscreen.tap(x, y)
        page.wait_for_timeout(260)
        page.touchscreen.tap(x - 20, y)
        page.locator("#slider").wait_for(state="visible")
        assert page.get_by_role("button", name="Play replay").evaluate("el => el === document.activeElement")
        assert page.locator("#camera-view").is_visible()
        assert not page.locator("#touch-controls").is_visible()
        page.get_by_role("button", name="Return to drive").click()
        assert not page.locator("#slider").is_visible()
        assert page.locator("#touch-controls").is_visible()
        assert not errors, errors
    finally:
        page.close()
