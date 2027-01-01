import { getEventListeners } from "node:events";
import { exportClip } from "../static/js/ui/clip-export.js";
import assert, { assertFields, near, same } from "./safe_assert.mjs";

const video = { extension: "webm", width: 1280, height: 720, fps: 24 };
const animation = { extension: "webp", width: 720, height: 406, fps: 12 };

// The source disappears as soon as paint returns. The encoder reads the copy a turn later.
function studio(fallback = false) {
  const controller = new AbortController();
  const blob = new Blob(["clip"]);
  const attempts = [];
  const progress = [];
  const times = [];
  const pictures = [];
  const calls = { canvases: 0, draws: 0, finishes: 0, closes: 0 };
  const ctx = {};
  const canvas = {
    getContext(kind) {
      assert.equal(kind, "2d");
      return ctx;
    },
  };
  const encoder = {
    async add(frame, index) {
      same(frame, canvas);
      assert.equal(index, times.length);
      await Promise.resolve();
      times.push(ctx.t);
    },
    async finish() {
      calls.finishes++;
      return blob;
    },
    close() {
      calls.closes++;
    },
  };
  const options = {
    edit: {
      from: 123.25,
      to: 123.375,
      rate: 1,
      shots: [{ at: 123.25, camera: "chase" }],
      aspect: "wide",
      caption: "West 8th",
      telemetry: "off",
    },
    width: 2560,
    height: 1600,
    recording: {
      trace: [
        { t: 123.25, speed: 10 },
        { t: 124.75, speed: 22 },
      ],
      units: "mph",
      mapCredits: [
        "© OpenStreetMap contributors",
        "Contains information licensed under the Open Government Licence – Vancouver.",
      ],
    },
    signal: controller.signal,
    async render(t, paint) {
      assert.equal(times.length, calls.draws, "finish encoding before drawing again");
      await Promise.resolve();
      const source = { t };
      paint(source);
      source.t = null;
    },
    onProgress(update, picture) {
      same(picture, canvas);
      assert.equal(update.done, times.length, "progress counts encoded frames");
      progress.push(update);
    },
  };
  const deps = {
    async webm(config) {
      attempts.push({ extension: "webm", ...config });
      return fallback ? null : encoder;
    },
    async webp(config) {
      attempts.push({ extension: "webp", ...config });
      return encoder;
    },
    makeCanvas() {
      calls.canvases++;
      return canvas;
    },
    draw(context, source, { aspect, mapCredits, ...picture }) {
      same(context, ctx);
      assert.equal(aspect, options.edit.aspect);
      assert.deepEqual(mapCredits, options.recording.mapCredits);
      pictures.push(picture);
      calls.draws++;
      ctx.t = source.t;
    },
  };
  const run = () => exportClip(options, deps);
  return { run, options, deps, controller, encoder, blob, canvas, calls, times, pictures, attempts, progress };
}

for (const [format, total] of [
  [video, 3], // ends on a frame boundary
  [animation, 2], // final frame runs partway to the next boundary
]) {
  const s = studio(format === animation);
  const { blob, ...details } = await s.run();
  same(blob, s.blob);
  assert.deepEqual(details, format);
  assert.deepEqual(s.attempts, format === video ? [video] : [video, animation]);
  assert.deepEqual([s.canvas.width, s.canvas.height], [format.width, format.height]);
  assert.deepEqual(s.calls, { canvases: 1, draws: total, finishes: 1, closes: 1 });
  assert.deepEqual(s.pictures, Array(total).fill({ caption: "West 8th", telemetry: null }));
  assert.deepEqual(
    s.times,
    Array.from({ length: total }, (_, i) => 123.25 + i / format.fps),
  );
  assert.deepEqual(
    s.progress,
    Array.from({ length: total + 1 }, (_, done) => ({ done, total, ...format })),
  );
  assert.equal(getEventListeners(s.controller.signal, "abort").length, 0);
}

// Half a second of replay fills one output second. Each incoming shot changes the caption.
function threeShots(edit, telemetry) {
  Object.assign(edit, { to: 124.75, rate: 0.5, telemetry });
  edit.shots.push({ at: 123.75, camera: "wheel", caption: "Turning" }, { at: 124.25, camera: "sweep", caption: "" });
}

function checkCaptions(pictures, fps) {
  assert.deepEqual(
    pictures.map((picture) => picture.caption),
    ["West 8th", "Turning", ""].flatMap((caption) => Array(fps).fill(caption)),
  );
}

for (const format of [video, animation]) {
  const s = studio(format === animation);
  threeShots(s.options.edit, "speed");
  await s.run();
  checkCaptions(s.pictures, format.fps);
  assert.deepEqual(
    s.pictures.filter((_, i) => i % (format.fps / 2) === 0).map((picture) => picture.telemetry),
    [22, 27, 31, 36, 40, 45].map((speed) => ({ speed, unit: "mph" })),
  );
}

{
  const s = studio();
  s.options.edit.telemetry = "trace";
  s.options.recording.trace = [];
  await s.run();
  assert.deepEqual(s.pictures, Array(3).fill({ caption: "West 8th", telemetry: null }));
}

// One checkpoint, an inexact cut on a frame boundary, and the full forty seconds of slow motion.
for (const [span, rate, total] of [
  [0, 1, 1],
  [1 / 24 + 1e-12, 1, 1],
  [20, 0.5, 960],
]) {
  const s = studio();
  const { from } = s.options.edit;
  Object.assign(s.options.edit, { to: from + span, rate });
  s.options.signal = undefined;
  s.options.onProgress = undefined;
  await s.run();
  assert.deepEqual(
    s.times,
    Array.from({ length: total }, (_, i) => from + (i * rate) / video.fps),
  );
}

