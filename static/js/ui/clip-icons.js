import { driveIcon } from "./drive-icons.js";

const shared = {
  play: "play",
  pause: "paused",
  undo: "return",
  download: "save",
  close: "close",
  profile: "garage",
};

// Sweep and Crane share the same car. The arrows trace the camera's arc or descent.
const car = "M5 16l2-4h10l2 4v3H5ZM5 16h14M7 19v2m10-2v2";
const paths = {
  studio:
    "M3 9h18M8 4l3 5m3-5 3 5M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM10 12v5l5-2.5Z",
  in: "M9 4H4v16h5M20 12H8m4-4-4 4 4 4",
  out: "M15 4h5v16h-5M4 12h12m-4-4 4 4-4 4",
  split: "M9 6.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM9 17.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8.2 8.5 21 20M8.2 15.5 21 4",
  join: "M12 5v14M2 12h6m-3-3 3 3-3 3M22 12h-6m3-3-3 3 3 3",
  redo: "M19 9H9a5 5 0 0 0 0 10h4M14 4l5 5-5 5",
  auto: "M3 18l11-11 3 3L6 21ZM11 10l3 3M6 3v5M3.5 5.5h5M19 14v6m-3-3h6M19 3v2m-1-1h2",
  loop: "M3 11V9a3 3 0 0 1 3-3h12m-3-3 3 3-3 3M21 13v2a3 3 0 0 1-3 3H6m3 3-3-3 3-3",
  expand: "M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5",
  shrink: "M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5",
  down: "M6 9l6 6 6-6",
  zoomIn: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5M7 10.5h7M10.5 7v7",
  zoomOut: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5M7 10.5h7",
  share: "M12 15V3m-4 4 4-4 4 4M6 10H4v10h16V10h-2",
  chase: "M5 9l2-5h10l2 5v6H5ZM5 9h14M8 12h1m6 0h1M7 15v2m10-2v2M4 17l-2 4m18-4 2 4",
  hood: "M3 20v-3q9-4 18 0v3H3ZM5 13l4-9m10 9-4-9M12 5v1m0 3v2",
  wheel:
    "M2 13a10 10 0 0 1 20 0M18.5 13a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM12 13V6.5m0 6.5 6.2-2m-6.2 2 3.8 5.3M12 13l-3.8 5.3M12 13l-6.2-2M3 20h18",
  rear: "M12 3v3M4 6h16q2 0 2 2l-1 8q-.3 2-2 2H5q-1.7 0-2-2L2 8q0-2 2-2ZM7 18l3-7m7 7-3-7",
  sweep: `${car} M3 9c2-7 15-7 18 0m-5-1 5 1 1-5`,
  crane: `${car} M12 2v7m-3.5-3.5L12 9l3.5-3.5`,
  hero: "M3 14l3-5h12l3 5v5H3ZM3 14l5 1m13-1-5 1M12 2v3M5 3l2 2m12-2-2 2M6 19v2m12-2v2",
};

function glyph(name) {
  if (Object.hasOwn(shared, name)) return driveIcon(shared[name]);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", Object.hasOwn(paths, name) ? paths[name] : paths.studio);
  svg.append(path);
  return svg;
}

export function clipIcon(name) {
  const svg = glyph(name);
  svg.setAttribute("class", "clip-icon");
  svg.dataset.icon = name;
  svg.setAttribute("width", "22");
  svg.setAttribute("height", "22");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("pointer-events", "none");
  return svg;
}
