// Behind the title while the street is being built: the neighbourhood's own streets, seen from above and
// behind in the dark, lighting up as the street gets there. Two pictures drawn once from the map the page
// has already fetched; only the lit one's opacity changes after that (css/lab.css, --lit).
import { h } from "../common.js";
import { roadRank } from "../map/mapdata.js";

const TILT = 0.62, // rad the view looks down
  HEIGHT = 1.15, // above the ground and back from the middle, in half map widths
  BACK = 1.75;

// Where a point of the map lies on a screen `w` by `h`, and how far off it is.
export function backdropPoint(x, y, [x0, y0, x1, y1], w, tall) {
  const half = Math.max(x1 - x0, y1 - y0, 1) / 2;
  const u = (x - (x0 + x1) / 2) / half,
    v = (y - (y0 + y1) / 2) / half + BACK;
  const off = v * Math.cos(TILT) + HEIGHT * Math.sin(TILT);
  const down = HEIGHT * Math.cos(TILT) - v * Math.sin(TILT);
  // The words are on the left of a wide screen and along the bottom of a tall one.
  const wide = w > tall;
  const lens = (wide ? 0.82 : 1.05) * Math.max(w * 0.8, tall);
  return [(wide ? 0.66 : 0.5) * w + (lens * u) / off, (wide ? 0.52 : 0.34) * tall + (lens * down) / off, off];
}

// How far the street has got (0 to 1), for the line across the top of `page` and the streets behind it. Each change
// costs the page a frame, and one that fills the window for the streets, so the line moves in hundredths and the
// streets brighten in steps of four of them, too small to see. Returns whether it has moved.
export function showDone(page, done) {
  const percent = Math.floor(done * 100 + 1e-6);
  const line = String(percent / 100);
  if (page.style.getPropertyValue("--done") === line) return false;
  page.style.setProperty("--done", line);
  page.style.setProperty("--lit", String((percent - (percent % 4)) / 100));
  return true;
}

export function drawStreets(root, pack) {
  if (!Array.isArray(pack?.edges) || !Array.isArray(pack.extent)) return;
  const w = root.clientWidth || innerWidth,
    tall = root.clientHeight || innerHeight;
  const sharp = Math.min(devicePixelRatio || 1, 1.5);
  const style = getComputedStyle(root);
  // Streets that cost one line each, in a few widths: main roads over side streets, near over far.
  const bands = new Map();
  for (const edge of pack.edges) {
    if (!Array.isArray(edge.pts) || edge.pts.length < 2) continue;
    const main = roadRank(edge) >= 2;
    const points = edge.pts.map(([x, y]) => backdropPoint(x, y, pack.extent, w, tall));
    const near = Math.round((3.6 - points[0][2]) * 2);
    const key = `${main ? 1 : 0}${near}`;
    if (!bands.has(key)) bands.set(key, { main, near, path: new Path2D() });
    const { path } = bands.get(key);
    points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  }
  const paint = (name, colour, strength) => {
    const canvas = h("canvas", { class: name, width: Math.round(w * sharp), height: Math.round(tall * sharp) });
    const ctx = canvas.getContext("2d");
    if (!ctx) return canvas;
    ctx.scale(sharp, sharp);
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = colour;
    for (const { main, near, path } of bands.values()) {
      ctx.globalAlpha = Math.max(0.05, Math.min(1, (0.35 + near * 0.12) * strength * (main ? 1.6 : 1)));
      ctx.lineWidth = Math.max(0.6, (main ? 2.6 : 1.1) * (0.5 + near * 0.18));
      ctx.stroke(path);
    }
    return canvas;
  };
  root.replaceChildren(
    paint("streets-dark", style.getPropertyValue("--faint").trim() || "gray", 0.42),
    paint("streets-lit", style.getPropertyValue("--accent").trim() || "white", 0.8),
  );
}
