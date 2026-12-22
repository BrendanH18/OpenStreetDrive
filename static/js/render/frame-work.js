// What each frame asked of the browser besides drawing: shader programs linked, buffer and texture
// data sent, GPU buffers and textures created, scene objects built and removed, simulation steps and
// shadow cascades, and the JavaScript heap's change where the browser reports it. A timed drive
// (frame-stats.js measureDrive) keeps these for its slowest intervals, and scripts/frame_spikes.py
// keeps them for every frame of a long drive. Nothing is wrapped until a trace starts; detach()
// restores the context and Three's prototypes exactly.
//
// A record covers one frame from its start (FrameStats.startFrame, the top of the app's frame loop)
// to the next frame's start: the simulation steps, the render, the instruments and whatever else
// ran before the next frame. That is the work that delays the next animation timestamp, so the
// record of the frame at an interval's left end explains the interval.
import { BatchedMesh, Object3D } from "three";
import { attributeBytes } from "./sent-arrays.js";

// How many names a record keeps for its programs and for the objects it built.
export const NAMES = 6;
// A frame that sends this much buffer and texture data, builds this many scene objects, or runs this
// many simulation steps (catching up after a slow frame on a 60 Hz or faster display) is a burst.
export const UPLOAD_BURST_BYTES = 1 << 20;
export const BUILD_BURST_OBJECTS = 20;
export const CATCH_UP_STEPS = 3;

const round = (ms) => Math.round(ms * 10) / 10;
const heapBytes = () => {
  const used = globalThis.performance?.memory?.usedJSHeapSize;
  return Number.isFinite(used) ? used : null;
};

// Bytes in one bufferData/bufferSubData call: { upload, allocation }. WebGL takes the source offset
// and length in elements. A size alone allocates without sending data.
export function bufferCallBytes(name, args) {
  const source = args[name === "bufferData" ? 1 : 2];
  if (typeof source === "number") return { upload: 0, allocation: source };
  if (!source) return { upload: 0, allocation: 0 };
  const size = source.BYTES_PER_ELEMENT ?? 1;
  return { upload: args[4] ? args[4] * size : source.byteLength - (args[3] ?? 0) * size, allocation: 0 };
}

// Numbers a texel holds in the formats with fewer than four (WebGL constants).
const CHANNELS = { 6403: 1, 36244: 1, 33319: 2, 33320: 2, 6407: 3, 36248: 3 };

// Bytes in one texture call, roughly: an array's length (only the rectangle a texSubImage2D sends of
// it), or four bytes a pixel of an image, canvas, bitmap or video. A size without data (render
// targets, storage) counts as no bytes.
export function textureCallBytes(args, name = "") {
  for (let i = 2; i < args.length; i++) {
    const source = args[i];
    if (!source || typeof source !== "object") continue;
    if (ArrayBuffer.isView(source)) {
      if (name !== "texSubImage2D" || args.length < 9) return source.byteLength;
      const texel = (CHANNELS[args[6]] ?? 4) * (source.BYTES_PER_ELEMENT ?? 1);
      return Math.min(source.byteLength, args[4] * args[5] * texel);
    }
    const width = source.videoWidth || source.naturalWidth || source.displayWidth || source.width;
    const height = source.videoHeight || source.naturalHeight || source.displayHeight || source.height;
    return Number.isFinite(width * height) ? width * height * 4 : 0;
  }
  return 0;
}

const TEXTURE_CALLS = [
  "texImage2D",
  "texSubImage2D",
  "texImage3D",
  "texSubImage3D",
  "compressedTexImage2D",
  "compressedTexSubImage2D",
  "compressedTexImage3D",
  "compressedTexSubImage3D",
];
// Calls counted one by one, by the counter they add to.
const COUNTED_CALLS = {
  createBuffer: "buffers_created",
  deleteBuffer: "buffers_deleted",
  createTexture: "textures_created",
  deleteTexture: "textures_deleted",
  linkProgram: "program_links",
};
// Querying a program's or shader's status waits for its compilation to finish.
const PROGRAM_QUERIES = ["getProgramParameter", "getShaderParameter"];

// Replace each named method on `target` with `wrap(original, name)`. Returns a function that
// restores every original, or null when the target refuses (a locked-down context, an inspector).
export function wrapMethods(target, names, wrap) {
  const restore = [];
  const undo = () => {
    for (const reset of restore.splice(0).reverse()) reset();
  };
  try {
    for (const name of names) {
      const call = target[name];
      if (typeof call !== "function") continue;
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      Object.defineProperty(target, name, { configurable: true, writable: true, value: wrap(call, name) });
      restore.push(() =>
        descriptor ? Object.defineProperty(target, name, descriptor) : Reflect.deleteProperty(target, name),
      );
    }
  } catch {
    undo();
    return null;
  }
  return undo;
}

