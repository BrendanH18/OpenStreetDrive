"""Decode Replay Studio's WebM and animated WebP clips and check cancellation and unsupported browsers."""

# One second of the recording at half speed gives two seconds on screen. The colour,
# caption and speed change on a WebM keyframe, so seek back across it as well as forwards.
EXPORT_CLIP = """async mode => {
  const source = document.createElement("canvas");
  source.width = 1600;
  source.height = 1200;
  const g = source.getContext("2d");
  if (mode !== "webm") delete window.VideoEncoder;
  if (mode === "webp") {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    probe.getContext("2d").fillRect(0, 0, 1, 1);
    const blob = await new Promise(done => probe.toBlob(done, "image/webp"));
    if (blob?.type !== "image/webp" || !window.ImageDecoder || !await ImageDecoder.isTypeSupported("image/webp"))
      return {skip: "Browser lacks WebP encoding or animation decoding"};
  }
  if (mode === "unsupported") {
    // Browsers return PNG when they don't recognise the requested canvas format.
    const {toBlob} = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function(done) { toBlob.call(this, done, "image/png"); };
  }
  const {exportClip} = await import("/js/ui/clip-export.js");
  const {drawClipPicture} = await import("/js/ui/clip-picture.js");
  const edit = {
    from: 7, to: 8, rate: 0.5, aspect: mode === "webp" ? "square" : "wide",
    caption: "Kitsilano", telemetry: "speed",
    shots: [{at: 7, camera: "chase"}, {at: 7.5, camera: "wheel", caption: "Go"}],
  };
  // The last frame before the cut is at 7.4792 s (WebM) or 7.4583 s (WebP).
  const recording = {
    units: "mph", mapCredits: ["© OpenStreetMap contributors"],
    trace: [{t: 7, speed: 0}, {t: 7.48, speed: 0}, {t: 7.5, speed: 10}, {t: 8, speed: 10}],
  };
  const times = [];
  let progress;
  const encode = (cancel = false) => {
    const controller = new AbortController();
    return exportClip({
      edit, recording, width: source.width, height: source.height, signal: controller.signal,
      render: async (t, paint) => {
        times.push(t);
        g.fillStyle = t < 7.5 ? "red" : "blue";
        g.fillRect(0, 0, source.width, source.height);
        // A wide crop keeps the left and right marks, a square crop the top and bottom.
        g.fillStyle = "lime";
        for (const x of [0, source.width - 80]) g.fillRect(x, source.height / 2 - 40, 80, 80);
        for (const y of [0, source.height - 80]) g.fillRect(source.width / 2 - 40, y, 80, 80);
        paint(source);
        // The WebGL drawing buffer is only available during the draw.
        g.clearRect(0, 0, source.width, source.height);
        if (cancel && times.length === 2) controller.abort();
      },
      onProgress: status => { progress = status; },
    });
  };
  if (mode === "unsupported") {
    try { await encode(); }
    catch (error) { return {message: error.message, rendered: times.length}; }
    throw Error("Export succeeded without either encoder");
  }

  // Start over in the same document after stopping an export already in progress.
  let aborted;
  try { await encode(true); }
  catch (error) {
    if (error.name !== "AbortError") throw error;
    aborted = true;
  }
  const stoppedAt = times.length;
  times.length = 0;
  progress = null;
  const {blob, extension, width, height, fps} = await encode();
  const result = {aborted, stoppedAt, extension, width, height, fps, type: blob.type, progress, times};
  const sample = new OffscreenCanvas(width, height).getContext("2d", {willReadFrequently: true});
  const reference = document.createElement("canvas");
  reference.width = width;
  reference.height = height;
  const expected = reference.getContext("2d", {alpha: false, willReadFrequently: true});
  // Compare the bright text in each corner separately. The solid red and blue street,
  // the blue caption accent and the dark backplates cannot count as text.
  function overlap(x, y, w, h) {
    const a = sample.getImageData(x, y, w, h).data;
    const b = expected.getImageData(x, y, w, h).data;
    const bright = (p, k) => Math.min(p[k], p[k + 1], p[k + 2]) > 150;
    let both = 0, either = 0, ink = 0;
    for (let k = 0; k < a.length; k += 4) {
      const actual = bright(a, k), wanted = bright(b, k);
      if (actual) ink++;
      if (actual && wanted) both++;
      if (actual || wanted) either++;
    }
    return {ink, overlap: either ? both / either : 0};
  }
  function pixels(image, index) {
    // Supply the expected words and reading directly, independently of replay time lookup.
    const incoming = index >= fps;
    sample.drawImage(image, 0, 0);
    drawClipPicture(expected, source, {
      caption: incoming ? "Go" : "Kitsilano",
      telemetry: {speed: incoming ? 22 : 0, unit: "mph"},
    });
    const marked = (x, y) => sample.getImageData(x, y, 1, 1).data[1] > 200;
    return {
      scene: [...sample.getImageData(width / 2, height / 3, 1, 1).data],
      sides: [marked(20, height / 2), marked(width - 20, height / 2)],
      ends: [marked(width / 2, 20), marked(width / 2, height - 20)],
      // Both outputs have a 720 px short side. Exclude the accent and the fixed unit label.
      caption: overlap(52, 20, 300, 48),
      speed: overlap(24, height - 82, 70, 37),
    };
  }

  if (mode === "webm") {
    const video = document.createElement("video");
    const url = URL.createObjectURL(blob);
    const wait = event => new Promise((resolve, reject) => {
      video["on" + event] = resolve;
      video.onerror = () => reject(Error(video.error.message));
    });
    try {
      const loaded = wait("loadeddata");
      video.src = url;
      await loaded;
      result.size = [video.videoWidth, video.videoHeight];
      result.duration = video.duration;
      for (const [name, index] of [["late", 1.5 * fps], ["early", fps / 2], ["before", fps - 1], ["cut", fps]]) {
        const sought = wait("seeked");
        // Seek inside the frame, clear of timestamps rounded to the nearest millisecond.
        video.currentTime = (index + 0.25) / fps;
        await sought;
        result[name] = pixels(video, index);
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    const decoder = new ImageDecoder({type: blob.type, data: await blob.arrayBuffer(), preferAnimation: true});
    try {
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      result.frames = track.frameCount;
      const frames = [["early", 0], ["before", fps - 1], ["cut", fps], ["late", track.frameCount - 1]];
      for (const [name, frameIndex] of frames) {
        const {image} = await decoder.decode({frameIndex});
        result.size = [image.displayWidth, image.displayHeight];
        result.duration = (image.timestamp + image.duration) / 1e6;
        result[name] = pixels(image, frameIndex);
        result[name].time = image.timestamp / 1e6;
        image.close();
      }
    } finally {
      decoder.close();
    }
  }
  return result;
}"""