for (const invalid of [{ to: Infinity }, { to: 123 }, { to: 144 }, { rate: 0 }]) {
  const s = studio();
  Object.assign(s.options.edit, invalid);
  await assert.rejects(s.run(), RangeError);
  assert.deepEqual(s.attempts, []);
}

// Cancellation settles immediately even if the pending operation never answers. A late encoder
// is still closed, a late draw is ignored and no further progress is sent.
async function cancelDuring(stage, fail = false) {
  const s = studio(stage === "webp");
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const opening = stage in s.deps;
  const owner = opening ? s.deps : stage === "render" ? s.options : s.encoder;
  owner[stage] = (...args) => {
    if (stage === "finish") s.calls.finishes++;
    started.resolve(args);
    return pending.promise;
  };
  const result = s.run();
  const [, paint] = await started.promise;
  const updates = s.progress.length;
  const draws = s.calls.draws;
  s.controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(s.calls.closes, opening ? 0 : 1, stage);
  if (stage === "render") paint({ t: 999 });
  if (fail) pending.reject(new Error("Video failed after cancellation"));
  else pending.resolve(opening ? s.encoder : s.blob);
  await new Promise(setImmediate);
  if (fail) assert.deepEqual(s.attempts, [video], "a late failure cannot start the fallback");
  assert.equal(s.calls.closes, 1, stage);
  assert.equal(s.calls.draws, draws, stage);
  assert.equal(s.progress.length, updates, stage);
  assert.equal(s.calls.finishes, stage === "finish" ? 1 : 0, stage);
  assert.equal(getEventListeners(s.controller.signal, "abort").length, 0, stage);
}
for (const stage of ["webm", "webp", "render", "add", "finish"]) await cancelDuring(stage);
for (const stage of ["add", "finish"]) await cancelDuring(stage, true);

{
  const s = studio();
  s.controller.abort();
  await assert.rejects(s.run(), { name: "AbortError" });
  assert.deepEqual(s.attempts, []);
}
for (const stop of [0, 1, 3]) {
  const s = studio();
  s.options.onProgress = ({ done }) => {
    if (done === stop) s.controller.abort();
  };
  await assert.rejects(s.run(), { name: "AbortError" });
  assert.equal(s.times.length, stop);
  assertFields(s.calls, { finishes: 0, closes: 1 });
}

// No encoder, a missing frame and an encoder failure must never yield a partial download.
{
  const s = studio(true);
  s.deps.webp = async () => null;
  await assert.rejects(s.run(), /browser.*WebM.*WebP/);
  assert.equal(s.calls.canvases, 0);
  assert.deepEqual(s.progress, []);
}
{
  const s = studio();
  s.options.render = async () => {};
  await assert.rejects(s.run(), /capture a frame/);
  assert.equal(s.calls.closes, 1);
  assert.deepEqual(s.times, []);
}
for (const stage of ["render", "draw", "add", "finish"]) {
  const s = studio();
  const writes = stage === "add" || stage === "finish";
  s.deps.webp = async (config) => {
    s.attempts.push({ extension: "webp", ...config });
    return null;
  };
  const owner = stage === "render" ? s.options : stage === "draw" ? s.deps : s.encoder;
  const failure = new Error(stage);
  owner[stage] = () => {
    if (stage === "draw") throw failure;
    return Promise.reject(failure);
  };
  await assert.rejects(s.run(), (error) => error === failure);
  assert.equal(s.calls.closes, 1);
  assert.deepEqual(s.attempts, writes ? [video, animation] : [video]);
  assert.equal(getEventListeners(s.controller.signal, "abort").length, 0);
}

// A video encoder failure after the first cut discards that attempt. The fallback
// starts at the in point, with its own frame rate, canvas and progress counter.
for (const stage of ["add", "finish"]) {
  const s = studio();
  threeShots(s.options.edit, "trace");
  let closed = false;
  const preview = [];
  s.deps.webm = async () => ({
    async add(_canvas, index) {
      if (stage === "add" && index > video.fps) throw Error("Video failed");
      preview.push(index);
    },
    async finish() {
      throw Error("Video failed");
    },
    close() {
      closed = true;
    },
  });
  s.options.render = async (t, paint) => paint({ t });
  s.options.onProgress = (status) => s.progress.push(status);
  const { extension } = await s.run();
  assert.equal(extension, "webp");
  assert.ok(closed);
  const written = stage === "add" ? video.fps + 1 : 3 * video.fps;
  assert.deepEqual(
    preview,
    Array.from({ length: written }, (_, i) => i),
  );
  const total = 3 * animation.fps;
  assert.deepEqual(
    s.times,
    Array.from({ length: total }, (_, i) => 123.25 + (i * 0.5) / animation.fps),
  );
  const retry = s.pictures.slice(-total);
  checkCaptions(retry, animation.fps);
  assert.deepEqual(retry[0], s.pictures[0]);
  retry.forEach(({ telemetry }, i) => near(telemetry.graph.progress, i / total));
  assert.deepEqual([retry[0].telemetry.speed, retry[animation.fps].telemetry.speed], [22, 31]);
  assert.equal(s.calls.canvases, 2);
  assert.equal(s.calls.closes, 1);
  assert.deepEqual(
    s.progress.slice(-total - 1),
    Array.from({ length: total + 1 }, (_, done) => ({ done, total, ...animation })),
  );
}
