"""Decode Replay Studio's WebM and animated WebP clips and check cancellation and unsupported browsers."""

# One second of the recording at half speed gives two seconds on screen. The colour change
# lands on a WebM keyframe, so seek back across it as well as forwards.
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
  const times = [];
  let progress;
  const encode = (cancel = false) => {
    const controller = new AbortController();
    return exportClip({
      edit: {from: 7, to: 8, rate: 0.5, shots: []},
      width: source.width, height: source.height, aspect: mode === "webp" ? "square" : "wide",
      caption: "Kitsilano", signal: controller.signal,
      render: async (t, paint) => {
        times.push(t);
        g.fillStyle = t < 7.5 ? "red" : "blue";
        g.fillRect(0, 0, source.width, source.height);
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
  const sample = new OffscreenCanvas(1, 1).getContext("2d");
  function pixel(image) {
    sample.drawImage(image, width / 2, height / 3, 1, 1, 0, 0, 1, 1);
    return [...sample.getImageData(0, 0, 1, 1).data];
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
      for (const [name, time] of [["late", 1.5], ["early", 0.5]]) {
        const sought = wait("seeked");
        video.currentTime = time;
        await sought;
        result[name] = pixel(video);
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
      for (const [name, frameIndex] of [["early", 0], ["late", track.frameCount - 1]]) {
        const {image} = await decoder.decode({frameIndex});
        result.size = [image.displayWidth, image.displayHeight];
        result.duration = (image.timestamp + image.duration) / 1e6;
        result[name] = pixel(image);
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
    # Both codecs are lossy. Read the scene well away from the caption.
    assert data["early"][0] > 200 and max(data["early"][1:3]) < 50, data
    assert data["late"][2] > 200 and max(data["late"][:2]) < 50, data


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
