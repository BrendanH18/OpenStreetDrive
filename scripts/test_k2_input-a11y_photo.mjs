import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const {
  PhotoMode,
  CAPTION_MAX,
  CROPS,
  GALLERY_SIZE,
  GUIDES,
  MAX_SAVE_PX,
  PHOTO_KEYS,
  TIMERS,
  TIME_JUMPS,
  cropRect,
  outputSize,
  saveScale,
  stampLines,
  stampText,
} = await import("../static/js/ui/photo-mode.js");
const { TIME_PRESETS } = await import("../static/js/sim/world-clock.js");
const { sheetLayout, paintSheet } = await import("../static/js/ui/photo-sheet.js");
const { SHORTCUT_KEYS } = await import("../static/js/ui/input.js");
const { MOTION_CHOICES, STEER_RAMPS, TEXT_SIZES, displayState } = await import("../static/js/ui/a11y-settings.js");

// Crops: the largest centred box of the guide's ratio; other guides keep the frame.
assert.deepEqual(cropRect(1920, 1080, "square"), { x: 420, y: 0, width: 1080, height: 1080 });
assert.deepEqual(cropRect(1920, 1080, "portrait"), { x: 528, y: 0, width: 864, height: 1080 });
assert.deepEqual(cropRect(390, 844, "landscape"), { x: 0, y: 312, width: 390, height: 219 });
assert.deepEqual(cropRect(844, 390, "vertical"), { x: 312, y: 0, width: 219, height: 390 });
assert.deepEqual(cropRect(844, 390, "landscape"), { x: 75, y: 0, width: 693, height: 390 });
assert.deepEqual(cropRect(390, 844, "vertical"), { x: 0, y: 75, width: 390, height: 693 });
assert.deepEqual(cropRect(1920, 1080, "cinema"), { x: 0, y: 138, width: 1920, height: 803 });
assert.deepEqual(
  cropRect(1080, 1920, "cinema"),
  { x: 0, y: 734, width: 1080, height: 452 },
  "a tall frame keeps its width",
);
assert.deepEqual(cropRect(800, 600, "thirds"), { x: 0, y: 0, width: 800, height: 600 });
assert.deepEqual(cropRect(0, 0, "square"), { x: 0, y: 0, width: 1, height: 1 });
for (const guide of Object.keys(CROPS)) assert.ok(Object.hasOwn(GUIDES, guide), `${guide} is a guide`);
assert.equal(GUIDES.cinema, "2.39:1 crop");
assert.equal(GUIDES.landscape, "16:9 crop");
assert.equal(GUIDES.vertical, "9:16 crop");
// At 2× the crop rounds once, in the larger buffer. A guide alone keeps the entire picture.
assert.deepEqual(outputSize(844, 390, { guide: "vertical", scale: 2, crop: true }), {
  width: 439,
  height: 780,
  megapixels: 0.3,
});
assert.deepEqual(outputSize(844, 390, { guide: "vertical" }), outputSize(844, 390));
// The 2× size, unless the buffer would pass the GPU limit.
assert.equal(saveScale(2, 1920, 1080), 2);
assert.equal(MAX_SAVE_PX, 8192);
for (const [long, scale] of [
  [4096, 2],
  [4097, 1],
]) {
  assert.equal(saveScale(2, long, 1080), scale);
  assert.equal(saveScale(2, 1080, long), scale);
}
assert.equal(saveScale(1, 1920, 1080), 1);
assert.equal(saveScale(3, 1920, 1080), 1, "only the offered sizes");

