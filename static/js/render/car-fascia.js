// Each model's face: its headlamps and running-light signature, grille and intakes, and its rear lamps,
// plate recess and lower bumper. Everything is laid on the body's own skin (car-loft.js band and disc),
// so a lamp wraps round the corner with the panel it sits in.
//
// Places are [metres round from the middle of the nose or tail, low, high]. A rear lamp has a running
// signature (`blade`) that glows whenever the lights are on and a `stop` area that only the brakes light.
import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { band, disc } from "./car-loft.js";
import { finished, FINISH } from "./car-finish.js";

const BLACK = 0x0b0c0e,
  DARK = 0x17191c,
  SLAT = 0x3b3f45,
  CHROME = 0xd8dde2,
  AMBER = 0xb5661a;

const FACES = {
  sedan: {
    lamp: [
      [0.47, 0.68, 0.714],
      [0.72, 0.662, 0.744],
      [1.0, 0.684, 0.804],
      [1.12, 0.73, 0.826],
    ],
    drl: [
      [
        [0.49, 0.702, 0.712],
        [0.72, 0.73, 0.743],
        [1.0, 0.786, 0.802],
        [1.1, 0.812, 0.824],
      ],
      [
        [0.49, 0.682, 0.694],
        [0.66, 0.668, 0.682],
      ],
    ],
    projectors: [
      [0.74, 0.698, 0.021],
      [0.86, 0.712, 0.021],
    ],
    grille: [
      [0, 0.392, 0.634],
      [0.3, 0.4, 0.64],
      [0.43, 0.432, 0.634],
    ],
    slats: 4,
    bright: [
      [
        [0, 0.646, 0.656],
        [0.47, 0.684, 0.694],
      ],
    ],
    intakes: [
      [
        [0, 0.262, 0.34],
        [0.52, 0.27, 0.34],
      ],
      [
        [0.7, 0.33, 0.48],
        [0.8, 0.33, 0.5],
        [0.9, 0.38, 0.49],
      ],
    ],
    fog: [0.79, 0.385],
    signal: [
      [0.93, 0.694, 0.717],
      [1.08, 0.738, 0.764],
    ],
    housing: [
      [0, 0.868, 0.915],
      [0.42, 0.866, 0.92],
      [0.56, 0.806, 0.926],
      [0.94, 0.815, 0.937],
      [1.1, 0.85, 0.935],
    ],
    blade: [
      [
        [0, 0.888, 0.899],
        [0.44, 0.888, 0.9],
        [0.6, 0.893, 0.912],
        [1.07, 0.9, 0.925],
      ],
      [
        [0.565, 0.822, 0.888],
        [0.6, 0.822, 0.892],
      ],
    ],
    stop: [
      [0.62, 0.838, 0.884],
      [0.94, 0.844, 0.89],
    ],
    rearSignal: [
      [0.63, 0.815, 0.829],
      [0.93, 0.822, 0.836],
    ],
    plate: 0.72,
    badge: 0.952,
  },
  hatch: {
    lamp: [
      [0.5, 0.708, 0.745],
      [0.7, 0.687, 0.8],
      [0.92, 0.705, 0.855],
      [1.08, 0.755, 0.877],
    ],
    drl: [
      [
        [0.54, 0.691, 0.708],
        [0.7, 0.687, 0.703],
        [0.92, 0.705, 0.723],
        [1.06, 0.753, 0.769],
      ],
      [
        [0.88, 0.72, 0.845],
        [0.905, 0.723, 0.849],
      ],
    ],
    projectors: [
      [0.7, 0.764, 0.023],
      [0.8, 0.782, 0.023],
    ],
    grille: [
      [0, 0.6, 0.717],
      [0.48, 0.618, 0.729],
    ],
    slats: 1,
    bright: [],
    intakes: [
      [
        [0, 0.27, 0.47],
        [0.42, 0.28, 0.46],
        [0.56, 0.31, 0.42],
      ],
      [
        [0.74, 0.36, 0.5],
        [0.86, 0.38, 0.49],
      ],
    ],
    fog: [0.8, 0.43],
    signal: [
      [0.72, 0.709, 0.723],
      [0.87, 0.719, 0.735],
    ],
    housing: [
      [0.6, 0.79, 0.985],
      [0.78, 0.76, 0.99],
      [1.0, 0.785, 0.98],
      [1.08, 0.83, 0.96],
    ],
    blade: [
      [
        [0.625, 0.945, 0.97],
        [0.82, 0.95, 0.976],
        [1.04, 0.935, 0.962],
      ],
      [
        [0.85, 0.8, 0.945],
        [0.89, 0.8, 0.945],
      ],
    ],
    stop: [
      [0.645, 0.86, 0.925],
      [0.825, 0.86, 0.928],
    ],
    rearSignal: [
      [0.7, 0.8, 0.838],
      [0.83, 0.79, 0.838],
    ],
    plate: 0.72,
    badge: 0.9,
  },
  sport: {
    lamp: [
      [0.52, 0.57, 0.6],
      [0.76, 0.562, 0.642],
      [1.02, 0.595, 0.71],
      [1.16, 0.65, 0.74],
    ],
    drl: [
      [
        [0.53, 0.588, 0.599],
        [0.76, 0.628, 0.641],
        [1.02, 0.694, 0.709],
        [1.14, 0.726, 0.738],
      ],
    ],
    projectors: [
      [0.78, 0.595, 0.018],
      [0.88, 0.607, 0.018],
      [0.98, 0.622, 0.018],
    ],
    grille: [
      [0, 0.225, 0.45],
      [0.42, 0.23, 0.46],
      [0.56, 0.27, 0.435],
    ],
    slats: 3,
    bright: [],
    intakes: [
      [
        [0.72, 0.24, 0.42],
        [0.86, 0.25, 0.45],
        [0.96, 0.32, 0.45],
      ],
    ],
    fog: [0.82, 0.31],
    signal: [
      [0.93, 0.595, 0.61],
      [1.1, 0.642, 0.66],
    ],
    housing: [
      [0, 0.79, 0.85],
      [0.6, 0.782, 0.858],
      [0.96, 0.782, 0.872],
      [1.12, 0.815, 0.87],
    ],
    blade: [
      [
        [0, 0.828, 0.84],
        [0.6, 0.832, 0.846],
        [1.09, 0.848, 0.863],
      ],
    ],
    stop: [
      [0.42, 0.8, 0.82],
      [1.0, 0.8, 0.832],
    ],
    rearSignal: [
      [0.72, 0.785, 0.795],
      [0.98, 0.786, 0.796],
    ],
    plate: 0.6,
    badge: 0.88,
  },
  wagon: {
    lamp: [
      [0.48, 0.705, 0.743],
      [0.72, 0.691, 0.771],
      [1.0, 0.71, 0.825],
      [1.12, 0.755, 0.847],
    ],
    drl: [
      [
        [0.5, 0.731, 0.742],
        [0.72, 0.757, 0.77],
        [1.0, 0.808, 0.824],
        [1.1, 0.833, 0.845],
      ],
      [
        [0.6, 0.697, 0.753],
        [0.622, 0.696, 0.757],
      ],
    ],
    projectors: [
      [0.72, 0.725, 0.021],
      [0.84, 0.737, 0.021],
    ],
    grille: [
      [0, 0.41, 0.675],
      [0.36, 0.42, 0.681],
      [0.46, 0.45, 0.675],
    ],
    slats: 5,
    bright: [
      [
        [0, 0.687, 0.697],
        [0.46, 0.697, 0.708],
      ],
    ],
    intakes: [
      [
        [0, 0.28, 0.355],
        [0.55, 0.288, 0.355],
      ],
      [
        [0.7, 0.35, 0.5],
        [0.8, 0.35, 0.52],
        [0.9, 0.4, 0.5],
      ],
    ],
    fog: [0.79, 0.4],
    signal: [
      [0.93, 0.72, 0.743],
      [1.08, 0.761, 0.785],
    ],
    housing: [
      [0.5, 0.836, 0.905],
      [0.7, 0.816, 0.96],
      [0.95, 0.825, 0.99],
      [1.12, 0.87, 0.985],
    ],
    blade: [
      [
        [0.52, 0.858, 0.876],
        [0.74, 0.86, 0.88],
        [0.78, 0.862, 0.884],
      ],
      [
        [0.78, 0.862, 0.965],
        [0.81, 0.864, 0.97],
      ],
      [
        [0.81, 0.955, 0.974],
        [1.09, 0.96, 0.98],
      ],
    ],
    stop: [
      [0.83, 0.88, 0.94],
      [1.04, 0.89, 0.945],
    ],
    rearSignal: [
      [0.74, 0.832, 0.846],
      [1.0, 0.846, 0.86],
    ],
    plate: 0.72,
    badge: 0.9,
  },
  suv: {
    lamp: [
      [0.62, 0.8, 0.96],
      [0.84, 0.8, 0.966],
      [1.0, 0.82, 0.97],
      [1.08, 0.85, 0.968],
    ],
    drl: [
      [
        [0.635, 0.938, 0.952],
        [0.84, 0.944, 0.958],
        [1.06, 0.95, 0.962],
      ],
      [
        [0.635, 0.812, 0.94],
        [0.655, 0.812, 0.94],
      ],
      [
        [0.655, 0.812, 0.826],
        [0.86, 0.814, 0.828],
      ],
    ],
    projectors: [
      [0.74, 0.88, 0.036],
      [0.88, 0.884, 0.036],
    ],
    grille: [
      [0, 0.8, 0.96],
      [0.56, 0.8, 0.96],
    ],
    slats: 2,
    posts: 7,
    bright: [],
    intakes: [
      [
        [0, 0.49, 0.68],
        [0.5, 0.49, 0.68],
        [0.6, 0.53, 0.65],
      ],
    ],
    fog: [0.86, 0.62],
    signal: [
      [0.94, 0.84, 0.862],
      [1.05, 0.862, 0.884],
    ],
    housing: [
      [0.74, 0.84, 1.1],
      [0.88, 0.83, 1.105],
      [1.04, 0.85, 1.1],
      [1.1, 0.87, 1.09],
    ],
    blade: [
      [
        [0.76, 0.86, 1.085],
        [0.785, 0.86, 1.085],
      ],
      [
        [0.785, 1.065, 1.085],
        [1.07, 1.067, 1.087],
      ],
      [
        [0.785, 0.86, 0.88],
        [1.05, 0.872, 0.892],
      ],
    ],
    stop: [
      [0.81, 0.945, 1.045],
      [1.0, 0.95, 1.045],
    ],
    rearSignal: [
      [0.81, 0.895, 0.93],
      [0.98, 0.9, 0.935],
    ],
    plate: 0.86,
    badge: 1.06,
  },
  pickup: {
    lamp: [
      [0.66, 0.83, 1.05],
      [0.88, 0.83, 1.055],
      [1.02, 0.85, 1.058],
      [1.1, 0.88, 1.055],
    ],
    drl: [
      [
        [0.675, 0.845, 1.035],
        [0.705, 0.845, 1.035],
      ],
      [
        [0.705, 1.02, 1.036],
        [1.08, 1.026, 1.042],
      ],
      [
        [0.705, 0.845, 0.86],
        [0.92, 0.848, 0.863],
      ],
    ],
    projectors: [
      [0.8, 0.945, 0.036],
      [0.93, 0.95, 0.036],
    ],
    grille: [
      [0, 0.8, 1.05],
      [0.6, 0.8, 1.05],
    ],
    slats: 3,
    bright: [
      [
        [0, 0.905, 0.945],
        [0.6, 0.905, 0.945],
      ],
    ],
    intakes: [
      [
        [0, 0.54, 0.66],
        [0.56, 0.54, 0.66],
      ],
    ],
    bumper: [
      [0, 0.68, 0.775],
      [0.9, 0.68, 0.775],
      [1.1, 0.7, 0.77],
    ],
    fog: [0.8, 0.6],
    signal: [
      [0.96, 0.88, 0.915],
      [1.07, 0.9, 0.93],
    ],
    housing: [
      [0.8, 0.8, 1.17],
      [0.92, 0.8, 1.17],
      [1.06, 0.8, 1.17],
    ],
    blade: [
      [
        [0.815, 0.98, 1.155],
        [0.838, 0.98, 1.155],
      ],
      [
        [0.838, 1.137, 1.155],
        [1.045, 1.137, 1.155],
      ],
      [
        [0.838, 0.98, 0.998],
        [1.045, 0.98, 0.998],
      ],
    ],
    stop: [
      [0.86, 1.02, 1.115],
      [1.03, 1.02, 1.115],
    ],
    rearSignal: [
      [0.83, 0.885, 0.955],
      [1.04, 0.885, 0.955],
    ],
    plate: 0.68,
    badge: 1.02,
  },
  liftback: {
    lamp: [
      [0.58, 0.655, 0.683],
      [0.8, 0.641, 0.725],
      [1.02, 0.67, 0.785],
      [1.14, 0.72, 0.805],
    ],
    drl: [
      [
        [0, 0.687, 0.694],
        [0.58, 0.675, 0.685],
        [0.8, 0.711, 0.724],
        [1.02, 0.769, 0.784],
        [1.12, 0.793, 0.804],
      ],
    ],
    projectors: [
      [0.82, 0.675, 0.02],
      [0.93, 0.687, 0.02],
    ],
    intakes: [
      [
        [0, 0.25, 0.35],
        [0.5, 0.255, 0.35],
        [0.62, 0.28, 0.335],
      ],
      [
        [0.82, 0.32, 0.46],
        [0.89, 0.33, 0.465],
      ],
    ],
    bright: [],
    fog: [0.72, 0.3],
    signal: [
      [0.96, 0.677, 0.697],
      [1.1, 0.72, 0.742],
    ],
    housing: [
      [0, 0.93, 0.985],
      [0.6, 0.925, 0.99],
      [0.98, 0.905, 0.995],
      [1.13, 0.92, 0.985],
    ],
    blade: [
      [
        [0, 0.957, 0.969],
        [0.6, 0.958, 0.972],
        [1.1, 0.96, 0.978],
      ],
    ],
    stop: [
      [0.56, 0.936, 0.95],
      [1.02, 0.926, 0.95],
    ],
    rearSignal: [
      [0.72, 0.914, 0.922],
      [1.0, 0.908, 0.919],
    ],
    plate: 0.72,
    badge: 0.86,
  },
  crossover: {
    lamp: [
      [0.56, 0.72, 0.752],
      [0.78, 0.708, 0.77],
      [1.0, 0.72, 0.79],
      [1.1, 0.745, 0.8],
    ],
    drl: [
      [
        [0.46, 0.812, 0.824],
        [0.7, 0.822, 0.838],
        [1.06, 0.85, 0.868],
      ],
    ],
    projectors: [
      [0.74, 0.735, 0.018],
      [0.85, 0.742, 0.018],
      [0.95, 0.75, 0.018],
    ],
    grille: [
      [0, 0.61, 0.79],
      [0.42, 0.62, 0.795],
      [0.52, 0.66, 0.785],
    ],
    slats: 4,
    bright: [],
    intakes: [
      [
        [0, 0.4, 0.53],
        [0.52, 0.41, 0.53],
        [0.62, 0.44, 0.52],
      ],
    ],
    fog: [0.8, 0.53],
    signal: [
      [0.72, 0.806, 0.817],
      [1.04, 0.833, 0.846],
    ],
    housing: [
      [0, 0.905, 0.95],
      [0.5, 0.9, 0.96],
      [0.76, 0.845, 0.985],
      [1.0, 0.85, 1.0],
      [1.1, 0.89, 0.99],
    ],
    blade: [
      [
        [0, 0.924, 0.934],
        [0.5, 0.926, 0.942],
        [0.76, 0.955, 0.974],
        [1.08, 0.966, 0.985],
      ],
      [
        [0.8, 0.868, 0.882],
        [1.04, 0.874, 0.89],
      ],
    ],
    stop: [
      [0.79, 0.9, 0.94],
      [1.02, 0.905, 0.948],
    ],
    rearSignal: [
      [0.82, 0.852, 0.862],
      [1.0, 0.856, 0.866],
    ],
    plate: 0.76,
    badge: 0.86,
  },
};

