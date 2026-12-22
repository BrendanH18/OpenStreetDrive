// The small picture of each drive in the library: the situation seen from above, drawn as SVG from the
// challenge's own data. Its hazard chooses the scene; its weather and time of day choose the light. The
// driven car and its way through are blue, always travelling left to right in the right-hand lane; amber
// marks what to watch, red what to leave alone. No image files and no page, so Node can check every one
// (scripts/test_challenge_art.mjs).
import { isNight } from "../lab/challenge-config.js";

export { isNight };
export const ART_WIDTH = 320,
  ART_HEIGHT = 180;

const YOU = "#4cc2ff",
  WATCH = "#ffc24d",
  STOP = "#ff6b6b",
  GO = "#57d27f",
  WHITE = "#eef4fa",
  INK = "#0b1119";

// Lane centres: your lane and the oncoming one on a two-lane street; the kerb and middle lanes each way
// on a wider one. A crossing street runs up the picture at CROSS, traffic going up it on its right.
const E = 104,
  W = 76;
const E_KERB = 124,
  E_MID = 101,
  W_MID = 79,
  W_KERB = 56;
const CROSS = 212,
  UP = CROSS + 14,
  DOWN = CROSS - 14,
  LINE = 178;

const DAY = {
  ground: "#1b2a30",
  lot: "#22343a",
  house: ["#34434f", "#3b4954", "#303f4d", "#3a4650"],
  ridge: "#4a5a67",
  tree: ["#2c5148", "#2a4b45", "#33584a"],
  walk: "#55636f",
  road: "#3a4653",
  paint: "#c3cfda",
  centre: "#d0ab55",
  car: ["#93a3b2", "#7f90a1", "#a7b4c0", "#76879a"],
};
const NIGHT = {
  ground: "#0e161d",
  lot: "#111b23",
  house: ["#1a242e", "#1d2832", "#18222c", "#1e2831"],
  ridge: "#27333f",
  tree: ["#142824", "#122521", "#162b25"],
  walk: "#2b3641",
  road: "#1d2731",
  paint: "#8796a4",
  centre: "#95793b",
  car: ["#64727f", "#586673", "#6d7a87", "#505e6b"],
};
const SNOW = {
  ground: "#a9b9c8",
  lot: "#b6c4d1",
  house: ["#6f8091", "#788999", "#68798a", "#738494"],
  ridge: "#d5dfe8",
  tree: ["#7d9095", "#87999d", "#74888d"],
  walk: "#c5d1dc",
  road: "#71818f",
  paint: "#b9c6d2",
  centre: "#a99a71",
  car: ["#3f4e5d", "#4a5a69", "#384755", "#53626f"],
};

const n = (v) => Math.round(v * 10) / 10;
const rect = (x, y, w, h, fill, extra = "") =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}" ${extra}/>`;
const circle = (x, y, r, fill, extra = "") => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" ${extra}/>`;
const ellipse = (x, y, rx, ry, fill, extra = "") =>
  `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}" ${extra}/>`;
const shape = (d, fill, extra = "") => `<path d="${d}" fill="${fill}" ${extra}/>`;
const stroke = (d, colour, width, extra = "") =>
  `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round" ${extra.includes("linecap") ? "" : 'stroke-linecap="round" '}${extra}/>`;
const at = (x, y, turn, body, scale = 1) =>
  `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(turn)})${scale === 1 ? "" : ` scale(${scale})`}">${body}</g>`;
