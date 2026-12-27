"""Edit a recorded drive in Replay Studio, export through the street renderer, then resume Rewind."""

from browser_driving_view import MANUAL_FRAMES, checked_page, click_download

# Use the real recording, but skip drawing the drive leading up to the clip.
RECORD = """() => {
  const {advance, lab, view, recorder} = window.__jev;
  const draw = view.render;
  view.render = () => {};
  try {
    advance(11.5, 12);
  } finally {
    view.render = draw;
  }
  const i = recorder.frames.findIndex(f => f.t >= 4 && f.t < 10.6 &&
    f.state.pilot?.lastDecision?.candidates.filter(c => c.eligible && !c.flagged).length > 1);
  if (i < 0) throw Error("No recorded alternatives at the crossing");
  lab.openReplay(i);
  lab.showTime(recorder.frames[i].t + 0.075);
  lab.branchCandidate.selectedIndex = 1;
  lab.togglePlayback();
}"""

REPLAY_STATE = """() => {
  const {lab, view, recorder, overlays, world} = window.__jev;
  return {
    reviewing: lab.reviewing, playing: lab.playing, time: lab.replayTime, alpha: lab.replayAlpha,
    choice: lab.branchCandidate.value, index: lab.branchCandidate.selectedIndex,
    paused: world.paused, camera: view.mode, zoom: view.camera.zoom, viewport: view.viewport,
    overlay: overlays.root.visible, frames: recorder.frames.length, recording: recorder.recordingId,
  };
}"""

LAYOUT = """() => {
  const box = el => el.getBoundingClientRect();
  const nodes = document.querySelectorAll(".studio-top button, .studio-top h2, .studio-transport button, .studio-clock b");
  const rects = Array.from(nodes, box).filter(r => r.width && r.height);
  return {
    overflow: Array.from(document.querySelectorAll(".studio, .studio-deck, .studio-top, .studio-tools"))
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className),
    overlap: rects.some((a, i) => rects.slice(i + 1).some(b =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)),
    ticks: Array.from(document.querySelectorAll(".clip-ruler span"), el => el.textContent),
  };
}"""

# Keep a finished canvas waiting through an extra animation frame. On a slow encoder this
# interval used to move the street back to the editor's playhead between every pair of frames.
DELAY_ENCODER = """() => {
  delete window.VideoEncoder;
  const {lab, advance} = window.__jev;
  // Stop at the operating system handoff. The editor must supply the actual file.
  Object.defineProperties(navigator, {
    canShare: {value: ({files}) => files[0] instanceof File && files[0].type === "image/webp"},
    share: {value: async ({files}) => { window.shared = files[0]; }},
  });
  const encode = HTMLCanvasElement.prototype.toBlob;
  window.waiting = [];
  HTMLCanvasElement.prototype.toBlob = function(done, type, quality) {
    if (type !== "image/webp" || this.width === 1) return encode.call(this, done, type, quality);
    if (document.querySelector(".studio-delivery canvas") !== this) throw Error("Missing export preview");
    const before = lab.replayTime;
    encode.call(this, blob => requestAnimationFrame(() => {
      advance(0);
      window.waiting.push([before, lab.replayTime]);
      done(blob);
    }), type, quality);
  };
}"""

EXPORT = """async () => {
  const {advance, view, lab} = window.__jev;
  const panel = document.querySelector(".studio-delivery");
  const next = () => new Promise(requestAnimationFrame);
  for (let i = 0; i < 600; i++) {
    await next();
    if (panel.querySelector("a")) break;
    if (panel.querySelector("progress")?.hidden) throw Error(panel.innerText);
    advance(0);
  }
  const image = panel.querySelector("img");
  if (panel.querySelector("canvas")) throw Error("Export preview still attached");
  if (!image || image.src !== panel.querySelector("a")?.href) throw Error(panel.innerText);
  await image.decode();
  // Sample the saved scene between the caption and the map credit.
  const {naturalWidth: width, naturalHeight: height} = image;
  const scene = new OffscreenCanvas(48, 48).getContext("2d");
  scene.drawImage(image, width / 4, height / 4, width / 2, height / 2, 0, 0, 48, 48);
  const colours = new Set(new Uint32Array(scene.getImageData(0, 0, 48, 48).data.buffer)).size;
  const gl = view.renderer.getContext();
  return {width, height, colours, waiting: window.waiting,
          time: lab.replayTime, error: gl.getError(), lost: gl.isContextLost()};
}"""


