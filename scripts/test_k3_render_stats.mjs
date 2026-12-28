// Check frame statistics, hitch records and CSV export.
import assert, { assertFields } from "./safe_assert.mjs";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const stats = await import("../static/js/render/frame-stats.js");
const memory = await import("../static/js/render/gpu-memory.js");
const census = await import("../static/js/render/scene-census.js");
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test("startup splits scenery at rounded boundaries and samples the heap once at each", (t) => {
  const parts =
    "scene buildings plans walls signs trees ground parks furniture surroundings shore sky roads yards".split(" ");
  let now = 1,
    reads = 0,
    heap = 100;
  const clock = {
    now: () => now,
    get memory() {
      reads++;
      return { usedJSHeapSize: heap };
    },
  };
  t.mock.getter(globalThis, "performance", () => clock);
  const startup = new stats.StartupStats(new EventTarget());
  now = 2.25;
  startup.endPhase("graphics");
  // Half-millisecond steps alternate between one and zero after rounding their endpoints.
  for (const part of parts) {
    now += 0.5;
    heap = part === "walls" ? 900 : 200;
    startup.endSceneryPart(part);
  }
  now = 11.75;
  startup.endPhase("scenery");
  heap = 1000;
  startup.endSceneryPart("world"); // The simulation reuses the same pause callback.
  now = 15;
  heap = 300;
  startup.endPhase("simulation");
  const ready = startup.endPhase("controls");
  now = 17;
  heap = 400;
  const sample = startup.finish({ ready });
  assert.deepEqual(sample.phases_ms, { page: 1, graphics: 1, scenery: 10, simulation: 3, controls: 0, frame_ui: 2 });
  assertFields(sample, { controls_ready_ms: 15, first_frame_ms: 17 });
  assert.deepEqual(Object.keys(sample.scenery_ms), [...parts, "finish"]);
  const times = Object.values(sample.scenery_ms);
  assert.deepEqual(times, [...parts.map((_, i) => (i + 1) % 2), 3]);
  assert.equal(
    times.reduce((sum, ms) => sum + ms, 0),
    sample.phases_ms.scenery,
  );
  assert.equal(reads, Object.keys(sample.phases_ms).length + parts.length);
  assertFields(sample, { heap_peak_bytes: 900, heap_peak_at: "walls", heap_at_frame_bytes: 400 });
});

test("startup leaves missing or invalid heap readings unavailable", (t) => {
  const clock = { now: () => 0 };
  t.mock.getter(globalThis, "performance", () => clock);
  const unavailable = { heap_peak_bytes: null, heap_peak_at: null, heap_at_frame_bytes: null };
  const check = () => assertFields(new stats.StartupStats(new EventTarget()).finish({}), unavailable);
  check();
  for (const usedJSHeapSize of [0, -1, NaN, Infinity, "123"]) {
    clock.memory = { usedJSHeapSize };
    check();
  }
  clock.memory = {
    get usedJSHeapSize() {
      throw new Error("blocked size");
    },
  };
  check();
  Object.defineProperty(clock, "memory", {
    get() {
      throw new Error("blocked memory");
    },
  });
  check();
  const { frame } = readout({ view: { scene: new THREE.Scene() } });
  assert.equal(frame.sampleMemory(0).heap_bytes, null);
});

test("a valid heap sample at either end of startup stands on its own", (t) => {
  const clock = { now: () => 0, memory: { usedJSHeapSize: 123 } };
  t.mock.getter(globalThis, "performance", () => clock);
  const early = new stats.StartupStats(new EventTarget());
  clock.memory = undefined;
  assertFields(early.finish({}), { heap_peak_bytes: 123, heap_peak_at: "page", heap_at_frame_bytes: null });
  const late = new stats.StartupStats(new EventTarget());
  clock.memory = { usedJSHeapSize: 456 };
  assertFields(late.finish({}), { heap_peak_bytes: 456, heap_peak_at: "frame_ui", heap_at_frame_bytes: 456 });
});

