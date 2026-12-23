// Pictures painted ahead (render/paint-ahead.js, render/paint-worker.js, paint/): the worker paints every picture
// in order as soon as it loads, without a word from the page, draws no random numbers and hands its buffers over;
// every picture it paints is one the page uses, and the textures ask for no other; a texture takes the worker's
// pixels once they have come and paints its own while they have not, the lawn's blades fill in when they come or by
// paintsDone at the latest, the yards take the atlas's mip chain, and a worker that fails, never answers or never
// starts leaves every texture as the page paints it itself, to the byte. Then the shapes it makes when the page asks
// (render/shape-makers.js: cars, wheels, trees, people), under the same rules: the page draws the worker's arrays,
// or makes the same ones. Asserts compare numbers and booleans only (AGENTS.md).
import { readFileSync } from "node:fs";
import assert from "./safe_assert.mjs";
import "./k2_render_world_env.mjs";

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
assert.ok(/paintAhead\(\s*\)/.test(main), "main.js asks for the default pictures");
// (without these the street is the same, only later; who orders the people: test_5k_render-actors_adapter.mjs)
assert.ok(
  /\bpaintAhead\(\s*\)[\s\S]*\btreesAhead\([\s\S]*\bcarsAhead\(/.test(main),
  "and then for the trees and the cars",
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
assert.ok(wanted.length >= names.length, "the textures and the page take pictures by name");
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

// Nothing asked ahead (Node, or a page without workers): every texture paints its own at once.
assert.equal(A.painted("grass", own)[0], 1);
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
assert.equal(A.painted("grass", own)[0], 1);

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
const soon = A.paintedSoon("water", 5000);
const [pa, pb, pc] = [7, 8, 9].map((v) => new Uint8Array([v]));
worker.reply("hedge", pa);
assert.ok(A.painted("hedge", own) === pa && here === 1, "after it answers, a texture takes the worker's pixels");
worker.reply("bark", pb);
assert.ok(used === pb && here === 1, "the waiting texture takes them as they come");
worker.reply("water", pc);
assert.ok((await soon) === pc, "a page waiting for a picture has it as it comes");
for (const name of names.slice(0, -1)) worker.reply(name, new Uint8Array([5]));
assert.ok(!worker.terminated, "the worker stays while a picture is still to come");
worker.reply(names.at(-1), new Uint8Array([5]));
assert.ok(worker.terminated, "the worker is let go once every picture has come");
assert.equal(another, 0, "and none takes its place on a page that asks for no shapes");
assert.ok(A.painted("hedge", own) === pa, "a second answer changes nothing");
here = 0;
assert.ok(A.paintedOnce("hedge", own) === pa && here === 0, "taken to copy from");
assert.ok(A.painted("hedge", own)[0] === 1 && here === 1, "it is not kept for anyone else");
await A.paintsDone(10);
here = 0;
A.painted("hedge", own);
assert.equal(here, 1, "after paintsDone every texture paints its own");

// A picture the worker could not paint is painted here, for whatever waits for it.
worker = standIn();
A.paintAhead({ start: () => worker });
used = null;
here = 0;
A.paintedLater("hedge", own, (pixels) => {
  used = pixels;
});
worker.refuse("hedge");
assert.ok(used?.[0] === 1 && here === 1, "a refused picture is painted here");
assert.equal(await A.paintedSoon("hedge", 5000), null, "and the page paints its own");
await A.paintsDone(10);
assert.ok(worker.terminated);

// A worker that fails: everything waiting paints its own, and nothing waits out the delay.
worker = standIn();
A.paintAhead({ start: () => worker });
used = null;
here = 0;
A.paintedLater("hedge", own, (pixels) => {
  used = pixels;
});
const failing = A.paintedSoon("bark", 60_000);
worker.fail();
assert.ok(used?.[0] === 1 && here === 1, "a failed worker's pictures are painted here");
assert.equal(await failing, null, "a page waiting for one stops waiting");
assert.ok(worker.terminated);
await A.paintsDone(10);

// A worker that never answers: the page waits so long, then paints its own; paintsDone fills what waits.
worker = standIn();
A.paintAhead({ start: () => worker });
used = null;
here = 0;
A.paintedLater("hedge", own, (pixels) => {
  used = pixels;
});
let started = performance.now();
assert.equal(await A.paintedSoon("bark", 40), null, "the page stops waiting");
assert.ok(performance.now() - started >= 35, "after the wait");
started = performance.now();
await A.paintsDone(40);
assert.ok(used?.[0] === 1 && here === 1, "paintsDone paints what still waits");
assert.ok(performance.now() - started < 1000 && worker.terminated, "and lets the worker go");

// A texture made while paintsDone waits, for a picture it was not waiting for, is filled too.
worker = standIn();
A.paintAhead({ start: () => worker });
used = null;
let later = null;
here = 0;
A.paintedLater("hedge", own, (pixels) => {
  used = pixels;
});
const waited = A.paintsDone(40);
A.paintedLater("bark", own, (pixels) => {
  later = pixels;
});
await waited;
assert.ok(used?.[0] === 1 && later?.[0] === 1 && here === 2, "paintsDone fills what came to wait during it");

// The textures: the lawn's blades come after the scene has made their texture; the house walls' finish has come
// before the buildings make theirs; the blocks' has not, so they paint their own; the grass, the trees' mip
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
const grass = new Uint8ClampedArray(512 * 512 * 4).fill(3);
worker.reply("grass", grass);
assert.ok(same(T.grassTexture().image.pixels, grass), "the grass takes the worker's pixels");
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
assert.ok(same(H.grassTexture().image.pixels, fromWorker.grass), "grass");
assert.ok(same(H.treeTexture().mipmaps, fromWorker.treeAtlas), "the trees' atlas");
assert.ok(same(H.asphaltSurface().normalMap.image.data, fromWorker.asphaltSurface.normal), "asphalt");
assert.ok(same(atOnce(yardMaterialSteps()).material.map.mipmaps, fromWorker.yardAtlas), "the yards' atlas");
assert.ok(same(H.macroTexture().image.pixels, fromWorker.macro), "the broad drift of grass and asphalt");

// --- shapes made ahead ---
const { makeShape, order } = await import("../static/js/render/shape-makers.js");
const { carsAhead, carShapes, parkedShapes, wheelShape } = await import("../static/js/render/car-geometry.js");
const { treeLevels, treesAhead } = await import("../static/js/render/tree-geometry.js");
const { createPersonMesh, peopleAhead } = await import("../static/js/render/people.js");
const { createBikeMesh, ridersAhead } = await import("../static/js/render/cars.js");
const { STREET_CARS } = await import("../static/js/render/car-body.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");

// Without a worker nothing is asked, and nothing kept.
A.makeAhead([order("wheel", 0, 0.3, "near")]);
assert.equal(A.painted('wheel [0,0.3,"near"]', own)[0], 1, "no worker, no shapes ahead");

// The street's shapes, ordered as a page orders them and made by the worker as it is told.
worker = standIn();
A.paintAhead({ start: () => worker });
treesAhead(false);
carsAhead(VEHICLE_MODELS[0].id);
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
globalThis.postMessage = (data, transfer = []) => sent.push({ data, transfer });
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
const theirs = new Set(Object.values(shapes).flatMap((made) => views(made).map((view) => view.buffer)));
const taken = (geometry) =>
  Object.values(geometry.attributes).every(({ array }) => theirs.has(array.buffer)) &&
  theirs.has(geometry.index.array.buffer);
for (const { style, rims, racks } of STREET_CARS)
  for (const rack of racks) {
    const { paint, glass, trim } = carShapes(style, undefined, { rack });
    for (const shape of [paint, glass, trim]) assert.ok(taken(shape), `${style} ${rack}: the worker's body`);
    for (const level of ["near", "shell", "distant"])
      for (const shape of Object.values(parkedShapes({ style, rack }, level)))
        assert.ok(taken(shape), `${style} ${rack} parked, ${level}: the worker's`);
    for (const rim of rims.keys()) assert.ok(taken(wheelShape(style, rim)), `${style}: the worker's wheels`);
  }
for (const part of ["trunk", "limbs", "crown"]) {
  const levels = treeLevels(part, "maple", part === "trunk" ? 0 : 1);
  assert.ok([...levels, levels.low].filter(Boolean).every(taken), `maple ${part}: the worker's`);
}
for (const { look, child, worker } of crowd)
  assert.ok(taken(createPersonMesh(look, { child, worker, weather: "rain" }).geometry), `person ${look}: the worker's`);
const riders = [];
createBikeMesh(0, "bike_1").traverse((o) => {
  if (o.isSkinnedMesh) riders.push(o.geometry);
});
assert.ok(riders.length === 1 && taken(riders[0]), "a rider: the worker's");

// Shapes still to come when the street has all it needs are let go, and the worker with them; whoever comes later is
// shaped here, and the same.
peopleAhead([{ look: 77 }], "dry");
A.shapesDone();
assert.ok(worker.terminated, "the worker goes with the last of the shapes");
const [late, lateToo] = [77, 77].map((look) => createPersonMesh(look, { weather: "dry" }).geometry);
assert.ok(!taken(late), "shaped here");
assert.ok(same(late.attributes.position.array, lateToo.attributes.position.array), "the same each time");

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
assert.ok(createPersonMesh(79, { weather: "dry" }).geometry.index.array === person.index, "and its shape taken");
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
assert.ok(!taken(createPersonMesh(78, { weather: "dry" }).geometry));

console.log(
  `paint ahead: ${names.length} pictures and ${orders.length} shapes, made the same in the worker and on the page`,
);
process.exit(0);
