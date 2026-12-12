import { HOOD_FOV } from "../render/camera-lens.js";

const svgNode = (tag, attrs = {}) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
};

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

// A blade sweeps an annular sector. Leave room for its rubber edge and
// the longest bead, so a moving blade never passes through a stationary drop.
function swept(dx, dy) {
  const radius = Math.hypot(dx, dy);
  if (radius < inside || radius > outside) return false;
  const angle = Math.atan2(dx, dy) * (180 / Math.PI);
  return angle >= minAngle && angle <= maxAngle;
}

// Hood-view glass and two sweeping blades. A DOM layer keeps this out of shadow/reflection passes.
export class Cockpit {
  constructor() {
    this.root = svgNode("svg", {
      class: "cockpit",
      viewBox: "0 0 1600 1000",
      preserveAspectRatio: "none",
      "aria-hidden": "true",
    });
    this.root.style.display = "none";
    // Pillars and dashboard are solid trim. Translucency here let roadside grass and wet
    // reflections show through as moving green patches around the lower windshield.
    this.frame = svgNode("path", { fill: "#081017" });
    this.drops = svgNode("g", { class: "windshield-drops", opacity: ".28" });
    this.blades = [550, 1030].map((x) => {
      const g = svgNode("g");
      const edge = `M${x - INNER[0]} ${PIVOT_Y - INNER[1]} L${x - OUTER[0]} ${PIVOT_Y - OUTER[1]}`;
      g.append(
        svgNode("path", {
          d: `M${x} ${PIVOT_Y} L${x - 70} 810 L${x - 255} 610`,
          fill: "none",
          stroke: "#070b10",
          "stroke-width": "7",
          "stroke-linecap": "round",
        }),
        svgNode("path", {
          d: edge,
          fill: "none",
          stroke: "#090e13",
          "stroke-width": "12",
          "stroke-linecap": "round",
        }),
        svgNode("path", {
          d: edge,
          fill: "none",
          stroke: "#83949d",
          "stroke-opacity": ".35",
          "stroke-width": "2",
        }),
      );
      return { g, x };
    });
    this.wipers = svgNode("g");
    this.wipers.append(...this.blades.map((b) => b.g));
    this.root.append(this.drops, this.wipers, this.frame);
    document.body.append(this.root);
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
    this.frame.setAttribute(
      "d",
      `M0 0 L75 0 L185 ${sides} Q800 ${centre} 1415 ${sides} L1525 0 L1600 0 L1600 1000 L0 1000 Z`,
    );
    this.wipers.setAttribute("transform", `translate(0 500) scale(1 ${scale}) translate(0 -500)`);
    // Preserve the distribution on the glass as the lens changes, testing
    // each bead in the unscaled coordinates of the wiper mechanism.
    this.drops.replaceChildren();
    for (let i = 0; i < 80; i++) {
      const x = 170 + ((i * 317) % 1250);
      const y = 35 + ((i * 173) % 710);
      const dy = PIVOT_Y - (500 + (y - 500) / scale);
      if (this.blades.some((blade) => swept(x - blade.x, dy))) continue;
      this.drops.append(
        svgNode("ellipse", {
          cx: x,
          cy: y,
          rx: 2 + (i % 3),
          ry: scale * (4 + (i % 5)),
          fill: "#d7ebf5",
          stroke: "#0e2030",
          "stroke-width": ".8",
        }),
      );
    }
  }

  update(mode, weather, sweep, fov = HOOD_FOV) {
    const hood = mode === "hood";
    if (this.hood !== hood) {
      this.hood = hood;
      this.root.style.display = hood ? "block" : "none";
    }
    if (!hood) return;
    this.fitGlass(fov);
    const raining = weather === "rain";
    if (this.raining !== raining) {
      this.raining = raining;
      this.drops.style.display = raining ? "block" : "none";
    }
    // Match the exterior sweep timing. The glass uses screen angles so the blades park behind the dashboard.
    const angle = PARK + sweep * ARC;
    const transform = angle.toFixed(2);
    if (this.lastAngle === transform) return;
    this.lastAngle = transform;
    for (const blade of this.blades) blade.g.setAttribute("transform", `rotate(${transform} ${blade.x} ${PIVOT_Y})`);
  }
}