def check_long_recording(page):
    """Zoom a two-minute trace after the recorder has evicted the start of the drive."""
    page.set_viewport_size({"width": 320, "height": 568})
    handle = page.evaluate_handle("""async () => {
      const {ClipEditor} = await import(new URL("./js/ui/clip-editor.js", location.href));
      const trace = Array.from({length: 241}, (_, i) => ({t: 303 + i / 2, speed: 6 + 4 * Math.cos(i / 4)}));
      const moments = [311, 363, 422].map(t => ({t, kind: "stop", label: "Stopped"}));
      return new ClipEditor({trace, moments, zero: 13, time: 363, place: "Kitsilano"});
    }""")
    try:
        studio = page.get_by_role("dialog", name="Replay Studio")
        studio.get_by_role("button", name="Auto cut").click()
        cut = studio.get_by_role("slider", name="Cut before shot 2")
        assert cut.bounding_box()["width"] < 5
        studio.get_by_role("button", name="Zoom to clip").click()
        track = studio.locator(".clip-track").bounding_box()
        box = cut.bounding_box()
        assert box["width"] >= 24
        assert studio.locator(".clip-moment:visible").count() == 1
        assert page.evaluate(LAYOUT)["ticks"][:2] == ["5:45", "5:55"]
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + track["width"] / 10, y)
        page.mouse.up()
        assert abs(float(cut.get_attribute("aria-valuenow")) - 350) < 0.06
        page.keyboard.press("Control+z")
        assert float(cut.get_attribute("aria-valuenow")) == 349
        # Keyboard travel can leave the zoomed area. The new playhead must remain in view.
        studio.get_by_role("slider", name="Recording time").press("End")
        assert page.evaluate(LAYOUT)["ticks"][:2] == ["4:50", "6:50"]
        assert studio.locator(".clip-moment:visible").count() == 3
        studio.get_by_role("button", name="Zoom to clip").click()
        studio.get_by_role("button", name="Show full recording").click()
        assert float(cut.get_attribute("aria-valuenow")) == 349
        # A new trim drops the previous redo. Reversing a drag at capacity keeps all 50 undos.
        assert handle.evaluate("""editor => {
          if (editor.redo.disabled) return false;
          const {to} = editor.edit;
          for (let i = 1; i <= 50; i++) {
            editor.trim("to", to + i / 10, {});
            if (!editor.redo.disabled) return false;
          }
          const drag = {};
          editor.trim("to", to + 4, drag);
          editor.trim("to", to + 5, drag);
          for (let i = 50; i > 0; i--) {
            if (editor.undo.disabled || editor.edit.to !== to + i / 10) return false;
            editor.undo.click();
          }
          return editor.undo.disabled && editor.edit.to === to;
        }""")
    finally:
        handle.evaluate("editor => editor.destroy()")
        handle.dispose()
        page.set_viewport_size({"width": 640, "height": 480})


def check_wheel_view(page):
    """The half-metre camera on West 8th used to show the lawn through the road under the wheel."""
    page.set_viewport_size({"width": 1280, "height": 720})
    page.evaluate("""() => {
      const {lab, view} = window.__jev;
      lab.pausePlayback();
      lab.showTime(7.125);
      view.resize();
    }""")
    page.get_by_role("button", name="Make clip").click()
    studio = page.get_by_role("dialog", name="Replay Studio")
    studio.get_by_role("radio", name="Wheel").click()
    studio.get_by_role("radio", name="16∶9").click()
    result = page.evaluate("""() => {
      window.__jev.advance(0);
      const canvas = document.querySelector(".studio-preview");
      const data = canvas.getContext("2d").getImageData(0, 576, 832, 144).data;
      let grass = 0, pavement = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 1] > data[i] + 10 && data[i + 1] > data[i + 2] + 18) grass++;
        if (data[i] > 40 && Math.abs(data[i + 2] - data[i]) < 30) pavement++;
      }
      return {grass, pavement, width: canvas.width, height: canvas.height, mode: window.__jev.view.mode};
    }""")
    print(f"Replay Studio wheel {result}", flush=True)
    assert [result["width"], result["height"], result["mode"]] == [1280, 720, "wheel"], result
    assert result["grass"] < 1000 and result["pavement"] > 60_000, result
    studio.get_by_role("button", name="Close Replay Studio").click()