test("the scenery phase and its last part share a single reading, even with a coarse clock", (t) => {
  const clock = { now: () => 0, memory: { usedJSHeapSize: 10 } };
  t.mock.getter(globalThis, "performance", () => clock);
  const startup = new stats.StartupStats(new EventTarget());
  startup.endPhase("graphics");
  startup.endSceneryPart("yards");
  clock.memory.usedJSHeapSize = 20;
  startup.endPhase("scenery");
  startup.endSceneryPart("world");
  const sample = startup.finish({});
  assert.deepEqual(sample.scenery_ms, { yards: 0, finish: 0 });
  assertFields(sample, { heap_peak_bytes: 20, heap_peak_at: "finish", heap_at_frame_bytes: 20 });
});

test("startup totals include deferred programs and only the bytes actually sent from each buffer range", () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const startup = new stats.StartupStats(page);
  page.dispatchEvent(new Event("visibilitychange"));
  const ready = startup.endPhase("controls");
  startup.beginFrame();
  const gl = Object.create({
    bufferData() {
      assert.equal(this === gl, true);
    },
    bufferSubData() {},
  });
  const renderer = { getContext: () => gl, info: { programs: ["sky"] } };
  startup.render({
    renderer,
    render() {
      renderer.info.programs.push("glass");
      const points = new Float32Array(12);
      gl.bufferData(0, 128, 0);
      gl.bufferData(0, points, 0);
      gl.bufferSubData(0, 12, points, 3, 2);
      gl.bufferSubData(0, 0, points, 3, 0);
      gl.bufferData(0, new ArrayBuffer(5), 0);
    },
  });
  const sample = startup.finish({ ready, precompiled: false, manual: true, paused: false });
  assert.equal(sample.controls_ready_ms, ready);
  assert.equal(
    sample.first_frame_ms,
    Object.values(sample.phases_ms).reduce((sum, ms) => sum + ms, 0),
  );
  assertFields(sample, { frame_source: "manual", backgrounded: true, precompile_completed: false });
  assert.deepEqual([sample.programs_before_draw, sample.programs_after_draw], [1, 2]);
  assert.equal(sample.buffers.calls, 5);
  assert.equal(sample.buffers.upload_bytes, 48 + 8 + 36 + 5);
  assert.equal(sample.buffers.allocation_only_bytes, 128);
  assert.equal(Object.hasOwn(gl, "bufferData") || Object.hasOwn(gl, "bufferSubData"), false);
});

test("buffer tracing restores a failed draw and leaves a protected context alone", () => {
  const startup = new stats.StartupStats(new EventTarget());
  const gl = { bufferData() {}, bufferSubData() {} };
  const data = gl.bufferData;
  const sub = gl.bufferSubData;
  const renderer = { getContext: () => gl, info: { programs: [] } };
  const fail = () => {
    throw new Error("render failed");
  };
  assert.throws(() => startup.render({ renderer, render: fail }), /render failed/);
  assert.equal(gl.bufferData === data && gl.bufferSubData === sub, true);
  Object.defineProperty(gl, "bufferSubData", { configurable: false });
  let calls = 0;
  startup.render({ renderer, render: () => calls++ });
  assert.equal(calls, 1);
  assert.equal(gl.bufferData === data && gl.bufferSubData === sub, true);
  assert.equal(startup.buffers, null);
});

function element() {
  return {
    style: {},
    className: "",
    textContent: "",
    removed: false,
    setAttribute() {},
    remove() {
      this.removed = true;
    },
  };
}
function readout(options = {}) {
  const info = {
    autoReset: true,
    render: { calls: 120, triangles: 400000 },
    memory: { geometries: 3, textures: 2 },
    programs: [1],
    reset() {},
  };
  const made = [];
  const saved = globalThis.document;
  globalThis.document = {
    createElement: () => {
      const el = element();
      made.push(el);
      return el;
    },
  };
  const frame = new stats.FrameStats({ info }, { parent: { append() {} }, every: 500, ...options });
  globalThis.document = saved;
  return { frame, info, el: made[0] };
}
// Feed frames `ms` apart (a list, repeated) until `until` ms; returns the readout texts shown.
function feed(frame, start, until, ms) {
  const list = [].concat(ms);
  const shown = [];
  let now = start,
    i = 0;
  while (now <= until) {
    frame.begin();
    const text = frame.end(now);
    if (text) shown.push(text);
    now += list[i++ % list.length];
  }
  return { shown, now };
}

