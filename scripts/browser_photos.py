"""Decode photos saved by the live WebGL view, including the 2× drawing-buffer resize."""

from browser_driving_view import MANUAL_FRAMES

# Only replace the two operating-system handoffs. Let the browser create real
# PNGs, ClipboardItems, Files, gallery thumbnails and download links.
PHOTO_HANDOFFS = """{
  Object.defineProperties(navigator, {
    clipboard: { value: { write: async items => {
      window.copiedPhoto = await items[0].getType("image/png");
    } } },
    canShare: { value: ({files}) => files?.[0] instanceof File },
    share: { value: async ({files}) => { window.sharedPhoto = files[0]; } },
  });
}"""

PHOTO_START = """() => {
  const {photo, view, advance} = window.__jev;
  advance(0.02);
  photo.enter();
  photo.setCamera("chase");
  view.updateCamera(window.__jev.world.ego, 0);
  photo.formatSelect.value = "png";
  photo.timerSelect.value = "0";
  photo.captionInput.value = "Kitsilano";
  photo.cornerSelect.value = "bottom-left";
}"""

PHOTO_SAVE = """([scale, kind]) => {
  const {photo} = window.__jev;
  photo.scaleSelect.value = String(scale);
  photo.setGuide(kind === "crop" ? "square" : "none");
  photo.cropCheck.checked = kind === "crop";
  photo.stampCheck.checked = kind === "stamp";
  photo.frameSelect.value = kind === "frame" ? "white" : "none";
  photo.captureButton.click();
}"""

PHOTO_PIXELS = """async source => {
  const {photo, view} = window.__jev;
  const thumbnail = photo.galleryEl.querySelector("img");
  await thumbnail.decode();
  const image = await createImageBitmap(source === "gallery" ? thumbnail : window[source]);
  const {width, height} = image;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  g.drawImage(image, 0, 0);
  image.close();
  // Keep out the frame and stamp. A saved border alone must never make a blank scene pass.
  const data = g.getImageData(0, 0, width, height).data;
  // Edge smoothing can leave fractional alpha in a complete street scene.
  // Check the exported pixels before displaying them on a page background.
  let transparent = 0;
  for (let k = 3; k < data.length; k += 4) if (data[k] !== 255) transparent++;
  let lo = 765, hi = 0, ink = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const k = 4 * (x + y * width);
      const rgb = data[k] + data[k+1] + data[k+2];
      if (x > width * .2 && x < width * .8 && y > height * .2 && y < height * .8) {
        lo = Math.min(lo, rgb);
        hi = Math.max(hi, rgb);
      }
      if (x < width / 2 && y > height * .9 && rgb > 620) ink++;
    }
  }
  return {width, height, range: hi - lo, ink, transparent, corner: [...data.slice(0, 4)],
    live: [view.canvas.width, view.canvas.height], name: photo.gallery[0].name,
    count: photo.gallery.length, gl: view.renderer.getContext().getError()};
}"""

# One picture encoded by the worker and by the canvas itself, in the task that drew it.
PHOTO_ENCODERS = """async types => {
  const {photo} = window.__jev;
  const {source} = photo.compose();
  const saved = types.flatMap(type => [photo.encoder, null].map(encoder => new Promise(done =>
    encoder ? encoder.toBlob(source, done, type, 0.92) : source.toBlob(done, type, 0.92))));
  const pixels = async blob => {
    const image = await createImageBitmap(blob);
    const g = new OffscreenCanvas(image.width, image.height).getContext("2d");
    g.drawImage(image, 0, 0);
    return new Uint32Array(g.getImageData(0, 0, image.width, image.height).data.buffer);
  };
  const compared = [];
  for (let i = 0; i < types.length; i++) {
    const [mine, own] = [await saved[2 * i], await saved[2 * i + 1]];
    const [a, b] = [await pixels(mine), await pixels(own)];
    compared.push({type: mine.type, same: mine.type === own.type && a.length === b.length
      && a.every((pixel, k) => pixel === b[k]), colours: new Set(a).size});
  }
  return {byWorker: photo.encoder.ready, compared};
}"""


