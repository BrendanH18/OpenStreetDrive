// Replay supplies the street one frame at a time. Only the edit and the encoder's frame rate
// set the clock, so even a slow draw keeps the clip in time.
import { MAX_CLIP_SECONDS, WEBM_FPS } from "./clip-edit.js";
import { clipPictureAt, clipSize, drawClipPicture } from "./clip-picture.js";
import { createWebM } from "./clip-webm.js";
import { createWebP } from "./clip-webp.js";

const EPS = 1e-9; // seconds, as for a cut between shots
const newCanvas = () => document.createElement("canvas");

export async function exportClip(
  { edit, width, height, recording, render, onProgress, signal },
  { webm = createWebM, webp = createWebP, makeCanvas = newCanvas, draw = drawClipPicture } = {},
) {
  signal?.throwIfAborted();
  const { from, to, rate, aspect } = edit;
  const span = to - from;
  if (![from, to].every(Number.isFinite) || span < 0 || span > MAX_CLIP_SECONDS + EPS || (rate !== 1 && rate !== 0.5))
    throw new RangeError(`Select up to ${MAX_CLIP_SECONDS} seconds of replay at normal or half speed.`);

  let encoder, abort;
  function close() {
    encoder?.close();
    encoder = null;
  }

  async function encode() {
    let videoError;
    for (const [extension, fps, maxEdge, create] of [
      ["webm", WEBM_FPS, 1280, webm],
      ["webp", 12, 720, webp],
    ]) {
      const size = clipSize(width, height, aspect, maxEdge);
      const candidate = await create({ ...size, fps });
      if (signal?.aborted) {
        candidate?.close(); // The export may already have ended while the browser checked support.
        signal.throwIfAborted();
      }
      if (!candidate) continue;
      encoder = candidate;
      const format = { extension, ...size, fps };
      // A browser may accept VP8 but drop frames or fail the first encode. Start the
      // animation from the original in point. Never retry a cancelled or failed draw.
      const result = await frames(format, candidate);
      signal?.throwIfAborted();
      if ("blob" in result) return { ...result, ...format };
      if (extension !== "webm") throw result.error;
      videoError = result.error;
      close();
    }
    if (videoError) throw videoError;
    throw new Error("To export a clip, use a browser that can save WebM video or animated WebP.");
  }

  async function frames(format, writer) {
    const canvas = makeCanvas();
    canvas.width = format.width;
    canvas.height = format.height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Could not prepare the picture for export. Try closing other tabs.");

    // Include a partial last frame, without an extra frame at an exact cut. A lone checkpoint
    // still has one picture.
    const { fps } = format;
    const total = Math.max(1, Math.ceil(((span - EPS) * fps) / rate));
    const report = (done) => {
      onProgress?.({ done, total, ...format }, canvas);
      signal?.throwIfAborted();
    };
    report(0);
    for (let index = 0; index < total; index++) {
      let painted = false;
      const time = from + (index * rate) / fps;
      await render(time, (source) => {
        // Copy the WebGL buffer during the draw, before the browser can clear it.
        if (signal?.aborted || painted) return;
        draw(ctx, source, clipPictureAt(edit, time, recording));
        painted = true;
      });
      signal?.throwIfAborted();
      if (!painted) throw new Error("Could not capture a frame of the replay. Try exporting again.");
      try {
        await writer.add(canvas, index);
      } catch (error) {
        return { error };
      }
      signal?.throwIfAborted();
      report(index + 1);
    }
    try {
      return { blob: await writer.finish() };
    } catch (error) {
      return { error };
    }
  }

  // Closing the editor can cancel a scheduled draw entirely. Release the encoder even if that
  // draw never answers. The checks above also stop any late answer from advancing the export.
  try {
    if (!signal) return await encode();
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    const result = await Promise.race([encode(), cancelled]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal?.removeEventListener("abort", abort);
    close();
  }
}
