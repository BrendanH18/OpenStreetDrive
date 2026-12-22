// The one way every flat map of a neighbourhood is drawn: the driving map and the full map (minimap.js),
// and Explore's city map and its tiles (ui/explorer.js). Water, parks, buildings, streets by size, rail,
// lights and stops, the names along the streets, and the route in the colour it has on the road
// (overlays.js): a thin sky-blue line that gives way to chevrons where it turns.
//
// The shapes are kept as paths in metres, once per map, and drawn through a view: `scale` pixels a metre,
// with the world's origin at (ox, oy) in CSS pixels and north up. Nothing here reads or writes the world.
import { headingAt, pointAt, roadRank } from "../map/mapdata.js";

// The map's colours. Each follows a CSS token (hud.css's --map-* and the accent and status tokens), so
// the light HUD theme recolours the map; these are the dark values, used where styles cannot be read.
export const MAP_PALETTE = Object.freeze({
  ground: "#11151c",
  land: "#171d26",
  building: "#1c222c",
  park: "#253b31",
  parkText: "#8fb8a0",
  water: "#213b51",
  waterText: "#86b1d3",
  shore: "#325979",
  casing: "#0f141b",
  minor: "#3a4250",
  major: "#586275",
  rail: "#b29479",
  junction: "#e0b33c",
  traffic: "#ffd166",
  transit: "#38d9f5",
  emergency: "#ff4fd8",
  bike: "#9be564",
  route: "#4cc2ff",
  routeHalo: "#11263b",
  routeDone: "#3d6d8a",
  destination: "#57d27f",
  ego: "#4cc2ff",
  egoOutline: "#102530",
  text: "#d6e2ea",
  chip: "rgba(11, 14, 19, 0.72)",
  halo: "rgba(11, 14, 19, 0.85)",
});
const PALETTE_TOKENS = Object.freeze({
  ground: "--map-ground",
  land: "--map-land",
  building: "--map-building",
  park: "--map-park",
  parkText: "--map-park-text",
  water: "--map-water",
  waterText: "--map-water-text",
  shore: "--map-shore",
  casing: "--map-casing",
  minor: "--map-minor",
  major: "--map-major",
  rail: "--map-rail",
  junction: "--map-junction",
  traffic: "--map-traffic",
  transit: "--map-transit",
  emergency: "--map-emergency",
  bike: "--map-bike",
  route: "--accent",
  routeHalo: "--map-route-halo",
  routeDone: "--map-route-done",
  destination: "--good",
  ego: "--accent",
  text: "--map-text",
  chip: "--map-chip",
  halo: "--map-halo",
});

// The palette from a computed style (getPropertyValue), falling back to MAP_PALETTE for each unset token.
export function readPalette(style) {
  const palette = { ...MAP_PALETTE };
  for (const [name, token] of Object.entries(PALETTE_TOKENS)) {
    const value = style?.getPropertyValue?.(token)?.trim();
    if (value) palette[name] = value;
  }
  return palette;
}

// ---- Views

// The view that shows `extent` ([west, south, east, north], metres) whole inside a `width` by `height`
// picture, clear of `insets` at its edges.
export function fitView([x0, y0, x1, y1], width, height, { left = 0, top = 0, right = 0, bottom = 0 } = {}) {
  const w = Math.max(1, width - left - right),
    h = Math.max(1, height - top - bottom);
  const scale = Math.min(w / Math.max(1, x1 - x0), h / Math.max(1, y1 - y0));
  return {
    scale,
    ox: left + w / 2 - ((x0 + x1) / 2) * scale,
    oy: top + h / 2 + ((y0 + y1) / 2) * scale,
    width,
    height,
  };
}
export const toPixels = (view, [x, y]) => [view.ox + x * view.scale, view.oy - y * view.scale];
export const toMetres = (view, [px, py]) => [(px - view.ox) / view.scale, (view.oy - py) / view.scale];
// The view zoomed by `factor` about a pixel, which keeps its place.
export function zoomView(view, factor, [px, py]) {
  return {
    ...view,
    scale: view.scale * factor,
    ox: px + (view.ox - px) * factor,
    oy: py + (view.oy - py) * factor,
  };
}

