import { getEventListeners } from "node:events";
import { exportClip } from "../static/js/ui/clip-export.js";
import assert, { assertFields, same } from "./safe_assert.mjs";

const video = { extension: "webm", width: 1280, height: 720, fps: 24 };
const animation = { extension: "webp", width: 720, height: 406, fps: 12 };

// The source disappears as soon as paint returns. The encoder reads the copy a turn later.
function studio(fallback = false) {
  const controller = new AbortController();
  const blob = new Blob(["clip"]);
  const attempts = [];
  const progress = [];
  const times = [];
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
    edit: { from: 123.25, to: 123.375, rate: 1, shots: [{ at: 123.25, camera: "chase" }] },
    width: 2560,
    height: 1600,
    aspect: "wide",
    caption: "West 8th",
    mapCredits: [
      "© OpenStreetMap contributors",
      "Contains information licensed under the Open Government Licence – Vancouver.",
    ],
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
    draw(context, source, picture) {
      same(context, ctx);
      const { aspect, caption, mapCredits } = options;
      assert.deepEqual(picture, { aspect, caption, mapCredits });
      calls.draws++;
      ctx.t = source.t;
    },
  };
  const run = () => exportClip(options, deps);
  return { run, options, deps, controller, encoder, blob, canvas, calls, times, attempts, progress };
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
for (const stage of ["webm", "webp", "render", "add", "finish"]) {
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
  pending.resolve(opening ? s.encoder : s.blob);
  await new Promise(setImmediate);
  assert.equal(s.calls.closes, 1, stage);
  assert.equal(s.calls.draws, draws, stage);
  assert.equal(s.progress.length, updates, stage);
  assert.equal(s.calls.finishes, stage === "finish" ? 1 : 0, stage);
  assert.equal(getEventListeners(s.controller.signal, "abort").length, 0, stage);
}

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

// A video encoder failure after the first frame discards that attempt. The fallback
// starts at the in point, with its own frame rate, canvas and progress counter.
for (const stage of ["add", "finish"]) {
  const s = studio();
  let closed = false;
  const preview = [];
  s.deps.webm = async () => ({
    async add(_canvas, index) {
      if (stage === "add" && index > 0) throw Error("Video failed");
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
  assert.deepEqual(preview, stage === "add" ? [0] : [0, 1, 2]);
  assert.deepEqual(s.times, [123.25, 123.25 + 1 / 12]);
  assert.equal(s.calls.closes, 1);
  assert.deepEqual(
    s.progress.slice(-3).map((p) => p.done),
    [0, 1, 2],
  );
}
