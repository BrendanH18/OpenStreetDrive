// Drive timing uses per-frame counters to explain spikes.
import assert, { assertFields, same } from "./safe_assert.mjs";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

// Script times would depend on the machine's load, and a slow one could change a spike's cause.
performance.now = () => 0;

const THREE = await import("three");
const work = await import("../static/js/render/frame-work.js");
const stats = await import("../static/js/render/frame-stats.js");

const buffer = Symbol("WebGLBuffer");
function fakeGL(calls) {
  const record = (name, result) =>
    function (...args) {
      same(this, gl, name);
      calls?.push([name, ...args]);
      return result;
    };
  const gl = {
    bufferData: record("bufferData"),
    bufferSubData: record("bufferSubData"),
    texImage2D: record("texImage2D"),
    texSubImage2D: record("texSubImage2D"),
    createBuffer: record("createBuffer", buffer),
    deleteBuffer: record("deleteBuffer"),
    createTexture: record("createTexture", {}),
    deleteTexture: record("deleteTexture"),
    linkProgram: record("linkProgram"),
    getProgramParameter: record("getProgramParameter", true),
    getShaderParameter: record("getShaderParameter", true),
  };
  return gl;
}

function fakeRenderer(gl = fakeGL()) {
  return {
    gl,
    getContext: () => gl,
    info: {
      autoReset: true,
      render: { calls: 120, triangles: 400000 },
      memory: { geometries: 3, textures: 2 },
      programs: [{ type: "ShaderMaterial", name: "sky", id: 0 }],
      reset() {},
    },
  };
}

test("a partial texture update counts the rectangle it sends, not the array it reads", () => {
  const RED_INTEGER = 0x8d94,
    RGBA = 0x1908;
  const ids = new Uint32Array(2048 * 4);
  assert.equal(work.textureCallBytes([0, 0, 0, 0, 100, 1, RED_INTEGER, 0, ids], "texSubImage2D"), 400);
  assert.equal(work.textureCallBytes([0, 0, 0, 0, 10, 2, RGBA, 0, new Float32Array(400)], "texSubImage2D"), 320);
  assert.equal(work.textureCallBytes([0, 0, 0, 2048, 4, 0, RED_INTEGER, 0, ids], "texImage2D"), ids.byteLength);
});

test("one frame's record counts its uploads, builds, programs, steps and cascades", () => {
  const calls = [];
  const renderer = fakeRenderer(fakeGL(calls));
  const { gl, info } = renderer;
  const scene = new THREE.Scene();
  const trace = new work.FrameWork(renderer, { scene }).attach();
  try {
    trace.startFrame(0);
    trace.beginRender(5, 12.5, 2);
    const commands = [
      ["bufferData", 0, new Float32Array(1 << 18), 0], // 1 MiB
      ["bufferSubData", 0, 0, new Uint16Array(100), 10, 20],
      ["bufferData", 0, 4096, 0],
      ["texImage2D", 0, 0, 0, 0, 0, { width: 64, height: 32 }],
      ["texSubImage2D", 0, 0, 0, 0, 4, 4, 0, 0, new Uint8Array(64)],
      ["createTexture"],
      ["linkProgram", {}],
    ];
    for (const [name, ...args] of commands) gl[name](...args);
    gl.deleteBuffer(gl.createBuffer());
    commands.push(["createBuffer"], ["deleteBuffer", buffer]);
    assert.equal(calls.length, commands.length);
    for (const [i, command] of commands.entries()) {
      assert.equal(calls[i].length, command.length);
      command.forEach((arg, j) => same(calls[i][j], arg, command[0]));
    }
    info.programs.push({ type: "MeshStandardMaterial", name: "paint", id: 1 });
    info.memory.geometries += 4;
    const car = new THREE.Group();
    car.name = "car-sedan";
    const body = new THREE.Group();
    car.add(body);
    body.add(new THREE.Mesh(), new THREE.Mesh());
    scene.add(car);
    const tree = new THREE.Group();
    tree.name = "trees";
    scene.add(tree);
    tree.add(new THREE.Mesh());
    tree.remove(tree.children[0]);
    trace.endRender({ frame_id: 7, draw_calls: 140, cascade_mask: 0b101 }, 5);
    trace.finishFrame(9);
    trace.startFrame(16);
    const record = trace.last;
    assertFields(record, { frame_id: 7, t: 12.5, steps: 5, cascades: 2, draws: 140, buffer_calls: 3 });
    assert.equal(record.buffer_bytes, (1 << 20) + 40);
    assertFields(record, { buffer_alloc_bytes: 4096, texture_calls: 2 });
    assert.equal(record.texture_bytes, 64 * 32 * 4 + 64);
    assert.equal(record.buffers_created, 1);
    assert.equal(record.buffers_deleted, 1);
    assert.equal(record.textures_deleted, 0);
    assert.equal(record.textures_created, 1);
    assert.equal(record.program_links, 1);
    assert.equal(record.programs, 1);
    assert.deepEqual(record.program_names, ["MeshStandardMaterial:paint"]);
    assertFields(record, { geometries: 4, textures: 0 });
    // (the body and its two meshes join the car and the car joins the scene; the trees join the
    // scene and a mesh joins them)
    assertFields(record, { objects_added: 6, objects_removed: 1 });
    assert.deepEqual(record.built, { "car-sedan": 4, trees: 2 });
    assert.equal(record.heap_delta_bytes, null, "Node has no performance.memory");
    assertFields(record, { update_ms: 2, render_ms: 3, ui_ms: 4, span_ms: 16 });
    assert.equal(work.spikeCause({ interval_ms: 80, frame: record, before: null }), "shader programs");
    trace.startFrame(32);
    assert.equal(trace.last.buffer_calls, 0, "each record counts only its own frame");
    assert.equal(trace.last.programs, 0);
    assert.equal(trace.beforeLast.programs, 1);
  } finally {
    trace.detach();
  }
});

