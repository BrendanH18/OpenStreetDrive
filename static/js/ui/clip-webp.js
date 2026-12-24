// Replay Studio supplies opaque canvases at the export size. Keep only their compressed pictures
// and wrap them in one looping WebP (RFC 9649, section 2.7). The replay clock sets every delay.
const TYPE = "image/webp";
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const u24 = (n) => Uint8Array.of(n, n >>> 8, n >>> 16);
const u32 = (n) => Uint8Array.of(n, n >>> 8, n >>> 16, n >>> 24);

// All assembled chunks are even in size. A still's VP8 or VP8L chunk includes its own RIFF padding.
function chunk(tag, ...parts) {
  const data = new Blob(parts);
  return new Blob([tag, u32(data.size), data]);
}

async function picture(canvas) {
  const { width, height } = canvas;
  let timer;
  const blob = await new Promise((resolve) => {
    // The first readback can include compiling the entire street on a software renderer.
    // Keep a shorter limit for the independent 1 px capability probe.
    timer = setTimeout(resolve, width === 1 ? 15000 : 90000, null);
    canvas.toBlob(resolve, TYPE, 0.82);
  }).finally(() => clearTimeout(timer));
  // A browser can silently give us PNG. Bound the read even if the encoder returns nonsense.
  if (blob?.type !== TYPE || blob.size < 20 || blob.size > MAX_FRAME_BYTES) return null;
  const data = new DataView(await blob.arrayBuffer());
  const tag = (at) => String.fromCharCode(...new Uint8Array(data.buffer, at, 4));
  if (tag(0) !== "RIFF" || data.getUint32(4, true) !== blob.size - 8 || tag(8) !== "WEBP") return null;

  // Leave any still-only metadata behind. Check that the single bitstream fits the frame.
  let image = null;
  for (let at = 12; at < blob.size; ) {
    if (at + 8 > blob.size) return null;
    const kind = tag(at);
    const size = data.getUint32(at + 4, true);
    const start = at + 8;
    const end = start + size + (size & 1);
    if (end > blob.size || (size & 1 && data.getUint8(end - 1))) return null;
    if (kind === "ANIM" || kind === "ANMF" || kind === "ALPH") return null;
    if (kind === "VP8X" && (size < 10 || data.getUint8(start) & 0x12)) return null;
    if (kind === "VP8 " || kind === "VP8L") {
      if (image) return null;
      if (kind === "VP8 ") {
        // A VP8 keyframe has a three-byte start code followed by two 14-bit dimensions.
        if (size <= 10 || data.getUint8(start) & 1) return null;
        if ((data.getUint32(start + 2) & 0xffffff) !== 0x9d012a) return null;
        if ((data.getUint16(start + 6, true) & 0x3fff) !== width) return null;
        if ((data.getUint16(start + 8, true) & 0x3fff) !== height) return null;
      } else {
        // VP8L packs two 14-bit dimensions, the alpha hint and the version (both zero) into one word.
        if (size <= 5 || data.getUint8(start) !== 0x2f) return null;
        if (data.getUint32(start + 1, true) !== width - 1 + ((height - 1) << 14)) return null;
      }
      image = new Uint8Array(data.buffer, at, end - at);
    }
    at = end;
  }
  return image;
}

export async function createWebP({ width, height, fps }) {
  if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 720)) return null;
  if (!Number.isInteger(fps) || fps < 1 || fps > 12) return null;
  try {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    const ctx = probe.getContext("2d", { alpha: false });
    if (!ctx) return null;
    // Chrome can encode an untouched canvas with alpha even with an opaque context.
    ctx.fillRect(0, 0, 1, 1);
    if (!(await picture(probe))) return null;
  } catch {
    return null;
  }

  const size = [...u24(width - 1), ...u24(height - 1)];
  const header = new Blob([
    "WEBP",
    chunk("VP8X", Uint8Array.of(2, 0, 0, 0, ...size)), // animation
    chunk("ANIM", Uint8Array.of(0, 0, 0, 255, 0, 0)), // opaque black, loop forever
  ]);
  const frames = [];
  let bytes = 8 + header.size;
  let busy = false;
  let closed = false;
  function close() {
    closed = true;
    frames.length = 0;
  }
  function ready() {
    if (closed) throw new Error("The WebP export has closed.");
    if (busy) throw new Error("A WebP frame is still encoding.");
  }

  return {
    async add(canvas, index) {
      ready();
      if (index !== frames.length || index >= 40 * fps) throw new Error("Invalid WebP frame number.");
      if (canvas.width !== width || canvas.height !== height) throw new Error("The WebP frame size changed.");
      busy = true;
      try {
        const image = await picture(canvas);
        if (closed || !image) throw new Error("Could not encode a WebP frame.");
        // Round boundaries so that 12 frames last exactly one second (83, 84, 83 ms, ...).
        const ms = Math.round(((index + 1) * 1000) / fps) - Math.round((index * 1000) / fps);
        const fields = Uint8Array.of(0, 0, 0, 0, 0, 0, ...size, ...u24(ms), 2); // replace the whole frame
        const frame = chunk("ANMF", fields, image);
        bytes += frame.size;
        if (bytes > MAX_BYTES) throw new Error("The WebP exceeds 64 MiB. Try a shorter clip.");
        frames.push(frame);
      } catch (error) {
        close();
        throw error;
      } finally {
        busy = false;
      }
    },
    async finish() {
      ready();
      if (!frames.length) throw new Error("There are no WebP frames.");
      try {
        return new Blob(["RIFF", u32(bytes - 8), header, ...frames], { type: TYPE });
      } finally {
        close();
      }
    },
    close,
  };
}