// The name a built object is charged to: the outermost group it joins below the scene, or the object
// itself when it goes straight into the scene.
function owner(parent, child) {
  let node = parent;
  while (node.parent && !node.parent.isScene) node = node.parent;
  const named = node.isScene ? child : node;
  return named.name || named.type || "unnamed";
}

function topNames(counts) {
  if (!counts?.size) return null;
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, NAMES));
}

const COUNTERS = [
  "buffer_calls",
  "buffer_bytes",
  "buffer_alloc_bytes",
  "buffers_created",
  "buffers_deleted",
  "texture_calls",
  "texture_bytes",
  "textures_created",
  "textures_deleted",
  "program_links",
  "program_wait_ms",
  "objects_added",
  "objects_removed",
  "batch_geometries",
];

let active = null; // one trace at a time: the prototypes are shared by the page

export class FrameWork {
  // `keep`: also keep every closed record in `frames` (scripts drain it); `owners`: charge the
  // geometry data each frame changed to the scene's top-level objects (a scene walk a frame, for
  // scripts only).
  constructor(renderer, view = null, { keep = false, owners = false } = {}) {
    this.renderer = renderer;
    this.view = view;
    this.frames = keep ? [] : null;
    this.owners = owners ? new WeakMap() : null;
    this.totals = Object.fromEntries(COUNTERS.map((name) => [name, 0]));
    this.marks = { ...this.totals };
    this.added = null; // owner name → objects built this frame
    this.newPrograms = null;
    this.last = null; // the latest closed record
    this.beforeLast = null; // the one before it
    this.restore = [];
    this.attached = false;
  }

  attach() {
    if (this.attached) return this;
    // (a trace another readout left running is abandoned: its records stop)
    active?.detach();
    active = this;
    this.attached = true;
    try {
      this.wrap();
    } catch (error) {
      this.detach();
      throw error;
    }
    this.seen = new WeakSet();
    for (const program of this.renderer.info?.programs ?? []) if (Object(program) === program) this.seen.add(program);
    this.heap = heapBytes();
    this.open(performance.now());
    if (this.owners) this.changedGeometry();
    return this;
  }

  wrap() {
    const totals = this.totals;
    const gl = this.renderer.getContext?.();
    if (gl) {
      const undoGL = wrapMethods(
        gl,
        ["bufferData", "bufferSubData"],
        (call, name) =>
          function (...args) {
            totals.buffer_calls++;
            const { upload, allocation } = bufferCallBytes(name, args);
            totals.buffer_bytes += upload;
            totals.buffer_alloc_bytes += allocation;
            return call.apply(this, args);
          },
      );
      const undoTextures = wrapMethods(
        gl,
        TEXTURE_CALLS,
        (call, name) =>
          function (...args) {
            totals.texture_calls++;
            totals.texture_bytes += textureCallBytes(args, name);
            return call.apply(this, args);
          },
      );
      const undoCreate = wrapMethods(gl, Object.keys(COUNTED_CALLS), (call, name) => {
        const counter = COUNTED_CALLS[name];
        return function (...args) {
          totals[counter]++;
          return call.apply(this, args);
        };
      });
      const undoWait = wrapMethods(
        gl,
        PROGRAM_QUERIES,
        (call) =>
          function (...args) {
            const start = performance.now();
            try {
              return call.apply(this, args);
            } finally {
              totals.program_wait_ms += performance.now() - start;
            }
          },
      );
      for (const undo of [undoGL, undoTextures, undoCreate, undoWait]) if (undo) this.restore.push(undo);
    }
    const work = this;
    const undoScene = wrapMethods(Object3D.prototype, ["add", "remove"], (call, name) =>
      name === "add"
        ? function add(...objects) {
            // (several objects at once come back here one by one)
            const [object] = objects;
            if (objects.length === 1 && object?.isObject3D && object !== this) work.built(this, object);
            return call.apply(this, objects);
          }
        : function remove(...objects) {
            if (objects.length === 1 && objects[0]?.parent === this) totals.objects_removed++;
            return call.apply(this, objects);
          },
    );
    // (addGeometry sets the shape it adds through setGeometryAt, so this counts each one once)
    const undoBatch = wrapMethods(
      BatchedMesh.prototype,
      ["setGeometryAt"],
      (call) =>
        function (...args) {
          totals.batch_geometries++;
          work.charge(this.name || "batch");
          return call.apply(this, args);
        },
    );
    for (const undo of [undoScene, undoBatch]) if (undo) this.restore.push(undo);
  }