// ---- Layers

const RANK_WIDTH = [7, 8, 11, 14, 16]; // metres of asphalt a street of each rank is drawn with, if it has no width
const BLOCK_M = 320; // buildings are kept by blocks this wide, so a close view leaves out the rest
const kept = new WeakMap();

function trace(path, points, close = false) {
  let down = false;
  for (const point of points ?? []) {
    if (!Number.isFinite(point?.[0]) || !Number.isFinite(point[1])) {
      down = false;
      continue;
    }
    if (down) path.lineTo(point[0], point[1]);
    else path.moveTo(point[0], point[1]);
    down = true;
  }
  if (close && down) path.closePath();
}

// An area as its own path, since two can overlap: its outline, less any holes in it.
function shape(rings) {
  const path = new Path2D();
  for (const ring of rings ?? []) trace(path, ring, true);
  return path;
}

// A street is drawn once, however many ways it is driven; streets of one size share a path.
function addStreet(streets, rank, width, pts) {
  const key = `${rank}|${width}`;
  if (!streets.has(key)) streets.set(key, { rank, width, path: new Path2D() });
  trace(streets.get(key).path, pts);
}

// The layers of a loaded map (MapData), made the first time it is drawn.
export function mapLayers(map) {
  if (kept.has(map)) return kept.get(map);
  const shore = new Path2D();
  const layers = { water: [], parks: [], shore, quays: new Path2D(), buildings: [], streets: [], rail: null };
  layers.signals = [...(map.intersections?.values?.() ?? [])].map(({ x, y }) => [x, y]);
  layers.stops = (map.transit?.stops ?? []).map(({ x, y }) => [x, y]);
  for (const area of map.parks ?? []) {
    if (area.closed) (area.kind === "water" ? layers.water : layers.parks).push(shape(area.rings));
    for (const line of area.lines ?? []) trace(shore, line);
  }
  for (const sea of map.coast?.sea ?? []) layers.water.push(shape([sea.outer, ...(sea.holes ?? [])]));
  for (const pier of map.coast?.piers ?? []) trace(layers.quays, pier.ring, true);
  for (const line of map.coast?.shores ?? []) trace(shore, line.pts);
  const blocks = new Map();
  for (const { pts } of map.pack?.buildings ?? []) {
    if (!pts?.length) continue;
    const [i, j] = [Math.floor(pts[0][0] / BLOCK_M), Math.floor(pts[0][1] / BLOCK_M)];
    const key = `${i},${j}`;
    // (a building can reach past its block: the box has room for one)
    if (!blocks.has(key))
      blocks.set(key, {
        box: [(i - 0.4) * BLOCK_M, (j - 0.4) * BLOCK_M, (i + 1.4) * BLOCK_M, (j + 1.4) * BLOCK_M],
        path: new Path2D(),
      });
    trace(blocks.get(key).path, pts, true);
  }
  layers.buildings = [...blocks.values()];
  const streets = new Map(),
    seen = new Set();
  for (const edge of map.edges?.values?.() ?? []) {
    const ends = edge.from === undefined ? null : [edge.from, edge.to].map(String).sort().join("|");
    const id = ends && `${ends}|${edge.name}|${Math.round(edge.length ?? 0)}`;
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const rank = roadRank(edge);
    addStreet(streets, rank, Math.max(4, Math.round(edge.width || RANK_WIDTH[rank] || 8)), edge.pts);
  }
  // (main streets are drawn last, over the side streets that meet them)
  layers.streets = [...streets.values()].sort((a, b) => a.rank - b.rank || a.width - b.width);
  if (map.rail?.tracks?.length) {
    layers.rail = new Path2D();
    for (const track of map.rail.tracks) trace(layers.rail, track.pts);
  }
  layers.names = namesOf(map);
  kept.set(map, layers);
  return layers;
}