test("a trace restores the context and Three's prototypes exactly, even when the context refuses", () => {
  const gl = fakeGL();
  const own = Object.keys(gl);
  const add = THREE.Object3D.prototype.add;
  const remove = THREE.Object3D.prototype.remove;
  const setGeometryAt = THREE.BatchedMesh.prototype.setGeometryAt;
  const renderer = fakeRenderer(gl);
  const original = gl.bufferData;
  const trace = new work.FrameWork(renderer).attach();
  assert.equal(gl.bufferData === original, false);
  assert.equal(THREE.Object3D.prototype.add === add, false);
  trace.detach();
  same(gl.bufferData, original);
  same(THREE.Object3D.prototype.add, add);
  same(THREE.Object3D.prototype.remove, remove);
  same(THREE.BatchedMesh.prototype.setGeometryAt, setGeometryAt);
  assert.deepEqual(Object.keys(gl), own);
  assert.equal(Object.getOwnPropertyDescriptor(THREE.Object3D.prototype, "add").enumerable, false);
  // A prototype method stays on the prototype: none is left behind on the context.
  const proto = { bufferData() {}, bufferSubData() {} };
  const inherited = Object.create(proto);
  const again = new work.FrameWork(fakeRenderer(inherited)).attach();
  again.detach();
  assert.equal(Object.hasOwn(inherited, "bufferData") || Object.hasOwn(inherited, "bufferSubData"), false);
  // A locked method skips the context's counters; the scene counters still run.
  const locked = fakeGL();
  Object.defineProperty(locked, "bufferSubData", { configurable: false, value: locked.bufferSubData });
  const data = locked.bufferData;
  const partial = new work.FrameWork(fakeRenderer(locked)).attach();
  same(locked.bufferData, data);
  partial.detach();
  same(THREE.Object3D.prototype.add, add);
  // A second trace replaces one another readout left running.
  const first = new work.FrameWork(fakeRenderer()).attach();
  const second = new work.FrameWork(fakeRenderer()).attach();
  assert.equal(first.attached, false);
  second.detach();
  same(THREE.Object3D.prototype.add, add);
});

test("a geometry added to a batch counts once", () => {
  const trace = new work.FrameWork(fakeRenderer()).attach();
  try {
    const batch = new THREE.BatchedMesh(1, 24, 36, new THREE.MeshBasicMaterial());
    batch.name = "traffic";
    trace.startFrame();
    batch.addGeometry(new THREE.BoxGeometry());
    trace.startFrame();
    assert.equal(trace.last.batch_geometries, 1);
    assert.deepEqual(trace.last.built, { traffic: 1 });
  } finally {
    trace.detach();
  }
});

