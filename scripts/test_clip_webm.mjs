// Replay Studio's VP8 export. A delayed encoder stands in for WebCodecs, then an independent EBML
// reader walks the movie and checks the index against the actual byte positions and frame times.
// node --experimental-default-type=module scripts/test_clip_webm.mjs
import assert from "./safe_assert.mjs";
import { createWebM } from "../static/js/ui/clip-webm.js";

const settings = { width: 1280, height: 720, fps: 24 };
assert.equal(await createWebM(settings), null);
let codec;
let liveFrames = 0;
globalThis.VideoFrame = class {
  constructor(canvas, timing) {
    liveFrames++;
    Object.assign(this, canvas, timing);
  }
  close() {
    liveFrames--;
  }
};
globalThis.VideoEncoder = class {
  static async isConfigSupported(config) {
    return { supported: config.codec === "vp8" && config.width === settings.width };
  }
  constructor(callbacks) {
    codec = this;
    Object.assign(this, callbacks);
    this.queued = [];
    this.submitted = [];
  }
  configure(config) {
    this.state = "configured";
    this.config = config;
  }
  encode(frame, { keyFrame }) {
    if (frame.failed) throw new Error("No frame");
    this.submitted.push({ timestamp: frame.timestamp, duration: frame.duration, keyFrame });
    this.queued.push({
      timestamp: frame.timestamp,
      type: keyFrame || frame.index === 7 ? "key" : "delta",
      byteLength: 2,
      copyTo: (bytes) => bytes.set([frame.index >> 8, frame.index & 255]),
    });
    assert.ok(this.encodeQueueSize <= 4, "the uncompressed frames stay bounded");
  }
  get encodeQueueSize() {
    return this.queued.length;
  }
  async flush() {
    if (this.busy)
      return new Promise((_, reject) => {
        this.abort = reject;
      });
    await Promise.resolve();
    for (const chunk of this.queued.splice(0)) this.output(chunk);
  }
  close() {
    assert.notEqual(this.state, "closed");
    this.state = "closed";
    this.abort?.(new DOMException("Stopped", "AbortError"));
  }
};

assert.equal(await createWebM({ ...settings, width: 640 }), null, "VP8 not available at this size");
assert.equal(await createWebM({ ...settings, fps: 25 }), null);
assert.equal(await createWebM({ ...settings, height: 1282 }), null);
const clip = await createWebM(settings);
const count = 24 * 39 + 5; // beyond a signed block's time range, with a partial second to flush
for (let index = 0; index < count; index++) {
  await clip.add({ index }, index);
  assert.equal(liveFrames, 0, "the frame is released before the next draw");
  const frame = codec.submitted[index];
  assert.equal(frame.timestamp, Math.round((index * 1e6) / settings.fps));
  assert.equal(frame.timestamp + frame.duration, Math.round(((index + 1) * 1e6) / settings.fps));
  assert.equal(frame.keyFrame, index % settings.fps === 0);
}
const movie = await clip.finish();
clip.close();
assert.equal(codec.state, "closed");
assert.equal(movie.type, "video/webm");

// Read one level of the EBML tree. The leading set bit gives the width of an id or a length.
function children({ data }) {
  const items = [];
  let cursor = 0;
  const read = (id) => {
    const width = Math.clz32(data[cursor]) - 23;
    const n = data.readUIntBE(cursor, width);
    cursor += width;
    return id ? n : n - 2 ** (7 * width);
  };
  while (cursor < data.length) {
    const start = cursor;
    const id = read(true);
    const length = read(false);
    assert.ok(cursor + length <= data.length);
    items.push({ id, start, data: data.subarray(cursor, cursor + length) });
    cursor += length;
  }
  return items;
}
const get = (parent, id) => children(parent).find((item) => item.id === id);
const num = (parent, id) => {
  const { data } = get(parent, id);
  return data.readUIntBE(0, data.length);
};
const [header, segment] = children({ data: Buffer.from(await movie.arrayBuffer()) });
assert.equal(get(header, 0x4282).data.toString(), "webm");
assert.equal(segment.id, 0x18538067);
const [seek, info, tracks, cues, ...clusters] = children(segment);
assert.equal(num(info, 0x2ad7b1), 1e6);
assert.equal(get(info, 0x4489).data.readDoubleBE(), (count * 1000) / settings.fps);
const [track] = children(tracks);
assert.equal(children(tracks).length, 1);
assert.equal(get(track, 0x86).data.toString(), "V_VP8");
assert.equal(num(get(track, 0xe0), 0xb0), settings.width);
assert.equal(num(get(track, 0xe0), 0xba), settings.height);
assert.deepEqual(
  children(seek).map((entry) => [num(entry, 0x53ab), num(entry, 0x53ac)]),
  [info, tracks, cues].map(({ id, start }) => [id, start]),
);
const points = children(cues);
assert.equal(points.length, 41, "each second and the encoder's extra keyframe");
assert.equal(clusters.length, points.length);
let index = 0;
for (const [i, cluster] of clusters.entries()) {
  assert.equal(cluster.id, 0x1f43b675);
  const ms = num(cluster, 0xe7);
  assert.equal(num(points[i], 0xb3), ms);
  assert.equal(num(get(points[i], 0xb7), 0xf1), cluster.start, "a cue lands on the cluster's first byte");
  for (const [j, block] of children(cluster).slice(1).entries()) {
    assert.equal(block.id, 0xa3);
    assert.equal(block.data[0], 0x81);
    assert.equal(ms + block.data.readInt16BE(1), Math.round((index * 1000) / settings.fps));
    assert.equal(block.data[3], j ? 0 : 0x80);
    assert.equal(block.data.readUInt16BE(4), index++);
  }
}
assert.equal(index, count);

// Failure or cancellation during an encode, a queue drain or the final flush releases everything.
const broken = await createWebM(settings);
await assert.rejects(broken.add({ failed: true }, 0), /No frame/);
assert.equal(liveFrames, 0);
assert.equal(codec.state, "closed");
const incomplete = await createWebM(settings);
await incomplete.add({}, 0);
codec.queued.length = 0;
await assert.rejects(incomplete.finish(), /incomplete/);
for (const [invalid, message] of [
  [{ type: "delta" }, /missed a frame/],
  [{ timestamp: 20000 }, /missed a frame/],
  [{ byteLength: 64 * 1024 * 1024 + 1 }, /too large/],
]) {
  const failed = await createWebM(settings);
  await failed.add({}, 0);
  Object.assign(codec.queued[0], invalid);
  await assert.rejects(failed.finish(), message);
  assert.equal(codec.state, "closed");
}
for (const cancel of [true, false]) {
  const waiting = await createWebM(settings);
  codec.busy = true;
  for (let i = 0; i < 3; i++) await waiting.add({}, i);
  if (cancel) {
    const finishing = waiting.finish();
    waiting.close();
    waiting.close();
    await assert.rejects(finishing, { name: "AbortError" });
  } else {
    const adding = waiting.add({}, 3);
    codec.error(new Error("Encoder failed"));
    await assert.rejects(adding, /Encoder failed/);
  }
  assert.equal(codec.state, "closed");
  assert.equal(liveFrames, 0);
}
console.log("WebM export passed for frame timing, keyframes, seeking, backpressure, failure and cancellation.");