def check_photos(browser, url, quality="high"):
    page = browser.new_page(viewport={"width": 480, "height": 300}, bypass_csp=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script(MANUAL_FRAMES)
    page.add_init_script(PHOTO_HANDOFFS)
    try:
        page.goto(url.rstrip("/") + f"/?quality={quality}&drive=manual&seed=1", wait_until="domcontentloaded")
        page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
        page.evaluate(PHOTO_START)
        for scale in (1, 2):
            for kind in ("plain", "stamp", "frame", "crop"):
                with page.expect_download(timeout=120_000) as download:
                    page.evaluate(PHOTO_SAVE, [scale, kind])
                saved = download.value
                assert saved.failure() is None and saved.path().stat().st_size > 1000
                # Save and the newest gallery thumbnail must point to the same
                # image. Check the downloaded PNG header as well as decoding it.
                assert saved.url == page.evaluate("window.__jev.photo.galleryEl.querySelector('img').src")
                with saved.path().open("rb") as png:
                    header = png.read(24)
                assert header[:8] == b"\x89PNG\r\n\x1a\n" and header[12:16] == b"IHDR"
                data = page.evaluate(PHOTO_PIXELS, "gallery")
                assert int.from_bytes(header[16:20], "big") == data["width"]
                assert int.from_bytes(header[20:24], "big") == data["height"]
                print(f"Photo {kind} {scale}× {data}", flush=True)
                edge = int(300 * scale * 0.035 + 0.5) if kind == "frame" else 0
                assert data["width"] == (300 if kind == "crop" else 480) * scale + edge * 2
                assert data["height"] == 300 * scale + edge * 2
                assert data["live"] == [480, 300] and data["range"] > 100 and not data["gl"], data
                assert data["transparent"] == 0, data
                assert data["name"] == saved.suggested_filename
                if kind == "plain":
                    plain_ink = data["ink"]
                if kind == "stamp":
                    assert data["ink"] > plain_ink + 10, data
                if kind == "frame":
                    assert data["corner"] == [255, 255, 255, 255]
        assert data["count"] == 6
        types = ["image/png", "image/jpeg", "image/webp"]
        page.wait_for_function("window.__jev.photo.encoder.ready", polling=100, timeout=120_000)
        given = page.evaluate("window.__jev.photo.encoder.given")
        encoded = page.evaluate(PHOTO_ENCODERS, types)
        print(f"Photo encoders {encoded}", flush=True)
        assert encoded["byWorker"] and [picture["type"] for picture in encoded["compared"]] == types, encoded
        assert all(picture["same"] and picture["colours"] > 1000 for picture in encoded["compared"]), encoded
        page.evaluate("""() => {
          const {photo} = window.__jev;
          photo.cropCheck.checked = false;
          photo.setGuide("none");
        }""")
        for button, source in [("copyButton", "copiedPhoto"), ("shareButton", "sharedPhoto")]:
            page.evaluate("button => window.__jev.photo[button].click()", button)
            page.wait_for_function("source => !!window[source]", arg=source, polling=100, timeout=120_000)
            data = page.evaluate(PHOTO_PIXELS, source)
            print(f"Photo {source} {data}", flush=True)
            assert (data["width"], data["height"]) == (960, 600) and data["range"] > 100, data
            assert data["live"] == [480, 300] and not data["gl"] and data["transparent"] == 0, data
        # (the three pictures compared above, the copied one and the shared one)
        assert page.evaluate("window.__jev.photo.encoder.given") - given == 5, "photo mode asks the worker"
        # The lighting preview is local to Photo mode. A hidden car should
        # leave neither an analytic light pool nor a spotlight skip marker.
        markers = page.evaluate("""async () => {
          const {photo, advance, world} = window.__jev;
          const {nightLights} = await import('/js/render/night-lights.js');
          const weather = world.weather;
          photo.setHour(22.5);
          photo.setWeather('rain');
          const values = [true,false,true].map(on => {
            photo.showCar(on);
            advance(0);
            return nightLights.nightEgoBeam.value;
          });
          if (world.weather !== weather) throw Error("Photo weather reached the simulation");
          return values;
        }""")
        assert markers[0] >= 0 and markers[1] == -1 and markers[2] >= 0, markers
        # Photo mode normally hides the rest of the page. A disconnect must
        # reveal the recovery action and stop any pending self-timer.
        stray_downloads = []
        page.on("download", lambda download: stray_downloads.append(download.suggested_filename))
        lost = page.evaluate("""() => {
          const {photo, view, world} = window.__jev;
          const ext = view.renderer.getContext().getExtension("WEBGL_lose_context");
          if (!ext) return false;
          photo.timerSelect.value = "3";
          photo.capture();
          if (!photo.timer) throw Error("Photo timer did not start");
          ext.loseContext();
          return {tick: world.tick};
        }""")
        if lost:
            reload_graphics = page.get_by_role("button", name="Reload graphics")
            reload_graphics.wait_for(state="visible", timeout=10_000)
            assert reload_graphics.evaluate("button => document.activeElement === button")
            page.keyboard.press("o")
            # Stay on the disconnected page past the original shutter deadline.
            page.wait_for_timeout(3200)
            assert not stray_downloads
            assert page.evaluate(
                """tick => {
              const {photo, view, world, advance} = window.__jev;
              advance(0.1);
              return view.renderer.getContext().isContextLost() && !photo.timer && !photo.active &&
                world.paused && world.tick === tick;
            }""",
                lost["tick"],
            )
            with page.expect_navigation(wait_until="domcontentloaded"):
                reload_graphics.click()
            page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=240_000)
            assert page.evaluate(
                """quality => {
              const {view, world, advance} = window.__jev;
              advance(0.1);
              const gl = view.renderer.getContext();
              return view.quality === quality && world.tick > 0 && !gl.isContextLost() && !gl.getError();
            }""",
                quality,
            )
            print("Photo timer cancelled on WebGL context loss, reload produced a running drive", flush=True)
        assert not errors, errors
    finally:
        page.close()
