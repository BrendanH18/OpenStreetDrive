// One silent VP8 track. Replay supplies pictures in order, however slowly the street draws them.
// WebCodecs takes microseconds. The WebM clock counts milliseconds from the start of the clip.
// https://www.webmproject.org/docs/container/

const MAX_BYTES = 64 * 1024 * 1024;
const timeUs = (index, fps) => Math.round((index * 1e6) / fps);

// EBML: a big-endian id, a size and its contents. Keep the parts separate until Blob copies them.
// The size uses four bytes (the leading 1 bit marks its width), enough for the entire bounded file.
function uint(n, width = Math.max(1, Math.ceil((32 - Math.clz32(n)) / 8))) {
  return Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n).subarray(4 - width);
}
const sizeOf = (parts) => parts.reduce((sum, part) => sum + part.byteLength, 0);
function element(id, ...parts) {
  const body = parts.flat();
  return [uint(id), uint(0x10000000 + sizeOf(body)), ...body];
}
const number = (id, n) => element(id, uint(n));
const text = (id, value) => element(id, new TextEncoder().encode(value));

const INFO = 0x1549a966;
const TRACKS = 0x1654ae6b;
const CUES = 0x1c53bb6b;

function webm(width, height, fps, frames) {
  const header = element(
    0x1a45dfa3,
    number(0x4286, 1),
    number(0x42f7, 1),
    number(0x42f2, 4),
    number(0x42f3, 8),
    text(0x4282, "webm"),
    number(0x4287, 2),
    number(0x4285, 2),
  );
  const duration = new DataView(new ArrayBuffer(8));
  duration.setFloat64(0, (frames.length * 1000) / fps);
  const info = element(
    INFO,
    number(0x2ad7b1, 1e6),
    element(0x4489, duration),
    text(0x4d80, "OpenStreetDrive"),
    text(0x5741, "OpenStreetDrive"),
  );
  const video = element(0xe0, number(0xb0, width), number(0xba, height));
  const track = element(
    0xae,
    number(0xd7, 1), // track number
    number(0x73c5, 1), // track UID
    number(0x83, 1), // video
    text(0x86, "V_VP8"),
    number(0x23e383, Math.round(1e9 / fps)), // default duration in nanoseconds
    video,
  );
  const tracks = element(TRACKS, track);

  // Start a cluster at every keyframe, including any extra ones the encoder chose.
  const groups = [];
  for (const { ms, key, data } of frames) {
    if (key) groups.push({ ms, blocks: [] });
    const group = groups.at(-1);
    const delta = ms - group.ms;
    const block = Uint8Array.of(0x81, delta >> 8, delta, key ? 0x80 : 0); // track 1, time, flags
    group.blocks.push(element(0xa3, block, data));
  }
  const clusters = groups.map(({ ms, blocks }) => element(0x1f43b675, number(0xe7, ms), ...blocks));

  // SeekHead indexes the metadata and Cues indexes the clusters. All offsets are relative to the
  // segment's contents. Reserve four bytes apiece, then fill them when both index sizes are known.
  const offsets = [];
  const position = (id) => {
    const bytes = new Uint8Array(4);
    offsets.push(bytes);
    return element(id, bytes);
  };
  const seek = element(
    0x114d9b74,
    ...[INFO, TRACKS, CUES].map((id) => element(0x4dbb, number(0x53ab, id), position(0x53ac))),
  );
  const cues = element(
    CUES,
    ...groups.map(({ ms }) => element(0xbb, number(0xb3, ms), element(0xb7, number(0xf7, 1), position(0xf1)))),
  );
  const contents = [info, tracks, cues, ...clusters];
  let offset = sizeOf(seek);
  for (const [i, part] of contents.entries()) {
    offsets[i].set(uint(offset, 4));
    offset += sizeOf(part);
  }
  return new Blob([...header, ...element(0x18538067, seek, ...contents)], { type: "video/webm" });
}

// Null lets the caller try another format on browsers without VP8 encoding.
export async function createWebM({ width, height, fps }) {
  if (
    ![width, height, fps].every((n) => Number.isInteger(n) && n > 0) ||
    Math.max(width, height) > 1280 ||
    fps > 24 ||
    typeof VideoFrame !== "function" ||
    typeof VideoEncoder !== "function"
  )
    return null;
  const config = {
    codec: "vp8",
    width,
    height,
    framerate: fps,
    bitrate: Math.max(500000, Math.round(width * height * fps * 0.22)),
    latencyMode: "quality", // keep every frame even if the encoder falls behind
  };
  const frames = [];
  let encoder, failure;
  let count = 0;
  let bytes = 0;
  function close() {
    frames.length = 0;
    if (encoder && encoder.state !== "closed") encoder.close();
    encoder = null;
  }
  function fail(error) {
    failure = error;
    close();
  }
  function check() {
    if (failure) throw failure;
    if (!encoder) throw new DOMException("Encoding stopped.", "AbortError");
  }
  function output(chunk) {
    if (!encoder) return;
    try {
      bytes += chunk.byteLength;
      if (bytes > MAX_BYTES) throw new Error("Video is too large. Try a shorter clip.");
      const key = chunk.type === "key";
      const index = frames.length;
      if (chunk.timestamp !== timeUs(index, fps) || (index % fps === 0 && !key))
        throw new Error("Video encoder missed a frame.");
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      frames.push({ ms: Math.round(chunk.timestamp / 1000), key, data });
    } catch (error) {
      fail(error);
    }
  }
  try {
    if (!(await VideoEncoder.isConfigSupported(config)).supported) return null;
    encoder = new VideoEncoder({ output, error: fail });
    encoder.configure(config);
  } catch {
    close();
    return null;
  }

  return {
    async add(canvas, index) {
      check();
      try {
        if (index !== count || index >= fps * 40) throw new RangeError("Invalid video frame index.");
        const timestamp = timeUs(index, fps);
        const frame = new VideoFrame(canvas, { timestamp, duration: timeUs(index + 1, fps) - timestamp });
        try {
          encoder.encode(frame, { keyFrame: index % fps === 0 });
          count++;
        } finally {
          frame.close();
        }
        // A fast renderer can otherwise queue hundreds of uncompressed video frames.
        if (encoder?.encodeQueueSize >= 4) await encoder.flush();
        check();
      } catch (error) {
        close();
        throw failure ?? error;
      }
    },
    async finish() {
      check();
      try {
        await encoder.flush();
        check();
        if (!count || frames.length !== count) throw new Error("Video encoder returned an incomplete clip.");
        return webm(width, height, fps, frames);
      } catch (error) {
        throw failure ?? error;
      } finally {
        close();
      }
    },
    close,
  };
}