test("without startFrame each record runs from one render to the next", () => {
  const renderer = fakeRenderer();
  const trace = new work.FrameWork(renderer).attach();
  try {
    trace.beginRender(1);
    renderer.gl.bufferData(0, new Uint8Array(10), 0);
    trace.endRender(null);
    trace.beginRender(2);
    assertFields(trace.last, { buffer_bytes: 10, steps: 1, cascades: null, ui_ms: null });
  } finally {
    trace.detach();
  }
});

test("owners mode charges new and changed geometry to the scene's top-level objects", () => {
  const scene = new THREE.Scene();
  const parked = new THREE.Group();
  parked.name = "parked";
  const mesh = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(30), 3)),
  );
  parked.add(mesh);
  scene.add(parked);
  const trace = new work.FrameWork(fakeRenderer(), { scene }, { keep: true, owners: true }).attach();
  try {
    trace.startFrame();
    assert.equal(trace.last.changed, null, "nothing changed since the trace started");
    mesh.geometry.attributes.position.needsUpdate = true;
    const snow = new THREE.Mesh(new THREE.BoxGeometry());
    snow.name = "snowbanks";
    scene.add(snow);
    trace.startFrame();
    assert.equal(trace.last.changed.parked, 120);
    assert.ok(trace.last.changed.snowbanks > 0);
    const kept = trace.drain();
    assert.equal(kept.length, 2);
    assert.equal(trace.drain().length, 0);
  } finally {
    trace.detach();
  }
});

test("spike causes follow the counters, then the frame's own script time", () => {
  const quiet = {
    programs: 0,
    program_links: 0,
    buffer_bytes: 0,
    texture_bytes: 0,
    objects_added: 0,
    batch_geometries: 0,
    heap_delta_bytes: null,
    steps: 1,
  };
  const cause = (frame, before = quiet, interval = 100) => work.spikeCause({ interval_ms: interval, frame, before });
  assert.equal(cause({ ...quiet, buffer_bytes: work.UPLOAD_BURST_BYTES }), "uploads");
  assert.equal(cause({ ...quiet, objects_added: work.BUILD_BURST_OBJECTS }), "scene builds");
  assert.equal(cause({ ...quiet, batch_geometries: 1 }), "scene builds");
  assert.equal(cause({ ...quiet, heap_delta_bytes: -work.GC_DROP_BYTES }), "garbage collection");
  assert.equal(cause({ ...quiet, steps: work.CATCH_UP_STEPS }), "catch-up steps");
  assert.equal(cause(quiet, { ...quiet, programs: 2 }), "shader programs", "the frame before can explain it");
  assert.equal(cause({ ...quiet, update_ms: 30, render_ms: 25 }), "main-thread work");
  assert.equal(cause({ ...quiet, update_ms: 5, render_ms: 5 }), "unattributed");
  assert.equal(cause(null, null), "unattributed");
  const burst = { ...quiet, buffer_bytes: work.UPLOAD_BURST_BYTES, batch_geometries: 1 };
  assert.deepEqual([cause({ ...burst, program_links: 1 }), cause(burst)], work.SPIKE_CAUSES.slice(0, 2));
});

function element() {
  return { style: {}, className: "", textContent: "", setAttribute() {}, remove() {} };
}

function timedReadout() {
  const renderer = fakeRenderer();
  const saved = globalThis.document;
  globalThis.document = { createElement: element };
  const frame = new stats.FrameStats(renderer, { parent: { append() {} }, visible: false, memoryEvery: 0 });
  globalThis.document = saved;
  const page = new EventTarget();
  renderer.domElement = Object.assign(new EventTarget(), { ownerDocument: page, width: 800, height: 500 });
  let now = 1000,
    t = 10;
  // One app frame: its start, `during` (its work), the render, then the interval to the next frame.
  const step = (ms, during = () => {}) => {
    frame.startFrame();
    frame.begin(1, t);
    during(renderer.gl, renderer.info);
    frame.end(now, t, "dry", 15.5);
    frame.finishFrame();
    now += ms;
    t += ms / 1000;
  };
  // Frames 16 ms apart up to and including the closing frame at or past `until`.
  const finish = (until) => {
    while (now < until) step(16);
    step(16);
  };
  return { frame, renderer, step, finish, clock: () => now };
}

