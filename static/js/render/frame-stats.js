// A small live readout for checking rendering cost while driving in a visible browser (`?stats=1`):
// frames per second and frame time from the page's own frame loop (with the slowest frames of the
// window and the hitches, frames over HITCH_MS), the CPU time of the frame's rendering, the GPU's
// where the browser offers timer queries, long main-thread tasks where reported, and the whole frame's
// draw calls and triangles (flagged over DRAW_BUDGET), shadows, the wet-road mirror and post-processing
// included. Given the view, it also shows the draws
// of each pass separately and every few seconds the GPU memory the scene holds
// (gpu-memory.js), the renderer's geometry, texture and shader-program counts, and the page's
// JavaScript heap where the browser reports it. Three resets its counters at every render call
// (post-processing makes several a frame), so the readout takes over the reset: begin() before the
// frame's rendering, end() after it.
import { bufferCallBytes, FrameWork, spikeCause, WorkSummary, wrapMethods } from "./frame-work.js";
import { estimateGPUMemory, formatBytes, megabytes } from "./gpu-memory.js";

export const HITCH_MS = 50;
// The draw-call budget of the matched High dry profile (ROADMAP R2.1): a frame over it is flagged.
export const DRAW_BUDGET = 300;
// A frame this long is a pause (a hidden tab, a debugger stop), not a slow frame: it is left out.
export const PAUSE_MS = 1000;
// How many refreshed windows the readout remembers (history, summary, toCSV) and how many hitches.
export const HISTORY = 120;
export const HITCH_LOG = 20;
// A timed drive keeps the work records (frame-work.js) of every interval over HITCH_MS, at most
// SPIKE_RECORDS of them (the slowest when there are more), and of its WORST_RECORDS slowest intervals.
export const SPIKE_RECORDS = 100;
export const WORST_RECORDS = 10;

// Trace just the first view.render(). Three uploads most geometry here, after
// precompile. Do not read pixels or wait for the GPU. Restore the context even on failure.
function traceBuffers(gl, draw) {
  const work = { calls: 0, upload_bytes: 0, allocation_only_bytes: 0, cpu_ms: 0 };
  const restore = wrapMethods(
    gl,
    ["bufferData", "bufferSubData"],
    (call, name) =>
      function (...args) {
        const start = performance.now();
        const result = call.apply(this, args);
        work.cpu_ms += performance.now() - start;
        work.calls++;
        const { upload, allocation } = bufferCallBytes(name, args);
        work.upload_bytes += upload;
        work.allocation_only_bytes += allocation;
        return result;
      },
  );
  if (!restore) {
    // Some browsers or inspectors may lock down the context. Skip the trace.
    draw();
    return null;
  }
  try {
    draw();
    work.cpu_ms = Math.round(work.cpu_ms * 10) / 10;
    return work;
  } finally {
    restore();
  }
}

function readHeapBytes() {
  try {
    const bytes = globalThis.performance?.memory?.usedJSHeapSize;
    return Number.isFinite(bytes) ? bytes : null;
  } catch {
    // A browser can expose the property but deny access to it.
    return null;
  }
}

// Milliseconds since navigation, including the page and modules loaded before
// boot(). A phase ends at the call site. Round boundaries so the parts add up.
export class StartupStats {
  constructor(page = document) {
    this.phases = {};
    this.scenery = {};
    this.heapPeak = null;
    this.heapPeakAt = null;
    this.last = 0;
    this.endPhase("page");
    this.backgrounded = !!page.hidden;
    const onVisibility = () => (this.backgrounded = true);
    page.addEventListener("visibilitychange", onVisibility, { once: true });
    this.stopWatching = () => page.removeEventListener("visibilitychange", onVisibility);
  }

  // Sample once per boundary. A missing reading at the first frame must
  // leave the earlier peak intact without substituting it for that reading.
  mark(name) {
    const now = Math.round(performance.now());
    const heap = readHeapBytes();
    this.lastHeap = heap > 0 ? heap : null;
    if (heap > (this.heapPeak ?? 0)) {
      this.heapPeak = heap;
      this.heapPeakAt = name;
    }
    return now;
  }