test("1: the readout remembers its refreshed windows", () => {
  const { frame } = readout();
  assert.deepEqual(frame.history(), []);
  feed(frame, 0, 2600, 16);
  const history = frame.history();
  assert.equal(history.length, 5, "five half-second windows in 2.6 s");
  assert.ok(history.every((w, i) => i === 0 || w.at_ms > history[i - 1].at_ms));
  assert.ok(close(history[0].fps, 62.5, 0.5));
  assert.equal(history[0].draw_calls, 120);
  history[0].fps = 0;
  assert.ok(frame.history()[0].fps > 60, "copies, not the records themselves");
  // only the latest HISTORY windows are kept
  const long = readout({ every: 16 }).frame;
  feed(long, 0, 16 * (stats.HISTORY + 40), 16);
  assert.equal(long.history().length, stats.HISTORY);
});

test("2: summary puts a run of windows in one record", () => {
  const { frame, info } = readout();
  assert.equal(frame.summary(), null);
  let { now } = feed(frame, 0, 1100, 16);
  info.render.calls = 340; // a busy stretch, over the draw budget
  ({ now } = feed(frame, now, now + 600, [16, 16, 80]));
  const summary = frame.summary();
  assert.equal(summary.windows, frame.history().length);
  assert.equal(summary.max_draw_calls, 340);
  assert.equal(summary.over_budget_windows >= 1, true);
  assert.ok(summary.min_fps < summary.mean_fps && summary.mean_fps < 62.6);
  assert.ok(close(summary.worst_ms, 80));
  assert.equal(summary.hitches, frame.snapshot().hitches);
  assert.ok(summary.hitches >= 3);
  assert.ok(summary.seconds > 0.9);
  assert.equal(stats.summarizeStats([]), null);
});

function timedReadout(view = null) {
  const { frame } = readout({ view, visible: false, memoryEvery: 0 });
  const page = new EventTarget();
  const canvas = Object.assign(new EventTarget(), { ownerDocument: page, width: 800, height: 500 });
  frame.renderer.domElement = canvas;
  let now = 1200,
    t = 20;
  const step = (ms, sim = t + Math.min(ms, 80) / 1000, weather = "dry", hour = 15.5) => {
    now += ms;
    t = sim;
    frame.begin();
    frame.end(now, t, weather, hour);
  };
  return { frame, step, canvas, page };
}

test("timed driving keeps visible stalls outside the rolling history", async () => {
  const { frame, step } = timedReadout();
  const run = frame.measureDrive(600);
  step(0);
  for (let i = 0; i < 100; i++) step(80);
  step(2000);
  for (let i = 0; i < 29500; i++) step(20);
  const result = await run;
  assertFields(result, { intervals: 29601, elapsed_s: 600 });
  assert.ok(close(result.fps, 29601 / 600));
  assert.ok(close(result.simulated_s, 598.08));
  assert.ok(close(result.sim_per_wall, 598.08 / 600));
  assert.equal(result.median_ms, 20);
  assert.equal(result.p95_ms, 20);
  assert.equal(result.p99_ms, 20);
  assert.equal(result.worst_ms, 2000);
  assert.equal(result.stalls_over_50_ms, 101);
  assert.equal(result.gaps_at_least_1s, 1);
  assert.equal(result.gpu_coverage, 0);
  assert.equal(result.gpu_ms, null);
  assert.equal(result.gpu_samples, 0);
  assert.equal(frame.summary().worst_ms, 20, "older windows still roll off the readout");
  assert.equal(frame.snapshot().paused, 1, "the readout keeps its own gap policy");
});

