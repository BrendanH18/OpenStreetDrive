// A delayed worker and the synchronous path must produce identical textures.
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import assert from "./safe_assert.mjs";
import { THREE } from "./k2_render_world_env.mjs";

// (the canvas stand-in keeps the pixels a texture puts on its canvas, to read back)
const make = document.createElement;
document.createElement = (...args) => {
  const canvas = make(...args);
  const context = canvas.getContext();
  context.putImageData = (image) => {
    canvas.pixels = image.data.slice();
  };
  canvas.getContext = () => context;
  return canvas;
};

const P = await import("../static/js/paint/pictures.js");
const A = await import("../static/js/render/paint-ahead.js");
const T = await import("../static/js/render/textures.js");
const { yardMaterialSteps } = await import("../static/js/render/yard-kit.js");
const { atOnce } = await import("../static/js/slices.js");

// Every typed array in a picture: one, or in objects or arrays of them (a mip chain), in order.
const views = (pixels) =>
  ArrayBuffer.isView(pixels)
    ? [pixels]
    : pixels && typeof pixels === "object"
      ? Object.values(pixels).flatMap(views)
      : [];
const bytesOf = (view) => Buffer.from(view.buffer, view.byteOffset, view.byteLength);
const same = (a, b) => {
  const x = views(a),
    y = views(b);
  return x.length > 0 && x.length === y.length && x.every((v, i) => Buffer.compare(bytesOf(v), bytesOf(y[i])) === 0);
};
const names = Object.keys(P.PAINTERS);