const tag = (name, part) => {
  part.userData.part = name;
  return part;
};

// Where the rest of the car hangs its lights and plates.
export function facePlaces(tub) {
  const { d } = tub,
    face = FACES[d.name],
    wide = d.half / 0.95;
  const on = (end, a, y) => {
    const g = tub.gOf(end, a * wide);
    return tub.point(g, tub.vAt(tub.xOf(g), y));
  };
  const reach = [-0.08, -0.04, 0, 0.04, 0.08],
    frontY = d.sill(d.xf) + 0.16;
  const [a, y] = face.projectors[Math.floor(face.projectors.length / 2)];
  const middle = (stations) => {
    const [first, last] = [stations[0], stations.at(-1)];
    return [(first[0] + last[0]) / 2, (first[1] + first[2] + last[1] + last[2]) / 4];
  };
  return {
    head: on("front", a, y),
    tail: on("rear", ...middle(face.stop)),
    plateY: face.plate,
    // (a plate is flat: it clears the panel's furthest reach behind it)
    plateX: Math.min(...reach.map((t) => on("rear", 0, face.plate + t)[0])),
    frontPlate: [Math.max(...reach.map((t) => on("front", 0, frontY + t)[0])), frontY],
    fog: on("front", ...face.fog),
    reverse: on("rear", 0.42, d.sill(d.xr) + 0.17),
    fogAt: face.fog,
    wide,
  };
}

