// Photo mode's pictures, encoded in a worker (static/js/ui/photo-encoder.js, photo-worker.js):
// - the worker tries itself on a dot and says whether it can encode, then answers each picture with its blob, or
//   none when that fails;
// - the canvas encodes until the worker has said so, where a worker cannot start or cannot encode, and again
//   after one has failed; every picture is answered once, whatever happens to the worker;
// - leaving photo mode finishes the pictures in hand before the worker is stopped.
//   node --experimental-default-type=module scripts/test_photo_encoder.mjs
import assert from "./safe_assert.mjs";

const { PhotoEncoder } = await import("../static/js/ui/photo-encoder.js");
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// --- the encoder, against a worker that is stood in for ---
const workers = [];
const start = () => {
  const worker = {
    asked: [],
    stopped: 0,
    postMessage(data, transfer) {
      assert.equal(transfer.length === 1 && transfer[0] === data.picture, true, "the picture is handed over");
      this.asked.push(data);
    },
    terminate() {
      this.stopped++;
    },
    say(data) {
      this.onmessage({ data });
    },
  };
  workers.push(worker);
  return worker;
};
globalThis.createImageBitmap = async (canvas) => {
  if (canvas.lost) throw new Error("no picture");
  return { of: canvas.name };
};
const canvas = (name, lost = false) => ({
  name,
  lost,
  toBlob(done, type, quality) {
    done(`${name} by the canvas as ${type} ${quality}`);
  },
});
const answers = [];
const save = (encoder, picture, quality) =>
  encoder.toBlob(picture, (blob) => answers.push(blob), "image/jpeg", quality);

const encoder = new PhotoEncoder({ start });
save(encoder, canvas("closed"), 0.5);
encoder.open();
encoder.open();
assert.equal(workers.length, 1, "one worker while photo mode is open");
save(encoder, canvas("early"), 0.5);
assert.deepEqual(answers.splice(0), [
  "closed by the canvas as image/jpeg 0.5",
  "early by the canvas as image/jpeg 0.5",
]);

const [first] = workers;
first.say({ ready: true });
save(encoder, canvas("one"), 0.9);
save(encoder, canvas("two"), 0.8);
await settled();
assert.deepEqual(answers, []);
assert.deepEqual(
  first.asked.map(({ id, picture, type, quality }) => [id, picture.of, type, quality]),
  [
    [0, "one", "image/jpeg", 0.9],
    [1, "two", "image/jpeg", 0.8],
  ],
);
first.say({ id: 1, blob: "two by the worker" });
assert.deepEqual(answers.splice(0), ["two by the worker"]);

// Photo mode is left with a picture in hand: it is finished, and then the worker stops.
encoder.close();
assert.equal(first.stopped, 0, "a picture in hand keeps the worker");
first.say({ id: 0, blob: "one by the worker" });
assert.deepEqual(answers.splice(0), ["one by the worker"]);
assert.equal(first.stopped, 1);
assert.equal(encoder.ready, false);

// Opened again it starts a new one, and a worker that fails leaves the pictures to the canvas.
encoder.open();
const second = workers[1];
second.say({ ready: true });
save(encoder, canvas("three"), 0.7);
save(encoder, canvas("four"), 0.7);
await settled();
second.say({ id: second.asked[0].id, blob: null });
assert.deepEqual(answers.splice(0).length, 2, "every picture in hand is answered");
assert.equal(second.stopped, 1);
save(encoder, canvas("five"), 0.7);
assert.deepEqual(answers.splice(0), ["five by the canvas as image/jpeg 0.7"]);

for (const fail of [
  (worker) => worker.onerror({ preventDefault() {} }),
  (_worker, encoder) => save(encoder, canvas("lost", true), 0.6),
]) {
  const failing = new PhotoEncoder({ start });
  failing.open();
  const worker = workers.at(-1);
  worker.say({ ready: true });
  save(failing, canvas("six"), 0.6);
  fail(worker, failing);
  await settled();
  assert.equal(
    answers.splice(0).every((blob) => blob === null),
    true,
    "a failed picture is reported as one",
  );
  assert.equal(worker.stopped, 1);
  save(failing, canvas("seven"), 0.6);
  assert.deepEqual(answers.splice(0), ["seven by the canvas as image/jpeg 0.6"]);
}

const cannot = new PhotoEncoder({ start });
cannot.open();
workers.at(-1).say({ ready: false });
assert.equal(workers.at(-1).stopped, 1, "a worker that cannot encode is not kept");
save(cannot, canvas("eight"), 0.6);
assert.deepEqual(answers.splice(0), ["eight by the canvas as image/jpeg 0.6"]);
const never = new PhotoEncoder({
  start() {
    throw new Error("no workers");
  },
});
never.open();
save(never, canvas("nine"), 0.6);
never.close();
assert.deepEqual(answers.splice(0), ["nine by the canvas as image/jpeg 0.6"]);

// --- the worker itself ---
const posted = [];
let listener,
  broken = false;
globalThis.addEventListener = (type, listen) => {
  if (type === "message") listener = listen;
};
globalThis.postMessage = (data) => posted.push(data);
globalThis.ImageData = class {
  constructor(width, height) {
    Object.assign(this, { name: "dot", width, height });
  }
};
globalThis.createImageBitmap = async ({ name, width, height }) => ({ of: name, width, height });
globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.size = `${width}x${height}`;
  }
  getContext(kind) {
    if (broken) return null;
    return {
      transferFromImageBitmap: (picture) => {
        this.shown = `${picture.of} through ${kind}`;
      },
    };
  }
  async convertToBlob({ type, quality }) {
    if (this.size === "0x0") throw new Error("no size");
    return { size: 9, of: `${this.shown} ${this.size} as ${type} ${quality}` };
  }
};
await import("../static/js/ui/photo-worker.js");
await settled();
assert.deepEqual(posted.splice(0), [{ ready: true }]);
const picture = { of: "ten", width: 4, height: 3 };
await listener({ data: { id: 7, picture, type: "image/webp", quality: 0.9 } });
await listener({ data: { id: 8, picture: { width: 0, height: 0 }, type: "image/png" } });
assert.deepEqual(posted.splice(0), [
  { id: 7, blob: { size: 9, of: "ten through bitmaprenderer 4x3 as image/webp 0.9" } },
  { id: 8, blob: null },
]);
// (OffscreenCanvas may be there without what a picture needs of it)
broken = true;
await import("../static/js/ui/photo-worker.js?broken");
await settled();
assert.deepEqual(posted, [{ ready: false }]);

console.log("Photo encoder: the worker's pictures, the canvas's when it cannot, and leaving with one in hand passed.");
