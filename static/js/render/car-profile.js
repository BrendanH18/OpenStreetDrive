// A car from the side as a flat drawing, from the same curves its body is built with (car-designs.js): what
// the garage shows until its pictures are drawn, and where 3D isn't available. All six share one scale.

import { designFor } from "./car-designs.js";

// The drawing's room in metres: the longest car with a little air, and the ground at the bottom.
export const PROFILE_M = Object.freeze({ width: 5.8, height: 2 });

const round = (v) => Math.round(v * 1000) / 1000;
const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

// The outlines as SVG path data in metres, y down, with the car's middle in the middle of the room.
export function carProfile(model) {
  const { spec, style } = model;
  const d = designFor(style, spec);
  const shift = PROFILE_M.width / 2 - (d.xr + d.xf) / 2;
  const at = (x, y) => `${round(x + shift)} ${round(PROFILE_M.height - 0.02 - y)}`;
  const path = (points) => `M${points.map(([x, y]) => at(x, y)).join("L")}Z`;

  // The lower body: along the shoulder from tail to nose, round the bumpers and back along the sill.
  const soft = 0.07;
  const end = (x, inward) => {
    const top = d.shoulder(x),
      low = d.sill(x);
    return [
      [x + inward * soft, low],
      [x, low + soft],
      [x, top - soft * 1.4],
      [x + inward * soft * 0.7, top - soft * 0.4],
    ];
  };
  const body = [
    ...end(d.xr, 1),
    ...steps(d.xr + soft * 2, d.xf - soft * 2, 40).map((x) => [x, d.shoulder(x)]),
    ...end(d.xf, -1).reverse(),
    ...steps(d.xf - soft * 2, d.xr + soft * 2, 16).map((x) => [x, d.sill(x)]),
  ];
  // The cabin: up the windshield, along the roof and down the rear glass.
  const cabin = [
    [d.cowl, d.shoulder(d.cowl) - 0.03],
    ...steps(d.header, d.rearHeader, 16).map((x) => [x, d.roof(x)]),
    [d.backlight, d.shoulder(d.backlight) - 0.03],
  ];
  // Its side windows, each from one pillar's line to the next.
  const glass = [];
  d.windows.forEach(([foot, top, kind], i) => {
    const next = d.windows[i + 1];
    if (kind !== "window" || !next) return;
    glass.push(
      path([
        [foot, d.shoulder(foot) + 0.035],
        ...steps(top, next[1], 6).map((x) => [x, d.roof(x) - 0.085]),
        [next[0], d.shoulder(next[0]) + 0.035],
      ]),
    );
  });
  const lift = round(PROFILE_M.height - 0.02 - d.tire);
  return {
    body: path(body),
    cabin: path(cabin),
    glass,
    wheels: [0, d.wb].map((x) => ({ x: round(x + shift), y: lift, r: d.tire, arch: round(d.arch) })),
  };
}

const NS = "http://www.w3.org/2000/svg";
const draw = (tag, attributes) => {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};

// The drawing itself. Its paint is the page's --vehicle-paint (css/settings.css).
export function profilePicture(model) {
  const { body, cabin, glass, wheels } = carProfile(model);
  const svg = draw("svg", {
    class: "car-profile",
    viewBox: `0 0 ${PROFILE_M.width} ${PROFILE_M.height}`,
    "aria-hidden": "true",
    focusable: "false",
  });
  svg.append(draw("path", { class: "profile-paint", d: cabin }), draw("path", { class: "profile-paint", d: body }));
  for (const d of glass) svg.append(draw("path", { class: "profile-glass", d }));
  for (const { x, y, r, arch } of wheels)
    svg.append(
      draw("circle", { class: "profile-arch", cx: x, cy: y, r: arch }),
      draw("circle", { class: "profile-tire", cx: x, cy: y, r }),
      draw("circle", { class: "profile-rim", cx: x, cy: y, r: round(r * 0.62) }),
    );
  return svg;
}
