import { rng, svgNode } from "../common.js";
import { HOOD_FOV } from "../render/camera-lens.js";

const stroke = (d, color, attrs) => svgNode("path", { d, fill: "none", stroke: color, ...attrs });
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
// Light levels move in twentieths, so a clock that runs writes to the layer a few times a drive.
const step = (v) => Math.round(clamp01(v) * 20) / 20;

const PARK = -47;
const ARC = 100;
const PIVOT_Y = 990;
const INNER = [150, 260];
const OUTER = [330, 485];
const tilt = ([dx, dy]) => Math.atan2(dx, dy) * (180 / Math.PI);
const minAngle = PARK - tilt(OUTER) - 3;
const maxAngle = PARK + ARC - tilt(INNER) + 3;
const inside = Math.hypot(...INNER) - 14;
const outside = Math.hypot(...OUTER) + 14;
// Each blade's own sheet holds the blade as drawn at rest, strokes included: its box in the frame's
// units, from the pivot's x.
const BLADE_BOX = { left: -340, top: 495, width: 345, height: 500 };
// Leave a margin above the first rain beads for their rims.
const BEADS_FROM = 35;

// A blade sweeps an annular sector. Leave room for its rubber edge and
// the longest bead, so a moving blade never passes through a stationary drop.
function swept(dx, dy) {
  const radius = Math.hypot(dx, dy);
  if (radius < inside || radius > outside) return false;
  const angle = Math.atan2(dx, dy) * (180 / Math.PI);
  return angle >= minAngle && angle <= maxAngle;
}

// The dashboard's top edge in the landscape lens (HOOD_FOV), where the glass meets it: a parabola
// from the foot of each pillar (FOOT_X, FOOT_Y) that rises CROWN at the centre line. A wider
// portrait lens scales everything below the eye toward the centre (fitGlass), so the dashboard,
// its reflection and the cowl are drawn in these coordinates and scaled like the blades.
const FOOT_X = 185;
const FOOT_Y = 900;
const CROWN = 32.5;
const SPAN = 1600 - 2 * FOOT_X;
const edgeAt = (x, dy = 0) => {
  const u = (x - FOOT_X) / SPAN;
  return FOOT_Y - 4 * CROWN * u * (1 - u) + dy;
};
const slopeAt = (x) => (-4 * CROWN * (1 - (2 * (x - FOOT_X)) / SPAN)) / SPAN;
const r1 = (v) => Math.round(v * 10) / 10;
const pt = ([x, y]) => `${r1(x)} ${r1(y)}`;

// Water clinging to the edges of the rubber travels on the blade's own sheet.
// Work along and across the blade, keeping both ends inside its existing box.
function wetEdge(x) {
  const dx = INNER[0] - OUTER[0];
  const dy = INNER[1] - OUTER[1];
  const g = svgNode("g", {
    class: "cockpit-wet-edge",
    transform: `translate(${x - INNER[0]} ${PIVOT_Y - INNER[1]}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`,
    "stroke-linecap": "round",
  });
  for (const side of [-7.5, 7.5]) {
    const edge = `M6 ${side} H${Math.hypot(dx, dy) - 6}`;
    const offset = x + side * 5;
    g.append(
      stroke(edge, "#91b6cc", {
        "stroke-opacity": ".25",
        "stroke-width": 3.5,
        "stroke-dasharray": "31 3 9 8 2 3 42 2 15 6",
        "stroke-dashoffset": offset,
      }),
      stroke(edge, "#ebf8ff", {
        "stroke-opacity": ".51",
        "stroke-width": 1.4,
        "stroke-dasharray": "7 8 1 4 14 2 3 12 1 19",
        "stroke-dashoffset": offset,
      }),
    );
  }
  return g;
}

