// Compose in paper units, then limit the whole print to 4 MP and 2400 px on either edge.
// The preview uses exactly the same rows, type and margins as the download.
const PAPER = 2400;
const MARGIN = 100;
const GUTTER = 30;
const TOP = 196;
const ROW_GAP = 92;
const LINE = 40;

function aspect({ width, height, image }) {
  const ratio = (width || image?.naturalWidth) / (height || image?.naturalHeight);
  if (!(ratio > 0 && Number.isFinite(ratio))) throw new Error("Unknown photo dimensions");
  return ratio;
}

// Up to six pictures means at most 32 ways of breaking the strip into rows.
// Justify each row at a common height. Favour a nearly square print with similar
// row heights, so a panorama among portraits still gets room to breathe.
export function sheetLayout(items, credits = []) {
  if (items.length < 2 || items.length > 6) throw new RangeError("Choose two to six photos");
  const ratios = items.map(aspect);
  const room = PAPER - 2 * MARGIN;
  let best;
  for (let breaks = 0; breaks < 2 ** (items.length - 1); breaks++) {
    const frames = [];
    const heights = [];
    let y = TOP;
    let sum = 0;
    for (const [i, ratio] of ratios.entries()) {
      sum += ratio;
      if (i < ratios.length - 1 && !(breaks & (1 << i))) continue;
      const gaps = (i - frames.length) * GUTTER;
      // Centre extremely tall, narrow windows instead of making an unbounded page.
      const height = Math.min(PAPER, (room - gaps) / sum);
      let x = (PAPER - gaps - sum * height) / 2;
      while (frames.length <= i) {
        const width = ratios[frames.length] * height;
        frames.push({ x, y, width, height });
        x += width + GUTTER;
      }
      heights.push(height);
      y += height + ROW_GAP;
      sum = 0;
    }
    const height = y + 76 + credits.length * LINE;
    const spread = Math.max(...heights) / Math.min(...heights);
    const score = Math.abs(Math.log(PAPER / height)) + 0.5 * Math.log(spread);
    // Keep the earlier row break in a tie, with the larger picture first.
    if (!best || score < best.score - 1e-9) best = { score, height, frames };
  }
  const scale = Math.min(1, PAPER / best.height, Math.sqrt(4e6 / (PAPER * best.height)));
  return {
    width: Math.floor(PAPER * scale),
    height: Math.floor(best.height * scale),
    frames: best.frames.map(({ x, y, width, height }) => ({
      x: x * scale,
      y: y * scale,
      width: width * scale,
      height: height * scale,
    })),
  };
}

const INK = "#262725";
const RUST = "#a44425";
const number = (n) => String(n).padStart(2, "0");

// Draw from the saved files independently of the gallery thumbnails. Keep
// just one decoded bitmap at a time, including when a new selection cancels us.
export async function paintSheet(canvas, items, { place, credits = [], signal, preview = false }) {
  signal?.throwIfAborted();
  for (const item of items) {
    if (!item.width && !item.image.naturalWidth) await item.image.decode();
    signal?.throwIfAborted();
  }
  const layout = sheetLayout(items, credits);
  const { width, height, frames } = layout;
  const zoom = preview ? Math.min(1, 900 / Math.max(width, height)) : 1;
  canvas.width = Math.round(width * zoom);
  canvas.height = Math.round(height * zoom);
  const g = canvas.getContext("2d", { alpha: false });
  g.fillStyle = "#f6f3ec";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(zoom, zoom);
  g.imageSmoothingQuality = preview ? "medium" : "high";
  const k = width / PAPER;
  const left = MARGIN * k;
  const right = width - left;
  g.fillStyle = INK;
  g.font = `${102 * k}px Georgia, serif`;
  g.fillText(place || "OpenStreetDrive", left, 134 * k, width * 0.68);
  g.textAlign = "right";
  g.fillStyle = RUST;
  g.font = `bold ${34 * k}px monospace`;
  g.fillText(`CONTACT SHEET  /  ${number(items.length)}`, right, 130 * k);

  for (const [i, item] of items.entries()) {
    const { x, y, width: w, height: h } = frames[i];
    const bitmap = item.blob && typeof createImageBitmap === "function" ? await createImageBitmap(item.blob) : null;
    try {
      if (!bitmap) await item.image.decode();
      signal?.throwIfAborted();
      g.drawImage(bitmap ?? item.image, x, y, w, h);
    } finally {
      bitmap?.close();
    }
    const line = y + h + 49 * k;
    g.textAlign = "left";
    g.fillStyle = RUST;
    g.font = `bold ${32 * k}px monospace`;
    g.fillText(number(i + 1), x, line, w);
    let end = x + w;
    if (item.time && w > 240 * k) {
      g.fillStyle = INK;
      g.textAlign = "right";
      g.font = `${30 * k}px monospace`;
      g.fillText(item.time, end, line);
      end -= g.measureText(item.time).width + 20 * k;
    }
    const start = x + 60 * k;
    g.fillStyle = "#c9c5ba";
    if (end > start) g.fillRect(start, line - 11 * k, end - start, 2 * k);
  }

  const foot = height - (76 + Math.max(0, credits.length - 1) * LINE) * k;
  g.fillStyle = INK;
  g.textAlign = "left";
  g.font = `${32 * k}px system-ui, sans-serif`;
  credits.forEach((text, i) => g.fillText(text, left, foot + i * LINE * k, width * 0.73));
  g.textAlign = "right";
  g.font = `bold ${34 * k}px system-ui, sans-serif`;
  g.fillText("OpenStreetDrive", right, foot);
  return layout;
}