test("a timed drive reports the measured buffer, percentiles and memory at its endpoints", async () => {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const view = { scene, mode: "chase", quality: "high", qualityReport: () => ({ quality: view.quality }) };
  const { frame, step, canvas } = timedReadout(view);
  const run = frame.measureDrive(5.04);
  const held = frame.memory;
  step(0);
  scene.clear();
  for (let i = 1; i <= 100; i++) step(i);
  assert.equal(frame.memory === held, true, "the rolling readout skips its memory scan during measurements");
  const result = await run;
  assert.equal(result.median_ms, 50.5);
  assert.equal(result.stalls_over_50_ms, 50);
  assert.equal(result.worst_ms, 100);
  assert.equal(result.p95_ms, 96);
  assert.equal(result.p99_ms, 100);
  assert.equal(result.elapsed_s, 5.05);
  assert.equal(result.quality.quality, "high");
  assert.deepEqual([result.width, result.height], [800, 500]);
  assertFields(result, { camera: "chase", weather: "dry", end_hour: 15.5 });
  assert.ok(result.render_cpu_ms >= 0 && result.render_cpu_p95_ms >= 0);
  assert.ok(result.start_gpu_memory_bytes > result.end_gpu_memory_bytes);
  assert.equal(result.end_gpu_memory_bytes, frame.memory.total_bytes);
  const resized = frame.measureDrive(1);
  canvas.width++;
  step(16);
  await assert.rejects(resized, /resolution/);
  const preset = frame.measureDrive(1);
  view.quality = "low";
  step(16);
  await assert.rejects(preset, /quality/);
  const moved = frame.measureDrive(1);
  view.mode = "hood";
  step(16);
  await assert.rejects(moved, /camera/);
  const wet = frame.measureDrive(1);
  step(16);
  step(16, undefined, "rain");
  await assert.rejects(wet, /weather/);
});

test("a drive reports the available GPU timings for exactly the corresponding intervals", async () => {
  const { frame, step } = timedReadout();
  let id = 0,
    ended = 0,
    deleted = 0,
    available = false;
  frame.gpu = new stats.GPUTimer({
    getExtension: () => ({ TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 }),
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    createQuery: () => ({ id: ++id }),
    beginQuery() {},
    endQuery: () => ended++,
    deleteQuery: () => deleted++,
    getParameter: () => false,
    getQueryParameter: (query, key) => (key === 1 ? available : (query.id === 12 ? 54 : query.id) * 1e6),
  });
  const run = frame.measureDrive(0.1);
  step(0);
  for (let i = 0; i < 9; i++) step(10);
  assert.equal(id, 8, "at most eight outstanding queries");
  available = true;
  step(10);
  const result = await run;
  assert.equal(result.intervals, 10);
  assert.equal(result.gpu_samples, 8);
  assert.equal(result.gpu_coverage, 0.8);
  assert.equal(result.gpu_ms, 4.5);
  assert.equal(result.gpu_median_ms, 4.5);
  assert.equal(result.gpu_p95_ms, 8);
  available = false;
  const delayed = frame.measureDrive(0.02);
  step(10);
  step(10);
  step(10);
  assert.equal((await delayed).gpu_samples, 0);
  // Queries 9–11 arrive late. This drive gets 54 ms, then 13 through 32 ms. Query 33 closes it.
  const next = frame.measureDrive(0.21);
  available = true;
  for (let i = 0; i <= 21; i++) step(10);
  const complete = await next;
  assert.equal(complete.gpu_coverage, 1);
  assert.equal(complete.gpu_ms, 24, "exclude late results from the previous drive and the final frame");
  assertFields(complete, { gpu_median_ms: 23, gpu_p95_ms: 32 });
  available = false;
  for (const [stop, reason] of [
    [() => frame.discardFrame(), /render failed/],
    [() => frame.end(Infinity, 21), /clock/],
  ]) {
    const failed = frame.measureDrive();
    frame.begin();
    assert.ok(frame.gpu.active);
    stop();
    await assert.rejects(failed, reason);
    assert.equal(frame.gpu.active, null);
    assert.deepEqual([ended, deleted], [id, id], "discard the open query without waiting for a result");
  }
});

test("a stalled animation loop releases the timed readout", async (t) => {
  const { frame, step } = timedReadout();
  let expire;
  const timer = t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    assert.ok(delay > 1000);
    expire = callback;
  });
  const stalled = frame.measureDrive(1);
  timer.mock.restore();
  expire();
  await assert.rejects(stalled, /no closing frame/);
  const fresh = frame.measureDrive(0.1);
  step(0);
  step(100);
  assert.equal((await fresh).intervals, 1);
});

test("a cancelled timing run releases the readout without affecting the next sample", async () => {
  const { frame, step } = timedReadout();
  const controller = new AbortController();
  const run = frame.measureDrive(600, { signal: controller.signal });
  step(20);
  controller.abort();
  await assert.rejects(run, /cancelled/);
  await assert.rejects(frame.measureDrive(60, { signal: controller.signal }), /cancelled/);
  const next = frame.measureDrive(0.1);
  step(10);
  step(100);
  assert.equal((await next).intervals, 1);
  frame.dispose();
});