def check_result(mode, data):
    times = data.pop("times", [])
    print(f"Replay Studio {mode} {data}", flush=True)
    if mode == "unsupported":
        assert data["rendered"] == 0, data
        assert all(word in data["message"].lower() for word in ("browser", "webm", "webp")), data
        return
    if mode == "webp" and data.get("skip"):
        return
    assert data.get("aborted") and data["stoppedAt"] == 2, data
    width, height, fps, mime = (1280, 720, 24, "video/webm") if mode == "webm" else (720, 720, 12, "image/webp")
    assert data["extension"] == mode and data["type"] == mime and data["fps"] == fps, data
    assert data["size"] == [data["width"], data["height"]] == [width, height], data
    assert abs(data["duration"] - 2) < 0.002, data
    if mode == "webp":
        assert data["frames"] == 2 * fps, data
    assert len(times) == 2 * fps, times
    assert all(abs(t - (7 + i * 0.5 / fps)) < 1e-6 for i, t in enumerate(times)), times
    progress = data["progress"]
    assert progress and progress["done"] == progress["total"] == 2 * fps, data
    assert all(progress[key] == data[key] for key in ("extension", "width", "height", "fps")), data
    # Both codecs are lossy. Allow small differences around the edges of letters and digits.
    for name, index in (("early", 0), ("before", fps - 1), ("cut", fps), ("late", 2 * fps - 1)):
        frame = data[name]
        if mode == "webp":
            assert abs(frame["time"] - index / fps) < 0.001, data
        r, g, b, _ = frame["scene"]
        if index < fps:
            assert r > 200 and max(g, b) < 50, data
        else:
            assert b > 200 and max(r, g) < 50, data
        assert frame["sides"] == [mode == "webm"] * 2 and frame["ends"] == [mode == "webp"] * 2, data
        for label in ("caption", "speed"):
            assert frame[label]["ink"] > 100 and frame[label]["overlap"] > 0.85, data
    # Check the decoded change independently of the reference renderer. "Go" is shorter
    # than "Kitsilano" and the two digits in 22 occupy more pixels than a single zero.
    before, cut = data["before"], data["cut"]
    assert before["caption"]["ink"] > 2 * cut["caption"]["ink"], data
    assert cut["speed"]["ink"] > 1.25 * before["speed"]["ink"], data


def check_clip_export(browser, url):
    page = browser.new_page(bypass_csp=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        for mode in ("webm", "webp", "unsupported"):
            # A fresh module graph and native canvas methods for each capability check.
            page.goto(url.rstrip("/") + "/viewer-check?modules=1", wait_until="domcontentloaded")
            data = page.wait_for_function(EXPORT_CLIP, arg=mode, timeout=60_000).json_value()
            check_result(mode, data)
            assert not errors, errors
    finally:
        page.close()
