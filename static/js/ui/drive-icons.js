// These are decorative. Every action and instruction also has a text label.
const paths = {
  wheel:
    "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z M2 11q10-5 20 0 M3 14q7 0 7 7 M21 14q-7 0-7 7 M13 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z",
  flag: "M5 22V4c6-5 8 4 15-1v11c-7 5-9-4-15 1",
  watch: "M2 12Q12-4 22 12 12 28 2 12Z M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5",
  rain: "M6 15a4.5 4.5 0 0 1-.4-9 6 6 0 0 1 11.3 1A4 4 0 0 1 18 15 M10 13l-2 5m7-5-3 8m6-3-1 3",
  settings: "M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  view: "M5 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm11 4 6-3v10l-6-3",
  sound: "M3 9h4l5-5v16l-5-5H3ZM16 9q3 3 0 6m3-9q6 6 0 12",
  "sound-off": "M3 9h4l5-5v16l-5-5H3Zm13 .5 5 5m0-5-5 5",
  photo:
    "M3 7h4l2-3h6l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  insights: "M4 20V10m5 10V4m6 16v-7m5 7V7",
  straight: "M12 21V3m-7 7 7-7 7 7",
  left: "M18 21v-8a5 5 0 0 0-5-5H4m5-5L4 8l5 5",
  right: "M6 21v-8a5 5 0 0 1 5-5h9m-5-5 5 5-5 5",
  "slight left": "M17 21v-6L6 4m0 9V4h9",
  "slight right": "M7 21v-6L18 4m0 9V4H9",
  sharp_left: "M18 21V5a2 2 0 0 0-3.4-1.4L4 14m0-8v8h8",
  sharp_right: "M6 21V5a2 2 0 0 1 3.4-1.4L20 14m0-8v8h-8",
  uturn: "M19 21V9A7 7 0 0 0 5 9v8m-4-4 4 4 4-4",
  roundabout: "M12 22v-6a7 7 0 1 0-6-3M2 10l4 3 3-4",
  arrived: "M4 12l5 5L20 6",
  paused: "M8 5v14M16 5v14",
  play: "M8 5l11 7-11 7Z",
  autopilot:
    "M6 9h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM12 9V5m-1.5 0h3M9 13.5v2m6-2v2M1.5 13v3m21-3v3",
  lab: "M9 3h6m-5 0v6.5L4.7 18a2 2 0 0 0 1.7 3h11.2a2 2 0 0 0 1.7-3L14 9.5V3M7.3 14.5h9.4",
  "signal-left": "M12 4 3 12l9 8v-5h9V9h-9Z",
  "signal-right": "m12 4 9 8-9 8v-5H3V9h9Z",
  horn: "M4 10v4h4l9 5V5l-9 5ZM8 14v5h2.5M20 9.5q1.8 2.5 0 5",
  rewind: "M11 6.5 4.5 12l6.5 5.5ZM19.5 6.5 13 12l6.5 5.5Z",
  map: "M9 4.5 3 7v12.5l6-2.5 6 2.5 6-2.5V4.5L15 7ZM9 4.5V17m6-10v12.5",
  menu: "M4 7h16M4 12h16M4 17h16",
  help: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9.4 9.6a2.7 2.7 0 1 1 3.9 2.3c-.9.5-1.3 1-1.3 1.9M12 16.9v.1",
  more: "M6 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM20 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  expand: "M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7",
  close: "M6 6l12 12M18 6 6 18",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  north: "M12 3l6 17-6-4-6 4Z",
  snow: "M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17M9.5 3.5 12 6l2.5-2.5m-5 17L12 18l2.5 2.5",
  fog: "M7 5h9M3 9.5h14m4 0h-1M4 14h16M7 18.5h10",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z",
  dawn: "M2 19h20M7 19a5 5 0 0 1 10 0M12 11V4M9.5 6.5 12 4l2.5 2.5M4 12.5 5.5 14m14.5-1.5L18.5 14",
  timer: "M20 14a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM12 10v4l2.5 1.5M9.5 2h5",
  search: "M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0ZM20.5 20.5l-5.2-5.2",
  shuffle:
    "M3 7h3.5c5.5 0 5 10 10.5 10h4m-3-3 3 3-3 3M3 17h3.5c1.8 0 2.9-1.1 3.7-2.5M13 9.5C13.8 8 14.9 7 17 7h4m-3-3 3 3-3 3",
  swap: "M8 19V5M4.5 8.5 8 5l3.5 3.5M16 5v14m-3.5-3.5L16 19l3.5-3.5",
  link: "M9.5 14.5l5-5M11 6.5l1.5-1.5A4.6 4.6 0 0 1 19 11.5L17.5 13M13 17.5 11.5 19A4.6 4.6 0 0 1 5 12.5L6.5 11",
  filter: "M3 6h18M6.5 12h11M10 18h4",
  compare: "M5 20V11m5 9V4m4 16v-6m5 6V8",
  book: "M12 6c-2.5-2-5.5-2-9-1.5V19c3.5-.5 6.5-.5 9 1.5 2.5-2 5.5-2 9-1.5V4.5C17.5 4 14.5 4 12 6Zm0 0v14.5",
  back: "M20 12H4m7-7-7 7 7 7",
  return: "M5 9h10a5 5 0 0 1 0 10h-4M10 4 5 9l5 5",
  garage:
    "M3 16v-3.500l2-1 2.5-4.5h8l3.500 4.5 2 1V16h-2M9 16h6M5 16H3M9 16.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM19 16.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM5.5 11.500H19",
  city: "M4 21V9h6v12M10 21V3h7v18M17 21v-9h3v9M2 21h20M13 7h1M13 11h1M13 15h1M7 13v.1M7 17v.1",
  picture:
    "M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3.500 17l5-5 4 4 3-3 5 4.5M17 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  gamepad:
    "M7 7h10a5 5 0 0 1 5 5.5c0 3-1 5.5-3 5.5s-2.5-3-4.5-3h-5C7.500 15 7 18 5 18s-3-2.5-3-5.5A5 5 0 0 1 7 7ZM8 9.500v3M6.5 11h3M15 10v.1M17.500 12v.1",
  speech: "M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 9h8M8 12h5",
  screen: "M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM12 16v4M8 20h8",
  bell: "M6 17v-6a6 6 0 0 1 12 0v6l2 1.500H4ZM10 21h4M12 5V3",
  access: "M14 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM4.5 9.500 10 11h4l5.5-1.500M10 11v4l-2 6M14 11v4l2 6",
  save: "M12 3v11m-4-4 4 4 4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  junction: "M9 3v6H3m0 6h6v6m6 0v-6h6m0-6h-6V3",
  person: "M14.5 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM12 9.5v5.5m0 0-3.5 6.5M12 15l3.5 6.5M7 12.5l5-2 5 2",
  car: "M4 17v-4l2-6h12l2 6v4ZM4 13h16M7 17v2.5m10-2.5v2.5M7.5 15h.01m9 0h.01",
  cone: "M10 4h4l4 16H6ZM8.7 9.5h6.6M7.4 14.7h9.2M3 20h18",
  parking: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM9.5 17V7H13a3 3 0 0 1 0 6H9.5",
  star: "M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.7l6.2-.9Z",
};

export function driveIcon(name) {
  const svg = pathIcon(Object.hasOwn(paths, name) ? paths[name] : paths.straight);
  svg.dataset.icon = name;
  return svg;
}

export function pathIcon(data) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "drive-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", data);
  svg.append(path);
  return svg;
}