const words = (x, y, size, fill, text) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="${fill}">${text}</text>`;

// A stream of numbers fixed by the drive's id: the houses and trees stay where they are between visits.
function numbers(id) {
  let state = 2166136261;
  for (const letter of id) state = Math.imul(state ^ letter.charCodeAt(0), 16777619) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Actors, drawn at the origin facing right

function car(x, y, turn, colour, { long = 36, wide = 16, signal = null, hazards = false, braking = false } = {}) {
  const a = long / 2,
    b = wide / 2;
  const lamp = (lx, ly) => circle(lx, ly, 2.2, WATCH);
  return at(
    x,
    y,
    turn,
    [
      rect(-a + 1, -b + 2, long, wide, "#000", 'rx="5" opacity=".28"'),
      rect(-a, -b, long, wide, colour, 'rx="5"'),
      rect(a * 0.08, -b + 2, long * 0.17, wide - 4, INK, 'rx="2.5" opacity=".78"'),
      rect(-a * 0.76, -b + 2.5, long * 0.11, wide - 5, INK, 'rx="2" opacity=".6"'),
      rect(-a * 0.48, -b + 2.6, long * 0.26, wide - 5.2, "#fff", 'rx="2.5" opacity=".13"'),
      rect(a - 2.2, -b + 1.8, 2, 3.4, "#fff6d8", 'rx="1"'),
      rect(a - 2.2, b - 5.2, 2, 3.4, "#fff6d8", 'rx="1"'),
      rect(-a, -b + 1.6, 2.2, 4, braking ? "#ff4a4a" : "#a8434a", 'rx="1"'),
      rect(-a, b - 5.6, 2.2, 4, braking ? "#ff4a4a" : "#a8434a", 'rx="1"'),
      braking ? ellipse(-a - 3, 0, 9, b + 3, "#ff4a4a", 'opacity=".32"') : "",
      hazards || signal === "left" ? lamp(a - 3, -b) + lamp(-a + 3, -b) : "",
      hazards || signal === "right" ? lamp(a - 3, b) + lamp(-a + 3, b) : "",
    ].join(""),
  );
}
const you = (x, y, turn = 0, options) =>
  at(x, y, turn, rect(-21, -11, 42, 22, YOU, 'rx="8" opacity=".2"')) + car(x, y, turn, YOU, options);

function box(x, y, turn, colour, long, wide, roof, extra = "") {
  const a = long / 2,
    b = wide / 2;
  return at(
    x,
    y,
    turn,
    rect(-a + 1, -b + 2, long, wide, "#000", 'rx="3.5" opacity=".28"') +
      rect(-a, -b, long, wide, colour, 'rx="3.5"') +
      rect(a - 6, -b + 2, 4, wide - 4, INK, 'rx="1.5" opacity=".8"') +
      roof(a, b) +
      extra,
  );
}
const bus = (x, y, turn, colour = "#d7dee6", extra = "") =>
  box(
    x,
    y,
    turn,
    colour,
    74,
    20,
    (a, b) =>
      rect(-a + 6, -b + 4, 56, 12, "#000", 'rx="2" opacity=".12"') +
      rect(-12, -4, 14, 8, "#000", 'rx="1.5" opacity=".18"'),
    extra,
  );
const van = (x, y, turn, colour = "#dfe6ec", extra = "") =>
  box(x, y, turn, colour, 44, 19, (a, b) => rect(-a + 3, -b + 3, 26, 13, "#000", 'rx="2" opacity=".1"'), extra);
const lorry = (x, y, turn, colour, load, extra = "") =>
  box(x, y, turn, colour, 52, 20, (a, b) => rect(-a + 2, -b + 2, 34, 16, load, 'rx="2"'), extra);
const beacon = (x, y, colour = WATCH) => circle(x, y, 7, colour, 'opacity=".3"') + circle(x, y, 3, colour);

function person(x, y, turn = 0, colour = WATCH, scale = 1) {
  return at(
    x,
    y,
    turn,
    ellipse(0.8, 1.4, 4.4, 7.4, "#000", 'opacity=".3"') +
      ellipse(0, 0, 4.2, 7.2, colour) +
      circle(0.4, 0, 3.5, "#ffe9c9"),
    n(scale * 1.45),
  );
}
function bike(x, y, turn, colour = WATCH) {
  return at(
    x,
    y,
    turn,
    rect(-12, -1.2, 24, 2.4, INK, 'rx="1.2"') +
      rect(6, -5.5, 2, 11, INK, 'rx="1"') +
      ellipse(-1, 0, 4, 6.6, colour) +
      circle(1, 0, 3.4, "#ffe9c9"),
    1.35,
  );
}
const goose = (x, y, scale = 1) =>
  at(
    x,
    y,
    -90,
    ellipse(0, 0, 7, 4.4, "#c3ab8a") +
      rect(5, -1, 7, 2, "#14100c", 'rx="1"') +
      circle(12.4, 0, 2.2, "#14100c") +
      rect(-7, -1.6, 4, 3.2, "#f1ece2"),
    scale,
  );

// ---- Signs, signals and marks

const LAMPS = { red: STOP, amber: WATCH, green: GO };
function signal(x, y, lit, { arrow = false, scale = 1.25 } = {}) {
  const lamps = ["red", "amber", "green"].map((name, i) => {
    const on = lit === name;
    const cy = -9 + i * 9;
    if (!on) return circle(0, cy, 3.3, "#2a3440");
    return (
      circle(0, cy, 8, LAMPS[name], 'opacity=".3"') +
      (arrow
        ? stroke(`M3 ${cy}H-3M-0.6 ${cy - 2.6}L-3.2 ${cy}L-0.6 ${cy + 2.6}`, LAMPS[name], 1.7)
        : circle(0, cy, 3.7, LAMPS[name]))
    );
  });
  return at(
    x,
    y,
    0,
    rect(-7, -15, 14, 30, "#0b1016", 'rx="4" stroke="#6b7c8c" stroke-width="1"') + lamps.join(""),
    scale,
  );
}
const octagon = (r) =>
  `${Array.from({ length: 8 }, (_, i) => {
    const a = ((i + 0.5) * Math.PI) / 4;
    return `${i ? "L" : "M"}${n(r * Math.cos(a))} ${n(r * Math.sin(a))}`;
  }).join("")}Z`;
const stopSign = (x, y, r = 12) =>
  at(
    x,
    y,
    0,
    shape(octagon(r), "#d8343c", 'stroke="#fff" stroke-width="1.6"') + words(0, r * 0.26, r * 0.62, "#fff", "STOP"),
  );
const warning = (x, y, glyph, r = 14) =>
  at(
    x,
    y,
    0,
    rect(
      -r * 0.72,
      -r * 0.72,
      r * 1.44,
      r * 1.44,
      WATCH,
      `rx="2.5" transform="rotate(45)" stroke="${INK}" stroke-width="1"`,
    ) + glyph,
  );
const banned = (x, y, glyph, r = 13) =>
  at(
    x,
    y,
    0,
    rect(-r - 2, -r - 2, 2 * r + 4, 2 * r + 4, "#fff", 'rx="3"') +
      glyph +
      circle(0, 0, r - 1, "none", 'stroke="#d8343c" stroke-width="2.6"') +
      stroke(`M${n(-r * 0.66)} ${n(-r * 0.66)}L${n(r * 0.66)} ${n(r * 0.66)}`, "#d8343c", 2.6),
  );
const TURN_LEFT = stroke("M4 7V-1Q4 -4 1 -4H-6M-2.5 -8L-6.5 -4L-2.5 0", INK, 2.4);
const TURN_RIGHT = stroke("M-4 7V-1Q-4 -4 -1 -4H6M2.5 -8L6.5 -4L2.5 0", INK, 2.4);
const cone = (x, y) => circle(x, y, 4.6, "#c9551f") + circle(x, y, 3, "#ff8a3c") + circle(x, y, 1.3, "#fff");
const barricade = (x, y, turn = 90) =>
  at(
    x,
    y,
    turn,
    rect(-14, -3.5, 28, 7, "#fff", 'rx="1.5"') +
      [-12, -4, 4].map((dx) => shape(`M${dx} 3.5L${dx + 5} -3.5H${dx + 9}L${dx + 4} 3.5Z`, "#e0552c")).join(""),
  );
const zebra = (x, top, bottom, wide = 15) => {
  let bars = "";
  for (let y = top + 3; y < bottom - 3; y += 9) bars += rect(x - wide / 2, y, wide, 5, WHITE, 'opacity=".85"');
  return bars;
};
const zebraAcross = (y, left, right, tall = 13) => {
  let bars = "";
  for (let x = left + 3; x < right - 3; x += 9) bars += rect(x, y - tall / 2, 5, tall, WHITE, 'opacity=".85"');
  return bars;
};
const stopLine = (x, top, bottom) => rect(x - 1.6, top, 3.2, bottom - top, WHITE, 'opacity=".9"');
// The one thing to watch, ringed.
const watch = (x, y, r = 20) =>
  circle(x, y, r, WATCH, 'opacity=".14"') +
  circle(x, y, r, "none", `stroke="${WATCH}" stroke-width="1.8" opacity=".95"`);
// What you cannot see from here.
const hidden = (points) => shape(`M${points.map((p) => p.join(" ")).join("L")}Z`, "#000", 'opacity=".34"');

// A way through `points` with rounded corners, ending in an arrow head.
function way(points, colour, { width = 5, dash = null, head = true, opacity = 0.95, round = 16 } = {}) {
  let d = `M${points[0].join(" ")}`;
  const toward = (a, b, by) => {
    const far = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = Math.min(0.5, by / far);
    return [n(a[0] + (b[0] - a[0]) * t), n(a[1] + (b[1] - a[1]) * t)];
  };
  for (let i = 1; i < points.length - 1; i++) {
    const [before, here, after] = [points[i - 1], points[i], points[i + 1]];
    d += `L${toward(here, before, round).join(" ")}Q${here.join(" ")} ${toward(here, after, round).join(" ")}`;
  }
  const [from, end] = points.slice(-2);
  d += `L${end.join(" ")}`;
  const line = stroke(d, colour, width, `opacity="${opacity}"${dash ? ` stroke-dasharray="${dash}"` : ""}`);
  if (!head) return line;
  const s = width * 1.5;
  const turn = (Math.atan2(end[1] - from[1], end[0] - from[0]) * 180) / Math.PI;
  return (
    line +
    at(
      end[0],
      end[1],
      turn,
      shape(`M${n(s * 1.1)} 0L${n(-s * 0.7)} ${n(-s)}L${n(-s * 0.7)} ${n(s)}Z`, colour, `opacity="${opacity}"`),
    )
  );
}
const yourWay = (...points) => way(points, YOU);
// (to the stop line and no further, for now)
const yourStop = (...points) => {
  const [x, y] = points.at(-1);
  return way(points, YOU, { head: false }) + rect(x - 1.5, y - 10, 4.5, 20, YOU, 'rx="2"');
};
const theirWay = (...points) => way(points, WATCH, { width: 3.2, dash: "1 7" });
const noWay = (...points) => way(points, STOP, { width: 3.6, dash: "7 6" });
// The room there is, as a measure under the lane.
const room = (from, to, y) =>
  stroke(`M${from} ${y - 4}V${y + 4}M${from} ${y}H${to}M${to} ${y - 4}V${y + 4}`, WHITE, 1.6, 'opacity=".8"');

// ---- The street itself

const STREETS = {
  narrow: { top: 62, bottom: 118 },
  parking: { top: 46, bottom: 134 },
  wide: { top: 44, bottom: 136 },
};

function street(p, { kind = "narrow", cross = null, oneWay = false, sides = "houses", crossWide = 28 }, next) {
  const { top, bottom } = STREETS[kind];
  const left = CROSS - crossWide,
    right = CROSS + crossWide;
  const parts = [rect(0, 0, ART_WIDTH, ART_HEIGHT, p.ground)];
  const lots = (from, to, upper) => {
    if (sides === "water") return;
    const near = upper ? top - 10 : bottom + 10;
    if (sides === "park") {
      for (let x = from + 14; x < to; x += 34 + next() * 14)
        parts.push(
          circle(
            x,
            near + (upper ? -14 - next() * 14 : 14 + next() * 14),
            9 + next() * 5,
            p.tree[Math.floor(next() * 3)],
          ),
        );
      return;
    }
    const city = kind === "wide" || sides === "shops";
    for (let x = from + 4; x < to - 16; ) {
      const wide = Math.min(to - x - 4, city ? 46 + next() * 34 : 34 + next() * 12);
      const deep = city ? 60 : 26 + next() * 8;
      const back = city ? 2 : 9 + next() * 4;
      const y = upper ? near - back - deep : near + back;
      parts.push(rect(x, y, wide, deep, p.house[Math.floor(next() * 4)], 'rx="2"'));
      if (city)
        parts.push(
          rect(
            x + 4,
            upper ? y + 4 : y + 4,
            wide - 8,
            deep - 8,
            "none",
            `stroke="${p.ridge}" stroke-width="1" opacity=".5"`,
          ),
        );
      else {
        const mid = y + deep / 2;
        parts.push(stroke(`M${n(x + 7)} ${n(mid)}H${n(x + wide - 7)}`, p.ridge, 1.6));
        parts.push(circle(x + wide + 7, near + (upper ? -9 : 9), 6.5 + next() * 3, p.tree[Math.floor(next() * 3)]));
      }
      x += wide + (city ? 4 : 15);
    }
  };
  for (const upper of [true, false]) {
    if (cross) {
      lots(0, left - 10, upper);
      lots(right + 10, ART_WIDTH + 30, upper);
    } else lots(0, ART_WIDTH + 30, upper);
  }
  if (cross) parts.push(rect(left - 10, 0, right - left + 20, ART_HEIGHT, p.walk));
  parts.push(rect(0, top - 10, ART_WIDTH, bottom - top + 20, p.walk));
  if (cross) parts.push(rect(left, 0, right - left, ART_HEIGHT, p.road));
  parts.push(rect(0, top, ART_WIDTH, bottom - top, p.road));
  if (cross)
    // (rounded kerbs at the junction's corners)
    for (const [cx, cy, sweep] of [
      [left, top, `M${left - 10} ${top}H${left}V${top - 10}Q${left} ${top} ${left - 10} ${top}Z`],
      [right, top, `M${right + 10} ${top}H${right}V${top - 10}Q${right} ${top} ${right + 10} ${top}Z`],
      [left, bottom, `M${left - 10} ${bottom}H${left}V${bottom + 10}Q${left} ${bottom} ${left - 10} ${bottom}Z`],
      [right, bottom, `M${right + 10} ${bottom}H${right}V${bottom + 10}Q${right} ${bottom} ${right + 10} ${bottom}Z`],
    ])
      if (cx && cy) parts.push(shape(sweep, p.road));
  // Lines: yellow between two directions, broken white between lanes that go the same way.
  const across = (y, colour, dash) => {
    const line = (from, to) =>
      stroke(`M${from} ${y}H${to}`, colour, 1.8, dash ? `stroke-dasharray="${dash}" stroke-linecap="butt"` : "");
    parts.push(cross ? line(-6, left - 8) + line(right + 8, ART_WIDTH + 6) : line(-6, ART_WIDTH + 6));
  };
  if (oneWay) across(90, p.paint, "12 11");
  else across(90, p.centre, kind === "narrow" && !cross ? "14 10" : null);
  if (kind === "wide") {
    across((W_KERB + W_MID) / 2, p.paint, "12 11");
    across((E_KERB + E_MID) / 2 + 0.5, p.paint, "12 11");
  }
  if (cross) {
    const up = (from, to) =>
      stroke(
        `M${CROSS} ${from}V${to}`,
        cross === "one-way" ? p.paint : p.centre,
        1.8,
        cross === "one-way" ? 'stroke-dasharray="12 11" stroke-linecap="butt"' : "",
      );
    parts.push(up(-6, top - 8), up(bottom + 8, ART_HEIGHT + 6));
  }
  return parts.join("");
}

const parkedRow = (p, xs, y, turn = 0) => xs.map((x, i) => car(x, y, turn, p.car[(i + Math.round(x)) % 4])).join("");

// ---- One scene for each hazard. `under` lies on the road, `actors` stands on it and `over` is signs.
// `lights` lists where headlights shine from after dark: [x, y, turn].

const scenes = {
  "all-way": (p) => ({
    road: { cross: true },
    under: stopLine(LINE, 91, 118) + yourWay([150, E], [304, E]),
    actors:
      watch(UP, 146, 22) +
      car(UP, 146, -90, p.car[2]) +
      car(UP, 188, -90, p.car[1]) +
      car(268, W, 180, p.car[3], { signal: "left" }) +
      you(146, E),
    over: stopSign(162, 138) + stopSign(262, 42) + stopSign(164, 42, 9) + stopSign(262, 138, 9),
  }),
  "night-flash": (p) => ({
    road: { cross: true, sides: "shops" },
    under: stopLine(LINE, 91, 118) + yourStop([80, E], [172, E]) + theirWay([DOWN, 36], [DOWN, 128]),
    actors: watch(DOWN, 26, 20) + car(DOWN, 26, 90, p.car[2]) + car(UP, 160, -90, p.car[0]) + you(76, E),
    over: signal(158, 36, "red") + signal(258, 148, "amber"),
    lights: [
      [76, E, 0],
      [DOWN, 26, 90],
      [UP, 160, -90],
    ],
  }),
  amber: (p, d) => {
    const far = d.id !== "amber-clear";
    return {
      road: { kind: "wide", cross: true },
      under:
        stopLine(LINE, 91, 136) +
        (far
          ? yourStop([70, E_MID], [172, E_MID]) + room(86, 172, 146)
          : yourWay([164, E_MID], [306, E_MID]) + room(176, 184, 146)),
      actors: car(284, W_MID, 180, p.car[1]) + you(far ? 58 : 150, E_MID),
      over: signal(258, 29, "amber", { scale: 1.5 }),
    };
  },
  "two-way": (p) => ({
    road: { cross: true },
    under:
      stopLine(LINE, 91, 118) +
      yourStop([146, E], [172, E]) +
      hidden([
        [176, 110],
        [186, 180],
        [240, 180],
      ]) +
      theirWay([UP, 150], [UP, 40]),
    actors:
      rect(62, 128, 114, 60, p.house[1], `rx="2" stroke="${WATCH}" stroke-width="1.6"`) +
      rect(70, 136, 98, 60, "none", `stroke="${p.ridge}" opacity=".6"`) +
      watch(UP, 158, 21) +
      car(UP, 158, -90, p.car[2]) +
      you(144, E),
    over: stopSign(160, 40),
  }),
  "occluded-pedestrian": (p) => ({
    road: {},
    under:
      yourStop([70, E], [176, E]) +
      hidden([
        [86, 112],
        [196, 126],
        [250, 180],
        [190, 180],
      ]) +
      theirWay([206, 128], [206, 60]),
    actors:
      rect(92, 120, 104, 70, p.house[1], `rx="2" stroke="${WATCH}" stroke-width="1.6"`) +
      rect(100, 128, 88, 60, "none", `stroke="${p.ridge}" opacity=".6"`) +
      watch(206, 132) +
      person(206, 132, -90, WATCH, 1.2) +
      you(62, E),
  }),
  "hidden-left": (p) => ({
    road: { kind: "wide", cross: true },
    under:
      yourWay([150, E_MID], [UP, E_MID], [UP, 12]) +
      hidden([
        [216, 88],
        [244, 68],
        [320, 30],
        [320, 68],
      ]) +
      theirWay([296, W_KERB], [176, W_KERB]),
    actors:
      watch(294, W_KERB, 21) +
      car(296, W_KERB, 180, p.car[2]) +
      van(262, W_MID, 180) +
      you(146, E_MID, 0, { signal: "left" }),
    over: signal(156, 22, "green"),
  }),
  following: (p, d) =>
    d.id === "make-room"
      ? {
          road: { kind: "wide" },
          under:
            yourWay([80, E_KERB], [128, E_KERB]) +
            theirWay([120, E_MID], [150, E_MID], [184, E_KERB], [226, E_KERB]) +
            room(88, 158, 146),
          actors:
            watch(180, 114, 24) +
            car(178, 113, 20, p.car[2], { signal: "right" }) +
            car(284, E_MID, 0, p.car[1]) +
            car(256, W_MID, 180, p.car[3]) +
            you(62, E_KERB),
        }
      : {
          road: { kind: "parking" },
          under: yourWay([80, E], [140, E]) + room(84, 186, 122),
          actors:
            parkedRow(p, [40, 86, 262], 58, 180) +
            watch(212, E, 26) +
            car(212, E, 0, p.car[2], { braking: true }) +
            you(58, E),
        },
  "black-ice": (p) => ({
    road: { sides: "water" },
    under:
      rect(118, 0, 202, 52, "#23465c") +
      rect(118, 128, 202, 52, "#23465c") +
      [
        [140, 20],
        [196, 34],
        [250, 16],
        [160, 150],
        [226, 164],
        [282, 146],
      ]
        .map(([x, y]) => stroke(`M${x} ${y}q5 -4 10 0t10 0t10 0`, "#4f7d97", 1.6))
        .join("") +
      rect(118, 52, 202, 3, p.paint) +
      rect(118, 125, 202, 3, p.paint) +
      rect(118, 62, 3, 56, p.paint, 'opacity=".5"') +
      [
        [150, 98, 22, 8],
        [196, 84, 26, 9],
        [206, 110, 18, 6],
        [252, 98, 20, 8],
      ]
        .map(([x, y, rx, ry]) => ellipse(x, y, rx, ry, "#bfe4f7", 'opacity=".5"'))
        .join("") +
      yourStop([66, E], [214, E]),
    actors: car(252, E, 0, p.car[2], { braking: true }) + car(298, E, 0, p.car[0], { braking: true }) + you(56, E),
    over: warning(92, 34, [0, 60, 120].map((turn) => at(0, 0, turn, stroke("M0 -7V7", INK, 2))).join("")),
  }),
  "bus-lanes": (p) => ({
    road: { kind: "wide", cross: true },
    under:
      rect(0, 114, 184, 22, "#8a4b45", 'opacity=".85"') +
      [40, 130]
        .map((x) => stroke(`M${x - 6} ${E_KERB}L${x} ${E_KERB - 5}L${x + 6} ${E_KERB}L${x} ${E_KERB + 5}Z`, WHITE, 1.8))
        .join("") +
      yourWay([96, E_MID], [142, E_MID], [168, E_KERB], [DOWN, E_KERB], [DOWN, 168]),
    actors: bus(28, E_KERB, 0, "#d9b14a") + car(270, W_MID, 180, p.car[1]) + you(92, E_MID, 0, { signal: "right" }),
    over: signal(258, 22, "green"),
  }),
  bus: (p) => ({
    road: { kind: "parking" },
    under: yourStop([72, E], [118, E]) + theirWay([222, 112], [246, E], [306, E]),
    actors:
      parkedRow(p, [40, 86], 122) +
      parkedRow(p, [66, 150, 268], 58, 180) +
      bus(
        182,
        113,
        -4,
        "#d9b14a",
        circle(33, -10, 3.2, WATCH) + circle(-33, -10, 3.2, WATCH) + circle(33, -10, 7, WATCH, 'opacity=".35"'),
      ) +
      you(56, E),
    over: rect(230, 142, 18, 20, "#2f6fd0", 'rx="3"') + words(239, 156, 11, "#fff", "B"),
  }),
  ball: (p) => ({
    road: { kind: "parking" },
    under: yourStop([72, E], [140, E]) + theirWay([192, 146], [190, 112]),
    actors:
      parkedRow(p, [42, 90, 152, 238, 284], 122) +
      parkedRow(p, [70, 128, 216], 58, 180) +
      watch(194, 152) +
      person(194, 152, -100, WATCH, 1) +
      circle(189, 98, 6.5, "#ff7a45") +
      stroke("M184 95Q189 99 194 95", "#fff", 1.5) +
      you(56, E),
  }),
  collection: () => ({
    road: {},
    under: yourStop([72, E], [122, E]) + theirWay([150, 54], [150, 96]),
    actors:
      [
        [138, 52],
        [150, 48],
        [240, 52],
      ]
        .map(([x, y]) => rect(x - 4, y - 5, 9, 10, "#3f7f5c", 'rx="2"') + rect(x - 4, y - 5, 9, 3, "#5aa77b", 'rx="1"'))
        .join("") +
      watch(150, 80) +
      person(150, 80, 90, WATCH, 1.1) +
      lorry(204, E, 0, "#d8e0e7", "#4d8c69", beacon(20, 0)) +
      you(56, E),
  }),
  contraflow: (p) => ({
    road: { cross: "one-way", oneWay: true, kind: "narrow" },
    under:
      rect(222, 128, 18, 60, "#2f7a5a") +
      rect(222, 0, 18, 180, "#2f7a5a", 'opacity=".85"') +
      rect(220, 0, 2, 180, WHITE, 'opacity=".8"') +
      yourWay([96, E], [200, E], [200, 168]) +
      theirWay([231, 140], [231, 26]),
    actors: watch(231, 146, 18) + bike(231, 146, -90) + parkedRow(p, [40, 94], 72) + you(84, E, 0, { signal: "right" }),
  }),
  "crossing-guard": (p) => ({
    road: { sides: "houses" },
    under: zebra(202, 62, 118, 20) + yourStop([72, E], [170, E]) + theirWay([202, 122], [202, 60]),
    actors:
      watch(202, 142, 22) +
      person(194, 140, -90, "#7fd0ff", 0.85) +
      person(206, 146, -90, "#ff9f7a", 0.85) +
      person(213, 136, -90, WATCH, 0.85) +
      person(190, 110, -90, "#d8f04a", 1.3) +
      you(56, E) +
      car(270, W, 180, p.car[1]),
    over: stopSign(176, 122, 9),
  }),
  pull: (p) => ({
    road: { kind: "parking" },
    under: yourStop([72, E], [124, E]) + theirWay([196, 112], [224, E], [298, E]),
    actors:
      parkedRow(p, [44, 92, 136, 246, 290], 122) +
      parkedRow(p, [60, 210], 58, 180) +
      watch(186, 116, 25) +
      car(186, 116, -14, p.car[2], { signal: "left" }) +
      you(56, E),
  }),
  "cyclist-pass": (p) => ({
    road: { kind: "parking" },
    under: yourStop([72, E], [120, E]) + theirWay([256, W], [128, W]) + theirWay([166, 106], [212, 106]),
    actors:
      parkedRow(p, [32, 82, 130, 180, 232, 284], 122) +
      parkedRow(p, [116, 238], 58, 180) +
      watch(154, 106) +
      bike(154, 106, 0) +
      car(246, W, 180, p.car[2]) +
      car(296, W, 180, p.car[0]) +
      you(56, E),
  }),
  "high-beams": (p) => ({
    road: { sides: "houses" },
    under: yourWay([72, E], [150, E]),
    actors: watch(256, W, 25) + car(256, W, 180, p.car[2]) + car(204, E, 0, p.car[0]) + you(56, E),
    over: at(56, 34, 0, stroke("M6 -9Q16 0 6 9ZM0 -6L-11 -3M0 0H-12M0 6L-11 9", YOU, 2.4)),
    lights: [
      [56, E, 0],
      [204, E, 0],
      [256, W, 180],
    ],
  }),
  puddles: () => ({
    road: { sides: "shops" },
    under:
      ellipse(186, 111, 32, 8, "#7db4d6", 'opacity=".85"') +
      ellipse(182, 109, 18, 3.4, "#d5eefb", 'opacity=".6"') +
      ellipse(290, 112, 22, 6, "#7db4d6", 'opacity=".75"') +
      way(
        [
          [72, E],
          [136, E],
          [168, 92],
          [212, 92],
          [244, E],
          [306, E],
        ],
        YOU,
        { round: 20 },
      ),
    actors:
      watch(196, 130) +
      person(196, 130, 0, WATCH, 1.15) +
      [
        [172, 122],
        [180, 118],
        [212, 119],
        [220, 124],
      ]
        .map(([x, y]) => circle(x, y, 1.8, "#d5eefb"))
        .join("") +
      you(56, E),
  }),
  door: (p) => ({
    road: { kind: "parking" },
    under: yourStop([72, E], [104, E]) + theirWay([158, 108], [186, 88], [230, 88]),
    actors:
      parkedRow(p, [38, 86, 268], 122) +
      parkedRow(p, [92, 200], 58, 180) +
      watch(214, 110, 22) +
      car(214, 122, 0, p.car[2]) +
      at(222, 114, -58, rect(-16, -1.8, 17, 3.6, WATCH, 'rx="1.5"')) +
      bike(142, 108, 0) +
      you(56, E),
  }),
  "double-parked": (p) => ({
    road: { kind: "parking" },
    under:
      hidden([
        [78, 98],
        [170, 92],
        [320, 50],
        [320, 96],
      ]) +
      way(
        [
          [72, E],
          [104, E],
          [138, W],
          [214, W],
          [246, E],
          [306, E],
        ],
        YOU,
        { dash: "9 8", round: 20 },
      ),
    actors:
      parkedRow(p, [44, 92, 148, 214, 270], 122) +
      parkedRow(p, [60, 128], 58, 180) +
      watch(282, W, 24) +
      car(284, W, 180, p.car[2]) +
      van(
        176,
        E,
        0,
        "#dfe6ec",
        circle(19, -9, 2.8, WATCH) +
          circle(-19, -9, 2.8, WATCH) +
          circle(19, 9, 2.8, WATCH) +
          circle(-19, 9, 2.8, WATCH),
      ) +
      you(56, E),
  }),
  "work-zone": (p) => ({
    road: { sides: "shops" },
    under: yourStop([72, E], [116, E]) + rect(160, 92, 130, 26, "#4a3a2c", 'rx="4"') + theirWay([232, W], [128, W]),
    actors:
      [148, 172, 196, 220, 244, 268, 292].map((x, i) => cone(x, i ? 90 : 102)).join("") +
      at(
        228,
        107,
        0,
        rect(-22, -8, 34, 16, "#d99a2b", 'rx="3"') +
          rect(-12, -5, 12, 10, INK, 'rx="2" opacity=".7"') +
          stroke("M12 0H28", "#d99a2b", 4),
      ) +
      watch(138, 122) +
      person(138, 122, 180, "#ff8a3c", 1.2) +
      car(272, W, 180, p.car[2]) +
      you(56, E),
    over: stopSign(138, 146, 11),
  }),
  signal: (p) => ({
    road: { cross: true, sides: "houses" },
    under: stopLine(LINE, 91, 118) + yourStop([72, E], [128, E]) + room(76, 160, 128),
    actors: car(UP, 160, -90, p.car[2]) + you(56, E),
    over: signal(212, 34, null),
  }),
  officer: (p) => ({
    road: { kind: "wide", cross: true },
    under:
      stopLine(LINE, 91, 136) +
      yourStop([80, E_MID], [172, E_MID]) +
      theirWay([UP, 150], [UP, 26]) +
      theirWay([DOWN, 30], [DOWN, 160]),
    actors:
      car(UP, 164, -90, p.car[2]) +
      car(DOWN, 16, 90, p.car[1]) +
      watch(CROSS, 90, 22) +
      at(
        CROSS,
        90,
        0,
        stroke("M0 -4V-15M0 4V15", "#2c4a8c", 5) +
          circle(0, -16, 3.4, "#fff") +
          circle(0, 16, 3.4, "#fff") +
          ellipse(0, 0, 5.4, 9, "#2c4a8c") +
          circle(0, 0, 4.4, "#152a57") +
          circle(1.6, 0, 1.6, WATCH),
      ) +
      you(70, E_MID),
    over: signal(258, 20, "green"),
  }),
  "fresh-green": (p) => ({
    road: { kind: "narrow", cross: true, sides: "shops" },
    under: stopLine(LINE, 91, 118) + yourStop([140, E], [172, E]) + noWay([DOWN, 96], [DOWN, 160]),
    actors: watch(DOWN, 78, 24) + car(DOWN, 76, 90, p.car[2]) + you(144, E),
    over: signal(262, 36, "green", { scale: 1.5 }) + signal(162, 152, "red", { scale: 0.95 }),
  }),
  geese: () => ({
    road: { sides: "park" },
    under: yourStop([72, E], [146, E]) + theirWay([198, 64], [198, 30]),
    actors:
      watch(200, 92, 34) +
      goose(186, 74, 1.15) +
      goose(202, 82, 1.15) +
      goose(192, 95, 0.75) +
      goose(206, 101, 0.75) +
      goose(194, 109, 0.75) +
      goose(208, 116, 0.75) +
      you(56, E),
  }),
  "sun-glare": (p) => ({
    road: { kind: "wide", sides: "shops" },
    under: zebra(226, 44, 136, 18) + yourStop([72, E_MID], [150, E_MID]),
    actors: person(226, 118, -90, WATCH, 1.2) + car(140, W_MID, 180, p.car[1]) + you(56, E_MID),
    over: `<defs><radialGradient id="sun"><stop offset="0" stop-color="#fff3cf"/><stop offset=".18" stop-color="#ffdf8f" stop-opacity=".92"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient></defs>${circle(306, 90, 150, "url(#sun)")}${circle(306, 90, 22, "#fff6dc")}`,
  }),
  "junction-box": (p) => ({
    road: { cross: true, sides: "shops" },
    under:
      stopLine(LINE, 91, 118) +
      yourStop([80, E], [172, E]) +
      rect(185, 63, 54, 54, "none", `stroke="${WATCH}" stroke-width="2"`) +
      [0, 13.5, 27, 40.5]
        .map((o) =>
          stroke(
            `M${185 + o} 63L239 ${117 - o}M185 ${63 + o}L${239 - o} 117M${239 - o} 63L185 ${117 - o}M239 ${63 + o}L${185 + o} 117`,
            WATCH,
            1.2,
            'opacity=".8"',
          ),
        )
        .join(""),
    actors: car(260, E, 0, p.car[2], { braking: true }) + car(302, E, 0, p.car[0], { braking: true }) + you(70, E),
    over: signal(258, 36, "green"),
  }),
  "left-arrow": (p) => ({
    road: { kind: "wide", cross: true },
    under:
      stopLine(LINE, 91, 136) + yourStop([140, E_KERB], [172, E_KERB]) + theirWay([172, E_MID], [UP, E_MID], [UP, 14]),
    actors:
      car(100, E_MID, 0, p.car[1], { signal: "left" }) +
      car(152, E_MID, 0, p.car[2], { signal: "left" }) +
      you(148, E_KERB),
    over: signal(256, 22, "green", { arrow: true }) + signal(286, 22, "red"),
  }),
  "left-on-red": (p) => ({
    road: { cross: "one-way", oneWay: true, sides: "shops" },
    under: stopLine(LINE, 62, 118) + yourWay([150, W], [DOWN, W], [DOWN, 14]) + theirWay([UP, 142], [UP, 30]),
    actors:
      watch(UP, 152, 22) + car(UP, 152, -90, p.car[2]) + you(144, W, 0, { signal: "left" }) + car(96, E, 0, p.car[1]),
    over: signal(262, 34, "red", { scale: 1.4 }),
  }),
  "level-crossing": (p) => ({
    road: { sides: "park" },
    under:
      [184, 202].map((x) => rect(x - 1.6, 0, 3.2, 180, "#aeb9c4")).join("") +
      Array.from({ length: 13 }, (_, i) => rect(178, i * 15 + 2, 30, 4, "#6b5b4a", 'opacity=".7"')).join("") +
      [184, 202].map((x) => rect(x - 1.6, 0, 3.2, 180, "#c3cdd6")).join("") +
      yourStop([72, E], [160, E]),
    actors:
      watch(193, E, 17) +
      car(236, E, 0, p.car[2], { braking: true }) +
      car(280, E, 0, p.car[0], { braking: true }) +
      you(62, E),
    over: at(
      150,
      38,
      0,
      stroke("M-12 -12L12 12M12 -12L-12 12", "#c8323a", 8) + stroke("M-12 -12L12 12M12 -12L-12 12", "#fff", 5),
    ),
  }),
  emergency: (p) => ({
    road: { kind: "parking" },
    under: yourStop([152, E], [196, 120], [228, 121]) + theirWay([86, E], [130, 90], [300, 90]),
    actors:
      parkedRow(p, [40, 88], 122) +
      parkedRow(p, [70, 184, 268], 58, 180) +
      box(
        52,
        E,
        0,
        "#f3f6f9",
        46,
        19,
        (a) => rect(-a + 2, -1.6, 32, 3.2, "#e0552c"),
        beacon(8, -5, "#ff5252") + beacon(8, 5, "#5b8cff"),
      ) +
      you(140, E),
    over: stroke("M84 84q5 -8 0 -16M92 88q9 -12 0 -24", WATCH, 2.2, 'opacity=".9"'),
  }),
  outage: (p) => ({
    road: { cross: true, sides: "shops" },
    under: stopLine(LINE, 91, 118) + yourStop([140, E], [172, E]) + theirWay([UP, 128], [UP, 30]),
    actors: watch(UP, 146, 22) + car(UP, 146, -90, p.car[2]) + car(UP, 188, -90, p.car[1]) + you(140, E),
    over: signal(258, 34, null, { scale: 1.5 }) + stroke("M246 16L270 52", STOP, 2.6),
  }),
  roadside: (p) => ({
    road: { kind: "parking", oneWay: true },
    under:
      way(
        [
          [72, E],
          [116, E],
          [150, W],
          [306, W],
        ],
        YOU,
        { round: 20 },
      ) + [150, 164].map((x, i) => cone(x, 114 - i * 3)).join(""),
    actors:
      parkedRow(p, [38, 84], 122) +
      parkedRow(p, [58, 250], 58) +
      car(244, 122, 0, p.car[2], { hazards: true }) +
      lorry(192, 122, 0, "#d99a2b", "#8d6a2c", beacon(12, 0)) +
      watch(222, 108) +
      person(222, 108, 180, "#d8f04a", 1.1) +
      you(56, E),
  }),
  crosswalk: (p) => ({
    road: { kind: "wide" },
    under:
      zebra(208, 44, 136, 18) +
      yourStop([90, E_MID], [184, E_MID]) +
      hidden([
        [96, 106],
        [174, 114],
        [262, 126],
        [262, 180],
        [220, 150],
      ]) +
      theirWay([208, 122], [208, 58]),
    actors:
      watch(208, 128) +
      person(208, 128, -90, WATCH, 1.2) +
      car(170, E_KERB, 0, p.car[2], { braking: true }) +
      car(274, W_MID, 180, p.car[1]) +
      you(74, E_MID),
  }),
  "turn-restriction": (p) => ({
    road: { cross: true },
    under: noWay([170, 98], [UP, 98], [UP, 22]) + yourWay([90, E], [304, E]),
    actors: car(DOWN, 26, 90, p.car[1]) + you(76, E),
    over: banned(156, 32, TURN_LEFT, 16),
  }),
  tailgater: (p) => ({
    road: { kind: "wide" },
    under:
      way(
        [
          [160, E_MID],
          [186, E_MID],
          [222, E_KERB],
          [306, E_KERB],
        ],
        YOU,
        { round: 20 },
      ) + theirWay([152, E_MID], [306, E_MID]),
    actors:
      watch(94, E_MID, 25) +
      car(94, E_MID, 0, p.car[2]) +
      car(250, W_MID, 180, p.car[1]) +
      you(138, E_MID, 0, { signal: "right" }),
    over: signal(292, 22, "green", { scale: 0.95 }),
  }),
  snowbanks: (p) => ({
    road: { kind: "parking" },
    under:
      rect(134, 46, 186, 22, "#e8eff5") +
      rect(134, 112, 186, 22, "#e8eff5") +
      [140, 168, 200, 234, 262, 292, 316]
        .map(
          (x, i) =>
            ellipse(x, 66 + (i % 2) * 3, 18, 7, "#e8eff5") + ellipse(x + 8, 113 - (i % 3) * 2, 17, 7, "#e8eff5"),
        )
        .join("") +
      yourStop([64, E], [106, E]) +
      theirWay([206, 90], [140, 84], [96, 74]),
    actors:
      watch(230, 90, 24) +
      car(230, 90, 180, p.car[1]) +
      [176, 280].map((x) => car(x, 52, 180, p.car[0])).join("") +
      [160, 218, 272].map((x) => car(x, 129, 0, p.car[3])).join("") +
      you(54, E),
  }),
  parking: (p) => ({
    road: { kind: "parking" },
    under:
      rect(150, 113, 58, 19, YOU, 'rx="3" opacity=".22"') +
      rect(150, 113, 58, 19, "none", `rx="3" stroke="${YOU}" stroke-width="1.6" stroke-dasharray="5 4"`) +
      way(
        [
          [222, 100],
          [204, 102],
          [184, 120],
          [172, 122],
        ],
        YOU,
        { round: 12 },
      ),
    actors:
      parkedRow(p, [80, 126, 238, 284], 122) +
      parkedRow(p, [58, 176, 262], 58, 180) +
      car(98, 98, 0, p.car[2]) +
      you(238, 99, 0, { hazards: false, signal: "right" }),
  }),
  potholes: (p) => ({
    road: { sides: "shops", oneWay: true },
    under:
      [
        [128, 110, 9, 5],
        [190, 101, 24, 11],
        [262, 108, 10, 5],
        [234, 80, 9, 4.5],
      ]
        .map(
          ([x, y, rx, ry]) =>
            ellipse(x, y, rx + 2.5, ry + 2.5, "#1a222b") +
            ellipse(x, y, rx, ry, "#5f93b4") +
            ellipse(x - rx * 0.2, y - ry * 0.3, rx * 0.5, ry * 0.3, "#d5eefb", 'opacity=".55"'),
        )
        .join("") + yourStop([72, E], [146, E]),
    actors: watch(190, 101, 30) + car(284, W, 0, p.car[1]) + you(56, E),
  }),
  pxo: () => ({
    road: { sides: "shops", oneWay: true },
    under: zebra(206, 62, 118, 20) + yourStop([72, E], [176, E]) + theirWay([206, 64], [206, 40]),
    actors: watch(206, 74) + person(206, 74, -90, WATCH, 1.2) + you(62, E),
    over:
      at(
        236,
        34,
        0,
        rect(-15, -15, 30, 30, "#fff", 'rx="3"') +
          circle(0, -7, 3.2, INK) +
          stroke("M0 -3V4M0 4L-5 11M0 4L5 11M0 -1L-6 3M0 -1L6 2", INK, 2.4),
      ) +
      circle(214, 28, 4, WATCH) +
      circle(214, 40, 4, WATCH, 'opacity=".4"'),
  }),
  pedestrian: () => ({
    road: { sides: "shops" },
    under:
      yourStop([72, E], [152, E]) +
      theirWay([204, 100], [204, 48]) +
      rect(160, 64, 6, 50, "#fff", 'opacity=".05"') +
      rect(236, 64, 9, 50, "#fff", 'opacity=".05"'),
    actors: watch(204, 108) + person(204, 108, -90, WATCH, 1.25) + you(62, E),
    lights: [[62, E, 0]],
  }),
  reversing: (p) => ({
    road: { kind: "parking" },
    under:
      rect(178, 134, 34, 50, p.road) +
      yourStop([72, E], [138, E]) +
      hidden([
        [80, 108],
        [174, 122],
        [190, 180],
        [150, 180],
      ]) +
      theirWay([195, 118], [195, 92]),
    actors:
      parkedRow(p, [44, 104, 152, 240, 286], 122) +
      parkedRow(p, [70, 214], 58, 180) +
      watch(195, 140, 24) +
      car(195, 142, 90, p.car[2]) +
      circle(190, 124, 2.4, "#fff") +
      circle(200, 124, 2.4, "#fff") +
      you(56, E),
  }),
  "right-hook": (p) => ({
    road: { cross: true },
    under:
      rect(0, 113, 184, 5, "#2f7a5a") +
      yourWay([120, 100], [DOWN, 100], [DOWN, 168]) +
      theirWay([112, 114], [300, 114]),
    actors: watch(98, 116) + bike(98, 116, 0) + car(276, W, 180, p.car[1]) + you(104, 96, 0, { signal: "right" }),
  }),
  cross: (p) => ({
    road: { cross: true, sides: "shops" },
    under:
      stopLine(LINE, 91, 118) + yourWay([150, E], [DOWN, E], [DOWN, 168]) + theirWay([DOWN + 6, 58], [DOWN + 6, 150]),
    actors:
      watch(DOWN, 34, 22) +
      car(DOWN, 34, 90, p.car[2]) +
      car(DOWN, -6, 90, p.car[1]) +
      you(144, E, 0, { signal: "right" }),
    over: signal(262, 36, "red", { scale: 1.4 }),
  }),
  "road-closure": () => ({
    road: { cross: true, sides: "shops" },
    under: noWay([DOWN + 14, 98], [252, 98]) + yourWay([80, E], [DOWN, E], [DOWN, 168]),
    actors:
      barricade(264, 76) +
      barricade(264, 106) +
      [
        [284, 74],
        [300, 98],
        [286, 108],
      ]
        .map(([x, y], i) => circle(x, y, 6, ["#e06aa0", "#6aa9e0", WATCH][i], 'opacity=".9"'))
        .join("") +
      stroke("M250 56Q286 70 322 54", "#d0dae3", 1.2) +
      [262, 278, 294, 310]
        .map((x, i) =>
          shape(`M${x} ${61 + (i === 1 || i === 2 ? 3 : 1)}l7 0l-3.5 7Z`, ["#e06aa0", WATCH, "#6aa9e0", GO][i]),
        )
        .join("") +
      you(70, E, 0, { signal: "right" }),
  }),
  parker: (p) => ({
    road: { kind: "parking" },
    under:
      rect(140, 113, 52, 19, WATCH, 'rx="3" opacity=".18"') +
      yourStop([72, E], [112, E]) +
      theirWay([210, 104], [196, 108], [178, 121], [160, 122]),
    actors:
      parkedRow(p, [38, 84, 220, 268], 122) +
      parkedRow(p, [92, 180, 288], 58, 180) +
      watch(224, 100, 25) +
      car(226, 100, 0, p.car[2], { signal: "right" }) +
      you(56, E),
  }),
  roundabout: (p) => ({
    road: { cross: true },
    under:
      circle(CROSS, 90, 66, p.walk) +
      circle(CROSS, 90, 58, p.road) +
      circle(CROSS, 90, 24, p.walk) +
      circle(CROSS, 90, 20, p.tree[2]) +
      stroke("M152 92L146 118", WHITE, 2.4, 'stroke-dasharray="4 4"') +
      stroke(`M76 ${E}H140Q156 ${E} 166 116A44 44 0 0 0 256 94Q256 60 ${UP + 4} 44V26`, YOU, 5, 'opacity=".95"') +
      at(UP + 4, 22, -90, shape("M8 0L-5 -7.5L-5 7.5Z", YOU)),
    actors:
      car(175, 70, 118, p.car[2], { long: 30, wide: 14 }) +
      car(198, 48, 162, p.car[1], { long: 30, wide: 14 }) +
      car(238, 124, -36, p.car[0], { long: 30, wide: 14 }) +
      you(64, E),
    over: at(
      132,
      142,
      0,
      shape("M-13 -10H13L0 13Z", "#fff", 'stroke="#d8343c" stroke-width="4" stroke-linejoin="round"'),
    ),
  }),
  "school-bus": () => ({
    road: { sides: "houses" },
    under: yourStop([72, E], [142, E]) + theirWay([172, 72], [172, 124]),
    actors:
      watch(172, 82, 22) +
      person(172, 74, 90, WATCH, 0.95) +
      person(172, 92, 90, "#ff9f7a", 0.95) +
      bus(
        230,
        W,
        180,
        "#f0b429",
        circle(34, -8, 3.4, STOP) +
          circle(34, 8, 3.4, STOP) +
          circle(34, -8, 7, STOP, 'opacity=".35"') +
          circle(34, 8, 7, STOP, 'opacity=".35"'),
      ) +
      you(62, E),
    over: stopSign(206, 104, 9),
  }),
  "school-zone": (p) => ({
    road: { kind: "parking", sides: "park" },
    under:
      rect(130, 46, 190, 88, "#c9d94a", 'opacity=".1"') +
      yourStop([72, E], [146, E]) +
      theirWay([212, 146], [212, 112]),
    actors:
      rect(176, 2, 116, 30, p.house[1], 'rx="2"') +
      rect(182, 7, 104, 20, "none", `stroke="${p.ridge}"`) +
      parkedRow(p, [44, 92, 184, 244, 290], 122) +
      parkedRow(p, [80, 160], 58, 180) +
      watch(214, 150) +
      person(214, 150, -90, WATCH, 0.95) +
      you(56, E),
    over:
      at(
        118,
        30,
        0,
        shape("M0 -17L15 -4V15H-15V-4Z", "#d3e84a", `stroke="${INK}" stroke-width="1"`) +
          circle(-5, -2, 2.6, INK) +
          circle(5, 0, 2.2, INK) +
          stroke("M-5 2V7M-5 7L-8 12M-5 7L-2 12M5 4V8M5 8L3 12M5 8L8 12", INK, 1.9),
      ) +
      rect(138, 13, 24, 32, "#fff", 'rx="3"') +
      words(150, 36, 15, INK, "30"),
  }),
  scramble: () => ({
    road: { cross: true, sides: "shops" },
    under:
      stopLine(166, 91, 118) +
      yourStop([80, E], [160, E]) +
      zebra(176, 62, 118, 11) +
      zebra(248, 62, 118, 11) +
      zebraAcross(54, 184, 240, 11) +
      zebraAcross(126, 184, 240, 11) +
      stroke("M190 68L234 112M234 68L190 112", WHITE, 9, 'stroke-dasharray="3.5 5" stroke-linecap="butt" opacity=".8"'),
    actors:
      person(202, 80, 45, WATCH, 1.05) +
      person(222, 78, 135, "#ff9f7a", 1.05) +
      person(216, 100, -45, "#7fd0ff", 1.05) +
      person(176, 82, 90, WATCH, 0.95) +
      person(248, 98, -90, "#b9e08a", 0.95) +
      person(206, 126, 0, WATCH, 0.95) +
      watch(CROSS, 90, 32) +
      you(70, E, 0, { signal: "right" }),
    over: signal(150, 34, "red") + signal(276, 148, "red"),
  }),
  "snow-plow": () => ({
    road: { kind: "narrow", oneWay: true, sides: "shops" },
    under:
      rect(0, 62, 196, 28, "#5d6c7a", 'opacity=".8"') +
      yourStop([72, W], [112, W]) +
      room(88, 172, 100) +
      [
        [214, 100, 12],
        [230, 106, 14],
        [250, 104, 11],
        [226, 116, 10],
      ]
        .map(([x, y, r]) => circle(x, y, r, "#f3f7fa", 'opacity=".9"'))
        .join(""),
    actors:
      lorry(
        204,
        W,
        0,
        "#f08a24",
        "#8a5a26",
        at(31, 0, 28, rect(-3, -17, 6, 34, "#dfe6ec", 'rx="2"')) + beacon(-16, -5, "#5b8cff") + beacon(-16, 5),
      ) + you(56, W),
  }),
  stop: (p) => ({
    road: { cross: true, sides: "houses" },
    under:
      stroke(`M0 98H50M0 110H50`, "#93a3b1", 3.4) +
      stopLine(LINE, 91, 118) +
      yourStop([72, E], [172, E]) +
      room(76, 172, 128),
    actors: car(DOWN, 34, 90, p.car[1]) + you(56, E),
    over: stopSign(158, 146, 15),
  }),
  "speed-humps": (p) => ({
    road: { sides: "houses" },
    under:
      [158, 226, 294]
        .map(
          (x) =>
            rect(x - 9, 63, 18, 54, "#1d2731", 'rx="8"') +
            rect(x - 5, 63, 10, 54, "#5b6a78", 'rx="5"') +
            stroke(`M${x + 2} 97L${x - 4} 104L${x + 2} 111M${x - 2} 69L${x + 4} 76L${x - 2} 83`, WHITE, 2),
        )
        .join("") + yourWay([72, E], [134, E]),
    actors: car(264, W, 180, p.car[1]) + you(56, E),
    over: warning(118, 34, stroke("M-8 4H-5Q0 -8 5 4H8", INK, 2.4), 16),
  }),
  "step-out": (p) => ({
    road: { kind: "parking" },
    under: yourStop([72, E], [146, E]) + theirWay([194, 126], [194, 92]),
    actors:
      parkedRow(p, [40, 84, 128, 168, 222, 266, 308], 122) +
      parkedRow(p, [28, 74, 122, 176, 224, 278], 58, 180) +
      watch(194, 126) +
      person(194, 126, -90, WATCH, 1.1) +
      you(56, E),
  }),
  streetcar: () => ({
    road: { kind: "wide" },
    under:
      [W_MID - 5, W_MID + 5, E_MID - 5, E_MID + 5]
        .map((y) => rect(0, y - 0.8, 320, 1.6, "#9aa7b3", 'opacity=".75"'))
        .join("") +
      yourStop([70, E_KERB], [128, E_KERB]) +
      theirWay([196, 146], [196, 118]),
    actors:
      at(
        204,
        E_MID,
        0,
        rect(-61, -9, 124, 21, "#000", 'rx="5" opacity=".28"') +
          rect(-62, -10.5, 124, 21, "#c8323a", 'rx="5"') +
          rect(-54, -5, 108, 10, "#e9eef2", 'rx="2" opacity=".85"') +
          rect(-22, 8, 16, 4, WATCH) +
          rect(14, 8, 16, 4, WATCH),
      ) +
      watch(196, 136, 20) +
      person(190, 134, -90, WATCH, 1) +
      person(203, 141, -90, "#7fd0ff", 1) +
      you(56, E_KERB),
  }),
  oncoming: (p) => ({
    road: { cross: true, sides: "shops" },
    under: yourWay([150, E], [UP, E], [UP, 14]) + theirWay([250, W], [150, W]),
    actors: car(260, W, 180, p.car[2]) + car(304, W, 180, p.car[0]) + you(142, E, 0, { signal: "left" }),
    over: signal(160, 36, "green", { scale: 1.4 }),
  }),
  "red-turn-sign": () => ({
    road: { cross: true, sides: "shops" },
    under: stopLine(LINE, 91, 118) + yourStop([140, E], [172, E]) + noWay([182, 108], [DOWN, 108], [DOWN, 160]),
    actors: you(140, E, 0, { signal: "right" }),
    over: signal(262, 34, "red", { scale: 1.4 }) + banned(290, 34, TURN_RIGHT, 14),
  }),
  "lane-closure": (p) => ({
    road: { kind: "narrow", oneWay: true, sides: "shops" },
    under:
      rect(238, 91, 90, 27, "#4a3a2c") +
      way(
        [
          [72, E],
          [176, E],
          [214, W],
          [306, W],
        ],
        YOU,
        { round: 20 },
      ),
    actors:
      car(30, W, 0, p.car[1]) +
      car(80, W, 0, p.car[0]) +
      car(130, W, 0, p.car[2]) +
      car(262, W, 0, p.car[3]) +
      watch(196, 90, 24) +
      car(152, E, 0, p.car[2], { signal: "left" }) +
      [
        [208, 114],
        [220, 106],
        [232, 98],
        [248, 91],
        [268, 91],
        [288, 91],
        [308, 91],
      ]
        .map(([x, y]) => cone(x, y))
        .join("") +
      you(56, E, 0, { signal: "left" }),
    over: warning(150, 146, stroke("M-5 7V-7M5 7V2Q5 -2 1 -4", INK, 2.4), 15),
  }),
};

// ---- Longer drives: the shape of the route over the blocks, with what happens on the way

const BEADS = {
  start: () => circle(0, 0, 5, YOU),
  tail: () => at(0, 0, 0, car(0, 0, 0, WATCH, { long: 18, wide: 9 })),
  light: () => signal(0, 0, "amber", { scale: 0.52 }),
  bus: () => rect(-8, -4.5, 16, 9, "#d9b14a", 'rx="2"') + rect(4.5, -3, 2.5, 6, INK, 'rx="1"'),
  left: () => stroke("M3.5 6V0Q3.5 -3 0 -3H-5M-2 -6.5L-5.5 -3L-2 0.5", WHITE, 2.2),
  stop: () => stopSign(0, 0, 7.5),
  crossing: () => [-6, -2, 2, 6].map((x) => rect(x - 1.2, -6, 2.4, 12, WHITE)).join(""),
  flagger: () => stopSign(0, -1, 6.5) + stroke("M0 5V9", WHITE, 1.8),
  school: () => shape("M0 -7L6 -2V6H-6V-2Z", "#d3e84a"),
  lane: () => stroke("M-6 4H-2L3 -4H6M4 -7L7 -4L4 -1", WHITE, 2),
  park: () => rect(-6.5, -6.5, 13, 13, "#2f6fd0", 'rx="2.5"') + words(0, 4.2, 11, "#fff", "P"),
};
const ROUTES = {
  "rush-hour": {
    line: [
      [26, 128],
      [262, 128],
      [262, 34],
    ],
    beads: [
      [66, 128, "tail"],
      [124, 128, "light"],
      [186, 128, "bus"],
      [262, 128, "left"],
      [262, 72, "stop"],
    ],
  },
  "first-snow": {
    line: [
      [70, 160],
      [70, 52],
      [296, 52],
    ],
    beads: [
      [70, 128, "crossing"],
      [70, 88, "light"],
      [70, 52, "light"],
      [214, 52, "flagger"],
    ],
  },
  // (as each test's chain of streets runs, north up: lab/road-tests.js)
  "road-test-kitsilano": {
    line: [
      [34, 146],
      [186, 146],
      [186, 44],
      [92, 44],
      [92, 100],
      [44, 100],
    ],
    beads: [
      [70, 146, "stop"],
      [130, 146, "school"],
      [186, 104, "light"],
      [140, 44, "lane"],
      [44, 100, "park"],
    ],
  },
  "road-test-toronto": {
    line: [
      [222, 22],
      [222, 78],
      [86, 78],
      [86, 140],
      [284, 140],
    ],
    beads: [
      [222, 44, "school"],
      [222, 78, "light"],
      [86, 78, "light"],
      [86, 112, "lane"],
      [222, 140, "stop"],
      [284, 140, "park"],
    ],
  },
};

function routeMap(p, d, next) {
  const { line, beads } = ROUTES[d.id] ?? ROUTES["rush-hour"];
  const parts = [rect(0, 0, ART_WIDTH, ART_HEIGHT, p.road)];
  // Blocks between the streets the route uses and a few more either side.
  const cuts = (values, end) => {
    const used = [...new Set(values)].sort((a, b) => a - b);
    const all = [-40, ...used, end + 40];
    const full = [];
    for (let i = 0; i < all.length - 1; i++) {
      const pieces = Math.max(1, Math.round((all[i + 1] - all[i]) / 46));
      for (let k = 0; k < pieces; k++) full.push(all[i] + ((all[i + 1] - all[i]) * k) / pieces);
    }
    return [...full, end + 40];
  };
  const xs = cuts(
      line.map(([x]) => x),
      ART_WIDTH,
    ),
    ys = cuts(
      line.map(([, y]) => y),
      ART_HEIGHT,
    );
  for (let i = 0; i < xs.length - 1; i++)
    for (let k = 0; k < ys.length - 1; k++) {
      const wide = xs[i + 1] - xs[i] - 11,
        tall = ys[k + 1] - ys[k] - 11;
      if (wide < 6 || tall < 6) continue;
      parts.push(rect(xs[i] + 5.5, ys[k] + 5.5, wide, tall, next() < 0.14 ? p.tree[0] : p.lot, 'rx="3"'));
      if (wide > 22 && tall > 18)
        parts.push(
          rect(xs[i] + 10, ys[k] + 10, wide - 9, tall - 9, p.house[Math.floor(next() * 4)], 'rx="2" opacity=".6"'),
        );
    }
  parts.push(way(line, YOU, { width: 6, round: 12 }));
  parts.push(at(line[0][0], line[0][1], 0, circle(0, 0, 7, INK) + BEADS.start()));
  for (const [x, y, kind] of beads)
    parts.push(at(x, y, 0, circle(0, 0, 14.5, INK, `stroke="${YOU}" stroke-width="2"`) + BEADS[kind]()));
  return parts.join("");
}

// ---- Weather and light over it all

function rain(next) {
  let drops = "";
  for (let i = 0; i < 46; i++) {
    const x = next() * 340,
      y = next() * 180;
    drops += `M${n(x)} ${n(y)}l-4 11`;
  }
  return rect(0, 0, ART_WIDTH, ART_HEIGHT, "#0d2436", 'opacity=".22"') + stroke(drops, "#bfe0f5", 1.1, 'opacity=".42"');
}
function snowfall(next) {
  let flakes = "";
  for (let i = 0; i < 52; i++) flakes += circle(next() * 320, next() * 180, 1.1 + next() * 1.3, "#fff", 'opacity=".9"');
  return flakes;
}
const fog = () =>
  `<defs><linearGradient id="fog"><stop offset=".18" stop-color="#a3b1be" stop-opacity=".12"/><stop offset=".62" stop-color="#a3b1be" stop-opacity=".88"/><stop offset="1" stop-color="#a3b1be" stop-opacity=".97"/></linearGradient></defs>${rect(0, 0, ART_WIDTH, ART_HEIGHT, "url(#fog)")}`;
const beams = (lights) =>
  `<defs><linearGradient id="beam"><stop offset="0" stop-color="#fff0c4" stop-opacity=".62"/><stop offset="1" stop-color="#fff0c4" stop-opacity="0"/></linearGradient></defs>${lights
    .map(([x, y, turn]) => at(x, y, turn, shape("M18 -6L112 -27Q122 0 112 27L18 6Z", "url(#beam)")))
    .join("")}`;

const isLow = (time) => time === "dawn" || time === "golden" || /^18:/.test(time ?? "");

export const hasScene = (drive) => Object.hasOwn(scenes, drive.hazard) || Object.hasOwn(ROUTES, drive.id);

// The picture as an SVG document.
export function challengeArt(drive) {
  const next = numbers(drive.id);
  const night = isNight(drive.time);
  const p = drive.weather === "snow" ? SNOW : night ? NIGHT : DAY;
  let body;
  if (Object.hasOwn(ROUTES, drive.id)) body = routeMap(p, drive, next);
  else {
    const scene = (
      scenes[drive.hazard] ?? (() => ({ road: {}, under: yourWay([72, E], [290, E]), actors: you(56, E) }))
    )(p, drive);
    const lights = night ? (scene.lights ?? [[56, E, 0]]) : [];
    body = [
      street(p, scene.road, next),
      scene.under ?? "",
      lights.length ? beams(lights) : "",
      scene.actors ?? "",
      drive.weather === "fog" ? fog() : "",
      scene.over ?? "",
    ].join("");
  }
  if (drive.weather === "rain") body += rain(next);
  if (drive.weather === "snow") body += snowfall(next);
  if (isLow(drive.time) && drive.hazard !== "sun-glare")
    body += rect(0, 0, ART_WIDTH, ART_HEIGHT, drive.time === "dawn" ? "#7a6bd0" : "#ff9a4d", 'opacity=".14"');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ART_WIDTH} ${ART_HEIGHT}" width="${ART_WIDTH}" height="${ART_HEIGHT}">${body}</svg>`;
}

const urls = new Map();
// The same as an address for an <img>: one element a card however much is drawn, painted once.
export function challengeArtUrl(drive) {
  if (!urls.has(drive.id))
    urls.set(drive.id, `data:image/svg+xml,${encodeURIComponent(challengeArt(drive).replace(/\s+\/>/g, "/>"))}`);
  return urls.get(drive.id);
}

// The same car, people and streets for the drive report's picture of a moment (ui/moment-picture.js).
export {
  DAY,
  NIGHT,
  SNOW,
  STOP,
  WATCH,
  WHITE,
  YOU,
  at,
  bike,
  box,
  bus,
  car,
  circle,
  person,
  rect,
  shape,
  stroke,
  words,
};
