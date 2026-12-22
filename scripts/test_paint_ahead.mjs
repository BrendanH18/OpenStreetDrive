// Pictures painted ahead (render/paint-ahead.js, render/paint-worker.js, paint/): the worker paints every picture
// in order as soon as it loads, without a word from the page, draws no random numbers and hands its buffers over;
// every picture it paints is one the page uses, and the textures ask for no other; a texture takes the worker's pixels once they have come and paints its own while they have not, the
// lawn's blades fill in when they come or by paintsDone at the latest, the yards take the atlas's mip chain, and a
// worker that fails, never answers or never starts leaves every texture as the page paints it itself, to the
// byte. Asserts compare numbers and booleans only (AGENTS.md).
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
const named = (text) =>
  [...text.matchAll(/painted(?:Later|Soon)?\(\s*[`"]([^`"]+)[`"]/g)]
    .map((m) => m[1])
    .flatMap((name) =>
      /\$\{kind\}/.test(name) ? ["house", "block"].map((k) => name.replace(/\$\{kind\}/, k)) : [name],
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
await import("../static/js/render/paint-worker.js");
globalThis.postMessage = kept;
assert.equal(sent.map(({ data }) => data.name).join(), names.join(), "every picture, in order, on loading");
const fromWorker = {};
for (const { data, transfer } of sent) {
  const buffers = views(data.pixels).map((v) => v.buffer);
  assert.ok(!data.error, `${data.name} painted`);
  assert.equal(transfer.length, new Set(buffers).size, `${data.name}: every buffer handed over once`);
  assert.ok(
    buffers.every((b) => transfer.includes(b)),
    `${data.name}: its buffers are the ones handed over`,
  );
  // (as it crosses to the page)
  fromWorker[data.name] = structuredClone(data.pixels, { transfer });
  assert.ok(same(fromWorker[data.name], P.PAINTERS[data.name]()), `${data.name} is the same on every run`);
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
    reply(name, pixels) {
      this.onmessage({ data: { name, pixels } });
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
assert.ok(A.paintAhead({ start: () => worker }));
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
assert.ok(A.painted("hedge", own) === pa, "a second answer changes nothing");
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

console.log(`paint ahead: ${names.length} pictures, painted the same in the worker and on the page`);
