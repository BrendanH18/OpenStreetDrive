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
const { YardPlanner } = await import("../static/js/render/yard-plan.js");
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

function fixture(id) {
  const map = loadMap(MAPS[id]);
  const pack = structuredClone(map.pack);
  return { id, map, pack, buildings: atOnce(buildingSteps(map, {})), furniture: streetFurniture(map) };
}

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
function checkWorker({ id, map, pack, buildings, furniture }, multiDraw) {
  setMultiDraw(multiDraw);
  const how = `${id} ${multiDraw ? "with" : "without"} multi-draw`;
  const inputs = yardInputs({ id, buildings, furniture });
  assert.equal(inputs.multiDraw, multiDraw);
  const page = new YardWork(map, inputs);
  const front = atOnce(page.front());
  assert.equal(page.planner.pieces.length, 0, "no front pieces held after packing");
  assert.equal(page.planner.ground.length, 0, "the planner lets the packed ground go");
  assert.equal(page.planner.fronts.size, 0, "the front fence index releases its panels");
  if (!multiDraw) assert.ok(page.sheets.size > 0, "the fallback can still rebuild shared ground squares");
  if (pack.parcels) {
    assert.ok(page.planner.parcels, "Kitsilano includes its mapped lots");
    const matched = page.planner.sides.flatMap((s) => s.fronts.filter((f) => f.lot));
    assert.ok(matched.length > 400, `only ${matched.length} frontages on surveyed lots`);
  } else assert.equal(page.planner.parcels, null, "no parcel index on an unsurveyed street");
  const back = atOnce(page.back());
  posted.length = 0;
  const sight = mock.method(YardPlanner.prototype, "sightSteps");
  try {
    Math.random = () => assert.fail("a plan must not draw random numbers");
    listeners.message({ data: structuredClone({ pack }) });
    assert.equal(sight.mock.callCount(), 1, "the map alone is enough to trace sight lines");
    assert.equal(posted.length, 0, "the parking lots still need the buildings");
    listeners.message({ data: structuredClone({ inputs }) });
    assert.equal(sight.mock.callCount(), 1, "the worker uses the sight lines it already traced");
  } finally {
    sight.mock.restore();
    Math.random = random;
  }
  assert.equal(posted.map(({ part, error }) => part ?? error).join(), "entrances,front,back", how);
  assert.ok(front.entrances.size > 5 && hashOf(posted[0].plan) === hashOf(front.entrances), `${how}: the entrances`);
  assert.ok(front.pieces.count > 1000 && back.pieces.count > 1000, `${how}: pieces of both`);
  assert.equal(hashOf(posted[1].plan), hashOf(front), `${how}: the front yards are the page's`);
  assert.equal(hashOf(posted[2].plan), hashOf(back), `${how}: and the back yards`);
  assert.ok(posted[1].plan.cars.length > 20);
  checkLotCars(how, posted[1].plan);
  return posted.map(({ plan }) => plan);
}
{
  // The same street can load again without its optional survey. Keep the cached
  // buildings and street furniture so only the parcel layer changes.
  const kits = fixture("kitsilano");
  assert.ok(kits.pack.parcels, "the first load has a survey");
  const [cuts, mapped] = checkWorker(kits, true);
  delete kits.pack.parcels;
  delete kits.map.pack.parcels;
  const [again, estimated] = checkWorker(kits, true);
  assert.equal(hashOf(again), hashOf(cuts), "the same parking entrances without the survey");
  assert.notEqual(hashOf(estimated.pieces), hashOf(mapped.pieces), "no cached fences from the last survey");
}
const plain = fixture("saskatoon");
const { id, map, buildings, furniture } = plain;
const plans = new Map([true, false].map((multiDraw) => [multiDraw, checkWorker(plain, multiDraw)]));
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
  // A failed street build is cleared even if the worker was still answering.
  const old = standIn();
  const cancelled = new YardsAhead({ start: () => old });
  old.onmessage({ data: { part: "entrances", plan: "old cuts" } });
  const pending = Promise.all([cancelled.part("front"), cancelled.part("back")]);
  cancelled.clear();
  assert.deepEqual(await pending, [null, null], "both waiters are released");
  assert.equal(cancelled.now("entrances"), null, "the cancelled street drops its earlier reply");

  const worker = standIn();
  const ahead = new YardsAhead({ start: () => worker });
  ahead.send({ pack: 1 });
  ahead.send({ inputs: 2 });
  assert.equal(JSON.stringify(worker.sent), '[{"pack":1},{"inputs":2}]');
  assert.equal(ahead.now("entrances"), undefined, "nothing yet");
  const waiting = ahead.part("entrances");
  worker.onmessage({ data: { part: "entrances", plan: "cuts" } });
  assert.equal(await waiting, "cuts");
  old.onmessage({ data: { part: "front", plan: "late" } });
  old.onmessageerror();
  assert.equal(old.ended, 1, "a queued event cannot terminate the worker twice");
  assert.equal(cancelled.now("front"), null, "a late plan stays discarded");
  assert.equal(ahead.now("front"), undefined, "the new street is still waiting");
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

// Variants are local to a kind, with one entry per look across all squares.
const sample = { ...tints[0], kind: "iron", v: 3, tint: null };
const packed = atOnce(
  packPieces([sample, { ...sample, x: 30 }, { ...sample, kind: "slat", tint: [0.5, 1, 0.25] }, { ...sample, v: 0 }]),
);
assert.deepEqual([...packed.look], [0, 1, 2, 0]);
assert.deepEqual([...packed.starts], [0, 3, 4]);
assert.deepEqual([...packed.tint.slice(0, 6)], [1, 1, 1, 0.5, 1, 0.25]);
process.exit(0);