  detach() {
    if (!this.attached) return;
    for (const undo of this.restore.splice(0).reverse()) undo();
    this.attached = false;
    if (active === this) active = null;
  }

  built(parent, child) {
    this.totals.objects_added++;
    this.charge(owner(parent, child));
  }

  charge(name) {
    this.added ??= new Map();
    this.added.set(name, (this.added.get(name) ?? 0) + 1);
  }

  open(now) {
    this.record = {
      frame_id: null,
      t: null,
      span_ms: null,
      update_ms: null,
      render_ms: null,
      ui_ms: null,
      steps: null,
      cascades: null,
      draws: null,
    };
    this.startedAt = now;
    this.renderAt = null;
    this.renderedAt = null;
  }

  // The top of a frame: close the previous frame's record. `started` marks that the caller does
  // this, so the render does not close the record a second time.
  startFrame(now = performance.now()) {
    if (!this.attached) return;
    this.close(now);
    this.started = true;
  }

  beginRender(steps = null, t = null, now = performance.now()) {
    if (!this.attached) return;
    // (a caller without startFrame: each record runs from one render to the next)
    if (!this.started) this.close(now);
    this.started = false;
    const record = this.record;
    record.update_ms = round(now - this.startedAt);
    record.steps = Number.isFinite(steps) ? steps : null;
    record.t = Number.isFinite(t) ? t : null;
    this.renderAt = now;
  }

  endRender(frame = null, now = performance.now()) {
    if (!this.attached || this.renderAt === null) return;
    const record = this.record;
    record.render_ms = round(now - this.renderAt);
    if (frame) {
      record.frame_id = frame.frame_id;
      record.draws = frame.draw_calls;
      let mask = frame.cascade_mask ?? 0,
        cascades = 0;
      for (; mask; mask &= mask - 1) cascades++;
      record.cascades = cascades;
    }
    this.renderedAt = now;
  }

  // After the frame's instruments: the time they took since the render.
  finishFrame(now = performance.now()) {
    if (!this.attached || this.renderedAt === null) return;
    this.record.ui_ms = round(now - this.renderedAt);
  }

  close(now) {
    const record = this.record;
    const { totals, marks } = this;
    record.span_ms = round(now - this.startedAt);
    for (const name of COUNTERS) {
      record[name] = name === "program_wait_ms" ? round(totals[name] - marks[name]) : totals[name] - marks[name];
      marks[name] = totals[name];
    }
    const programs = this.renderer.info?.programs ?? [];
    let linked = null;
    for (const program of programs) {
      if (Object(program) !== program || this.seen.has(program)) continue;
      this.seen.add(program);
      (linked ??= []).push(program);
    }
    record.programs = linked?.length ?? 0;
    record.program_names = linked ? this.programNames(linked) : null;
    const memory = this.renderer.info?.memory;
    record.geometries = memory ? memory.geometries - (this.geometries ?? memory.geometries) : null;
    record.textures = memory ? memory.textures - (this.textures ?? memory.textures) : null;
    this.geometries = memory?.geometries;
    this.textures = memory?.textures;
    record.built = topNames(this.added);
    this.added = null;
    const heap = heapBytes();
    record.heap_delta_bytes = heap !== null && this.heap !== null ? heap - this.heap : null;
    this.heap = heap;
    if (this.owners) record.changed = this.changedGeometry();
    this.beforeLast = this.last;
    this.last = record;
    this.frames?.push(record);
    this.open(now);
    return record;
  }

  // Labels for new programs: the material's type and name, and where the scene uses it (its top-level
  // object and the object drawn), found with one scene walk on the rare frames that link a program.
  programNames(programs) {
    const wanted = new Set(programs.slice(0, NAMES));
    const used = new Map();
    const properties = this.renderer.properties;
    const scene = this.view?.scene;
    if (scene && typeof properties?.has === "function")
      for (const root of scene.children)
        root.traverse((object) => {
          const { material, customDepthMaterial, customDistanceMaterial } = object;
          for (const m of [material, customDepthMaterial, customDistanceMaterial].flat()) {
            if (!m || !properties.has(m)) continue;
            const program = properties.get(m).currentProgram;
            if (wanted.has(program) && !used.has(program))
              used.set(program, `${root.name || root.type}/${object.name || object.type}`);
          }
        });
    return [...wanted].map((program) => {
      const label = [program.type, program.name].filter(Boolean).join(":") || `program ${program.id}`;
      return used.has(program) ? `${label} @ ${used.get(program)}` : label;
    });
  }