  endSceneryPart(name) {
    // The simulation also uses pause() after the street has been built.
    if (Object.hasOwn(this.phases, "scenery")) return;
    const now = this.mark(name);
    this.scenery[name] = now - (this.lastPart ?? this.last);
    this.lastPart = now;
    return now;
  }

  endPhase(name) {
    // The last scenery part and the phase end at the same instant.
    const now = name === "scenery" ? this.endSceneryPart("finish") : this.mark(name);
    this.phases[name] = now - this.last;
    this.last = now;
    return now;
  }

  beginFrame() {
    // Consume the listener before drawing, even if the first frame fails.
    this.stopWatching();
    this.endPhase("frame_wait");
  }

  render(view, dt, photo) {
    this.programsBefore = view.renderer.info.programs.length;
    this.endPhase("frame_update");
    this.buffers = traceBuffers(view.renderer.getContext(), () => view.render(dt, photo));
    this.endPhase("frame_render");
    this.programsAfter = view.renderer.info.programs.length;
  }

  finish({ ready, precompiled, manual, paused }) {
    const firstFrame = this.endPhase("frame_ui");
    return {
      first_frame_ms: firstFrame,
      controls_ready_ms: ready,
      phases_ms: this.phases,
      scenery_ms: this.scenery,
      heap_peak_bytes: this.heapPeak,
      heap_peak_at: this.heapPeakAt,
      heap_at_frame_bytes: this.lastHeap,
      frame_source: manual ? "manual" : "animation",
      backgrounded: this.backgrounded,
      paused,
      precompile_completed: precompiled,
      programs_before_draw: this.programsBefore,
      programs_after_draw: this.programsAfter,
      buffers: this.buffers,
    };
  }
}

// How unevenly a list of frame times ran: their standard deviation in milliseconds.
export function jitter(times) {
  if (times.length < 2) return 0;
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return Math.sqrt(times.reduce((sum, t) => sum + (t - mean) ** 2, 0) / times.length);
}

// The frame rate of the slowest hundredth of a list of frame times (the "1% low").
export function lowFps(times) {
  if (!times.length) return 0;
  const slowest = [...times].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(times.length / 100)));
  const mean = slowest.reduce((a, b) => a + b, 0) / slowest.length;
  return mean > 0 ? 1000 / mean : 0;
}

const CSV_FIELDS = [
  "at_ms",
  "fps",
  "low_fps",
  "frame_ms",
  "p95_ms",
  "worst_ms",
  "jitter_ms",
  "hitches",
  "draw_calls",
  "triangles",
  "cpu_ms",
  "gpu_ms",
  "resolution_scale",
  "frame_id",
  "cascade_mask",
  ...["main", "mirror", "shadow", "prepass", "post"].flatMap((pass) => [`${pass}_draws`, `${pass}_triangles`]),
  "gpu_memory_bytes",
  "heap_bytes",
  "mirrors_draws",
  "mirrors_triangles",
];

// Windows of the readout (FrameStats.history) as CSV text with a header row; missing numbers are
// left empty.
export function statsCSV(windows) {
  const cell = (value) => (Number.isFinite(value) ? String(Number(value.toFixed(3))) : "");
  return [CSV_FIELDS.join(","), ...windows.map((w) => CSV_FIELDS.map((field) => cell(w[field])).join(","))].join("\n");
}

// One line for a run of windows: the mean and lowest frame rate, the worst frame, the hitches, the
// most draw calls and how many windows went over the draw budget. Null for no windows.
export function summarizeStats(windows) {
  if (!windows.length) return null;
  const mean = (field) => windows.reduce((sum, w) => sum + w[field], 0) / windows.length;
  return {
    windows: windows.length,
    seconds: (windows.at(-1).at_ms - windows[0].at_ms) / 1000,
    mean_fps: mean("fps"),
    min_fps: Math.min(...windows.map((w) => w.fps)),
    low_fps: Math.min(...windows.map((w) => w.low_fps)),
    worst_ms: Math.max(...windows.map((w) => w.worst_ms)),
    // (each window carries the count of hitches since the readout started)
    hitches: windows.at(-1).hitches,
    max_draw_calls: Math.max(...windows.map((w) => w.draw_calls)),
    over_budget_windows: windows.filter((w) => w.over_budget).length,
  };
}

