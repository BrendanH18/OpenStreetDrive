// A worker must finish pending photos even if the player has already left photo mode.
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
const canvas = (name, lost) => ({
  name,
  lost,
  toBlob(done, type, quality) {
    done(`${name} by the canvas as ${type} ${quality}`);
  },
});
const answers = [];
const save = (encoder, name, quality, lost = false) =>
  encoder.toBlob(canvas(name, lost), (blob) => answers.push([name, blob]), "image/jpeg", quality);
function checkReplies(expected) {
  assert.equal(answers.length, Object.keys(expected).length, "one callback per picture");
  assert.deepEqual(Object.fromEntries(answers.splice(0)), expected);
}
function checkCanvas(encoder, name, quality) {
  save(encoder, name, quality);
  checkReplies({ [name]: `${name} by the canvas as image/jpeg ${quality}` });
}

const encoder = new PhotoEncoder({ start });
checkCanvas(encoder, "closed", 0.5);
encoder.open();
encoder.open();
assert.equal(workers.length, 1, "one worker while photo mode is open");
checkCanvas(encoder, "early", 0.5);

const [first] = workers;
first.say({ ready: true });
save(encoder, "one", 0.9);
save(encoder, "two", 0.8);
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
checkReplies({ two: "two by the worker" });

// Photo mode is left with a picture in hand: it is finished, and then the worker stops.
encoder.close();
assert.equal(first.stopped, 0, "a picture in hand keeps the worker");
first.say({ id: 0, blob: "one by the worker" });
checkReplies({ one: "one by the worker" });
assert.equal(first.stopped, 1);
assert.equal(encoder.ready, false);

// Opened again it starts a new one, and a worker that fails leaves the pictures to the canvas.
encoder.open();
const second = workers[1];
second.say({ ready: true });
save(encoder, "three", 0.7);
save(encoder, "four", 0.7);
await settled();
second.say({ id: second.asked[0].id, blob: null });
checkReplies({ three: null, four: null });
assert.equal(second.stopped, 1);
checkCanvas(encoder, "five", 0.7);

for (const lostBitmap of [false, true]) {
  const failing = new PhotoEncoder({ start });
  failing.open();
  const worker = workers.at(-1);
  worker.say({ ready: true });
  save(failing, "six", 0.6);
  if (lostBitmap) save(failing, "lost", 0.6, true);
  else worker.onerror({ preventDefault() {} });
  await settled();
  checkReplies(lostBitmap ? { six: null, lost: null } : { six: null });
  assert.equal(worker.stopped, 1);
  checkCanvas(failing, "seven", 0.6);
}

const cannot = new PhotoEncoder({ start });
cannot.open();
workers.at(-1).say({ ready: false });
assert.equal(workers.at(-1).stopped, 1, "a worker that cannot encode is not kept");
checkCanvas(cannot, "eight", 0.6);
const never = new PhotoEncoder({
  start() {
    throw new Error("no workers");
  },
});
never.open();
checkCanvas(never, "nine", 0.6);
never.close();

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
