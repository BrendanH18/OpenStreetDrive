// The same picture goes to Replay Studio's preview and to the video encoder.
import { CAPTION_MAX, captionLetters } from "./caption-text.js";
import { captionAt } from "./clip-edit.js";
import { checkpointAt } from "./replay-moments.js";
import { speedFactor, unitLabel } from "./units.js";

export { CAPTION_MAX, captionLetters };
const DEFAULT_CREDITS = ["© OpenStreetMap contributors"];
const CREDIT_LINE_MAX = 40;
const RATIOS = new Map([
  ["wide", 16 / 9],
  ["square", 1],
  ["portrait", 9 / 16],
]);

// Keep subpixel edges until drawImage so the crop stays centred even on an odd-sized source.
function centred(width, height, ratio) {
  if (!ratio || ratio === width / height) return { x: 0, y: 0, width, height };
  const w = Math.min(width, height * ratio);
  const h = Math.min(height, width / ratio);
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

export function clipCrop(width, height, aspect) {
  return centred(width, height, RATIOS.get(aspect));
}

// An even preview can be one pixel off the ideal short edge. Accept that rounding so exporting
// the preview doesn't crop it again (e.g. 844 × 474 would shrink to 842 × 474).
function fits(width, height, ratio) {
  return !ratio || Math.abs(ratio > 1 ? width / ratio - height : width - height * ratio) <= 1;
}

// Video encoders need even dimensions. Round the long edge down and fit the other to within one pixel.
export function clipSize(width, height, aspect, maxEdge = Infinity) {
  const ratio = RATIOS.get(aspect) ?? (width / height || 1);
  const crop = fits(width, height, ratio) ? { width, height } : centred(width, height, ratio);
  const edge = Math.min(Math.max(crop.width, crop.height), maxEdge);
  const long = Math.max(2, 2 * Math.floor(edge / 2));
  const short = Math.max(2, 2 * Math.round((long * Math.min(ratio, 1 / ratio)) / 2));
  return ratio >= 1 ? { width: long, height: short } : { width: short, height: long };
}

// Measure the actual string, including the ellipsis.
function fitCaption(ctx, text, room) {
  if (text.length <= CAPTION_MAX && ctx.measureText(text).width <= room) return text;
  const letters = captionLetters(text);
  if (letters.length <= CAPTION_MAX && ctx.measureText(text).width <= room) return text;
  const shortened = (n) => `${letters.slice(0, n).join("").trimEnd()}…`;
  let low = 0,
    high = Math.min(letters.length, CAPTION_MAX) - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(shortened(mid)).width <= room) low = mid;
    else high = mid - 1;
  }
  return shortened(low);
}