// The same layers from the city catalogue's outline of a map (/api/maps), before the map itself is here.
export function sketchLayers(entry) {
  if (kept.has(entry)) return kept.get(entry);
  const streets = new Map();
  for (const road of Array.isArray(entry.preview) ? entry.preview : [])
    if (Array.isArray(road?.pts)) addStreet(streets, road.major ? 3 : 1, road.major ? 13 : 8, road.pts);
  const layers = {
    water: (entry.water ?? []).map((ring) => shape([ring])),
    parks: (entry.parks ?? []).map((ring) => shape([ring])),
    shore: null,
    quays: null,
    buildings: [],
    streets: [...streets.values()].sort((a, b) => a.rank - b.rank),
    rail: null,
    signals: [],
    stops: [],
    names: [],
  };
  kept.set(entry, layers);
  return layers;
}

// ---- Names

const SHORT = [
  [/\bAvenue\b/g, "Ave"],
  [/\bStreet\b/g, "St"],
  [/\bBoulevard\b/g, "Blvd"],
  [/\bDrive\b/g, "Dr"],
  [/\bRoad\b/g, "Rd"],
  [/\bCrescent\b/g, "Cres"],
  [/\bPlace\b/g, "Pl"],
  [/\b(West|East|North|South)\b/g, (word) => word[0]],
];
// A street's name as a map prints it: "W 4th Ave" (a name that is all such words keeps them).
export function shortStreet(name) {
  const short = SHORT.reduce((text, [word, by]) => text.replace(word, by), String(name ?? "")).trim();
  return /[^\s]{4,}|\d/.test(short) ? short : String(name ?? "");
}

// What there is to name: each street as the longest runs it can be written along, then parks and water.
function namesOf(map) {
  const runs = new Map();
  for (const edge of map.edges?.values?.() ?? []) {
    if (!edge.name || !edge.pts?.length || edge.from === undefined) continue;
    const list = runs.get(edge.name) ?? runs.set(edge.name, []).get(edge.name);
    const [a, b] = [String(edge.from), String(edge.to)];
    if (!list.some((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a)))
      list.push({ a, b, pts: edge.pts, rank: roadRank(edge) });
  }
  const names = [];
  for (const [name, list] of runs) {
    // (join each block to the next that goes on from it, straightest first come)
    while (list.length) {
      const run = list.pop();
      let grown = true;
      while (grown) {
        grown = false;
        for (let i = 0; i < list.length; i++) {
          const next = list[i];
          const flip = [...next.pts].reverse();
          if (next.a === run.b) [run.pts, run.b] = [[...run.pts, ...next.pts.slice(1)], next.b];
          else if (next.b === run.b) [run.pts, run.b] = [[...run.pts, ...flip.slice(1)], next.a];
          else if (next.b === run.a) [run.pts, run.a] = [[...next.pts.slice(0, -1), ...run.pts], next.a];
          else if (next.a === run.a) [run.pts, run.a] = [[...flip.slice(0, -1), ...run.pts], next.b];
          else continue;
          run.rank = Math.max(run.rank, next.rank);
          list.splice(i, 1);
          grown = true;
          break;
        }
      }
      const cum = [0];
      for (let i = 1; i < run.pts.length; i++)
        cum.push(cum[i - 1] + Math.hypot(run.pts[i][0] - run.pts[i - 1][0], run.pts[i][1] - run.pts[i - 1][1]));
      names.push({ kind: "street", text: shortStreet(name), rank: run.rank, pts: run.pts, cum, length: cum.at(-1) });
    }
  }
  names.sort((a, b) => b.rank - a.rank || b.length - a.length);
  for (const area of map.parks ?? []) {
    const ring = area.closed && area.name ? area.rings?.[0] : null;
    if (!ring || ring.length < 3) continue;
    let twice = 0,
      cx = 0,
      cy = 0;
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i],
        [bx, by] = ring[(i + 1) % ring.length];
      const cross = ax * by - bx * ay;
      twice += cross;
      cx += (ax + bx) * cross;
      cy += (ay + by) * cross;
    }
    const size = Math.abs(twice) / 2;
    if (size < 1500) continue;
    names.push({
      kind: area.kind === "water" ? "water" : "park",
      text: area.name,
      size,
      at: [cx / (3 * twice), cy / (3 * twice)],
    });
  }
  return names;
}