test("a timed drive keeps its slow intervals with the work of the frames before them", async () => {
  const { frame, renderer, step, finish, clock } = timedReadout();
  const original = renderer.gl.bufferData;
  const run = frame.measureDrive(10);
  assert.equal(renderer.gl.bufferData === original, false, "counting while the drive is timed");
  const until = clock() + 10_000;
  step(16);
  for (let i = 0; i < 100; i++) step(16);
  // A frame that uploads 2 MiB and links a program is followed by a 90 ms interval.
  step(90, (gl, info) => {
    gl.bufferData(0, new Uint8Array(2 << 20), 0);
    info.programs.push({ type: "MeshStandardMaterial", name: "bus", id: 9 });
  });
  for (let i = 0; i < 300; i++) step(16);
  // A long interval after a quiet frame.
  step(70);
  finish(until);
  const result = await run;
  same(renderer.gl.bufferData, original);
  assert.equal(frame.work, null, "the drive's own trace ends with it");
  assert.equal(result.stalls_over_50_ms, 2);
  const { spikes, work: totals } = result;
  assertFields(spikes, { threshold_ms: 50, over_threshold: 2 });
  assert.equal(spikes.kept, stats.WORST_RECORDS, "the slowest ten, the two stalls among them");
  const [slowest] = [...spikes.records].sort((a, b) => b.interval_ms - a.interval_ms);
  assert.equal(slowest.interval_ms, 90);
  assert.equal(slowest.frame.buffer_bytes, 2 << 20);
  assert.equal(slowest.frame.programs, 1);
  assert.deepEqual(slowest.frame.program_names, ["MeshStandardMaterial:bus"]);
  assert.equal(slowest.before.buffer_bytes, 0);
  assertFields(slowest, { cause: "shader programs", over_median: 5.63 });
  const quiet = spikes.records.find((r) => r.interval_ms === 70);
  assert.equal(quiet.cause, "unattributed");
  assert.deepEqual(spikes.causes, { "shader programs": 1, unattributed: 1 });
  assert.ok(spikes.records.every((r, i) => i === 0 || r.at_s >= spikes.records[i - 1].at_s));
  assertFields(totals, { frames: result.intervals, programs: 1 });
  assert.equal(totals.buffer_bytes, 2 << 20);
  assertFields(totals.bursts, { uploads: 1, programs: 1 });
  assert.equal(totals.steps_histogram[1], result.intervals);
  assert.deepEqual(totals.program_names, ["MeshStandardMaterial:bus"]);
  // The earlier fields keep their meaning.
  assertFields(result, { worst_ms: 90, median_ms: 16 });
});

test("a long drive's export stays bounded and keeps the slowest stalls", async () => {
  const { frame, step, finish, clock } = timedReadout();
  const run = frame.measureDrive(600);
  const until = clock() + 600_000;
  step(16);
  const stalls = [];
  for (let i = 0; clock() < until; i++) {
    // every tenth interval stalls, each a little longer than the last
    const ms = i % 10 === 9 ? 51 + i / 1000 : 16;
    if (ms > 50) stalls.push(ms);
    step(ms, (gl) => gl.bufferSubData(0, 0, new Uint8Array(64)));
  }
  finish(until);
  const result = await run;
  const { spikes } = result;
  assert.equal(spikes.over_threshold, stalls.length);
  assert.ok(spikes.over_threshold > 2000);
  assert.equal(spikes.kept, stats.SPIKE_RECORDS);
  const least = [...stalls].sort((a, b) => b - a)[stats.SPIKE_RECORDS];
  assert.equal(
    spikes.records.every((r) => r.interval_ms > least),
    true,
  );
  const bytes = JSON.stringify(result).length;
  assert.ok(bytes < 200_000, `${bytes} bytes`);
  assert.equal(result.work.frames, result.intervals);
});

test("a timed drive uses a script's trace and leaves it running", async () => {
  const { frame, renderer, finish, clock } = timedReadout();
  const original = renderer.gl.bufferData;
  const trace = frame.traceWork({ keep: true });
  assert.throws(() => frame.traceWork(), /already running/);
  const run = frame.measureDrive(0.1);
  finish(clock() + 100);
  const result = await run;
  same(frame.work, trace);
  assert.equal(result.work.frames, result.intervals);
  assert.ok(trace.drain().length > result.intervals);
  assert.equal(renderer.gl.bufferData === original, false);
  const left = frame.stopWork();
  assert.equal(Array.isArray(left), true);
  same(renderer.gl.bufferData, original);
  assert.equal(frame.work, null);
  frame.dispose();
});