// GPU time per frame from EXT_disjoint_timer_query_webgl2, where the browser offers it: one query
// at a time (results arrive a frame or more later), dropped when the GPU clock was disjoint.
export class GPUTimer {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl?.getExtension?.("EXT_disjoint_timer_query_webgl2") ?? null;
    this.active = null;
    this.pending = [];
    this.samples = [];
  }

  begin(limit = 3) {
    if (!this.ext || this.active || this.pending.length >= limit) return;
    this.active = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
  }

  end(runSamples = null, closing = false) {
    const { gl, ext } = this;
    if (!ext) return;
    if (this.active) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      this.pending.push({ query: this.active, runSamples: closing ? null : runSamples });
      this.active = null;
    }
    while (this.pending.length && gl.getQueryParameter(this.pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      // Reading the disjoint flag clears it. A clock change can affect *all*
      // the outstanding queries, including ones that haven't returned yet.
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        for (const { query } of this.pending) gl.deleteQuery(query);
        this.pending.length = 0;
        break;
      }
      const entry = this.pending.shift();
      const { query } = entry;
      const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      this.samples.push(ms);
      // A result issued before the measured drive can arrive several frames into it.
      if (runSamples && entry.runSamples === runSamples) runSamples.push(ms);
      gl.deleteQuery(query);
    }
  }

  // The mean of the samples since the last call, or null.
  take() {
    if (!this.samples.length) return null;
    const mean = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.samples.length = 0;
    return mean;
  }

  discardActive() {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.gl.deleteQuery(this.active);
    this.active = null;
  }

  dispose() {
    this.discardActive();
    for (const { query } of this.pending) this.gl.deleteQuery(query);
    this.pending.length = 0;
  }
}

// The p-th percentile (0 to 1) of a list of frame times.
export function percentile(times, p) {
  if (!times.length) return 0;
  return ranked(
    [...times].sort((a, b) => a - b),
    p,
  );
}