// Where names go in a view: { text, x, y, angle, size, kind }, none over another, streets along the
// street and never upside down. `width(text, size)` measures; `keep` are pixels ([x, y, r]) to stay off.
export function placeNames(names, view, width, { keep = [], insets = {}, most = 60 } = {}) {
  const { left = 0, top = 0, right = 0, bottom = 0 } = insets;
  const taken = [...keep];
  const placed = [];
  const inside = (x, y, pad) =>
    x - pad > left && x + pad < view.width - right && y - pad > top && y + pad < view.height - bottom;
  // (a line of text is a row of discs: cheap, and true at any angle)
  const discs = (x, y, angle, half, r) => {
    const n = Math.max(1, Math.ceil(half / r));
    return Array.from({ length: 2 * n + 1 }, (_, i) => {
      const along = ((i - n) / n) * half;
      return [x + Math.cos(angle) * along, y + Math.sin(angle) * along, r];
    });
  };
  const free = (row) => row.every(([x, y, r]) => taken.every(([tx, ty, tr]) => Math.hypot(x - tx, y - ty) > r + tr));
  const put = (name, x, y, angle, size, half) => {
    const row = discs(x, y, angle, half, size * 0.62);
    if (!inside(x, y, Math.abs(Math.cos(angle)) * half + 2) || !free(row)) return false;
    taken.push(...row);
    placed.push({ text: name.text, kind: name.kind, rank: name.rank ?? 0, x, y, angle, size });
    return true;
  };
  for (const name of names) {
    if (placed.length >= most) break;
    if (name.kind !== "street") {
      const across = Math.sqrt(name.size) * view.scale;
      const size = name.kind === "water" ? 12 : 11;
      const half = width(name.text, size) / 2;
      if (across < 34 || half * 2 > across * 2.4) continue;
      put(name, ...toPixels(view, name.at), 0, size, half);
      continue;
    }
    const size = name.rank >= 3 ? 12 : name.rank === 2 ? 11.5 : 11;
    const text = width(name.text, size),
      reach = (text + 14) / view.scale; // metres of street the name needs
    if (reach > name.length || (name.rank < 2 && view.scale < 0.3)) continue;
    // Tries from the middle outward; a long street is named again where there is room.
    const step = Math.max(12, 26 / view.scale);
    const spots = [];
    for (let s = reach / 2; s <= name.length - reach / 2; s += step) spots.push(s);
    spots.sort((a, b) => Math.abs(a - name.length / 2) - Math.abs(b - name.length / 2));
    const at = [];
    for (const s of spots) {
      if (at.length >= 2 || at.some((other) => Math.abs(other - s) * view.scale < 420)) continue;
      const a = pointAt(name.pts, name.cum, s - reach / 2),
        b = pointAt(name.pts, name.cum, s + reach / 2),
        m = pointAt(name.pts, name.cum, s);
      const chord = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const bow = Math.abs((b[0] - a[0]) * (a[1] - m[1]) - (a[0] - m[0]) * (b[1] - a[1])) / chord;
      if (bow * view.scale > 3 || chord < reach * 0.97) continue;
      let angle = -Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (angle > Math.PI / 2 - 0.02) angle -= Math.PI;
      if (angle <= -Math.PI / 2 - 0.02) angle += Math.PI;
      const [x, y] = toPixels(view, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      if (put(name, x, y, angle, size, text / 2)) at.push(s);
    }
  }
  return placed;
}

const FONT = "system-ui, -apple-system, sans-serif";

function paintNames(c, layers, view, palette, options) {
  const measured = new Map();
  const weight = 600;
  const width = (text, size) => {
    const key = `${size}|${text}`;
    if (!measured.has(key)) {
      c.font = `${weight} ${size}px ${FONT}`;
      measured.set(key, c.measureText?.(text)?.width ?? text.length * size * 0.55);
    }
    return measured.get(key);
  };
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineJoin = "round";
  for (const name of placeNames(layers.names, view, width, options)) {
    c.save();
    c.translate(name.x, name.y);
    c.rotate(name.angle);
    c.font = `${weight} ${name.size}px ${FONT}`;
    c.lineWidth = 3.5;
    c.strokeStyle = palette.halo;
    c.strokeText(name.text, 0, 0.5);
    c.globalAlpha = name.kind === "street" && name.rank < 2 ? 0.78 : 1;
    c.fillStyle = name.kind === "park" ? palette.parkText : name.kind === "water" ? palette.waterText : palette.text;
    c.fillText(name.text, 0, 0.5);
    c.restore();
  }
}

// ---- Drawing

// How wide a street is drawn, in pixels: its asphalt, and never so thin that the network breaks up.
export const streetPixels = (rank, width, scale) =>
  Math.max(rank >= 3 ? 2.2 : rank === 2 ? 1.6 : 1, width * scale * 0.8);

// Everything but the traffic and the route. `ratio` is device pixels a CSS pixel. `land` ([w, s, e, n]) is
// the ground the map covers, or nothing for an open ground, and `frame` is all that is drawn of the rest.
// `names` turns the names on, off the pixels in `keep` ([x, y, r]) and clear of `insets`.
export function paintStreets(
  c,
  layers,
  view,
  palette = MAP_PALETTE,
  { ratio = 1, land = null, frame = null, names = false, marks = true, keep = [], insets = {} } = {},
) {
  const { scale } = view;
  const near = toMetres(view, [0, view.height]),
    far = toMetres(view, [view.width, 0]);
  c.save();
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.fillStyle = palette.ground;
  c.fillRect(0, 0, view.width, view.height);
  c.setTransform(ratio * scale, 0, 0, -ratio * scale, ratio * view.ox, ratio * view.oy);
  if (frame) {
    c.beginPath();
    c.rect(frame[0], frame[1], frame[2] - frame[0], frame[3] - frame[1]);
    c.clip();
  }
  if (land) {
    c.beginPath();
    c.rect(land[0], land[1], land[2] - land[0], land[3] - land[1]);
    c.fillStyle = palette.land;
    c.fill();
  }
  c.fillStyle = palette.park;
  for (const path of layers.parks) c.fill(path, "evenodd");
  c.fillStyle = palette.water;
  for (const path of layers.water) c.fill(path, "evenodd");
  if (layers.shore) {
    c.strokeStyle = palette.shore;
    c.lineWidth = 1.5 / scale;
    c.stroke(layers.shore);
  }
  c.fillStyle = palette.building;
  if (layers.quays) c.fill(layers.quays);
  for (const { box, path } of layers.buildings)
    if (box[0] < far[0] && box[2] > near[0] && box[1] < far[1] && box[3] > near[1]) c.fill(path);
  c.lineCap = "round";
  c.lineJoin = "round";
  // A dark edge lifts the streets off the ground once they are wide enough to have one.
  c.strokeStyle = palette.casing;
  for (const { rank, width, path } of layers.streets) {
    const px = streetPixels(rank, width, scale);
    if (px < 2.4) continue;
    c.lineWidth = (px + 2) / scale;
    c.stroke(path);
  }
  for (const { rank, width, path } of layers.streets) {
    c.strokeStyle = rank >= 2 ? palette.major : palette.minor;
    c.lineWidth = streetPixels(rank, width, scale) / scale;
    c.stroke(path);
  }
  if (layers.rail) {
    c.strokeStyle = palette.rail;
    c.lineWidth = 1 / scale;
    c.lineCap = "butt";
    c.setLineDash([2 / scale, 3 / scale]);
    c.stroke(layers.rail);
    c.setLineDash([]);
  }
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (marks) {
    const spot = (points, colour, draw) => {
      c.fillStyle = colour;
      c.beginPath();
      for (const point of points) {
        const [x, y] = toPixels(view, point);
        if (x > -8 && y > -8 && x < view.width + 8 && y < view.height + 8) draw(x, y);
      }
      c.fill();
    };
    const r = Math.min(3, Math.max(1.6, scale * 2.4));
    if (scale >= 0.55)
      spot(layers.stops, palette.transit, (x, y) => c.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6));
    spot(layers.signals, palette.junction, (x, y) => {
      c.moveTo(x + r, y);
      c.arc(x, y, r, 0, Math.PI * 2);
    });
  }
  if (names) paintNames(c, layers, view, palette, { keep, insets });
  c.restore();
}

