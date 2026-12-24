// Run with node --experimental-default-type=module scripts/test_clip_webp.mjs
import { createWebP } from "../static/js/ui/clip-webp.js";
import assert from "./safe_assert.mjs";

// Solid RGB canvases encoded with libwebp. The red VP8L payload is odd and needs its padding byte.
const dot = Buffer.from("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAiJaQAA3AA/v1uSAA=", "base64");
const black = Buffer.from("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoDAAIAAUAiJaQAA3AA/v1uSAA=", "base64");
const red = Buffer.from("UklGRhwAAABXRUJQVlA4TA8AAAAvAkAAAAcQ/Y/+ByKi/wEA", "base64");
const wide = Buffer.from("UklGRiwAAABXRUJQVlA4TB8AAAAvzwJlAAcQEf0PACjS//8U0f/U//73v//973//+x9NAA==", "base64");
const settings = { width: 3, height: 2, fps: 12 };
const webp = (bytes) => new Blob([bytes], { type: "image/webp" });

// Chrome 151 can give even an opaque context an alpha plane until something has been painted.
const clearDot = new Blob(
  [
    "RIFF",
    Uint8Array.of(64, 0, 0, 0),
    "WEBPVP8X",
    Uint8Array.of(10, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0),
    "ALPH",
    Uint8Array.of(2, 0, 0, 0, 0, 0),
    dot.subarray(12),
  ],
  { type: "image/webp" },
);

function canvas(blob, { width, height } = settings) {
  let painted = false;
  return {
    width,
    height,
    getContext(kind, options) {
      if (kind !== "2d" || options.alpha !== false) return null;
      return {
        fillRect(...rect) {
          assert.deepEqual(rect, [0, 0, 1, 1]);
          painted = true;
        },
      };
    },
    toBlob(done, type, quality) {
      assert.equal(type, "image/webp");
      assert.ok(quality > 0 && quality < 1);
      const blank = this.width === 1 && this.height === 1 && !painted;
      queueMicrotask(() => done(blank ? clearDot : blob));
    },
  };
}

// Try the actual encoder before offering WebP, including browsers that supply PNG instead.
assert.equal(await createWebP(settings), null);
const png = new Blob([black], { type: "image/png" });
let probe;
globalThis.document = { createElement: (name) => (name === "canvas" ? probe : null) };
for (probe of [{}, canvas(null), canvas(png), canvas(clearDot), canvas(webp(Buffer.alloc(32)))]) {
  assert.equal(await createWebP(settings), null);
}
const setTimer = globalThis.setTimeout;
try {
  globalThis.setTimeout = (fn, _delay, ...args) => setTimer(fn, 0, ...args);
  probe = { ...canvas(), toBlob() {} };
  assert.equal(await createWebP(settings), null, "A stalled canvas must not hang the export.");
} finally {
  globalThis.setTimeout = setTimer;
}
probe = canvas(webp(dot));
for (const invalid of [{ width: 0 }, { height: 721 }, { width: 1.5 }, { fps: 0 }, { fps: 13 }, { fps: NaN }]) {
  assert.equal(await createWebP({ ...settings, ...invalid }), null);
}