// Three floors the scaled CSS dimensions. A failed resize or render must also restore the live ratio.
for (const [width, ratio, saved, failAt] of [
  [384, 1.25, 960, "resize"],
  [2729, 1.5, 8187, "render"],
  [2731, 1.5, 4096, "render"], // doubling requires 8193 px although the live buffer is only 4096.
]) {
  const ratios = [];
  let resizes = 0;
  const view = {
    renderer: {
      domElement: { width: Math.floor(width * ratio), height: 300 },
      getSize: () => ({ x: width, y: 300 / ratio }),
      getPixelRatio: () => ratio,
      setPixelRatio: (value) => ratios.push(value),
    },
    resize() {
      if (++resizes === 1 && failAt === "resize") throw new Error("resize");
    },
    render() {
      throw new Error("render");
    },
  };
  const photo = {
    view,
    scaleSelect: { value: "2" },
    cropCheck: {},
    stampCheck: {},
    frameSelect: {},
    guide: {},
    sizeNote: {},
  };
  assert.equal(PhotoMode.prototype.showSize.call(photo).width, saved);
  assert.throws(() => PhotoMode.prototype.compose.call(photo), new RegExp(failAt));
  assert.deepEqual(ratios, saved === view.renderer.domElement.width ? [] : [2 * ratio, ratio]);
  assert.equal(resizes, ratios.length);
}
// The stamp, timers, jumps and keys.
assert.equal(stampText("Kitsilano, Vancouver", 19.5), "Kitsilano, Vancouver · 19:30");
assert.equal(stampText("", 7), "07:00");
assert.equal(stampText("Grid", NaN), "Grid");
// The print title, corner stamp and saved preference all use the same complete characters.
{
  const caption = "🇨🇦".repeat(CAPTION_MAX);
  let saved;
  const photo = {
    captionInput: { value: `${caption}extra` },
    place: "Ottawa",
    hour: 7,
    view: {},
    timerSelect: {},
    scaleSelect: {},
    cropCheck: {},
    stampCheck: {},
    formatSelect: {},
    frameSelect: {},
    cornerSelect: {},
    optionsPreference: { write: (options) => (saved = options.caption) },
    layOut() {},
  };
  assert.deepEqual(PhotoMode.prototype.words.call(photo), {
    title: caption,
    detail: "Ottawa · 07:00",
    stamp: `${caption} · Ottawa · 07:00`,
  });
  PhotoMode.prototype.saveOptions.call(photo);
  assert.equal(saved, caption);

  // Measure in UTF-16 units to put the available width partway through a flag.
  const g = { measureText: (text) => ({ width: text.length }) };
  const rows = stampLines(g, caption, 43);
  assert.deepEqual(rows, Array(6).fill("🇨🇦".repeat(10)));
  assert.deepEqual(stampLines(g, "First snow in Ottawa", 10), ["First snow", "in Ottawa"]);
}
assert.deepEqual([...TIMERS], [0, 3, 10]);
const jumps = TIME_JUMPS.map(([name]) => name);
assert.deepEqual(jumps, ["dawn", "noon", "golden", "dusk", "night"]);
assert.deepEqual(
  jumps.map((name) => TIME_PRESETS[name]),
  [7.1, 13.2, 18.3, 19.2, 22.5],
);
assert.equal(GALLERY_SIZE, 6);
// A contact sheet keeps the whole saved frame, even when a very tall shot
// sits beside a panorama. No two frames touch or exchange positions.
{
  const credits = [
    "© OpenStreetMap contributors",
    "Contains information licensed under the Open Government Licence – Vancouver.",
  ];
  const originals = [9 / 16, 2.39, 1, 4 / 5, 16 / 9, 390 / 844].map((ratio) => ({
    width: Math.round(2000 * ratio),
    height: 2000,
    image: { decode: async () => {} },
  }));
  assert.throws(() => sheetLayout(originals.slice(0, 1)), RangeError);
  assert.throws(() => sheetLayout([...originals, originals[0]]), RangeError);
  for (let n = 2; n <= GALLERY_SIZE; n++) {
    const items = originals.slice(0, n);
    const { width, height, frames } = sheetLayout(items, credits);
    assert.equal(frames.length, n);
    assert.ok(width * height <= 4e6 && Math.max(width, height) <= 2400);
    for (const [i, frame] of frames.entries()) {
      const { x, y, width: w, height: h } = frame;
      assert.ok(x > 0 && y > 0 && x + w < width && y + h < height && w > 0 && h > 0);
      assert.ok(Math.abs(w / h - items[i].width / items[i].height) < 1e-6);
      for (const prior of frames.slice(0, i))
        assert.ok(y > prior.y + prior.height || (y === prior.y && x > prior.x + prior.width));
    }
  }
  const labels = [];
  const g = { fillRect() {}, scale() {}, drawImage() {}, fillText: (text) => labels.push(text) };
  const canvas = { getContext: () => g };
  await paintSheet(canvas, originals, { credits, place: "Kitsilano", preview: true });
  assert.ok(Math.max(canvas.width, canvas.height) <= 900);
  for (const credit of credits) assert.ok(labels.includes(credit));
  labels.length = 0;
  await paintSheet(canvas, originals, { credits: [], place: "practice grid" });
  for (const credit of credits) assert.ok(!labels.includes(credit));
  const stop = new AbortController();
  originals[0].image.decode = async () => stop.abort();
  await assert.rejects(paintSheet(canvas, originals, { signal: stop.signal }), { name: "AbortError" });
}
for (const key of ["[", "]", ",", "."]) assert.ok(!SHORTCUT_KEYS.includes(key), `${key} is free outside photo mode`);
assert.ok(PHOTO_KEYS.includes("r") && PHOTO_KEYS.includes(" "), "R and Space are photo-mode keys there");

// Display choices: classes and the text scale.
const plain = displayState({});
assert.deepEqual(
  Object.entries(plain.classes).filter(([, on]) => on),
  [],
);
assert.equal(plain.scale, 1);
const big = displayState({ textSize: 130, contrast: true, palette: "cvd", spacing: true });
assert.equal(big.scale, 1.3);
for (const name of ["ui-scaled", "high-contrast", "cvd-palette", "text-spacing"])
  assert.equal(big.classes[name], true, name);
assert.equal(displayState({ textSize: 999 }).scale, 1, "only the offered sizes");
assert.deepEqual([...TEXT_SIZES], [100, 115, 130, 150, 200]);
// Motion: the system's preference unless the driver chose.
assert.equal(displayState({ motion: "system" }, true).classes["reduce-motion"], true);
assert.equal(displayState({ motion: "system" }, false).classes["reduce-motion"], false);
assert.equal(displayState({ motion: "reduce" }, false).classes["reduce-motion"], true);
assert.equal(displayState({ motion: "full" }, true).classes["reduce-motion"], false);
assert.equal(displayState({ motion: "full" }, true).classes["full-motion"], true);
assert.deepEqual([...MOTION_CHOICES], ["system", "reduce", "full"]);
assert.deepEqual(STEER_RAMPS, { off: 0, short: 0.25, long: 0.5 });

process.exit(0);