// How far the whole face stands off the panel, over each piece's own few millimetres.
export const LIFT = { full: 0.0055, shell: 0.018, distant: 0.02 };

// The face's shapes, sorted by what lights them. `detail`: "full", "shell" (flat lenses a parked car at
// 30 m shows) or "distant" (the outlines, coloured into the body's one dark draw).
export function carFace(tub, detail = "full") {
  const { d } = tub,
    face = FACES[d.name],
    wide = d.half / 0.95;
  const full = detail === "full";
  // (a coarser body's flat panels stand further off the true surface between their corners)
  const up = full ? LIFT.full : detail === "shell" ? LIFT.shell : LIFT.distant;
  const step = full ? 0.055 : detail === "shell" ? 0.26 : 0.6;
  const scaled = (stations) => stations.map(([a, low, high]) => [a * wide, low, high]);
  // (a tall opening follows the curve of the panel in rows, or the panel would show through its middle)
  const tall = full ? 0.055 : 0.13;
  const strip = (end, stations, lift, options = {}) => {
    const rows = Math.ceil(Math.max(...stations.map(([, low, high]) => high - low)) / tall);
    return band(tub, end, scaled(stations), { lift: up + lift, step, rows, edges: full, ...options });
  };
  const part = (list, name, shape, color, finish) => list.push(tag(name, finished(shape, color, finish)));
  const out = { trim: [], chrome: [], plate: [], head: [], drl: [], tail: [], left: [], right: [], fog: [] };
  const { trim, chrome } = out;

  // The nose: dark openings, slats across them, and lamps behind a smoked cover.
  if (face.grille) {
    part(trim, "grille", strip("front", face.grille, 0.006), BLACK, FINISH.gloss);
    if (full) {
      const low = Math.max(...face.grille.map((s) => s[1])),
        high = Math.min(...face.grille.map((s) => s[2]));
      const reach = face.grille.at(-1)[0] - 0.02;
      for (let i = 1; i <= face.slats; i++) {
        const y = low + ((high - low) * i) / (face.slats + 1);
        part(
          chrome,
          "grille-slat",
          strip(
            "front",
            [
              [0, y - 0.006, y + 0.006],
              [reach, y - 0.005, y + 0.005],
            ],
            0.014,
            { step: 0.12, edges: false },
          ),
          SLAT,
          FINISH.gloss,
        );
      }
      for (let i = 1; i <= (face.posts ?? 0); i++) {
        const a = (reach * i) / (face.posts + 0.5);
        part(
          chrome,
          "grille-slat",
          strip(
            "front",
            [
              [a - 0.014, low + 0.012, high - 0.012],
              [a + 0.014, low + 0.012, high - 0.012],
            ],
            0.018,
            { edges: false },
          ),
          SLAT,
          FINISH.gloss,
        );
      }
    }
  }
  for (const opening of face.intakes) part(trim, "intake", strip("front", opening, 0.006), BLACK, FINISH.satin);
  if (full)
    part(
      trim,
      "fog-surround",
      disc(tub, "front", face.fog[0] * wide, face.fog[1], 0.05, { lift: up + 0.007, sides: 12 }),
      BLACK,
      FINISH.satin,
    );
  if (face.bumper) part(chrome, "bumper", strip("front", face.bumper, 0.022), CHROME, FINISH.metal);
  part(trim, "headlamp-housing", strip("front", face.lamp, 0.006), DARK, FINISH.gloss);
  if (detail !== "distant") {
    for (const line of face.bright) part(chrome, "bright-line", strip("front", line, 0.0165), CHROME, FINISH.metal);
    const lens = full ? { sides: 12 } : { sides: 6 };
    for (const [a, y, r] of face.projectors) {
      out.head.push(disc(tub, "front", a * wide, y, r, { lift: up + 0.014, ...lens }));
      if (full)
        part(
          chrome,
          "projector-bezel",
          disc(tub, "front", a * wide, y, r * 1.28, { hole: r, lift: up + 0.0152, sides: 12 }),
          CHROME,
          FINISH.metal,
        );
    }
    for (const line of face.drl) out.drl.push(strip("front", line, 0.0135, { edges: false }));
  }

  // The tail: a dark housing with the signature proud of it, and the plate's recess.
  part(trim, "lamp-panel", strip("rear", face.housing, 0.006), 0x240607, FINISH.gloss);
  const pocket = [
    [0, face.plate - 0.1, face.plate + 0.1],
    [0.3, face.plate - 0.096, face.plate + 0.096],
  ];
  part(trim, "plate-pocket", strip("rear", pocket, 0.006), DARK, FINISH.satin);
  const lamp = (name, stations, brake) => {
    const shape = strip("rear", stations, 0.011, { edges: full });
    const uv = shape.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 1, brake);
    out.tail.push(tag(name, shape));
  };
  for (const line of face.blade) lamp("light-blade", line, 0);
  if (detail !== "distant") lamp("light-return", face.stop, 1);
  if (!full) return out;

  part(chrome, "badge", disc(tub, "rear", 0, face.badge, 0.026, { lift: up + 0.006, sides: 10 }), CHROME, FINISH.metal);
  part(
    chrome,
    "badge",
    disc(tub, "front", 0, d.closedNose ? 0.6 : face.grille[0][2] + 0.032, 0.026, { lift: up + 0.007, sides: 10 }),
    CHROME,
    FINISH.metal,
  );
  part(trim, "signal-lens", strip("rear", face.rearSignal, 0.009, { edges: false }), AMBER, FINISH.gloss);
  for (const [list, side] of [
    [out.left, -1],
    [out.right, 1],
  ])
    list.push(strip("front", face.signal, 0.0125, { side }), strip("rear", face.rearSignal, 0.0125, { side }));
  return out;
}