  // Scripts only: the bytes of geometry data that each top-level scene object added or changed since
  // the last call, the largest first. Three uploads a changed attribute at its next draw.
  changedGeometry() {
    const scene = this.view?.scene;
    if (!scene) return null;
    const changed = new Map();
    const versions = this.owners;
    for (const root of scene.children) {
      let bytes = 0;
      root.traverse((object) => {
        const geometry = object.geometry;
        const attributes = geometry ? [...Object.values(geometry.attributes), geometry.index] : [];
        if (object.isInstancedMesh) attributes.push(object.instanceMatrix, object.instanceColor);
        for (const attribute of attributes) {
          if (!attribute?.array) continue;
          const version = attribute.version;
          if (versions.get(attribute) === version) continue;
          versions.set(attribute, version);
          bytes += attributeBytes(attribute);
        }
      });
      if (bytes) {
        const name = root.name || root.type || "unnamed";
        changed.set(name, (changed.get(name) ?? 0) + bytes);
      }
    }
    return topNames(changed);
  }

  // Take the kept records so far (scripts read them in chunks so the page does not hold them all).
  drain() {
    return this.frames ? this.frames.splice(0) : [];
  }
}

// Totals and distributions over a run's frame records (a timed drive's `work`).
export class WorkSummary {
  constructor() {
    this.frames = 0;
    this.totals = Object.fromEntries([...COUNTERS, "programs"].map((name) => [name, 0]));
    this.programNames = [];
    this.steps = [0, 0, 0, 0, 0, 0];
    this.cascades = [0, 0, 0, 0];
    this.heap = false;
    this.bursts = { programs: 0, uploads: 0, builds: 0, catch_up: 0 };
  }

  add(record) {
    if (!record) return;
    this.frames++;
    for (const name of Object.keys(this.totals)) this.totals[name] += record[name] ?? 0;
    for (const name of record.program_names ?? [])
      if (this.programNames.length < NAMES * 4 && !this.programNames.includes(name)) this.programNames.push(name);
    if (Number.isFinite(record.steps)) this.steps[Math.min(5, record.steps)]++;
    if (Number.isFinite(record.cascades)) this.cascades[Math.min(3, record.cascades)]++;
    if (record.heap_delta_bytes !== null && record.heap_delta_bytes !== undefined) this.heap = true;
    if (record.programs > 0) this.bursts.programs++;
    if (record.buffer_bytes + record.texture_bytes >= UPLOAD_BURST_BYTES) this.bursts.uploads++;
    if (record.objects_added >= BUILD_BURST_OBJECTS) this.bursts.builds++;
    if (record.steps >= CATCH_UP_STEPS) this.bursts.catch_up++;
  }

  result() {
    const totals = { ...this.totals, program_wait_ms: round(this.totals.program_wait_ms) };
    return {
      frames: this.frames,
      ...totals,
      program_names: [...this.programNames],
      steps_histogram: [...this.steps],
      cascades_histogram: [...this.cascades],
      heap_available: this.heap,
      bursts: { ...this.bursts },
    };
  }
}

// A heap drop this large between frames is taken for a garbage collection.
export const GC_DROP_BYTES = 1 << 20;
// The order the likely causes of a slow interval are tried in, on the frame at its left end and then
// on the frame before (whose GPU work can still be running): scripts/frame_spikes.py uses the same.
export const SPIKE_CAUSES = ["shader programs", "uploads", "scene builds", "garbage collection", "catch-up steps"];

function causeOf(record) {
  if (!record) return null;
  if (record.programs > 0 || record.program_links > 0) return "shader programs";
  if (record.buffer_bytes + record.texture_bytes >= UPLOAD_BURST_BYTES) return "uploads";
  if (record.objects_added >= BUILD_BURST_OBJECTS || record.batch_geometries > 0) return "scene builds";
  if (record.heap_delta_bytes <= -GC_DROP_BYTES) return "garbage collection";
  if (record.steps >= CATCH_UP_STEPS) return "catch-up steps";
  return null;
}

// The likeliest cause of one spike record ({ interval_ms, frame, before }): one of SPIKE_CAUSES,
// "main-thread work" when the frame's own script time took most of the interval, or "unattributed"
// (GPU, compositor, browser or system work the counters do not see).
export function spikeCause({ interval_ms: interval, frame, before }) {
  const found = causeOf(frame) ?? causeOf(before);
  if (found) return found;
  const script = (frame?.update_ms ?? 0) + (frame?.render_ms ?? 0) + (frame?.ui_ms ?? 0);
  return script >= interval / 2 ? "main-thread work" : "unattributed";
}