// ---- The route

export const CHEVRON = Object.freeze({ first: 11, every: 7, count: 3, reach: 4.6, end: 31 });

// The line and the chevrons of a route in a view, in pixels: each stretch of line between turns, and each
// chevron's tip and heading (radians, screen axes: y down). `turns` are metres along the route.
export function routeStrokes(pts, cum, turns, view, from = 0) {
  const total = cum.at(-1);
  const px = 1 / view.scale; // metres a pixel
  const lines = [],
    chevrons = [];
  let s = Math.max(0, Math.min(total, from));
  const line = (a, b) => {
    if (b - a < px) return;
    const out = [pointAt(pts, cum, a)];
    for (let i = 0; i < pts.length; i++) if (cum[i] > a && cum[i] < b) out.push(pts[i]);
    out.push(pointAt(pts, cum, b));
    lines.push(out.map((point) => toPixels(view, point)));
  };
  for (const [i, at] of turns.entries()) {
    const next = Math.min(total, turns[i + 1] ?? Infinity);
    // (turns so close that the chevrons would run into the next one, or the end, keep a plain line)
    if (at < s || next - at < (CHEVRON.end + 8) * px) continue;
    line(s, at + 3 * px);
    for (let k = 0; k < CHEVRON.count; k++) {
      const tip = at + (CHEVRON.first + k * CHEVRON.every) * px;
      const [x, y] = toPixels(view, pointAt(pts, cum, tip));
      chevrons.push([x, y, -headingAt(pts, cum, tip)]);
    }
    s = at + CHEVRON.end * px;
  }
  line(s, total);
  return { lines, chevrons };
}

// Draws a route's strokes, in the pixels they were worked out in: the line over its dark edge.
export function paintRoute(c, { lines, chevrons }, palette, { width = 3.5, colour = palette.route } = {}) {
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  const path = new Path2D();
  for (const line of lines) trace(path, line);
  const heads = new Path2D();
  for (const [x, y, angle] of chevrons) {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const back = CHEVRON.reach * 0.8;
    const arm = (side) => [x - back * cos - side * CHEVRON.reach * sin, y - back * sin + side * CHEVRON.reach * cos];
    trace(heads, [arm(-1), [x, y], arm(1)]);
  }
  c.strokeStyle = palette.routeHalo;
  c.lineWidth = width + 3;
  c.stroke(path);
  c.lineWidth = width + 2;
  c.stroke(heads);
  c.strokeStyle = colour;
  c.lineWidth = width;
  c.stroke(path);
  c.lineWidth = Math.max(2, width * 0.7);
  c.stroke(heads);
  c.restore();
}