// Fictional mountain plate, only on the driven car. Use one cached texture across paint and
// model changes. The frame and inset sit directly on the rear plate in the shared body.
let plateMaterial;
export function addTouringPlate(body, [x, y]) {
  if (!plateMaterial) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 104;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#183142";
    ctx.fillRect(0, 0, 256, 104);
    ctx.fillStyle = "#fcfaf1";
    ctx.fillRect(4, 4, 248, 96);
    ctx.fillStyle = "#9ecfdd";
    ctx.beginPath();
    ctx.moveTo(4, 46);
    for (const [x, y] of [
      [42, 14],
      [62, 28],
      [112, 7],
      [153, 26],
      [168, 18],
      [185, 30],
      [216, 12],
      [252, 52],
      [252, 61],
      [4, 61],
    ])
      ctx.lineTo(x, y);
    ctx.fill();
    ctx.fillStyle = "#103856";
    ctx.textAlign = "center";
    ctx.font = "bold 62px sans-serif";
    ctx.fillText("OSD  42", 128, 80, 218);
    ctx.fillStyle = "#c14329";
    ctx.fillRect(26, 88, 204, 5);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    // A low-output plate light reveals the printing after dark.
    plateMaterial = new THREE.MeshStandardMaterial({
      map,
      roughness: 0.42,
      emissiveMap: map,
      emissive: 0xfff4dc,
      emissiveIntensity: 0,
    });
    shareActorResources([plateMaterial]);
  }
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.165).rotateY(-Math.PI / 2), plateMaterial);
  plate.name = "touring-plate";
  plate.position.set(x, y, 0);
  plate.receiveShadow = true;
  body.add(plate);
  return plate;
}