test("a tab switch, context loss, backwards clock or paused simulation interrupts a hardware sample", async () => {
  const { frame, step, canvas, page } = timedReadout();
  await assert.rejects(frame.measureDrive(0), /positive duration/);
  page.hidden = true;
  await assert.rejects(frame.measureDrive(), /unavailable/);
  page.hidden = false;
  const hidden = frame.measureDrive();
  await assert.rejects(frame.measureDrive(), /already running/);
  page.dispatchEvent(new Event("visibilitychange"));
  await assert.rejects(hidden, /visibility/);
  const lost = frame.measureDrive();
  canvas.dispatchEvent(new Event("webglcontextlost"));
  await assert.rejects(lost, /graphics lost/);
  const seek = frame.measureDrive();
  step(20, 10);
  step(20, 8);
  await assert.rejects(seek, /backwards/);
  const pause = frame.measureDrive();
  step(20, null);
  await assert.rejects(pause, /pause/);
  const closed = frame.measureDrive();
  frame.dispose();
  await assert.rejects(closed, /closed/);
});

test("3: the history exports as CSV", () => {
  const view = { scene: new THREE.Scene() };
  const { frame } = readout({ view });
  const reflection = { draws: 5, triangles: 60 };
  const mirrors = { draws: 7, triangles: 90 };
  for (const [now, passes] of [
    [0, {}],
    [500, { reflection, mirrors }],
    [1000, { reflection }],
  ]) {
    frame.begin();
    view.lastFrame = { passes };
    frame.end(now);
  }
  const rows = frame.toCSV().split("\n");
  assert.equal(rows.length, 1 + frame.history().length);
  const [header, first, skipped] = rows.map((row) => row.split(","));
  for (const field of ["at_ms", "fps", "low_fps", "p95_ms", "jitter_ms", "draw_calls", "gpu_ms"])
    assert.ok(header.includes(field), field);
  assert.deepEqual(header.slice(-4), ["gpu_memory_bytes", "heap_bytes", "mirrors_draws", "mirrors_triangles"]);
  const fields = ["mirror_draws", "mirror_triangles", "mirrors_draws", "mirrors_triangles"];
  const passCells = (row) => fields.map((field) => row[header.indexOf(field)]);
  assert.deepEqual(passCells(first), ["5", "60", "7", "90"]);
  assert.deepEqual(passCells(skipped), ["5", "60", "", ""]);
  assert.equal(first.length, header.length);
  assert.equal(Number(first[header.indexOf("draw_calls")]), 120);
  assert.equal(first[header.indexOf("gpu_ms")], "", "no GPU timer: an empty cell, not null or NaN");
  assert.equal(stats.statsCSV([]).split("\n").length, 1);
  assert.equal(
    stats
      .statsCSV([{ fps: NaN, at_ms: 1 }])
      .split("\n")[1]
      .split(",")[1],
    "",
  );
});

test("4: the 1% low frame rate tells of the slowest frames", () => {
  const steady = Array(200).fill(16);
  assert.ok(close(stats.lowFps(steady), 62.5));
  const spiky = [60, ...steady.slice(2), 100];
  assert.equal(stats.lowFps(spiky), 12.5, "the slowest two of 200");
  assert.ok(close(stats.lowFps([...spiky, 16]), 3000 / (100 + 60 + 16)), "the slowest three of 201");
  assert.equal(stats.lowFps([]), 0);
  assert.ok(close(stats.lowFps([20]), 50));
  const { frame } = readout();
  const { shown } = feed(frame, 0, 600, [16, 16, 16, 60]);
  assert.match(shown[0], /1% low 17 fps/);
  assert.ok(close(frame.snapshot().low_fps, 1000 / 60, 1e-3));
});

test("5: jitter measures how unevenly frames ran", () => {
  assert.equal(stats.jitter([16, 16, 16]), 0);
  assert.equal(stats.jitter([]), 0);
  assert.equal(stats.jitter([33]), 0);
  assert.ok(close(stats.jitter([10, 30]), 10));
  const smooth = readout().frame,
    rough = readout().frame;
  feed(smooth, 0, 600, 20);
  const { shown } = feed(rough, 0, 600, [14, 14, 14, 14, 44]);
  assert.equal(smooth.snapshot().jitter_ms, 0);
  assert.ok(close(rough.snapshot().jitter_ms, 12), "the same mean frame time, far less even");
  assert.match(shown[0], /jitter 12\.0 ms/);
});