// Keep each source together in the corner. At 40 characters the Vancouver licence
// starts on its own line even on widescreen. Narrower frames wrap at word boundaries.
function creditLines(credits, measure, room) {
  const lines = [];
  for (const credit of credits) {
    if (credit.length <= CREDIT_LINE_MAX && measure(credit) <= room) {
      lines.push(credit);
      continue;
    }
    let line = "";
    // Keep the words either side of a dash together, even on a narrow portrait frame.
    for (const word of credit.match(/\S+(?: – \S+)?/g) ?? []) {
      const next = line ? `${line} ${word}` : word;
      if (line && (next.length > CREDIT_LINE_MAX || measure(next) > room)) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

// Follow the line between recorded speeds, even if a trim falls between checkpoints.
export function speedAt(trace, time) {
  if (!trace.length) return null;
  const { index, alpha } = checkpointAt(trace, time);
  const { speed } = trace[index];
  return alpha ? speed + (trace[index + 1].speed - speed) * alpha : speed;
}

// Use recorder time for both the number and the graph. Neither a camera cut nor a
// change of playback rate restarts the graph or changes the car's speed.
export function clipTelemetry(trace, { telemetry, from, to }, time, units) {
  if ((telemetry !== "speed" && telemetry !== "trace") || time < from || time > to || !trace.length) return null;
  const speed = speedAt(trace, time);
  const reading = { speed: Math.round(speed * speedFactor(units)), unit: unitLabel(units) };
  if (telemetry === "trace" && to > from) {
    const share = (t) => (t - from) / (to - from);
    const points = [[0, speedAt(trace, from)]];
    for (const sample of trace) {
      // Two checkpoints can share the final time. Keep both so approaching that
      // instant follows the first, then the speed changes to the second.
      if (sample.t > from && sample.t <= to) points.push([share(sample.t), sample.speed]);
    }
    if (points.at(-1)[0] < 1) points.push([1, speedAt(trace, to)]);
    // Use the same minimum scale as the editor's ruler so creeping looks slow.
    const peak = points.reduce((top, [, value]) => Math.max(top, value), 8);
    reading.graph = { points, peak, progress: share(time), speed };
  }
  return reading;
}

// The number and units keep a fixed column so the trace stays still as the car slows.
function drawReading(ctx, { speed, unit, graph }, { x, y, w, h, size }) {
  ctx.save();
  ctx.fillStyle = "rgba(12, 17, 25, 0.84)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, size * 0.4);
  ctx.fill();
  ctx.clip();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${size}px system-ui, sans-serif`;
  ctx.fillText(String(speed), x + size * 1.2, y + size * 0.78, size * 2);
  ctx.fillStyle = "#c3e8ff";
  ctx.font = `600 ${size * 0.5}px system-ui, sans-serif`;
  ctx.fillText(unit, x + size * 1.2, y + size * 1.53, size * 2);
  if (graph) {
    const { points, peak, progress } = graph;
    const left = x + size * 2.55;
    const right = x + w - size * 0.45;
    const bottom = y + h - size * 0.43;
    const px = (p) => left + p * (right - left);
    const py = (v) => bottom - (v / peak) * size * 1.14;
    ctx.beginPath();
    for (const [p, v] of points) ctx.lineTo(px(p), py(v));
    ctx.lineWidth = Math.max(1, size * 0.075);
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#4cc2ff";
    ctx.stroke();
    ctx.lineTo(right, bottom);
    ctx.lineTo(left, bottom);
    ctx.fillStyle = "rgba(76, 194, 255, 0.22)";
    ctx.fill();
    const cursor = px(progress);
    ctx.fillStyle = "#fff";
    ctx.fillRect(cursor - ctx.lineWidth / 4, py(peak), ctx.lineWidth / 2, bottom - py(peak));
    ctx.beginPath();
    ctx.arc(cursor, py(graph.speed), size * 0.13, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// The caption sits over the sky. The credits always get their own corner.
function label(ctx, inset, size, caption, credits, gauge) {
  const { width, height } = ctx.canvas;
  ctx.save();
  const measure = (line) => ctx.measureText(line).width;
  // Only tiny previews need a smaller font. Rewrap as more words fit on each line.
  let pad, accent, room, lines, lineHeight, h, widest;
  for (;;) {
    pad = Math.round(size * 0.55);
    accent = caption ? pad : 0;
    room = width - 2 * (inset + pad) - accent;
    ctx.font = `${caption ? 650 : 500} ${size}px system-ui, sans-serif`;
    lines = caption ? [fitCaption(ctx, caption, room)] : creditLines(credits, measure, room);
    widest = Math.ceil(Math.max(...lines.map(measure)));
    lineHeight = size * 1.2;
    h = Math.ceil(lineHeight * lines.length + size * 0.45);
    // Stack the gauge above the credits only when the two cannot fit side by side.
    const stack = gauge && gauge.w + widest + 2 * pad + 3 * inset > width;
    const used = h + inset + (stack ? gauge.h + inset : 0);
    if (caption || (widest <= room && used <= height / 3) || size <= 1) {
      if (stack) gauge.y -= h + inset;
      break;
    }
    size *= 0.9;
  }
  const textWidth = Math.min(room, widest);
  const w = textWidth + pad * 2 + accent;
  const x = caption ? inset : width - inset - w;
  const y = caption ? inset : height - inset - h;
  ctx.fillStyle = "rgba(12, 17, 25, 0.84)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, size * 0.4);
  ctx.fill();
  ctx.clip();
  if (caption) {
    ctx.fillStyle = "#4cc2ff";
    ctx.fillRect(x + pad, y + (h - size) / 2, Math.max(1, Math.round(size / 9)), size);
  }
  ctx.fillStyle = caption ? "#fff" : "#e7ebf3";
  ctx.textBaseline = "middle";
  ctx.textAlign = caption ? "left" : "right";
  const anchor = caption ? x + pad + accent : x + w - pad;
  const first = y + (h - (lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => ctx.fillText(line, anchor, first + i * lineHeight, textWidth));
  ctx.restore();
}

// Both the live preview and every encoder sample the recording in source seconds.
export function clipPictureAt(edit, time, { trace = [], units, mapCredits } = {}) {
  return {
    aspect: edit.aspect,
    caption: captionAt(edit, time),
    telemetry: clipTelemetry(trace, edit, time, units),
    mapCredits,
  };
}

export function drawClipPicture(
  ctx,
  source,
  { aspect = "original", caption = "", mapCredits = DEFAULT_CREDITS, telemetry } = {},
) {
  const { width, height } = ctx.canvas;
  const side = Math.min(width, height);
  if (!side) return;
  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#0b0e13";
  ctx.fillRect(0, 0, width, height);
  if (source.width && source.height) {
    // The drawing buffer may resize during a clip. Even Original keeps the shape set at the start.
    const ratio = RATIOS.get(aspect);
    const crop = centred(source.width, source.height, fits(width, height, ratio) ? width / height : ratio);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  }
  const inset = Math.round(side / 40);
  const text = String(caption ?? "")
    .toWellFormed()
    .replace(/\s+/g, " ")
    .trim();
  if (text) label(ctx, inset, Math.min(side / 8, Math.max(12, Math.round(side / 24))), text);
  const size = Math.min(side / 12, Math.max(12, Math.round(side / 21)));
  const gauge = telemetry && {
    x: inset,
    y: height - inset - 2 * size,
    w: size * (telemetry.graph ? 7 : 2.4),
    h: 2 * size,
    size,
  };
  if (mapCredits.length) {
    const creditSize = Math.min(width / 11, height / 10, Math.max(10, Math.round(side / 48)));
    label(ctx, inset, creditSize, "", mapCredits, gauge);
  }
  if (gauge) drawReading(ctx, telemetry, gauge);
  ctx.restore();
}