// Water stranded just beyond the rubber tips. Follow each tip's true radius, stopping
// where the other blade clears it. Break up the lip with short glints and loose beads.
function wetRim(blades) {
  const random = rng(413);
  const radius = Math.hypot(...OUTER) + 9;
  const end = PARK + ARC - tilt(OUTER);
  let lip = "";
  let flecks = "";
  for (const blade of blades) {
    const at = (degrees, r = radius) => {
      const a = (degrees * Math.PI) / 180;
      return [blade.x + r * Math.sin(a), PIVOT_Y - r * Math.cos(a)];
    };
    for (let a = end; a > end - ARC; ) {
      const b = a - (0.4 + 4 * random());
      const [x, y] = at(b);
      if (x < 110 || blades.some((other) => other !== blade && swept(x - other.x, PIVOT_Y - y))) break;
      lip += `M${pt(at(a))} A${r1(radius)} ${r1(radius)} 0 0 0 ${pt([x, y])}`;
      for (let i = 0; i < 4; i++) {
        const angle = a + (b - a) * random();
        flecks += `M${pt(at(angle, radius + 2 + 13 * random() ** 2))}h.1`;
      }
      a = b - 4 * random() ** 2;
    }
  }
  return svgNode(
    "g",
    { class: "cockpit-wet-rim", "stroke-linecap": "round" },
    stroke(lip, "#162d40", { "stroke-opacity": ".23", "stroke-width": 3.5 }),
    stroke(lip, "#cde7f5", { "stroke-opacity": ".26", "stroke-width": 1.3, "stroke-dasharray": "12 2 3 6 22 3" }),
    stroke(flecks, "#e0f3ff", { "stroke-opacity": ".33", "stroke-width": 2.2 }),
  );
}

// The edge `dy` lower from x0 to x1, as one quadratic: a parabola's tangents meet halfway across.
function along(x0, x1, dy = 0, move = "M") {
  const y0 = edgeAt(x0, dy);
  return `${move}${pt([x0, y0])} Q${pt([(x0 + x1) / 2, y0 + (slopeAt(x0) * (x1 - x0)) / 2])} ${pt([x1, edgeAt(x1, dy)])}`;
}
// The band between two such edges.
const band = (x0, x1, top, bottom) => `${along(x0, x1, top)} ${along(x1, x0, bottom, "L")} Z`;
const EDGE_L = -40;
const EDGE_R = 1640;
// The top of the cowl, which rises 24 units above the dashboard's crown.
const COWL_TOP = FOOT_Y - CROWN - 26;
// The defroster grilles at the foot of the glass: left, centre and right, mirrored about the centre line.
const VENTS = [
  [330, 700],
  [742, 858],
  [900, 1270],
];

// The frit band between the glass and the solid black, which starts 10 units out from the glass edge.
// Its halftone: rows of dots 3 apart, each row's inset from the glass edge, dot size and place along
// the pitch. Every other row is shifted half a pitch, so neighbouring dots sit about 3.5 apart, none
// touch, and the largest stays clear of the solid edge.
const FRIT_PITCH = 3.5;
const FRIT = [
  [7.6, 2.4, 0],
  [4.6, 1.7, FRIT_PITCH / 2],
  [1.6, 1, 0],
];
// Under the dots, a fade that follows the pillar's curve: nested strips from each inset to the solid
// edge, together about 12%, 35%, 65% and 90% dark in each quarter of the band.
const FADE = [
  [0, 0.12],
  [2.5, 0.26],
  [5, 0.46],
  [7.5, 0.71],
];

// The glass edge of the left pillar, `inset` units out from the glass (into the trim) at the top and
// `insetFoot` at the dashboard. It bows a little outward, so the opening is never narrower than the
// straight edge from (75, 0) to the foot of the pillar that it replaced.
const BOW = 8;
const pillarCurve = (sides, inset, insetFoot = inset) => ({
  top: [75 - inset, -4],
  bend: [130 - 2 * BOW - (inset + insetFoot) / 2, sides / 2],
  foot: [FOOT_X - insetFoot, sides],
});
function pillarEdge(sides, inset, insetFoot = inset) {
  const c = pillarCurve(sides, inset, insetFoot);
  return `M${pt(c.top)} Q${pt(c.bend)} ${pt(c.foot)}`;
}
// The strip between two of those edges, carried on below the dashboard's edge.
function pillarBand(sides, inner, innerFoot, outer, outerFoot) {
  const a = pillarCurve(sides, inner, innerFoot);
  const b = pillarCurve(sides, outer, outerFoot);
  const below = sides + 30;
  return `M${pt(a.top)} Q${pt(a.bend)} ${pt(a.foot)} L${pt([a.foot[0], below])} L${pt([b.foot[0], below])} L${pt(b.foot)} Q${pt(b.bend)} ${pt(b.top)} Z`;
}

// The light a still frame needs: daylight on the trim, no sun on the glass.
const DAYLIGHT = Object.freeze({ day: 1, night: 0, sunGlow: 0, mist: 0 });
let instances = 0;