def check_cut_drag(page, studio):
    """A drag can cross a keyboard undo, even one that removes the cut being held."""
    cut = studio.get_by_role("slider", name="Cut before shot 3")
    at = float(cut.get_attribute("aria-valuenow"))
    box = cut.bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 25, y, steps=4)
    assert float(cut.get_attribute("aria-valuenow")) > at
    page.keyboard.press("Control+z")
    assert float(cut.get_attribute("aria-valuenow")) == at
    page.mouse.up()
    page.mouse.move(x, y)
    page.mouse.down()
    page.keyboard.press("Control+z")
    assert cut.count() == 0
    page.mouse.move(x - 24, y)
    page.mouse.up()
    assert studio.evaluate("el => el.contains(document.activeElement)")
    page.keyboard.press("Control+Shift+z")
    assert cut.count() == 1
    assert float(cut.get_attribute("aria-valuenow")) == at


def check_preview_loop(page, studio):
    """At half speed a half-second cut repeats after a second of playback."""
    studio.get_by_role("radio", name="½×").click()
    loop = studio.get_by_role("button", name="Loop preview")
    loop.click()
    studio.get_by_role("button", name="Play clip").click()
    times = page.evaluate("""() => {
      const {advance, lab, view} = window.__jev;
      const draw = view.render;
      // Only the replay clock matters here. The export below draws the same street.
      view.render = () => {};
      try {
        advance(0);
        const start = lab.replayTime;
        advance(0.25, 4);
        const first = lab.replayTime;
        advance(1, 4);
        return [start, first, lab.replayTime];
      } finally {
        view.render = draw;
      }
    }""")
    start, first, again = times
    assert abs(first - start - 0.125) < 1e-6 and abs(first - again) < 1e-6, times
    studio.get_by_role("button", name="Pause clip").click()
    loop.click()
    studio.get_by_role("radio", name="1×").click()


def check_export_disconnect(page):
    """Losing WebGL during an export must release the modal and stop drawing."""
    page.get_by_role("button", name="Make clip").click()
    page.get_by_role("button", name="Export clip").click()
    # The test advances frames by hand. Leave the encoder waiting on the first one.
    page.wait_for_function("document.querySelector('.studio-delivery progress')?.max > 1", timeout=10_000)
    lost = page.evaluate("""() => {
      const {view} = window.__jev;
      const ext = view.renderer.getContext().getExtension("WEBGL_lose_context");
      if (!ext) return false;
      ext.loseContext();
      return true;
    }""")
    if lost:
        recovery = page.get_by_role("button", name="Reload graphics")
        recovery.wait_for(state="visible", timeout=10_000)
        assert recovery.evaluate("el => el === document.activeElement")
        assert page.locator(".studio").count() == 0
        assert page.evaluate("""() => {
          const {lab, world, advance} = window.__jev;
          advance(0.1);
          return lab.replay.inert && !lab.playing && world.paused;
        }""")


