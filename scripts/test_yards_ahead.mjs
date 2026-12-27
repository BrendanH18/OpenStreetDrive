// Verify that sending a copy of the map to a worker preserves both the live map and the yard plan.
import { createHash } from "node:crypto";
import { mock } from "node:test";
import assert from "./safe_assert.mjs";
import { THREE, loadMap } from "./k2_render_world_env.mjs";
import { MAPS, checkLotCars } from "./yard_plan_check.mjs";

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { buildingSteps } = await import("../static/js/render/buildings.js");
const { streetFurniture } = await import("../static/js/render/furniture.js");
const { YardWork, packPieces } = await import("../static/js/render/yard-pack.js");
const { YardsAhead } = await import("../static/js/render/yards-ahead.js");
const { yardInputs, yardSteps } = await import("../static/js/render/yards.js");
const { atOnce } = await import("../static/js/slices.js");

// Everything in a plan as one hash: typed arrays by their bytes, maps and objects by their entries in order.
function hashOf(value) {
  const hash = createHash("sha256");
  const add = (v) => {
    if (ArrayBuffer.isView(v))
      hash.update(v.constructor.name).update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    else if (v instanceof Map || Array.isArray(v)) for (const item of v) add(item);
    else if (v && typeof v === "object")
      for (const [key, item] of Object.entries(v)) {
        hash.update(`${key}:`);
        add(item);
      }
    else hash.update(`${typeof v} ${v};`);
  };
  add(value);
  return hash.digest("hex");
}

const id = "saskatoon";
const map = loadMap(MAPS[id]);
const pack = structuredClone(map.pack);
const buildings = atOnce(buildingSteps(map, {}));
const furniture = streetFurniture(map);

// --- the worker itself, on copies, as postMessage hands them over ---
const listeners = {},
  posted = [];
globalThis.addEventListener = (type, listener) => {
  listeners[type] = listener;
};
globalThis.postMessage = (data, transfer = []) => {
  const buffers = new Set();
  if (data.part === "front" || data.part === "back") {
    for (const group of [data.plan.pieces, ...data.plan.ground])
      for (const view of Object.values(group))
        if (ArrayBuffer.isView(view) && view.byteLength) buffers.add(view.buffer);
    assert.ok(buffers.size > 0 && transfer.length === buffers.size, `${data.part}: transfer every buffer once`);
    for (const buffer of transfer) assert.ok(buffers.has(buffer), `${data.part}: transfer the plan's own buffers`);
  }
  posted.push(structuredClone(data, { transfer }));
  for (const buffer of buffers) assert.equal(buffer.byteLength, 0, `${data.part}: detached in the worker`);
};
await import("../static/js/render/yard-worker.js");
const { random } = Math;
const plans = new Map();
for (const multiDraw of [true, false]) {
  setMultiDraw(multiDraw);
  const how = multiDraw ? "with multi-draw" : "without multi-draw";
  const inputs = yardInputs({ id, buildings, furniture });
  assert.equal(inputs.multiDraw, multiDraw);
  const page = new YardWork(map, inputs);
  const front = atOnce(page.front());
  const back = atOnce(page.back());
  posted.length = 0;
  try {
    Math.random = () => assert.fail("a plan must not draw random numbers");
    listeners.message({ data: structuredClone({ pack }) });
    listeners.message({ data: structuredClone({ inputs }) });
  } finally {
    Math.random = random;
  }
  assert.equal(posted.map(({ part, error }) => part ?? error).join(), "entrances,front,back", how);
  assert.ok(front.entrances.size > 5 && hashOf(posted[0].plan) === hashOf(front.entrances), `${how}: the entrances`);
  assert.ok(front.pieces.count > 1000 && back.pieces.count > 1000, `${how}: pieces of both`);
  assert.equal(hashOf(posted[1].plan), hashOf(front), `${how}: the front yards are the page's`);
  assert.equal(hashOf(posted[2].plan), hashOf(back), `${how}: and the back yards`);
  assert.ok(posted[1].plan.cars.length > 20);
  checkLotCars(how, posted[1].plan);
  plans.set(
    multiDraw,
    posted.map(({ plan }) => plan),
  );
}
posted.length = 0;
listeners.message({ data: { inputs: null } });
assert.ok(posted.length === 1 && typeof posted[0].error === "string", "it says why when it cannot");