// Read the animation independently, including every frame boundary and the end of the RIFF.
async function checkAnimation(clip, { width, height, fps }, stills) {
  const blob = await clip.finish();
  assert.equal(blob.type, "image/webp");
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.readUInt32LE(4), blob.size - 8);
  assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
  let at = 12;
  function read(tag) {
    assert.equal(bytes.toString("ascii", at, at + 4), tag);
    const length = bytes.readUInt32LE(at + 4);
    assert.equal(length % 2, 0);
    at += 8 + length;
    return bytes.subarray(at - length, at);
  }
  const header = read("VP8X");
  assert.equal(header.length, 10);
  assert.equal(header.readUInt32LE(), 2);
  assert.equal(header.readUIntLE(4, 3), width - 1);
  assert.equal(header.readUIntLE(7, 3), height - 1);
  assert.deepEqual([...read("ANIM")], [0, 0, 0, 255, 0, 0]);
  let elapsed = 0;
  for (const [index, still] of stills.entries()) {
    const frame = read("ANMF");
    assert.equal(frame.readUIntLE(0, 6), 0);
    assert.equal(frame.readUIntLE(6, 3), width - 1);
    assert.equal(frame.readUIntLE(9, 3), height - 1);
    elapsed += frame.readUIntLE(12, 3);
    assert.equal(elapsed, Math.round(((index + 1) * 1000) / fps));
    assert.equal(frame[15], 2);
    assert.deepEqual(frame.subarray(16), still.subarray(12));
  }
  assert.equal(at, blob.size);
  return elapsed;
}

// A still with an extended header and a padded metadata chunk contributes only its picture.
const extended = Buffer.concat([
  black.subarray(0, 12),
  Buffer.from("VP8X"),
  Buffer.from([10, 0, 0, 0, 8, 0, 0, 0, 2, 0, 0, 1, 0, 0]),
  black.subarray(12),
  Buffer.from("EXIF"),
  Buffer.from([1, 0, 0, 0, 7, 0]),
]);
extended.writeUInt32LE(extended.length - 8, 4);
const clip = await createWebP(settings);
assert.ok(clip, "The WebP support probe must paint the opaque pixel before encoding it.");
await assert.rejects(clip.finish(), /no WebP frames/);
await assert.rejects(clip.add(canvas(webp(black)), 1), /frame number/);
await assert.rejects(clip.add(probe, 0), /frame size/);
for (const [index, frame] of [extended, red, black].entries()) await clip.add(canvas(webp(frame)), index);
assert.equal(await checkAnimation(clip, settings, [black, red, black]), 250);
await assert.rejects(clip.finish(), /closed/);
clip.close();

// The longest slow-motion export, with dimensions that span more than one byte.
const max = { width: 720, height: 405, fps: 12 };
const full = await createWebP(max);
const scene = canvas(webp(wide), max);
for (let index = 0; index < 480; index++) await full.add(scene, index);
await assert.rejects(full.add(scene, 480), /frame number/);
assert.equal(await checkAnimation(full, max, Array(480).fill(wide)), 40000);

// Never save a partial export if the browser gives up midway or returns an unusable frame.
const truncated = Buffer.from(black);
truncated.writeUInt32LE(1000, 16);
const alpha = Buffer.from(red);
alpha[24] |= 0x10;
for (const bad of [null, png, webp(dot), webp(truncated), webp(alpha), { type: "image/webp", size: 2 ** 22 }]) {
  const broken = await createWebP(settings);
  await broken.add(canvas(webp(red)), 0);
  await assert.rejects(broken.add(canvas(bad), 1), /encode/);
  await assert.rejects(broken.finish(), /closed/);
}
const blocked = await createWebP(settings);
const tainted = canvas();
tainted.toBlob = () => {
  throw new DOMException("Blocked canvas", "SecurityError");
};
await assert.rejects(blocked.add(tainted, 0), { name: "SecurityError" });
await assert.rejects(blocked.finish(), /closed/);

// No concurrent encodes. Closing while toBlob is pending discards even a successful late answer.
const pending = await createWebP(settings);
let answer;
const slow = canvas();
slow.toBlob = (done) => {
  answer = done;
};
const first = pending.add(slow, 0);
await assert.rejects(pending.add(canvas(webp(red)), 1), /still encoding/);
await assert.rejects(pending.finish(), /still encoding/);
pending.close();
answer(webp(black));
await assert.rejects(first, /encode/);
await assert.rejects(pending.add(canvas(webp(black)), 0), /closed/);
delete globalThis.document;

console.log("Replay Studio WebP passed opaque frames, exact timing, limits, failed encodes and cancellation.");
