// Replay Studio's preview and export, without a DOM or video encoder.
// node --experimental-default-type=module scripts/test_clip_picture.mjs
import {
  CAPTION_MAX,
  clipCrop,
  clipSize,
  clipTelemetry,
  drawClipPicture,
  speedAt,
} from "../static/js/ui/clip-picture.js";
import assert from "./safe_assert.mjs";

assert.equal(CAPTION_MAX, 60);
assert.deepEqual(clipCrop(801, 600, "original"), { x: 0, y: 0, width: 801, height: 600 });
assert.deepEqual(clipCrop(801, 600, "square"), { x: 100.5, y: 0, width: 600, height: 600 });
assert.deepEqual(clipCrop(640, 800, "wide"), { x: 0, y: 220, width: 640, height: 360 });
assert.deepEqual(clipCrop(1280, 720, "portrait"), { x: 437.5, y: 0, width: 405, height: 720 });
assert.deepEqual(clipSize(1920, 1080, "wide", 1280), { width: 1280, height: 720 });
assert.deepEqual(clipSize(390, 844, "square", 720), { width: 390, height: 390 });
assert.deepEqual(clipSize(1056, 1055, "wide", 720), { width: 720, height: 406 });
assert.deepEqual(clipSize(316, 598, "portrait", 720), { width: 316, height: 560 });

for (const [w, h] of [
  [2560, 1080],
  [390, 844],
  [1101, 807],
  [844, 390],
  [844, 844],
  [127, 71],
  [2, 2],
]) {
  for (const [aspect, ratio] of Object.entries({ original: w / h, wide: 16 / 9, square: 1, portrait: 9 / 16 })) {
    const crop = clipCrop(w, h, aspect);
    assert.ok(crop.x === 0 || crop.y === 0);
    assert.equal(crop.x * 2 + crop.width, w);
    assert.equal(crop.y * 2 + crop.height, h);
    assert.ok(Math.abs(crop.width / crop.height - ratio) < 1e-9);
    for (const limit of [237, 720, 1280]) {
      const { width, height } = clipSize(w, h, aspect, limit);
      assert.deepEqual(clipSize(width, height, aspect, limit), { width, height }, "export keeps the preview size");
      assert.ok([width, height].every((n) => n >= 2 && n % 2 === 0 && n <= limit));
      assert.ok(width <= crop.width + 1 && height <= crop.height + 1);
      assert.ok(Math.max(width, height) > Math.min(limit, Math.max(crop.width, crop.height)) - 2);
      assert.ok(Math.abs(width - height * ratio) <= Math.max(1, ratio) + 1e-9);
    }
  }
}