// The view from the driver's seat in the hood camera: the pillars, dashboard, cowl and frit band
// around the glass, the dashboard's reflection in bright sun, the shade band, and the rain beads
// and two sweeping blades. Only SVG shapes and gradients (no filters), in a page layer that shadow
// and reflection passes never see. The camera sits on the car's centre line, so the frame is
// symmetric and carries no steering wheel or instrument hood.
//
// Sheets stacked in one frame, lowest first: what lies beyond the glass (the cowl and the rain beads),
// each blade, and the inside of the car. Only the blades move. Each has a small sheet of its own,
// turned about its pivot by a CSS transform (turnBlades), so while the blades sweep their sheets get
// compositing layers (app.css) that the compositor turns without painting anything again.
export class Cockpit {
  constructor() {
    const n = instances++;
    const id = (name) => `cockpit${n}-${name}`;
    const sheet = (name) =>
      svgNode("svg", { class: `cockpit-${name}`, viewBox: "0 0 1600 1000", preserveAspectRatio: "none" });
    this.sheets = { outside: sheet("outside"), inside: sheet("inside") };
    this.root = document.createElement("div");
    this.root.className = "cockpit";
    this.root.setAttribute("aria-hidden", "true");
    this.root.style.display = "none";
    const defs = svgNode("defs");
    const outsideDefs = svgNode("defs");
    const gradient = (name, attrs, stops, tag = "linearGradient", into = defs) => {
      const g = svgNode(tag, { id: id(name), ...attrs });
      for (const [offset, color, opacity = 1] of stops)
        g.append(svgNode("stop", { offset, "stop-color": color, "stop-opacity": opacity }));
      into.append(g);
      return `url(#${id(name)})`;
    };
    const user = { gradientUnits: "userSpaceOnUse" };
    const fills = {
      // A bead bends the dark road into its top and the bright sky into a thin lower crescent.
      water: gradient(
        "water",
        { x1: 0.4, y1: 0, x2: 0.55, y2: 1 },
        [
          [0, "#c1deef", 0.42],
          [0.17, "#091827", 0.54],
          [0.59, "#142631", 0.08],
          [0.75, "#bfdfef", 0.17],
          [0.92, "#e7f6ff", 0.68],
          [1, "#7395aa", 0.32],
        ],
        "linearGradient",
        outsideDefs,
      ),
      // the pillar's inner face, lit from the glass, and its side face turning toward the door
      face: gradient("face", user, [
        [0, "#3a3f45"],
        [0.45, "#2a2e33"],
        [1, "#1b1e22"],
      ]),
      faceShade: gradient("face-shade", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
        [0, "#000", 0.55],
        [0.55, "#000", 0],
      ]),
      side: gradient("side", user, [
        [0, "#16191c"],
        [1, "#090a0c"],
      ]),
      // the padded top of the dashboard, lit at its front edge and darker toward the driver
      dash: gradient("dash", { ...user, x1: 0, y1: 830, x2: 0, y2: 1240 }, [
        [0, "#2a2f34"],
        [0.05, "#212529"],
        [0.3, "#16191c"],
        [1, "#0b0c0e"],
      ]),
      cowl: gradient(
        "cowl",
        { ...user, x1: 0, y1: 845, x2: 0, y2: 870 },
        [
          [0, "#1a1f23"],
          [1, "#0b0e10"],
        ],
        "linearGradient",
        outsideDefs,
      ),
      haze: gradient("haze", { ...user, x1: 0, y1: 705, x2: 0, y2: 872 }, [
        [0, "#dfe6ea", 0],
        [0.55, "#dfe6ea", 0.05],
        [1, "#dfe6ea", 0.16],
      ]),
      shade: gradient("shade", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
        [0, "#16323d", 0.42],
        [0.5, "#16323d", 0.18],
        [1, "#16323d", 0],
      ]),
      glow: gradient(
        "glow",
        { cx: 0.5, cy: 0.5, r: 0.5 },
        [
          [0, "#a8c6e4", 0.2],
          [0.6, "#7d9dbd", 0.06],
          [1, "#7d9dbd", 0],
        ],
        "radialGradient",
      ),
    };

    // Beyond the glass: the cowl panel between the back of the hood and the foot of the
    // windshield, with its louvres and the hood's lit rear edge, then the frit band on the glass.
    this.cowlDim = svgNode("path", { d: band(EDGE_L, EDGE_R, -24, 1), fill: "#000", "fill-opacity": "0" });
    this.cowl = svgNode("g", { class: "cockpit-cowl" });
    this.cowl.append(
      svgNode("path", { d: band(EDGE_L, EDGE_R, -21, 1), fill: fills.cowl }),
      stroke(along(EDGE_L, EDGE_R, -13), "#07090a", {
        "stroke-opacity": ".55",
        "stroke-width": "5",
        "stroke-dasharray": "2.5 9",
      }),
      stroke(along(EDGE_L, EDGE_R, -22.6), "#000", { "stroke-opacity": ".35", "stroke-width": "2" }),
      stroke(along(EDGE_L, EDGE_R, -21), "#d6e0e8", { "stroke-opacity": ".16", "stroke-width": "1.5" }),
      svgNode("path", { d: band(EDGE_L, EDGE_R, -8, 1), fill: "#050607" }),
      this.cowlDim,
    );

    this.drops = svgNode("g", {
      class: "windshield-drops",
      fill: fills.water,
      stroke: "#0b1c2b",
      "stroke-opacity": ".45",
      "stroke-width": ".8",
    });
    this.glints = stroke("", "#e9f8ff", { "stroke-linecap": "round", "stroke-width": 1.6, "stroke-opacity": ".62" });
    this.blades = [550, 1030].map((x) => {
      const box = { ...BLADE_BOX, left: x + BLADE_BOX.left };
      const sheet = svgNode("svg", {
        class: "cockpit-blade",
        viewBox: `${box.left} ${box.top} ${box.width} ${box.height}`,
        preserveAspectRatio: "none",
      });
      // (the same place in the frame as the other sheets, and the pivot as the centre of the turn)
      Object.assign(sheet.style, {
        left: `${box.left / 16}%`,
        top: `${box.top / 10}%`,
        width: `${box.width / 16}%`,
        height: `${box.height / 10}%`,
        transformOrigin: `${(100 * (x - box.left)) / box.width}% ${(100 * (PIVOT_Y - box.top)) / box.height}%`,
      });
      const g = svgNode("g");
      const edge = `M${x - INNER[0]} ${PIVOT_Y - INNER[1]} L${x - OUTER[0]} ${PIVOT_Y - OUTER[1]}`;
      const wet = wetEdge(x);
      g.append(
        stroke(`M${x} ${PIVOT_Y} L${x - 70} 810 L${x - 255} 610`, "#070b10", {
          "stroke-width": "7",
          "stroke-linecap": "round",
        }),
        stroke(edge, "#090e13", { "stroke-width": "12", "stroke-linecap": "round" }),
        stroke(edge, "#83949d", { "stroke-opacity": ".35", "stroke-width": "2" }),
        wet,
      );
      sheet.append(g);
      return { sheet, g, x, wet };
    });
    this.rim = wetRim(this.blades);

    // On the inside of the glass: the dashboard reflected in bright sun (veiling glare) and the tinted
    // shade band along the top.
    this.glare = svgNode("g", { class: "cockpit-glare" });
    this.glare.append(
      svgNode("path", { d: `${along(EDGE_L, EDGE_R, -170)} L${EDGE_R} 1000 L${EDGE_L} 1000 Z`, fill: fills.haze }),
    );
    this.shade = svgNode("rect", { class: "cockpit-shade", x: -10, y: -2, width: 1620, height: 74, fill: fills.shade });

    // The opaque trim: one silhouette that decides what is covered (the browser checks hit-test it),
    // filled the black of the frit band, with the pillars' faces and the dashboard drawn over it.
    this.frame = svgNode("path", { class: "cockpit-frame", fill: "#050607" });
    this.pillars = [svgNode("g"), svgNode("g", { transform: "matrix(-1 0 0 1 1600 0)" })];
    this.dash = svgNode("g", { class: "cockpit-dash" });
    this.dash.append(
      svgNode("path", { d: `${along(EDGE_L, EDGE_R)} L${EDGE_R} 2600 L${EDGE_L} 2600 Z`, fill: fills.dash }),
      // the padded front edge catching the light, a soft band under a crisp lip
      stroke(along(EDGE_L, EDGE_R, 4), "#59626b", { "stroke-opacity": ".45", "stroke-width": "7" }),
      stroke(along(EDGE_L, EDGE_R, 1.6), "#9aa5ae", { "stroke-opacity": ".5", "stroke-width": "1.6" }),
      ...VENTS.flatMap(([a, b]) => [
        stroke(along(a, b, 19), "#040506", { "stroke-width": "13", "stroke-linecap": "round" }),
        stroke(along(a + 4, b - 4, 19), "#2b3136", { "stroke-width": "8", "stroke-dasharray": "1.6 4.4" }),
      ]),
      // where the padded top rolls over toward the driver
      stroke(along(EDGE_L, EDGE_R, 98), "#2c3237", { "stroke-opacity": ".6", "stroke-width": "2.5" }),
      stroke(along(EDGE_L, EDGE_R, 102), "#030404", { "stroke-opacity": ".5", "stroke-width": "5" }),
    );
    this.fills = fills;
    this.faceLight = defs.querySelector(`#${id("face")}`);
    this.sideLight = defs.querySelector(`#${id("side")}`);
    // Night takes the light off the trim; the instruments' glow falls faintly on the dashboard.
    this.dim = svgNode("path", { class: "cockpit-dim", fill: "#000", "fill-opacity": "0" });
    this.glow = svgNode("ellipse", { class: "cockpit-glow", cx: 800, cy: 990, rx: 430, ry: 110, fill: fills.glow });
    this.trim = svgNode("g", { class: "cockpit-trim" });
    this.trim.append(...this.pillars, this.dash, this.dim, this.glow);
    this.sheets.outside.append(outsideDefs, this.cowl, this.drops, this.glints, this.rim);
    this.sheets.inside.append(defs, this.glare, this.shade, this.frame, this.trim);
    this.root.append(this.sheets.outside, ...this.blades.map((b) => b.sheet), this.sheets.inside);
    this.light(DAYLIGHT);
    document.body.append(this.root);
    // The frame's x scale over its y scale on the screen, which a blade's turn needs (turnBlades): read
    // when the frame is shown, and again whenever its box changes size.
    this.aspect = 1;
    this.resizes = new ResizeObserver(([entry]) => {
      if (this.measure(entry.contentRect) && this.angle !== undefined) this.turnBlades(this.angle);
    });
    this.resizes.observe(this.root);
  }

  measure({ width, height } = this.root.getBoundingClientRect()) {
    if (!(width > 0 && height > 0)) return false;
    this.aspect = (0.625 * width) / height;
    if (this.height !== height) {
      this.height = height;
      if (this.scale !== undefined) this.fitSheets();
    }
    return true;
  }

  // At a wider portrait lens the hood projects closer to the horizon. Keep
  // the dashboard edge and wiper pivots at their angles below the eye, or
  // the near plane exposes a strip of road through the base of the hood.
  fitGlass(fov) {
    if (this.fov === fov) return;
    this.fov = fov;
    const scale = Math.tan((HOOD_FOV * Math.PI) / 360) / Math.tan((Math.max(HOOD_FOV, fov) * Math.PI) / 360);
    const sides = 500 + scale * 400;
    const centre = 500 + scale * 335;
    const glass = `translate(0 500) scale(1 ${scale}) translate(0 -500)`;
    // The silhouette starts 10 units outside the glass edge: the frit band's dots sit between them.
    const edge = pillarCurve(sides, 10);
    const mirror = ([x, y]) => [1600 - x, y];
    // (the dashboard's edge unrounded, exactly where the plain frame had it)
    const d =
      `M0 -4 L${pt(edge.top)} Q${pt(edge.bend)} ${r1(edge.foot[0])} ${sides} L${FOOT_X} ${sides} ` +
      `Q800 ${centre} ${1600 - FOOT_X} ${sides} ` +
      `L${1600 - r1(edge.foot[0])} ${sides} Q${pt(mirror(edge.bend))} ${pt(mirror(edge.top))} L1600 -4 L1600 1000 L0 1000 Z`;
    this.frame.setAttribute("d", d);
    this.dim.setAttribute("d", d);
    for (const g of [this.cowl, this.glare, this.dash, this.rim]) g.setAttribute("transform", glass);
    this.glow.setAttribute("transform", glass);
    this.scale = scale;
    this.fitSheets();
    this.drawPillars(sides);
    if (this.raining) this.drawBeads();
  }

  // Use the same scatter at every lens, testing in the wipers' unsqueezed coordinates.
  // A few big beads among many small ones, each with a pin of light on its shoulder.
  drawBeads() {
    const random = rng(829);
    const scale = this.scale;
    let glints = "";
    this.drops.replaceChildren();
    for (let i = 0; i < 165; i++) {
      const x = r1(125 + random() * 1350);
      const y = r1(BEADS_FROM + random() * 735);
      const dy = PIVOT_Y - (500 + (y - 500) / scale);
      // Only fine beads in the strip around the horizon where signs and people appear.
      const fine = Math.abs(x - 800) < 510 && Math.abs(y - 500) < 190 * scale;
      const rx = r1(1.5 + (fine ? 0.9 : 4.1) * random() ** 2);
      const ry = r1(scale * rx * (1 + 0.43 * random()));
      if (dy < 160 || this.blades.some((blade) => swept(x - blade.x, dy))) continue;
      this.drops.append(svgNode("ellipse", { cx: x, cy: y, rx, ry }));
      if (rx > 2.5) glints += `M${pt([x - 0.59 * rx, y - 0.47 * ry])}l${pt([rx * 0.33, -ry * 0.2])}`;
    }
    this.glints.setAttribute("d", glints);
  }

  // Crop the outside sheet above the cowl or the first beads. Use one whole CSS pixel boundary
  // for the box and viewBox so rounding the top and height separately cannot shift the glass.
  fitSheets() {
    if (!this.height) return;
    const from = this.raining ? BEADS_FROM - 10 : 500 + (COWL_TOP - 500) * this.scale;
    const top = Math.floor((from * this.height) / 1000);
    const y = (top * 1000) / this.height;
    const sheet = this.sheets.outside;
    sheet.setAttribute("viewBox", `0 ${y} 1600 ${1000 - y}`);
    sheet.style.top = `${top}px`;
    sheet.style.height = `calc(100% - ${top}px)`;
  }

  // Turn each blade's sheet `angle` degrees about its pivot. The turn is in the frame's units and the
  // glass's squeeze (fitGlass) follows it, so on the screen it is a rotation between the frame's
  // stretch (`aspect`) and its inverse, with the pivot raised to where the glass puts it.
  turnBlades(angle) {
    this.angle = angle;
    const degrees = angle.toFixed(2);
    const turn = `${degrees} ${this.scale} ${this.aspect}`;
    if (this.turn === turn) return;
    this.turn = turn;
    const [s, k, a] = [this.scale, this.aspect, (Number(degrees) * Math.PI) / 180];
    const matrix = [Math.cos(a), (s * Math.sin(a)) / k, -k * Math.sin(a), s * Math.cos(a)].map((v) => v.toFixed(5));
    const lift = (100 * (PIVOT_Y - 500) * (s - 1)) / BLADE_BOX.height;
    const transform = `translateY(${lift.toFixed(3)}%) matrix(${matrix.join(", ")}, 0, 0)`;
    for (const blade of this.blades) blade.sheet.style.transform = transform;
  }

  // The left pillar from the glass outward (the right one is its mirror image): the frit band's dots,
  // the rubber seal, the inner face lit from the glass with the headliner's shadow at its top, the crease
  // and the side face turning toward the door.
  drawPillars(sides) {
    const { fills } = this;
    // Light falls across each face, so its gradients run square to the pillar.
    const run = pillarCurve(sides, 0);
    const [dx, dy] = [run.foot[0] - run.top[0], run.foot[1] - run.top[1]];
    const length = Math.hypot(dx, dy);
    const across = [-dy / length, dx / length];
    const mid = 0.25 * run.top[0] + 0.5 * run.bend[0] + 0.25 * run.foot[0];
    const aim = (gradient, from, to) => {
      const at = (inset) => [mid + across[0] * inset, sides / 2 + across[1] * inset];
      const [[x1, y1], [x2, y2]] = [at(from), at(to)];
      for (const [key, value] of Object.entries({ x1, y1, x2, y2 })) gradient.setAttribute(key, r1(value));
    };
    aim(this.faceLight, 23, 70);
    aim(this.sideLight, 70, 150);
    // (between the silhouette, 10 units out, and the glass edge; the dots only where they have room: app.css)
    const frit = () => {
      const g = svgNode("g", { class: "cockpit-frit-dots" });
      g.append(
        ...FRIT.map(([inset, size, offset]) =>
          stroke(pillarEdge(sides, inset), "#050607", {
            "stroke-width": size,
            "stroke-linecap": "round",
            "stroke-dasharray": `0 ${FRIT_PITCH}`,
            "stroke-dashoffset": offset,
          }),
        ),
      );
      return g;
    };
    const fade = () =>
      FADE.map(([inset, alpha]) =>
        svgNode("path", { d: pillarBand(sides, inset, inset, 10, 10), fill: "#050607", "fill-opacity": alpha }),
      );
    const parts = () => [
      svgNode("path", { d: pillarBand(sides, 60, 78, 140, 260), fill: fills.side }),
      svgNode("path", { d: pillarBand(sides, 23, 23, 60, 78), fill: fills.face }),
      svgNode("path", { d: pillarBand(sides, 23, 23, 60, 78), fill: fills.faceShade }),
      stroke(pillarEdge(sides, 60, 78), "#07090a", { "stroke-width": "2.5" }),
      stroke(pillarEdge(sides, 26, 26), "#555e66", { "stroke-width": "2", "stroke-opacity": ".5" }),
      stroke(pillarEdge(sides, 21.5, 21.5), "#121518", { "stroke-width": "5" }),
      ...fade(),
      frit(),
    ];
    for (const g of this.pillars) g.replaceChildren(...parts());
  }

  // The trim takes the daylight (`atmosphere`: render/atmosphere.js, its day, night, sunGlow and mist),
  // the glass reflects the dashboard while the sun is out, and at night only a faint glow is left.
  light(atmosphere = DAYLIGHT) {
    if (this.atmosphere === atmosphere) return;
    this.atmosphere = atmosphere;
    const day = step(atmosphere.day ?? 1);
    // (the thin sun through snow cloud is too weak to reflect)
    const sun = step(clamp01(atmosphere.sunGlow) * (1 - 0.6 * clamp01(atmosphere.mist)));
    const glare = sun < 0.1 ? 0 : sun;
    const glow = step(atmosphere.night);
    const levels = [
      [this.dim, (0.78 * (1 - day)).toFixed(2)],
      [this.cowlDim, (0.78 * (1 - day)).toFixed(2)],
      [this.glare, glare.toFixed(2)],
      [this.glow, glow.toFixed(2)],
    ];
    // (as fill-opacity, which a group passes on and which needs no compositing effect of its own)
    for (const [node, opacity] of levels) {
      if (node.getAttribute("fill-opacity") === opacity) continue;
      node.setAttribute("fill-opacity", opacity);
      node.style.display = Number(opacity) > 0 ? "" : "none";
    }
  }

  // `wipers` says the wipers are switched on (`sweep` already parks the blades when they are off). Only
  // then, in the weathers they sweep in (render/cars.js: rain and snow), are the blades drawn, each on a
  // layer of its own. At other times they are parked behind the dashboard, where the trim hides them.
  update(mode, weather, sweep, fov = HOOD_FOV, atmosphere = DAYLIGHT, wipers = false) {
    const hood = mode === "hood";
    if (this.hood !== hood) {
      this.hood = hood;
      this.root.style.display = hood ? "block" : "none";
      if (hood) this.measure();
    }
    if (!hood) return;
    this.fitGlass(fov);
    this.light(atmosphere ?? DAYLIGHT);
    const sweeping = wipers === true && (weather === "rain" || weather === "snow");
    if (this.sweeping !== sweeping) {
      this.sweeping = sweeping;
      for (const { sheet } of this.blades) {
        sheet.classList.toggle("cockpit-sweeping", sweeping);
        sheet.style.display = sweeping ? "" : "none";
      }
    }
    const raining = weather === "rain";
    if (this.wet !== (raining && sweeping)) {
      this.wet = raining && sweeping;
      this.rim.style.display = this.wet ? "" : "none";
      for (const { wet } of this.blades) wet.style.display = this.wet ? "" : "none";
    }
    if (this.raining !== raining) {
      this.raining = raining;
      if (raining) this.drawBeads();
      this.drops.style.display = raining ? "block" : "none";
      this.glints.style.display = raining ? "" : "none";
      this.fitSheets();
    }
    // Match the exterior sweep timing. The glass uses screen angles so the blades park behind the dashboard.
    const angle = PARK + sweep * ARC;
    this.lastAngle = angle.toFixed(2);
    this.turnBlades(angle);
  }
}