def check_replay_studio(browser, url):
    page = browser.new_page(viewport={"width": 640, "height": 480}, bypass_csp=True)
    page.add_init_script(MANUAL_FRAMES)
    with checked_page(page):
        page.goto(url.rstrip("/") + "/?showcase=crossing&time=afternoon&quality=low", wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        check_long_recording(page)
        page.evaluate(RECORD)
        before = page.evaluate(REPLAY_STATE)
        assert before["playing"] and before["index"] == 1 and before["alpha"] > 0, before
        assert page.locator(".replay-controls > .replay-buttons").evaluate("el => el.scrollWidth <= el.clientWidth")
        page.get_by_role("button", name="Make clip").click()
        studio = page.get_by_role("dialog", name="Replay Studio")
        shots = studio.locator(".studio-shot")
        assert studio.is_visible() and not page.evaluate("window.__jev.lab.playing")
        for w, h in [(960, 600), (320, 568), (390, 844), (844, 390), (640, 480)]:
            page.set_viewport_size({"width": w, "height": h})
            layout = page.evaluate(LAYOUT)
            assert not layout["overlap"] and not layout["overflow"], (w, h, layout)
            assert len(layout["ticks"]) == len(set(layout["ticks"])), (w, h, layout)

        # A reversed trim is a no-op. Splitting disables the focused button, so keyboard
        # shortcuts must still reach the editor after it moves focus.
        end = studio.get_by_role("slider", name="Clip end")
        undo = studio.get_by_role("button", name="Undo edit")
        initial = float(end.get_attribute("aria-valuenow"))

        def reverse_trim():
            assert undo.is_disabled()
            box = end.bounding_box()
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x - 32, y)
            assert float(end.get_attribute("aria-valuenow")) < initial and undo.is_enabled()
            page.mouse.move(x, y)
            page.mouse.up()
            assert float(end.get_attribute("aria-valuenow")) == initial and undo.is_disabled()

        reverse_trim()
        studio.get_by_role("slider", name="Recording time").press("Shift+ArrowLeft")
        studio.get_by_role("button", name="Split").press("Enter")
        assert shots.count() == 2
        page.keyboard.press("Control+z")
        assert shots.count() == 1
        reverse_trim()
        page.keyboard.press("Control+Shift+z")
        assert shots.count() == 2
        studio.get_by_role("button", name="Auto cut").click()
        assert shots.count() == 3
        cut = studio.get_by_role("slider", name="Cut before shot 2")
        at = float(cut.get_attribute("aria-valuenow"))
        cut.press("ArrowRight")
        assert abs(float(cut.get_attribute("aria-valuenow")) - at - 0.1) < 1e-6
        assert cut.evaluate("el => el === document.activeElement")
        page.keyboard.press("Control+z")
        assert float(cut.get_attribute("aria-valuenow")) == at
        check_cut_drag(page, studio)
        shots.last.click()
        studio.get_by_role("radio", name="Hero").click()
        studio.get_by_role("button", name="Frame and caption").click()
        studio.get_by_role("radio", name="9∶16").click()
        caption = studio.get_by_label("Caption", exact=True)
        caption.fill("e\u0301")
        caption.press("Home")
        page.keyboard.insert_text("👩🏽‍🔧" * 61)
        assert caption.input_value() == "👩🏽‍🔧" * 59 + "e\u0301"
        assert caption.evaluate("el => el === document.activeElement && el.selectionStart === el.value.length - 2")
        undo.click()
        assert caption.input_value() == ""
        caption.fill("West 8th · Kitsilano")
        studio.get_by_role("button", name="Expand preview").click()
        assert not shots.first.is_visible()
        page.keyboard.press("Escape")
        assert shots.first.is_visible()
        studio.get_by_role("slider", name="Clip start").press("End")
        assert shots.count() == 1 and "Hero" in shots.inner_text()
        check_preview_loop(page, studio)

        export = studio.get_by_role("button", name="Export clip")
        export.click()
        studio.get_by_role("button", name="Cancel export").click()
        assert export.is_enabled() and caption.input_value() == "West 8th · Kitsilano"
        page.evaluate(DELAY_ENCODER)
        export.click()
        result = page.evaluate(EXPORT)
        print(f"Replay Studio street {result}", flush=True)
        assert not result["error"] and not result["lost"], result
        assert [result["width"], result["height"]] == [406, 720], result
        assert result["colours"] > 100, result
        samples = result["waiting"]
        assert len(samples) == 6 and samples[-1][0] == result["time"], result
        assert all(a == b and abs(a - samples[0][0] - i / 12) < 1e-6 for i, (a, b) in enumerate(samples)), result
        download = click_download(studio.get_by_role("link", name="Download WebP"))
        assert download.suggested_filename.endswith(".webp") and not download.failure()
        studio.get_by_role("button", name="Share clip").click()
        assert page.evaluate("window.shared.name") == download.suggested_filename
        assert page.evaluate("window.shared.size") == download.path().stat().st_size
        page.keyboard.press("Escape")
        assert export.is_visible() and studio.locator("img").count() == 0
        page.keyboard.press("Escape")
        assert not studio.is_visible() and page.evaluate(REPLAY_STATE) == before, page.evaluate(REPLAY_STATE)
        assert page.locator(".replay-studio:focus").count() == 1
        check_wheel_view(page)
        check_export_disconnect(page)