// Record the image and the labels in canvas pixels. Count every code point in the test font so
// a fit that slices into a multi-code-point character is easy to spot.
const credit = "© OpenStreetMap contributors";
function picture(width, height, caption, aspect = "original", source = { width, height }, mapCredits, telemetry) {
  const boxes = [],
    words = [],
    images = [];
  let depth = 0;
  let opaque = false;
  let cursor;
  const ctx = {
    canvas: { width, height },
    save() {
      depth++;
    },
    restore() {
      depth--;
    },
    resetTransform() {},
    beginPath() {},
    fill() {},
    clip() {},
    stroke() {},
    lineTo(x, y) {
      const box = boxes.at(-1);
      assert.ok(x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h);
    },
    arc(x, y, radius) {
      this.lineTo(x - radius, y - radius);
      this.lineTo(x + radius, y + radius);
      cursor = { x, y };
    },
    fillRect(...rect) {
      if (!images.length) {
        assert.equal(this.globalAlpha, 1);
        assert.match(this.fillStyle, /^#[a-f0-9]{6}$/i);
        assert.deepEqual(rect, [0, 0, width, height]);
        opaque = true;
      }
    },
    drawImage(canvas, ...args) {
      assert.ok(opaque, "an opaque backing goes under each picture");
      assert.ok(canvas === source);
      images.push(args);
    },
    roundRect(x, y, w, h) {
      assert.ok(x >= 0 && y >= 0 && x + w <= width && y + h <= height);
      assert.ok(y + h <= height / 3 || y >= (height * 2) / 3, "clear view through the centre");
      for (const box of boxes) {
        assert.ok(x + w < box.x || x > box.x + box.w || y + h < box.y || y > box.y + box.h, "no overlapping labels");
      }
      boxes.push({ x, y, w, h });
    },
    measureText(text) {
      return { width: [...text].length * Number.parseFloat(this.font.split(" ")[1]) * 0.6 };
    },
    fillText(text, x, y, maxWidth) {
      const box = boxes.at(-1);
      const left = x - maxWidth * { left: 0, right: 1, center: 0.5 }[this.textAlign];
      assert.ok(left >= box.x && left + maxWidth <= box.x + box.w && y > box.y && y < box.y + box.h);
      assert.ok(maxWidth >= this.measureText(text).width, "text fits without squeezing");
      words.push(text);
    },
  };
  drawClipPicture(ctx, source, { aspect, caption, mapCredits, telemetry });
  assert.equal(depth, 0);
  assert.equal(images.length, 1);
  assert.deepEqual(images[0].slice(4), [0, 0, width, height]);
  const gauge = telemetry && boxes.pop();
  if (telemetry) assert.deepEqual(words.splice(-2), [String(telemetry.speed), telemetry.unit]);
  const credits = mapCredits ?? [credit];
  if (credits.length) {
    const last = boxes.at(-1);
    assert.ok(last.x + last.w >= width * 0.95 && last.y + last.h >= height * 0.95);
  }
  const title = caption.trim() ? words.shift() : "";
  assert.equal(words.join(" "), credits.join(" "));
  return { image: images[0], title, lines: words, corner: boxes.at(-1), gauge, cursor };
}

// Fractional trims, a rolling recorder, and a duplicate final checkpoint. The graph should
// include the two fractional endpoints and leave out the tall peaks outside this cut.
const trace = [
  { t: 100, speed: 40 },
  { t: 101, speed: 0 },
  { t: 102, speed: 10 },
  { t: 103, speed: 0 },
  { t: 104, speed: 45 },
  { t: 104, speed: 35 },
];
const edit = { telemetry: "trace", from: 101.5, to: 102.5 };
assert.equal(speedAt([], 3), null);
assert.equal(speedAt(trace, 100.25), 30);
assert.equal(speedAt(trace, 104), 35);
assert.equal(clipTelemetry(trace, { ...edit, telemetry: "off" }, 102), null);
assert.equal(clipTelemetry(trace, { ...edit, telemetry: undefined }, 102), null);
assert.equal(clipTelemetry([], edit, 102), null);
assert.equal(clipTelemetry(trace, edit, 104), null);
assert.equal(clipTelemetry(trace, edit, 100), null);
const speedOnly = clipTelemetry(trace, { ...edit, telemetry: "speed" }, 102, "mph");
assert.deepEqual(speedOnly, { speed: 22, unit: "mph" });
const midway = clipTelemetry(trace, edit, 102);
assert.deepEqual(midway, {
  speed: 36,
  unit: "km/h",
  graph: {
    points: [
      [0, 5],
      [0.5, 10],
      [1, 5],
    ],
    peak: 10,
    progress: 0.5,
    speed: 10,
  },
});
assert.deepEqual(clipTelemetry(trace, { ...edit, rate: 0.5 }, 102), midway);
assert.deepEqual(clipTelemetry(trace, { ...edit, from: 104, to: 104 }, 104), { speed: 126, unit: "km/h" });
const final = clipTelemetry(trace, { ...edit, from: 103, to: 104 }, 103.9);
assert.equal(final.graph.speed.toFixed(1), "40.5");
assert.equal(final.graph.peak, 45);
assert.deepEqual(final.graph.points.at(-1), [1, 35]);
const start = clipTelemetry(trace, edit, edit.from);
const end = clipTelemetry(trace, edit, edit.to);
assert.equal(start.speed, 18);
assert.equal(end.speed, 18);
assert.equal(start.graph.progress, 0);
assert.equal(end.graph.progress, 1);

// A standalone clip keeps the full licence sentence even on the smallest preview.
const vancouver = [credit, "Contains information licensed under the Open Government Licence – Vancouver."];
const credited = (w, h, credits) => picture(w, h, "West 8th", "original", undefined, credits);
for (const [w, h] of [
  [1280, 720],
  [720, 720],
  [406, 720],
  [390, 844],
  [220, 390],
  [96, 170],
  [96, 320],
  [96, 96],
  [160, 90],
  [128, 72],
]) {
  const { title, lines, corner } = credited(w, h, vancouver);
  const withGauge = (reading) => picture(w, h, "🚙".repeat(60), "original", undefined, vancouver, reading);
  const first = withGauge(start);
  const middle = withGauge(midway);
  const last = withGauge(end);
  assert.deepEqual(first.gauge, middle.gauge);
  assert.deepEqual(last.gauge, middle.gauge);
  assert.ok(first.cursor.x < middle.cursor.x && last.cursor.x > middle.cursor.x);
  assert.ok(first.cursor.y > middle.cursor.y && last.cursor.y === first.cursor.y);
  assert.equal(withGauge(speedOnly).cursor, undefined);
  assert.ok(picture(w, h, "", "original", undefined, [], midway).cursor);
  assert.equal(title, "West 8th");
  assert.ok(lines.at(-1).endsWith("Licence – Vancouver."));
  if (w >= 390) {
    assert.deepEqual(lines, [
      credit,
      "Contains information licensed under the",
      "Open Government Licence – Vancouver.",
    ]);
    assert.ok(corner.w * corner.h < w * h * 0.05, "the credit stays in one corner");
  }
}
assert.deepEqual(credited(390, 844, [credit]).lines, [credit]);
assert.deepEqual(credited(390, 844, []).lines, [], "the practice grid has no map credits");

// Keep a changed source in proportion. An already rounded preview needs no further resampling.
assert.deepEqual(picture(844, 474, "", "wide").image, [0, 0, 844, 474, 0, 0, 844, 474]);
assert.deepEqual(
  picture(640, 360, "", "original", { width: 360, height: 640 }).image,
  [0, 218.75, 360, 202.5, 0, 0, 640, 360],
);
assert.deepEqual(
  picture(360, 640, "", "portrait", { width: 1280, height: 720 }).image,
  [437.5, 0, 405, 720, 0, 0, 360, 640],
);
assert.equal(picture(320, 180, " \n\t ").title, "");
assert.equal(picture(390, 844, "  Québec\n\t City  🚙   ").title, "Québec City 🚙");
assert.equal(picture(960, 540, "Go\ud800").title, "Go\ufffd");
assert.equal(picture(1280, 720, "a".repeat(60)).title, "a".repeat(60));
assert.equal(picture(1280, 720, "🚙".repeat(60)).title, "🚙".repeat(60));
assert.equal(picture(1280, 720, "a".repeat(61)).title, `${"a".repeat(59)}…`);
for (const unit of ["🚙", "e\u0301", "🇨🇦", "👩🏽‍🔧"]) {
  for (const [w, h] of [
    [96, 170],
    [128, 72],
    [160, 90],
    [390, 844],
    [720, 406],
  ]) {
    const { title } = picture(w, h, unit.repeat(100));
    assert.ok(title.endsWith("…") && title.length > 1);
    assert.ok(Number.isInteger((title.length - 1) / unit.length));
    assert.equal(title.slice(0, -1), unit.repeat((title.length - 1) / unit.length));
  }
}
console.log("ok - clip framing, attribution, captions and recorded speed");