// --- drawn from a worker's plan, from a front alone, and planned on the page ---
const drawnFrom = (front, back) => {
  const planFront = mock.method(YardWork.prototype, "front");
  const planBack = mock.method(YardWork.prototype, "back");
  let root;
  try {
    root = atOnce(yardSteps(map, { id, buildings, furniture, front }));
    assert.equal(planFront.mock.callCount(), front ? 0 : 1, "use a supplied front immediately");
    assert.equal(planBack.mock.callCount(), 0, "back yards wait for later");
    atOnce(root.userData.later(undefined, back));
    assert.equal(planFront.mock.callCount(), back ? 0 : 1, "recover planner state only for a missing back");
    assert.equal(planBack.mock.callCount(), back ? 0 : 1, "use a supplied back");
  } finally {
    mock.reset();
  }
  const arrays = [];
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const { attributes, index } = mesh.geometry;
    arrays.push(
      mesh.name,
      ...Object.values(attributes).map(({ array }) => array),
      index?.array ?? 0,
      mesh.matrix.elements,
    );
    if (mesh._matricesTexture) arrays.push(mesh._matricesTexture.image.data);
  });
  root.traverse((lod) => {
    for (const { x, z, pieces, from, count } of lod.objects ?? [])
      if (pieces)
        arrays.push(x, z, pieces.place.slice(from * 5, (from + count) * 5), pieces.look.slice(from, from + count));
    for (const { parts, x, z } of lod.cells ?? [])
      for (const { pieces, from, to } of parts) arrays.push(x, z, pieces.place.slice(from * 5, to * 5));
  });
  const { cars, lots, counts, entrances } = root.userData;
  return hashOf([arrays, cars, lots, counts, entrances]);
};
for (const [multiDraw, [, front, back]] of plans) {
  setMultiDraw(multiDraw);
  const how = multiDraw ? "with multi-draw" : "without multi-draw";
  const own = drawnFrom(null, null);
  assert.equal(drawnFrom(structuredClone(front), structuredClone(back)), own, `${how}: the same yards from the worker`);
  assert.equal(drawnFrom(structuredClone(front), null), own, `${how}: and from a worker that stopped halfway`);
}
setMultiDraw(true);

// --- the page's side of it, with stand-in workers ---
const standIn = () => {
  const worker = { sent: [], ended: 0, postMessage: (data) => worker.sent.push(data), terminate: () => worker.ended++ };
  return worker;
};
{
  const worker = standIn();
  const ahead = new YardsAhead({ start: () => worker });
  ahead.send({ pack: 1 });
  ahead.send({ inputs: 2 });
  assert.equal(JSON.stringify(worker.sent), '[{"pack":1},{"inputs":2}]');
  assert.equal(ahead.now("entrances"), undefined, "nothing yet");
  const waiting = ahead.part("entrances");
  worker.onmessage({ data: { part: "entrances", plan: "cuts" } });
  assert.equal(await waiting, "cuts");
  worker.onmessage({ data: { part: "front", plan: "front" } });
  assert.equal(await ahead.part("front"), "front");
  assert.equal(worker.ended, 0);
  worker.onmessage({ data: { part: "back", plan: "back" } });
  assert.ok(worker.ended === 1 && ahead.now("back") === "back", "it is let go with its last part");
  ahead.clear();
  assert.equal(ahead.now("back"), null, "and so are the plans, once drawn");
}
for (const [what, stop] of [
  ["says it cannot", (worker) => worker.onmessage({ data: { error: "no" } })],
  ["fails to load", (worker) => worker.onerror({ preventDefault() {} })],
  ["sends what cannot be read", (worker) => worker.onmessageerror()],
]) {
  const worker = standIn();
  const ahead = new YardsAhead({ start: () => worker });
  worker.onmessage({ data: { part: "entrances", plan: "cuts" } });
  const waiting = ahead.part("front");
  stop(worker);
  assert.equal(worker.ended, 1, what);
  assert.equal(ahead.now("front"), null, what);
  assert.equal(ahead.now("back"), null, what);
  assert.equal(ahead.now("entrances"), "cuts", what);
  assert.equal(await waiting, null, `a worker that ${what}: the page plans its own`);
}
{
  const silent = standIn();
  const ahead = new YardsAhead({ start: () => silent });
  assert.equal(await ahead.part("front", 5), null, "a worker that never answers is not waited for");
  assert.equal(silent.ended, 1);
  const none = new YardsAhead({
    start() {
      throw new Error("no workers here");
    },
  });
  none.send({ pack: 1 });
  assert.equal(await none.part("entrances"), null, "nor is one that never starts");
  const refusing = standIn();
  refusing.postMessage = () => {
    throw new Error("cannot be copied");
  };
  const stuck = new YardsAhead({ start: () => refusing });
  stuck.send({ pack: 1 });
  assert.equal(await stuck.part("entrances"), null, "nor one that cannot be sent the map");
}

// --- a tint's light is Three.js's ---
const tints = Array.from({ length: 256 }, (_, byte) => ({
  kind: "a",
  v: 0,
  x: byte,
  y: 0,
  h: 0,
  sx: 1,
  size: 1,
  tint: (byte * 0x010203) & 0xffffff,
}));
const { tint } = atOnce(packPieces(tints, 1000));
const colour = new THREE.Color();
const off = tints.filter(({ tint: hex }, k) =>
  colour
    .setHex(hex)
    .toArray()
    .some((c, j) => Math.fround(c) !== tint[k * 3 + j]),
);
assert.equal(
  off.length,
  0,
  `tints that differ from THREE.Color: ${off.map(({ tint: hex }) => hex.toString(16)).join()}`,
);
process.exit(0);