test("6: the latest hitches are logged with their times", () => {
  const { frame } = readout();
  assert.deepEqual(frame.hitchesLog(), []);
  feed(frame, 0, 138 * (stats.HITCH_LOG + 10), [16, 16, 16, 90]);
  const log = frame.hitchesLog();
  assert.deepEqual(
    log,
    Array.from({ length: stats.HITCH_LOG }, (_, i) => ({ at_ms: (i + 11) * 138, frame_ms: 90 })),
  );
  log[0].frame_ms = 0;
  log.length = 0;
  assert.equal(frame.hitchesLog()[0].frame_ms, 90);
});

test("7: a pause is not a hitch, and a bad timestamp is not a frame", () => {
  const { frame } = readout();
  let { now } = feed(frame, 0, 200, 16);
  // the tab is hidden for half a minute
  now += 30000;
  frame.begin();
  assert.equal(frame.end(now), null);
  ({ now } = feed(frame, now + 16, now + 600, 16));
  const window = frame.snapshot();
  assert.equal(window.hitches, 0);
  assert.ok(window.worst_ms < 20, "the pause is not the window's worst frame");
  assert.ok(window.fps > 55, "and does not drag the frame rate down");
  assert.equal(window.paused, 1);
  // a timestamp that is not a number, or one that runs backwards
  const odd = readout().frame;
  odd.begin();
  assert.equal(odd.end(NaN), null);
  assert.equal(odd.renderTimes.length, 0);
  ({ now } = feed(odd, 0, 100, 16));
  const samples = odd.renderTimes.length;
  for (const bad of [Infinity, now - 500]) {
    odd.begin();
    assert.equal(odd.end(bad), null);
    assert.equal(odd.renderTimes.length, samples);
  }
  feed(odd, now, now + 600, 16);
  assert.equal(odd.snapshot().hitches, 0);
  assert.equal(odd.snapshot().fps, 62.5);
  assert.equal(stats.PAUSE_MS, 1000);
});

test("8: the readout can collect without showing", () => {
  const hidden = readout({ visible: false });
  assert.equal(hidden.el.style.display, "none");
  feed(hidden.frame, 0, 600, 16);
  assert.ok(hidden.frame.snapshot().fps > 60, "the numbers are collected all the same");
  assert.equal(hidden.frame.setVisible(true), true);
  assert.equal(hidden.el.style.display, "");
  assert.equal(hidden.frame.setVisible(0), false);
  assert.equal(hidden.el.style.display, "none");
  const shown = readout();
  assert.equal(shown.el.style.display, undefined, "shown by default, as before");
  shown.frame.dispose();
  assert.equal(shown.el.removed, true);
});

test("9: sizes read as people write them", () => {
  assert.equal(memory.formatBytes(0), "0 B");
  assert.equal(memory.formatBytes(512), "512 B");
  assert.equal(memory.formatBytes(3482), "3.4 KB");
  assert.equal(memory.formatBytes(5.5 * 1024 ** 2), "5.5 MB");
  assert.equal(memory.formatBytes(212 * 1024 ** 2), "212 MB");
  assert.equal(memory.formatBytes(1.25 * 1024 ** 3), "1.25 GB");
  assert.equal(memory.formatBytes(-2048), "-2.0 KB");
  assert.equal(memory.formatBytes(NaN), "?");
});

function sampleScene() {
  const scene = new THREE.Scene();
  const shared = new THREE.DataTexture(new Uint8Array(4 * 256 * 256), 256, 256);
  const roads = new THREE.Group();
  roads.name = "Roads";
  roads.add(new THREE.Mesh(new THREE.PlaneGeometry(10, 10, 20, 20), new THREE.MeshBasicMaterial({ map: shared })));
  const trees = new THREE.Group();
  trees.name = "Trees";
  const crowns = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 8, 6),
    new THREE.MeshBasicMaterial({ map: shared }),
    50,
  );
  crowns.castShadow = true;
  trees.add(crowns);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
  glass.name = "Glass";
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  hidden.name = "Hidden";
  hidden.visible = false;
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  scene.add(roads, trees, glass, hidden, sun, new THREE.Group());
  return { scene, roads, trees, crowns };
}