// The page asks for every picture the worker paints (paintAhead's default), each is one the textures or the page
// take by name, and they take none it has no painter for.
const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const main = source("../static/js/main.js");
// (without these the street is the same, only later; who orders the people: test_5k_render-actors_adapter.mjs)
assert.ok(
  /\bpaintAhead\(\s*\)[\s\S]*\btreesAhead\([\s\S]*\bcarsAhead\(/.test(main),
  "main.js asks for the default pictures, then the trees and the cars",
);
const KIND = /\$\{kind\}/,
  STYLE = /\$\{style\}/;
// (one name for each kind of building, and each of its styles, where the text has them as `kind` and `style`)
const named = (text) =>
  [...text.matchAll(/painted(?:Later|Once|Soon)?\(\s*[`"]([^`"]+)[`"]/g)].flatMap(([, name]) =>
    KIND.test(name)
      ? Object.entries(T.FACADE_STYLES).flatMap(([kind, styles]) =>
          (STYLE.test(name) ? styles : [""]).map((style) => name.replace(KIND, kind).replace(STYLE, style)),
        )
      : [name],
  );
const wanted = [...named(source("../static/js/render/textures.js")), ...named(main)];
for (const name of wanted) assert.ok(names.includes(name), `${name} is taken by name and has a painter`);
for (const name of names) assert.ok(wanted.includes(name), `${name} is painted and taken by name`);

// The worker, as a page starts it: every picture as soon as it loads, in order, with its buffers handed over, the
// same on every run and without a random number.
const random = Math.random;
Math.random = () => {
  throw new Error("a picture drew a random number");
};
const kept = globalThis.postMessage;
const sent = [];
globalThis.postMessage = (data, transfer = []) => sent.push({ data, transfer });
let hear = null; // what the worker does with a message
globalThis.addEventListener = (type, use) => {
  if (type === "message") hear = use;
};
await import("../static/js/render/paint-worker.js");
delete globalThis.addEventListener;
assert.equal(sent.map(({ data }) => data.name).join(), names.join(), "every picture, in order, on loading");
const fromWorker = {};
// What the worker sent last, as it crosses to the page.
function crossed({ data, transfer }) {
  const buffers = views(data.made).map((v) => v.buffer);
  assert.ok(!data.error, `${data.name} made`);
  assert.equal(transfer.length, new Set(buffers).size, `${data.name}: every buffer handed over once`);
  assert.ok(
    buffers.every((b) => transfer.includes(b)),
    `${data.name}: its buffers are the ones handed over`,
  );
  return structuredClone(data.made, { transfer });
}
for (const message of sent.splice(0)) {
  const { name } = message.data;
  fromWorker[name] = crossed(message);
  assert.ok(same(fromWorker[name], P.PAINTERS[name]()), `${name} is the same on every run`);
}
Math.random = random;

// A stand-in for the worker that answers when the check says.
function standIn() {
  return {
    posted: [],
    terminated: false,
    postMessage(message) {
      this.posted.push(message);
    },
    terminate() {
      this.terminated = true;
    },
    reply(name, made) {
      this.onmessage({ data: { name, made } });
    },
    refuse(name) {
      this.onmessage({ data: { name, error: "could not" } });
    },
    fail() {
      this.onerror({ preventDefault() {} });
    },
  };
}
let here = 0;
const own = () => {
  here++;
  return new Uint8Array([1]);
};

// A reply must wake the caller and cancel the deadline before the next turn of the event loop.
async function checkReply(name, waitMs, respond, expected) {
  const timers = () => process.getActiveResourcesInfo().filter((type) => type === "Timeout").length;
  const before = timers();
  const waiting = A.paintedSoon(name, waitMs);
  assert.equal(timers(), before + 1, `${name}: waiting with a deadline`);
  respond();
  assert.ok((await Promise.race([waiting, nextTurn()])) === expected, `${name}: settled on reply`);
  assert.equal(timers(), before, `${name}: deadline cancelled`);
}

// Nothing asked ahead (Node, or a page without workers): every texture paints its own at once.
assert.equal(A.painted("asphalt", own)[0], 1);
let used = null;
A.paintedLater("lawnBlades", own, (pixels) => {
  used = pixels;
});
assert.ok(used?.[0] === 1 && here === 2, "a texture that could wait paints its own at once");
assert.equal(await A.paintedSoon("yardAtlas", 10), null, "nothing to wait for");
assert.ok(
  !A.paintAhead({
    start: () => {
      throw new Error("no workers here");
    },
  }),
  "no worker, no ask",
);
assert.equal(A.painted("asphalt", own)[0], 1);

// A worker that answers.
let worker = standIn();
let another = 0;
const startNext = () => {
  another++;
  return standIn();
};
assert.ok(A.paintAhead({ start: () => worker, startNext }));
assert.equal(worker.posted.length, 0, "the page sends the worker nothing");
assert.ok(!A.paintAhead({ start: standIn }), "one worker at a time");
here = 0;
assert.equal(A.painted("hedge", own)[0], 1, "before it answers, a texture paints its own");
used = null;
A.paintedLater("bark", own, (pixels) => {
  used = pixels;
});
assert.ok(used === null && here === 1, "a texture that can wait waits");
const [pa, pb, pc] = [7, 8, 9].map((v) => new Uint8Array([v]));
worker.reply("hedge", pa);
assert.ok(A.painted("hedge", own) === pa && here === 1, "after it answers, a texture takes the worker's pixels");
worker.reply("bark", pb);
assert.ok(used === pb && here === 1, "the waiting texture takes them as they come");
await checkReply("water", 5000, () => worker.reply("water", pc), pc);
for (const name of names.slice(0, -1)) worker.reply(name, new Uint8Array([5]));
assert.ok(!worker.terminated, "the worker stays while a picture is still to come");
worker.reply(names.at(-1), new Uint8Array([5]));
assert.ok(worker.terminated, "the worker is let go once every picture has come");
assert.equal(another, 0, "and none takes its place on a page that asks for no shapes");
assert.ok(A.painted("hedge", own) === pa, "a second answer changes nothing");
here = 0;
assert.ok(A.paintedOnce("hedge", own) === pa && here === 0, "taken to copy from");
assert.ok(A.painted("hedge", own)[0] === 1 && here === 1, "it is not kept for anyone else");
assert.ok(A.painted("bark", own) === pb, "other pictures survive the worker");
await A.paintsDone(10);
assert.equal(A.painted("bark", own)[0], 1, "paintsDone releases completed pictures");

function waitForHedge() {
  const worker = standIn();
  assert.ok(A.paintAhead({ start: () => worker }));
  used = null;
  here = 0;
  A.paintedLater("hedge", own, (pixels) => {
    used = pixels;
  });
  return worker;
}

// A picture the worker could not paint is painted here, for whatever waits for it.
worker = waitForHedge();
worker.refuse("hedge");
assert.ok(used?.[0] === 1 && here === 1, "a refused picture is painted here");
assert.equal(await A.paintedSoon("hedge", 5000), null, "and the page paints its own");
await A.paintsDone(10);
assert.ok(worker.terminated);

// A worker that fails: everything waiting paints its own, and nothing waits out the delay.
worker = waitForHedge();
const failing = checkReply("bark", 60_000, () => worker.fail(), null);
assert.ok(used?.[0] === 1 && here === 1, "a failed worker's pictures are painted here");
await failing;
assert.ok(worker.terminated);
await A.paintsDone(10);

// A worker that never answers: the page waits so long, then paints its own; paintsDone fills what waits.
worker = waitForHedge();
let started = performance.now();
assert.equal(await A.paintedSoon("bark", 40), null, "the page stops waiting");
assert.ok(performance.now() - started >= 35, "after the wait");
started = performance.now();
await A.paintsDone(40);
assert.ok(used?.[0] === 1 && here === 1, "paintsDone paints what still waits");
assert.ok(performance.now() - started < 1000 && worker.terminated, "and lets the worker go");

// A texture made while paintsDone waits, for a picture it was not waiting for, is filled too.
worker = waitForHedge();
let later = null;
const waited = A.paintsDone(40);
A.paintedLater("bark", own, (pixels) => {
  later = pixels;
});
await waited;
assert.ok(used?.[0] === 1 && later?.[0] === 1 && here === 2, "paintsDone fills what came to wait during it");

// The textures: the lawn's blades come after the scene has made their texture; the house walls' finish has come
// before the buildings make theirs; the blocks' has not, so they paint their own; the asphalt, the trees' mip
// chain, the asphalt's surface maps and the yards' atlas take the worker's.
worker = standIn();
assert.ok(A.paintAhead({ start: () => worker }));
const blades = T.lawnBladeTexture();
assert.ok(blades.image.data === null, "the blades wait for the worker");
const version = blades.version;
worker.reply("lawnBlades", fromWorker.lawnBlades);
assert.ok(blades.image.data === fromWorker.lawnBlades, "and take its pixels");
assert.ok(blades.version > version, "to be uploaded again");
worker.reply("facadeDetail:house", fromWorker["facadeDetail:house"]);
assert.ok(T.facadeTextures("house").detailMap.image.data === fromWorker["facadeDetail:house"], "houses take them");
const block = T.facadeTextures("block").detailMap.image.data;
assert.ok(block !== fromWorker["facadeDetail:block"], "blocks paint their own");
assert.ok(same(block, fromWorker["facadeDetail:block"]), "the same to the byte");
const paving = new Uint8ClampedArray(512 * 512 * 4).fill(3);
worker.reply("asphalt", paving);
assert.ok(same(T.asphaltTexture().image.pixels, paving), "the asphalt takes the worker's pixels");
worker.reply("treeAtlas", fromWorker.treeAtlas);
assert.ok(T.treeTexture().mipmaps === fromWorker.treeAtlas, "the trees take the worker's mip chain");
worker.reply("asphaltSurface", fromWorker.asphaltSurface);
const asphalt = T.asphaltSurface();
assert.ok(asphalt.normalMap.image.data === fromWorker.asphaltSurface.normal, "the asphalt takes its normals");
assert.ok(asphalt.roughnessMap.image.data === fromWorker.asphaltSurface.packed, "and its roughness");
worker.reply("yardAtlas", fromWorker.yardAtlas);
const yards = atOnce(yardMaterialSteps(await A.paintedSoon("yardAtlas", 10))).material.map;
assert.ok(yards.mipmaps === fromWorker.yardAtlas, "the yards take the atlas's mip chain");
await A.paintsDone(10);
assert.ok(worker.terminated, "the rest are let go");

// Without a worker the page paints the same pictures itself (a second copy of the module, with its own cache).
const H = await import("../static/js/render/textures.js?without-worker");
assert.ok(same(H.lawnBladeTexture().image.data, fromWorker.lawnBlades), "blades");
assert.ok(same(H.facadeTextures("house").detailMap.image.data, fromWorker["facadeDetail:house"]), "house finish");
assert.ok(same(H.asphaltTexture().image.pixels, fromWorker.asphalt), "asphalt's colour");
assert.ok(same(H.treeTexture().mipmaps, fromWorker.treeAtlas), "the trees' atlas");
assert.ok(same(H.asphaltSurface().normalMap.image.data, fromWorker.asphaltSurface.normal), "asphalt");
assert.ok(same(atOnce(yardMaterialSteps()).material.map.mipmaps, fromWorker.yardAtlas), "the yards' atlas");
assert.ok(same(H.macroTexture().image.pixels, fromWorker.macro), "the broad drift of grass and asphalt");

// --- shapes made ahead ---
const { makeShape, order } = await import("../static/js/render/shape-makers.js");
const { carsAhead, carShapes, parkedShapes, wheelShape } = await import("../static/js/render/car-geometry.js");
const { treeLevels, treesAhead } = await import("../static/js/render/tree-geometry.js");
const { createPersonMesh, peopleAhead } = await import("../static/js/render/people.js");
const { addHeadlights, createBikeMesh, createCarMesh, ridersAhead } = await import("../static/js/render/cars.js");
const { STREET_CARS, wheelRadius } = await import("../static/js/render/car-body.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");
const [model] = VEHICLE_MODELS;

// Without a worker nothing is asked, and nothing kept.
A.makeAhead([order("wheel", 0, 0.3, "near")]);
assert.equal(A.painted('wheel [0,0.3,"near"]', own)[0], 1, "no worker, no shapes ahead");

// The street's shapes, ordered as a page orders them and made by the worker as it is told.
worker = standIn();
A.paintAhead({ start: () => worker });
treesAhead(false);
carsAhead(model.id);
const occupants = worker.posted.at(-1).filter(({ maker }) => maker === "person");
assert.equal(occupants.length, 1, "the driver is ordered with the car, before the crowd is known");
const [driverLook, , season, wear] = occupants[0].args;
assert.ok(wear.seated && season === "dry", "only the seated driver, dry inside the cabin");
const crowd = [
  { look: 3 },
  { look: 11, child: true },
  { look: "zone-1:2", worker: true },
  { look: 3 }, // (the same person twice: one order)
];
peopleAhead(crowd, "rain");
ridersAhead(["bike_1"]);
const orders = worker.posted.splice(0).flat();
assert.equal(new Set(orders.map(({ name }) => name)).size, orders.length, "each shape is asked for once");
for (const o of orders) assert.equal(o.name, order(o.maker, ...o.args).name, "each shape has its maker's name");
const shapes = {};
for (const asked of structuredClone(orders)) {
  hear({ data: [asked] });
  const [message] = sent.splice(0);
  assert.equal(message.data.name, asked.name, "it answers to the name it was asked by");
  shapes[asked.name] = crossed(message);
}
for (const unknown of ["nothing", "constructor", "toString"]) {
  const invalid = [
    order(unknown),
    order("tree", unknown, "maple", 0, false),
    order("tree", "trunk", unknown, 0, false),
  ];
  hear({ data: [...invalid, orders[0]] });
  for (const { name } of invalid) {
    const { data } = sent.shift();
    assert.ok(data.name === name && data.error, `the worker refuses ${name}`);
  }
  assert.ok(sent.shift().data.made, "the worker makes the next shape");
}
globalThis.postMessage = kept;

// The page's own are the same, and the page takes the worker's: the very arrays, once each kind of shape.
for (const { name, maker, args } of orders)
  if (views(shapes[name]).length) assert.ok(same(shapes[name], makeShape(maker, args)), `${name}: the same here`);
for (const name of names) worker.reply(name, fromWorker[name]);
assert.ok(!worker.terminated, "with its pictures painted, the worker stays for the shapes");
await A.paintsDone(10);
for (const [name, made] of Object.entries(shapes)) worker.reply(name, made);
assert.ok(!worker.terminated, "and for more that may be asked");
const madeFor = (...args) => shapes[order(...args).name];
function checkGeometry(geometry, solid, label) {
  if (solid === null) return assert.ok(geometry === null, label);
  assert.ok(geometry.index.array === solid.index, `${label}: index`);
  assert.equal(Object.keys(geometry.attributes).length, Object.keys(solid.attributes).length, label);
  for (const [key, array] of Object.entries(solid.attributes))
    assert.ok(geometry.attributes[key]?.array === array, `${label}: ${key}`);
}
function checkParts(body, solids, label) {
  for (const [part, solid] of Object.entries(solids)) checkGeometry(body[part], solid, `${label} ${part}`);
}
const driver = { driver: true, cabin: true, rack: "" };
const driven = madeFor("car", model.style, model.spec, driver);
checkParts(carShapes(model.style, model.spec, driver), driven, "driver");
for (const { style, rims, racks } of STREET_CARS) {
  for (const rack of racks) {
    const street = madeFor("street", style, rack);
    checkParts(carShapes(style, undefined, { rack }), street, `${style} ${rack}`);
    const near = { paint: street.paint, glass: street.glass, trim: street.parkedTrim };
    for (const level of ["near", "shell", "distant"]) {
      const parked = parkedShapes({ style, rack }, level);
      const expected = level === "near" ? near : madeFor("parked", style, rack, level);
      checkParts(parked, expected, `${style} ${rack} ${level}`);
    }
  }
  for (const [choice, rim] of rims.entries())
    for (const level of ["near", "plain", "distant"]) {
      const { wheel } = madeFor("wheel", rim, wheelRadius(style), level);
      const geometry = level === "near" ? wheelShape(style, choice) : wheelShape(style, choice, level);
      checkGeometry(geometry, wheel, `${style} wheel ${choice} ${level}`);
    }
}
for (const part of ["trunk", "limbs", "crown"]) {
  const variant = part === "trunk" ? 0 : 1;
  const levels = treeLevels(part, "maple", variant);
  const expected = madeFor("tree", part, "maple", variant, false);
  for (const [i, geometry] of [...levels, levels.low].entries())
    checkGeometry(geometry, expected[i], `maple ${part} ${i}`);
}
const people = new Map();
for (const { maker, args, name } of orders) if (maker === "person") people.set(args[0], shapes[name]);
function checkPerson(geometry, look, { index, position, normal, color, bones, weights } = people.get(look)) {
  const attributes = { position, normal, color, skinIndex: bones, skinWeight: weights };
  checkGeometry(geometry, { index, attributes }, `person ${look}`);
}
for (const { look, child, worker } of crowd)
  checkPerson(createPersonMesh(look, { child, worker, weather: "rain" }).geometry, look);
const riders = [];
createBikeMesh(0, "bike_1").traverse((o) => {
  if (o.isSkinnedMesh) riders.push(o.geometry);
});
assert.equal(riders.length, 1);
checkPerson(riders[0], "bike_1");

// Even if the worker can't help, the car must never build and discard a standing figure.
function driverGeometry() {
  const car = createCarMesh(undefined, "ego", model.id);
  const attributes = mock.method(THREE.BufferGeometry.prototype, "setAttribute").mock;
  try {
    addHeadlights(car);
  } finally {
    attributes.restore();
  }
  const skins = attributes.calls.filter((call) => call.arguments[0] === "skinWeight");
  assert.equal(skins.length, 1, "one skinned geometry for the driver");
  return car.userData.egoEffects.driver.geometry;
}
const seated = driverGeometry();
checkPerson(seated, driverLook);

// Shapes still to come when the street has all it needs are let go, and the worker with them; whoever comes later is
// shaped here, and the same.
function localPerson(look) {
  const [[{ name, maker, args }]] = worker.posted;
  const made = makeShape(maker, args);
  worker.reply(name, made);
  const { geometry } = createPersonMesh(look, { weather: "dry" });
  assert.ok(geometry.index.array !== made.index, "ignores the late reply");
  assert.ok(same(geometry.attributes.position.array, made.position), "the same person shaped here");
}
peopleAhead([{ look: 77 }], "dry");
A.shapesDone();
assert.ok(worker.terminated, "the worker goes with the last of the shapes");
localPerson(77);
const fallback = driverGeometry();
assert.ok(fallback.index.array !== seated.index.array, "without a worker the page makes the driver");
const skin = (g) => [g.index, ...Object.values(g.attributes)].map((a) => a.array);
assert.ok(same(skin(seated), skin(fallback)), "the seated driver's index and attributes match byte for byte");

// A worker that has made all it was asked for before the world is known ends, and a fresh one waits for the people.
worker = standIn();
const fresh = standIn();
A.paintAhead({ start: () => worker, startNext: () => fresh });
treesAhead(true);
for (const name of names) worker.refuse(name);
assert.ok(!worker.terminated, "it stays while a shape is still to come");
for (const { name } of worker.posted.splice(0).flat()) worker.refuse(name);
assert.ok(worker.terminated && !fresh.terminated, "the first makes way");
await A.paintsDone(10);
peopleAhead([{ look: 79 }], "dry");
const [[{ name, maker, args }]] = fresh.posted;
assert.equal(worker.posted.length, 0, "the fresh one is asked");
const person = makeShape(maker, args);
fresh.reply(name, person);
checkPerson(createPersonMesh(79, { weather: "dry" }).geometry, 79, person);
assert.ok(!fresh.terminated, "it stays for more");
A.shapesDone();
assert.ok(fresh.terminated, "until the street has them all");

// A worker that fails while it makes them is let go too, no other is tried, and the page makes its own.
worker = standIn();
A.paintAhead({ start: () => worker, startNext });
peopleAhead([{ look: 78 }], "dry");
worker.fail();
assert.ok(worker.terminated && another === 0, "a failed worker is let go");
A.shapesDone();
localPerson(78);

console.log(
  `paint ahead: ${names.length} pictures and ${orders.length} shapes, made the same in the worker and on the page`,
);
process.exit(0);