function ranked(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

// The rolling readout has only a minute of half-second windows. For a timed drive
// keep the actual intervals, including visible stalls longer than PAUSE_MS. Sort
// once, after the last frame, so the measurement doesn't time its own analysis.
function driveSummary(times, elapsed, simulated, cpu, gpu) {
  const mean = (list) => list.reduce((sum, ms) => sum + ms, 0) / list.length;
  const median = (list) => {
    const middle = Math.floor(list.length / 2);
    return list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
  };
  for (const list of [times, cpu, gpu]) list.sort((a, b) => a - b);
  return {
    intervals: times.length,
    elapsed_s: elapsed,
    simulated_s: simulated,
    sim_per_wall: simulated / elapsed,
    fps: times.length / elapsed,
    median_ms: median(times),
    p95_ms: ranked(times, 0.95),
    p99_ms: ranked(times, 0.99),
    worst_ms: times.at(-1),
    stalls_over_50_ms: times.filter((ms) => ms > HITCH_MS).length,
    gaps_at_least_1s: times.filter((ms) => ms >= PAUSE_MS).length,
    render_cpu_ms: mean(cpu),
    render_cpu_p95_ms: ranked(cpu, 0.95),
    gpu_samples: gpu.length,
    gpu_coverage: gpu.length / times.length,
    gpu_ms: gpu.length ? mean(gpu) : null,
    gpu_median_ms: gpu.length ? median(gpu) : null,
    gpu_p95_ms: gpu.length ? ranked(gpu, 0.95) : null,
  };
}

// The intervals of a timed drive worth explaining, each with the work records of the frame at its
// left end and the one before (frame-work.js): every interval over HITCH_MS, at most SPIKE_RECORDS
// (the slowest), and the WORST_RECORDS slowest whatever their length. Bounded, so a long drive's
// export stays small.
class SpikeLog {
  constructor() {
    this.over = [];
    this.worst = [];
    this.count = 0;
  }

  add(interval, at, work) {
    const over = interval > HITCH_MS;
    const worst = this.worst.length < WORST_RECORDS || interval > this.worst.at(-1).interval_ms;
    if (!over && !worst) return;
    const entry = {
      at_s: Math.round(at * 1000) / 1000,
      interval_ms: interval,
      frame: work?.last ?? null,
      before: work?.beforeLast ?? null,
    };
    if (over) {
      this.count++;
      if (this.over.length < SPIKE_RECORDS) this.over.push(entry);
      else {
        let least = 0;
        for (let i = 1; i < this.over.length; i++)
          if (this.over[i].interval_ms < this.over[least].interval_ms) least = i;
        if (interval > this.over[least].interval_ms) this.over[least] = entry;
      }
    }
    if (worst) {
      const index = this.worst.findIndex((e) => interval > e.interval_ms);
      this.worst.splice(index < 0 ? this.worst.length : index, 0, entry);
      if (this.worst.length > WORST_RECORDS) this.worst.pop();
    }
  }

  result(median) {
    // The longer list covers both, even if the lists picked different frames tied at the cutoff.
    const entries = this.over.length >= WORST_RECORDS ? this.over : this.worst;
    const records = [...entries].sort((a, b) => a.at_s - b.at_s);
    const causes = {};
    const kept = records.map((entry) => {
      const cause = spikeCause(entry);
      if (entry.interval_ms > HITCH_MS) causes[cause] = (causes[cause] ?? 0) + 1;
      return {
        ...entry,
        over_median: median > 0 ? Math.round((entry.interval_ms / median) * 100) / 100 : null,
        cause,
      };
    });
    return { threshold_ms: HITCH_MS, over_threshold: this.count, kept: kept.length, causes, records: kept };
  }
}

export class FrameStats {
  // `visible` false: collect the numbers without showing the readout (an automated run reads them
  // through snapshot, history and summary).
  // `memoryBudgetMB`: flag the GPU memory line when the scene's estimate goes over this many megabytes.
  constructor(
    renderer,
    {
      parent = document.body,
      every = 500,
      view = null,
      memoryEvery = 10_000, // (a walk of the whole scene: a long frame of its own)
      visible = true,
      memoryBudgetMB = null,
    } = {},
  ) {
    this.memoryBudgetMB = memoryBudgetMB > 0 ? memoryBudgetMB : null;
    this.renderer = renderer;
    this.info = renderer.info;
    this.every = every;
    this.view = view;
    this.memoryEvery = memoryEvery;
    this.frames = 0;
    this.since = null;
    this.previous = null;
    this.times = [];
    this.hitches = 0;
    this.calls = 0;
    this.triangles = 0;
    this.memory = null;
    this.memoryAt = -Infinity;
    this.last = null;
    this.windows = [];
    this.hitchLog = [];
    this.paused = 0;
    this.renderTimes = [];
    this.renderStart = 0;
    this.gpu = new GPUTimer(renderer.getContext?.());
    // Main-thread stalls of 50 ms or more (garbage collection, shader compiles), where reported.
    this.longTasks = null;
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes("longtask")) {
      this.longTasks = 0;
      this.observer = new PerformanceObserver((list) => {
        this.longTasks += list.getEntries().length;
      });
      this.observer.observe({ entryTypes: ["longtask"] });
    }
    this.el = document.createElement("div");
    this.el.className = "frame-stats";
    this.el.setAttribute("aria-hidden", "true");
    Object.assign(this.el.style, {
      position: "fixed",
      left: "8px",
      bottom: "8px",
      zIndex: 50,
      padding: "4px 8px",
      font: "12px/1.4 ui-monospace, monospace",
      color: "#e8edf2",
      background: "rgba(10, 14, 20, 0.82)",
      borderRadius: "4px",
      pointerEvents: "none",
      whiteSpace: "pre",
    });
    this.visible = visible !== false;
    if (!this.visible) this.el.style.display = "none";
    parent.append(this.el);
    this.autoReset = this.info.autoReset;
    this.info.autoReset = false;
    // The readout is reachable from the view: __jev.view.frameStats.toCSV().
    if (view) view.frameStats = this;
  }

  // The top of the app's frame loop: a work trace's records run from one frame's start to the next.
  startFrame() {
    this.work?.startFrame();
  }

  // Before the frame's rendering. `steps`: the simulation steps the frame ran; `t`: simulation seconds.
  begin(steps = null, t = null) {
    this.work?.beginRender(steps, t);
    this.info.reset();
    if (this.view) this.view.lastFrame = null;
    this.gpu.begin(this.measurement ? 8 : 3);
    this.renderStart = performance.now();
  }

  discardFrame(reason = "render failed") {
    this.measurement?.interrupt(reason);
    this.gpu.discardActive();
  }

  // The scene's GPU memory and the renderer's resource counts, refreshed every `memoryEvery` ms.
  sampleMemory(now, force = false) {
    // Avoid adding a periodic scene traversal to the intervals we're measuring.
    if (!this.view || (!force && (this.measurement || now - this.memoryAt < this.memoryEvery))) return this.memory;
    this.memoryAt = now;
    const estimate = estimateGPUMemory(this.view.scene, { view: this.view });
    this.memory = {
      ...estimate,
      renderer: { ...this.info.memory, programs: this.info.programs?.length ?? 0 },
      heap_bytes: readHeapBytes(),
    };
    return this.memory;
  }

  // `now` in milliseconds (the frame loop's timestamp). Returns the text shown, when it changes.
  end(now, simSeconds, weather, hour) {
    const cpuMs = performance.now() - this.renderStart;
    this.work?.endRender(this.view?.lastFrame);
    if (!Number.isFinite(now) || (this.previous !== null && now < this.previous)) {
      this.discardFrame("clock changed or went backwards");
      return null;
    }
    this.renderTimes.push(cpuMs);
    // Each interval starts with the work of the frame at its left endpoint.
    // The last frame may deliver pending queries but its own draw is outside.
    const run = this.measurement;
    const closing = run && now >= run.until;
    this.gpu.end(run?.gpu, closing);
    run?.frame(now, simSeconds, weather, hour, cpuMs, closing);
    this.calls = this.info.render.calls;
    this.triangles = this.info.render.triangles;
    if (this.since === null) {
      this.since = this.previous = now;
      return null;
    }
    const frameMs = now - this.previous;
    // A gap of a second or more is a pause (the tab was hidden).
    this.previous = now;
    if (frameMs >= PAUSE_MS) {
      this.paused++;
      this.since += frameMs; // (the window's clock skips the pause too)
      return null;
    }
    this.times.push(frameMs);
    if (frameMs > HITCH_MS) {
      this.hitches++;
      this.hitchLog.push({ at_ms: now, frame_ms: frameMs });
      if (this.hitchLog.length > HITCH_LOG) this.hitchLog.shift();
    }
    this.frames++;
    const elapsed = now - this.since;
    if (elapsed < this.every) return null;
    const fps = (this.frames * 1000) / elapsed;
    const cpu = this.renderTimes.reduce((a, b) => a + b, 0) / Math.max(1, this.renderTimes.length);
    const gpu = this.gpu.take();
    const timing = [`CPU ${cpu.toFixed(1)} ms`];
    if (gpu !== null) timing.push(`GPU ${gpu.toFixed(1)} ms`);
    if (this.longTasks !== null) timing.push(`${this.longTasks} long tasks`);
    // (lowered for a slow device: render/adaptive-resolution.js)
    const scale = this.view?.resolutionScale;
    if (scale > 0 && scale < 1) timing.push(`resolution ${Math.round(scale * 100)}%`);
    const lines = [
      `${fps.toFixed(0)} fps  ${(elapsed / this.frames).toFixed(1)} ms`,
      `${this.calls} draws  ${(this.triangles / 1e6).toFixed(2)} M tris${this.calls > DRAW_BUDGET ? `  over ${DRAW_BUDGET}` : ""}`,
      `p95 ${percentile(this.times, 0.95).toFixed(1)} ms  worst ${Math.max(...this.times).toFixed(1)} ms  ${this.hitches} hitches`,
      `render ${timing.join("  ")}`,
    ];
    const frame = this.view?.lastFrame;
    const breakdown = {};
    if (frame) {
      const parts = [];
      for (const [pass, counts] of Object.entries(frame.passes)) {
        const name = pass === "reflection" ? "mirror" : pass;
        breakdown[`${name}_draws`] = counts.draws;
        breakdown[`${name}_triangles`] = counts.triangles;
        if (counts.draws) parts.push(`${name} ${counts.draws}`);
      }
      lines.push(`#${frame.frame_id}  ${parts.join("  ")} draws`);
    }
    const memory = this.sampleMemory(now);
    const overMemory = !!memory && this.memoryBudgetMB !== null && megabytes(memory.total_bytes) > this.memoryBudgetMB;
    // Logical instances at their selected detail before camera culling.
    const detail = this.view?.lodReport?.() ?? null;
    if (detail?.chunks > 0)
      lines.push(
        `scenery ${detail.near} near  ${detail.far} far${detail.levels ? `  levels ${detail.levels.join("/")}` : ""}${detail.detail_scale !== 1 ? `  detail x${detail.detail_scale}` : ""}`,
      );
    if (memory) {
      const { renderer } = memory;
      lines.push(
        `GPU ${megabytes(memory.total_bytes) < 1024 ? `${megabytes(memory.total_bytes).toFixed(0)} MB` : formatBytes(memory.total_bytes)}${overMemory ? `  over ${this.memoryBudgetMB} MB` : ""}  ${renderer.geometries} geo  ${renderer.textures} tex  ${renderer.programs} prog`,
      );
      if (memory.heap_bytes !== null) lines.push(`JS heap ${megabytes(memory.heap_bytes).toFixed(0)} MB`);
    }
    // (the last line, so the lines above keep their places)
    lines.push(`1% low ${lowFps(this.times).toFixed(0)} fps  jitter ${jitter(this.times).toFixed(1)} ms`);
    this.last = {
      at_ms: now,
      low_fps: lowFps(this.times),
      jitter_ms: jitter(this.times),
      paused: this.paused,
      fps,
      frame_ms: elapsed / this.frames,
      p95_ms: percentile(this.times, 0.95),
      worst_ms: Math.max(...this.times),
      hitches: this.hitches,
      draw_calls: this.calls,
      triangles: this.triangles,
      over_budget: this.calls > DRAW_BUDGET,
      cpu_ms: cpu,
      gpu_ms: gpu,
      long_tasks: this.longTasks,
      resolution_scale: this.view?.resolutionScale ?? 1,
      frame_id: frame?.frame_id ?? null,
      cascade_mask: frame?.cascade_mask ?? null,
      ...breakdown,
      gpu_memory_bytes: memory?.total_bytes ?? null,
      over_memory_budget: overMemory,
      lod_levels: detail?.levels ? Object.freeze([...detail.levels]) : null,
      lod_near: detail?.near ?? null,
      lod_far: detail?.far ?? null,
      heap_bytes: memory?.heap_bytes ?? null,
    };
    this.windows.push(this.last);
    if (this.windows.length > HISTORY) this.windows.shift();
    this.el.textContent = lines.join("\n");
    this.frames = 0;
    this.times.length = 0;
    this.renderTimes.length = 0;
    this.since = now;
    return this.el.textContent;
  }

  // After the frame's instruments (HUD, minimap, panels): closes the frame's script time.
  finishFrame() {
    this.work?.finishFrame();
  }

  // Count each frame's work (frame-work.js) until stopWork(). For scripts, `keep` holds every
  // record (read them with work.drain()) and `owners` charges changed geometry to the scene's
  // top-level objects, at the cost of a scene walk a frame. A timed drive traces its own frames
  // when no trace is running.
  traceWork(options = {}) {
    if (this.work) throw new Error("A work trace is already running");
    this.work = new FrameWork(this.renderer, this.view, options).attach();
    return this.work;
  }

  // End the trace and restore the context. Returns the records still kept.
  stopWork() {
    const work = this.work;
    this.work = null;
    work?.detach();
    return work?.drain() ?? [];
  }

  // The last refreshed window's numbers (null before the first refresh), as plain data.
  snapshot() {
    return this.last ? { ...this.last } : null;
  }

  // Visible, live driving only. Don't join timing samples across a pause, a tab
  // switch or a resize. Hidden pages may stop sending animation frames altogether.
  async measureDrive(seconds = 60, { signal: cancel } = {}) {
    if (!(seconds > 0 && Number.isFinite(seconds))) throw new RangeError("Expected a positive duration in seconds");
    if (cancel?.aborted) throw new Error("Drive measurement cancelled");
    if (this.measurement) throw new Error("A drive measurement is already running");
    const canvas = this.renderer.domElement;
    const page = canvas?.ownerDocument;
    if (page?.hidden || this.gpu.gl?.isContextLost?.()) throw new Error("The driving view is unavailable");
    const controller = new AbortController();
    const { signal } = controller;
    const quality = this.view?.qualityReport?.();
    const width = canvas?.width,
      height = canvas?.height;
    const camera = this.view?.mode;
    const memory = () => this.sampleMemory(performance.now(), true)?.total_bytes ?? null;
    const startBytes = memory();
    const longTasks = this.longTasks;
    const times = [],
      gpu = [],
      cpu = [];
    const ownTrace = !this.work;
    let work = this.work;
    try {
      work ??= this.traceWork();
    } catch {
      // (without the counters the run still times its frames; its spike records carry no work)
    }
    const spikes = new SpikeLog();
    const totals = new WorkSummary();
    let start, startSim, previous, previousSim, startWeather, startHour, deadline;
    try {
      const result = await new Promise((resolve, reject) => {
        const interrupt = (reason) => reject(new Error(`Drive measurement interrupted: ${reason}`));
        // An occluded window can stop delivering frames without becoming hidden.
        deadline = setTimeout(() => interrupt("no closing frame"), seconds * 1000 + 30_000);
        cancel?.addEventListener("abort", () => interrupt("cancelled"), { signal });
        page?.addEventListener("visibilitychange", () => interrupt("visibility changed"), { signal });
        canvas?.addEventListener("webglcontextlost", () => interrupt("graphics lost"), { signal });
        this.measurement = {
          interrupt,
          gpu,
          until: Infinity,
          frame: (now, t, weather, hour, cpuMs, closing) => {
            if (!Number.isFinite(t)) return interrupt("simulation paused or not live");
            if (t < previousSim) return interrupt("clock changed or went backwards");
            if (canvas?.width !== width || canvas?.height !== height || this.view?.quality !== quality?.quality)
              return interrupt("resolution or quality changed");
            if (start == null) {
              start = now;
              startSim = t;
              startWeather = weather;
              startHour = hour;
              this.measurement.until = now + seconds * 1000;
            } else {
              // The interval since the previous frame, explained by that frame's work (work.last)
              // and the one before it.
              const interval = now - previous;
              times.push(interval);
              totals.add(work?.last);
              spikes.add(interval, (previous - start) / 1000, work);
            }
            if (
              camera !== this.view?.mode ||
              startWeather !== weather ||
              (this.view?.detailScale ?? 1) !== (quality?.detail_scale ?? 1)
            )
              return interrupt("camera, weather or detail changed");
            previous = now;
            previousSim = t;
            if (closing) {
              const summary = driveSummary(times, (now - start) / 1000, t - startSim, cpu, gpu);
              resolve({
                width,
                height,
                quality,
                camera,
                weather,
                start_hour: startHour,
                end_hour: hour,
                long_tasks: longTasks == null ? null : this.longTasks - longTasks,
                ...summary,
                work: totals.result(),
                spikes: spikes.result(summary.median_ms),
              });
            } else cpu.push(cpuMs);
          },
        };
      });
      return { ...result, start_gpu_memory_bytes: startBytes, end_gpu_memory_bytes: memory() };
    } finally {
      clearTimeout(deadline);
      controller.abort();
      this.measurement = null;
      if (ownTrace && work && this.work === work) this.stopWork();
    }
  }

  // The refreshed windows so far (the latest HISTORY of them), oldest first, as plain data.
  history() {
    return this.windows.map((w) => ({ ...w }));
  }

  // The run so far in one record (summarizeStats), or null before the first refresh.
  summary() {
    return summarizeStats(this.windows);
  }

  // The history as CSV text, for a spreadsheet or a plot.
  toCSV() {
    return statsCSV(this.windows);
  }

  // The latest hitches (frames over HITCH_MS): when each happened and how long it took.
  hitchesLog() {
    return this.hitchLog.map((h) => ({ ...h }));
  }

  // Show or hide the readout; the numbers are collected either way.
  setVisible(visible) {
    this.visible = !!visible;
    this.el.style.display = this.visible ? "" : "none";
    return this.visible;
  }

  dispose() {
    this.measurement?.interrupt("readout closed");
    this.stopWork();
    this.info.autoReset = this.autoReset;
    this.gpu.dispose();
    this.observer?.disconnect();
    if (this.view?.frameStats === this) delete this.view.frameStats;
    this.el.remove();
  }
}