test("10: memoryByRoot says which part of the scene holds the memory", () => {
  const { scene, crowns } = sampleScene();
  const rows = memory.memoryByRoot(scene);
  assert.deepEqual(
    rows.map((r) => r.root),
    ["Roads", "Trees", "Glass", "Hidden"],
    "largest first; empty roots left out",
  );
  const [roads, trees] = rows;
  assert.equal(roads.texture_bytes, 256 * 256 * 4, "a shared texture is counted once, under its first user");
  assert.equal(trees.texture_bytes, 0);
  assert.ok(trees.geometry_bytes >= crowns.instanceMatrix.array.byteLength, "instance buffers included");
  assert.equal(trees.meshes, 1);
  assert.ok(rows.every((r) => r.total_bytes === r.geometry_bytes + r.texture_bytes));
  // the rows add up to the whole estimate's geometry and textures
  const whole = memory.estimateGPUMemory(scene);
  const sum = (field) => rows.reduce((total, r) => total + r[field], 0);
  assert.equal(sum("geometry_bytes"), whole.geometry_bytes);
  assert.equal(sum("texture_bytes"), whole.texture_bytes);
  assert.equal(memory.memoryByRoot(scene, { top: 2 }).length, 2);
});

test("11: memoryDiff shows what grew between two estimates", () => {
  const { scene, trees } = sampleScene();
  const before = memory.estimateGPUMemory(scene);
  assert.deepEqual(
    Object.values(memory.memoryDiff(before, before)).filter((v) => typeof v === "number" && v !== 0),
    [],
  );
  assert.equal(memory.memoryDiff(before, before).grew, false);
  assert.equal(memory.memoryDiff(before, before).largest, null);
  // a leak: a new texture a frame
  for (let i = 0; i < 3; i++) {
    const leaked = new THREE.DataTexture(new Uint8Array(4 * 128 * 128), 128, 128);
    trees.add(new THREE.Mesh(trees.children[0].geometry, new THREE.MeshBasicMaterial({ map: leaked })));
  }
  const after = memory.estimateGPUMemory(scene);
  const diff = memory.memoryDiff(before, after);
  assert.equal(diff.texture_bytes, 3 * 128 * 128 * 4);
  assert.equal(diff.textures, 3);
  assert.equal(diff.geometry_bytes, 0, "the shared geometry is not counted again");
  assert.equal(diff.total_bytes, diff.texture_bytes);
  assertFields(diff, { grew: true, largest: "texture" });
  assert.equal(memory.memoryDiff(before, after, { tolerance: 1e9 }).grew, false);
  assert.equal(memory.memoryDiff(after, before).grew, false, "shrinking is not growth");
  assert.equal(memory.memoryDiff(null, after).total_bytes, after.total_bytes);
});

test("12: sceneCensus counts what a scene holds and would draw", () => {
  const { scene } = sampleScene();
  const c = census.sceneCensus(scene);
  assert.equal(c.meshes, 4);
  assert.equal(c.visible_meshes, 3, "a hidden mesh is counted but not as drawn");
  assert.equal(c.instanced, 1);
  assert.equal(c.instances, 50);
  assert.equal(c.lights, 1);
  assert.equal(c.shadow_lights, 1);
  assert.equal(c.shadow_casters, 1);
  assert.equal(c.transparent_meshes, 1);
  assert.equal(c.textures, 1);
  assert.equal(c.materials, 4);
  assert.equal(c.geometries, 4);
  // 20 x 20 quads, a sphere of 8 x 6 segments fifty times, and one box (the hidden one draws nothing)
  const sphere = census.geometryTriangles(new THREE.SphereGeometry(1, 8, 6));
  assert.equal(c.triangles, 800 + 50 * sphere + 12);
  // a draw range limits what a geometry draws
  const ranged = new THREE.PlaneGeometry(1, 1, 2, 2);
  assert.equal(census.geometryTriangles(ranged), 8);
  ranged.setDrawRange(0, 9);
  assert.equal(census.geometryTriangles(ranged), 3);
  assert.equal(census.geometryTriangles(null), 0);
  // a mesh under a hidden group, or with no layer left (a batch's animation target), is not drawn
  const group = new THREE.Group();
  group.visible = false;
  group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const target = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  target.layers.mask = 0;
  scene.add(group, target);
  assert.equal(census.sceneCensus(scene).visible_meshes, 3);
  assert.equal(census.sceneCensus(scene).meshes, 6);
});

test("13: censusDiff shows what a change added to the scene", () => {
  const { scene, roads } = sampleScene();
  const before = census.sceneCensus(scene);
  assert.deepEqual(census.censusDiff(before, census.sceneCensus(scene)), {});
  const sign = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  sign.castShadow = true;
  roads.add(sign);
  assert.deepEqual(census.censusDiff(before, census.sceneCensus(scene)), {
    objects: 1,
    meshes: 1,
    visible_meshes: 1,
    shadow_casters: 1,
    triangles: 12,
    geometries: 1,
    materials: 1,
  });
  roads.remove(sign);
  assert.deepEqual(census.censusDiff(before, census.sceneCensus(scene)), {});
  assert.deepEqual(census.censusDiff(null, { meshes: 2 }), { meshes: 2 });
});

test("14: censusByRoot ranks the parts of the scene by their triangles", () => {
  const { scene } = sampleScene();
  const rows = census.censusByRoot(scene);
  assert.deepEqual(
    rows.map((r) => r.root),
    ["Trees", "Roads", "Glass", "Hidden", "DirectionalLight"],
  );
  assert.equal(rows[0].instances, 50);
  assert.equal(rows[1].triangles, 800);
  assert.equal(rows.at(-1).lights, 1);
  assert.equal(census.censusByRoot(scene, { top: 1 })[0].root, "Trees");
  const whole = census.sceneCensus(scene);
  assert.equal(
    rows.reduce((sum, r) => sum + r.triangles, 0),
    whole.triangles,
  );
});

test("15: the readout shows how much scenery is near and far", () => {
  const scene = new THREE.Scene();
  const detail = { chunks: 40, near: 12, far: 28, detail_scale: 2 };
  const { frame } = readout({ view: { scene, lodReport: () => detail } });
  const { shown } = feed(frame, 0, 600, 16);
  assert.match(shown[0], /scenery 12 near {2}28 far {2}detail x2/);
  assert.equal(frame.snapshot().lod_near, 12);
  assert.equal(frame.snapshot().lod_far, 28);
  // at the usual detail there is no scale to show, and a scene without chunks has no line
  detail.detail_scale = 1;
  assert.match(feed(frame, 700, 1300, 16).shown[0], /scenery 12 near {2}28 far\n/);
  const bare = readout({ view: { scene, lodReport: () => ({ chunks: 0, near: 0, far: 0, detail_scale: 1 }) } });
  assert.doesNotMatch(feed(bare.frame, 0, 600, 16).shown[0], /scenery/);
  const older = readout({ view: { scene } });
  assert.equal(feed(older.frame, 0, 600, 16).shown.length, 1, "a view without the report still reads out");
  assert.equal(older.frame.snapshot().lod_near, null);
});

test("16: the readout flags GPU memory over a budget", () => {
  const scene = new THREE.Scene();
  const big = new THREE.DataTexture(new Uint8Array(4), 20000, 20000);
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: big })));
  const over = readout({ view: { scene }, memoryEvery: 0, memoryBudgetMB: 512 });
  assert.match(feed(over.frame, 0, 600, 16).shown[0], /GPU 1\.49 GB {2}over 512 MB/);
  assert.equal(over.frame.snapshot().over_memory_budget, true);
  const within = readout({ view: { scene }, memoryEvery: 0, memoryBudgetMB: 4096 });
  assert.doesNotMatch(feed(within.frame, 0, 600, 16).shown[0], /over \d+ MB/);
  assert.equal(within.frame.snapshot().over_memory_budget, false);
  const unset = readout({ view: { scene }, memoryEvery: 0 });
  assert.match(feed(unset.frame, 0, 600, 16).shown[0], /GPU 1\.49 GB/);
  assert.equal(unset.frame.snapshot().over_memory_budget, false, "no budget, no flag");
  assert.equal(readout({ memoryBudgetMB: -5 }).frame.memoryBudgetMB, null);
});
