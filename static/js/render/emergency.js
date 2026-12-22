import { addBeaconSpill, litLensColor, REFLECT_AMBER, REFLECT_RED, syncBeaconSpill } from "./actor-details.js";
import {
  rollWheels,
  flashPhase,
  syncHeadMaterial,
  syncBrakeMaterial,
  syncBodySway,
  syncAmberLenses,
} from "./actor-motion.js";
import { carMaterials, finished, FINISH } from "./car-finish.js";
import {
  addCoachwork,
  addContact,
  addTruckWheels,
  bare,
  block,
  box,
  brakeLamp,
  cabGlass,
  Coach,
  detail,
  Fittings,
  merged,
  model,
  rod,
  sidesOf,
  spot,
  truckWheel,
} from "./coachwork.js";
// Emergency vehicles (sim/emergency.js): a box ambulance on a van chassis and a pumper fire truck with a
// crew cab, at their simulated sizes, in reflective striping with warning chevrons across the tail, and
// light bars that flash red and white (red, white and blue on the ambulance) while the siren is on. Local
// +X is forward, +Z is right, rear axle at the origin, as for cars.

import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { AMBULANCE, FIRE_TRUCK } from "../sim/vehicle.js";
import { blobTexture } from "./textures.js";
import { hash01 } from "./geo.js";
import { setLampGlare } from "./head-glare.js";
import { snowable } from "./weather.js";

const FLASH_S = 0.5; // one left-right cycle of the light bars
const BLACK = 0x17191c,
  SEAM = 0x2a2d30,
  CHROME = 0xc3c8cd,
  STEEL = 0x8c9299,
  YELLOW = 0xe6c51e,
  RED = 0xb3121b,
  WHITE = 0xf2f2ee;

export const shared = {
  glass: new THREE.MeshPhysicalMaterial({
    color: 0x141c24,
    metalness: 0.2,
    roughness: 0.05,
    clearcoat: 1,
    envMapIntensity: 2,
  }),
  trim: new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.7 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xd8dde2, metalness: 1, roughness: 0.2 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x19191a, roughness: 0.92 }),
  rim: new THREE.MeshStandardMaterial({ color: 0xb4b9c0, metalness: 1, roughness: 0.3 }),
  white: snowable(
    new THREE.MeshPhysicalMaterial({ color: 0xf2f2ee, metalness: 0.2, roughness: 0.35, clearcoat: 0.8 }),
    "car",
  ),
  red: snowable(
    new THREE.MeshPhysicalMaterial({ color: 0xb3121b, metalness: 0.35, roughness: 0.3, clearcoat: 1 }),
    "car",
  ),
  stripe: new THREE.MeshStandardMaterial({ color: 0xc8161d, roughness: 0.5 }),
  reflective: new THREE.MeshStandardMaterial({ color: 0xf5f0d8, emissive: 0x3a3520, roughness: 0.4 }),
  head: new THREE.MeshStandardMaterial({
    color: 0xdfe6ee,
    emissive: 0xfff1dc,
    emissiveIntensity: 0.6,
    roughness: 0.1,
    metalness: 0.4,
  }),
  blob: new THREE.MeshBasicMaterial({
    map: blobTexture(),
    transparent: true,
    depthWrite: false,
    color: 0x000000,
    opacity: 0.65,
  }),
};
shareActorResources(Object.values(shared));

// A light lens: its own material, so each vehicle's bars flash on their own. Flashing drives it far past
// daylight, so its glow is turned down by colour: a red lamp is meant to look red, not white.
export function lamp(color) {
  const { h, s } = new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 });
  const red = s >= 0.3 && (h < 0.05 || h > 0.95);
  const level = red ? 0.12 : s >= 0.3 && h < 0.2 ? 0.3 : 0.4;
  return new THREE.MeshStandardMaterial({
    color,
    emissive: new THREE.Color(red ? 0xff0000 : color).multiplyScalar(level),
    emissiveIntensity: 0,
    roughness: 0.2,
    transparent: true,
    opacity: 0.92,
  });
}

// An amber turn indicator's lens, for syncAmberLenses (actor-motion.js).
export const turnLens = () =>
  new THREE.MeshStandardMaterial({ color: 0xb06a12, emissive: 0xff9a1a, emissiveIntensity: 0, roughness: 0.3 });

// A truck's wheel, for the vehicles that have no pivots of their own.
export function wheel(r, width) {
  const mesh = new THREE.Mesh(truckWheel(r, width), carMaterials.part);
  mesh.castShadow = true;
  return mesh;
}

function ambulanceShapes(spec) {
  const tire = 0.4,
    wb = spec.wheelbase;
  const cab = new Coach({
    arches: [{ x: wb, y: tire, r: 0.52 }],
    stations: [2.9],
    rows: [
      { y: 0.36, front: 5.0, rear: 2.3, half: 0.96, nose: 0.3, tail: 0.02, bow: 0.1, color: WHITE },
      { y: 0.56, front: 5.08, half: 0.995, bow: 0.12 },
      { y: 0.95, front: 5.1, half: 1.0 },
      { y: 1.12, front: 5.05, nose: 0.34 },
      { y: 1.22, front: 4.92, nose: 0.37 },
      { y: 1.32, front: 4.6, nose: 0.38, bow: 0.15 },
      { y: 1.42, front: 4.22, bow: 0.2 },
      { y: 1.47, front: 4.06, nose: 0.34, bow: 0.26 },
      { y: 2.06, front: 3.6, half: 0.93, nose: 0.3, bow: 0.24 },
      { y: 2.18, front: 3.4, half: 0.89 },
      { y: 2.25, front: 3.1, half: 0.8 },
    ],
  });
  const module = new Coach({
    arches: [{ x: 0, y: tire, r: 0.52 }],
    stations: [1.9, 1.2, -1.0],
    rows: [
      { y: 0.42, front: 2.42, rear: -1.57, half: 1.06, nose: 0.05, tail: 0.05, bow: 0, color: WHITE },
      { y: 0.5, front: 2.44, rear: -1.6, half: 1.075 },
      { y: 1.25, front: 2.44 },
      { y: 2.64, front: 2.44 },
      { y: 2.71, front: 2.415, rear: -1.575, half: 1.05 },
      { y: 2.745, front: 2.35, rear: -1.51, half: 0.985 },
    ],
  });
  const paint = [cab.skin(), module.skin(0.01)];
  const mark = (coach, face, u0, u1, lo, hi, hex, options) =>
    paint.push(finished(coach.patch(face, u0, u1, lo, hi, { lift: 0.003, ...options }), hex, 0));
  const f = new Fittings();
  const glass = [];
  for (const side of [-1, 1]) {
    // the reflective belt line, red over a fine blue one, along the box and the cab
    for (const [lo, hi, hex] of [
      [1.0, 1.26, RED],
      [0.93, 0.965, 0x1d4e9e],
    ]) {
      mark(module, "side", -1.55, 2.39, lo, hi, hex, { side });
      mark(cab, "side", 2.44, 4.55, lo - 0.08, hi - 0.1, hex, { side });
    }
    // six arms round a point: the sign of an ambulance
    for (const turn of [0, 1, 2]) {
      const a = Math.PI / 2 + (turn * Math.PI) / 3;
      const reach = [Math.cos(a) * 0.24, Math.sin(a) * 0.24];
      const star = (coach, face, u, y, scale, options) =>
        paint.push(
          finished(
            coach.line(
              face,
              [
                [u - reach[0] * scale, y - reach[1] * scale],
                [u + reach[0] * scale, y + reach[1] * scale],
              ],
              0.13 * scale,
              { lift: 0.004 + turn * 0.0006, ...options },
            ),
            0x1d4e9e,
            0,
          ),
        );
      star(module, "side", 0.35, 1.86, 1, { side });
      star(module, "rear", side * 0.53, 1.62, 0.55, {});
    }
    paint.push(finished(module.letters("side", "AMBULANCE", 0.26, 2.3, 0.2, { side }), RED, 0));
    // doors and lockers down the side
    const cut = (points, options) => f.add(module.line("side", points, 0.012, { side, lift: 0.003, ...options }), SEAM);
    const locker = (x0, x1, y0, y1) =>
      cut(
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
        { closed: true },
      );
    locker(1.42, 2.3, 0.52, side > 0 ? 2.56 : 1.5);
    locker(0.62, 1.34, 0.52, 1.5);
    locker(-1.5, -0.6, 0.52, 1.5);
    if (side < 0) locker(1.42, 2.3, 1.54, 2.56);
    f.add(
      module.pane(
        "side",
        [
          [1.5, 1.62],
          [2.2, 1.62],
          [2.2, 2.3],
          [1.5, 2.3],
        ],
        { side, round: 0.07, lift: 0.005 },
      ),
      0x222b31,
      FINISH.gloss,
    );
    f.add(block(0.26, 0.05, 0.05, 1.56, 1.36, side * 1.1), CHROME, FINISH.metal, "side-door-grab-handles");
    f.add(block(0.2, 0.05, 0.03, 0.72, 1.36, side * 1.08), CHROME, FINISH.metal);
    f.add(block(0.2, 0.05, 0.03, -0.72, 1.36, side * 1.08), CHROME, FINISH.metal);
    // scene lights high on the box
    for (const x of [1.24, -1.36]) {
      f.add(block(0.3, 0.13, 0.04, x, 2.52, side * 1.085, 0.012), CHROME, FINISH.metal);
      f.add(block(0.25, 0.09, 0.05, x, 2.52, side * 1.087, 0.012), 0xd8dde0, FINISH.gloss);
    }
    f.add(block(1.0, 0.05, 0.14, 3.0, 0.36, side * 0.95), 0x6d7277, 0.5);
    // cab door
    const door = (points) => f.add(cab.line("side", points, 0.012, { side, lift: 0.003 }), SEAM);
    door([
      [3.35, 0.86],
      [3.35, 1.42],
    ]);
    door([
      [2.56, 2.1],
      [2.56, 0.5],
      [3.3, 0.5],
    ]);
    f.add(
      cab.pane(
        "side",
        [
          [2.62, 1.45],
          [3.68, 1.45],
          [3.55, 1.62],
          [3.28, 2.05],
          [2.62, 2.05],
        ],
        { side, round: 0.06, lift: 0.004 },
      ),
      BLACK,
      FINISH.gloss,
    );
    glass.push(
      cab.pane(
        "side",
        [
          [2.67, 1.5],
          [3.58, 1.5],
          [3.49, 1.64],
          [3.25, 2.0],
          [2.67, 2.0],
        ],
        { side, round: 0.05, lift: 0.009 },
      ),
    );
    f.add(block(0.18, 0.045, 0.045, 2.75, 1.3, side * 1.015), BLACK, 0.3);
    f.add(block(0.14, 0.34, 0.2, 3.72, 1.66, side * 1.2, 0.045), BLACK, 0.3, "cab-mirror-housings");
    f.add(block(0.012, 0.27, 0.15, 3.647, 1.67, side * 1.2, 0.005), 0x8fa0ad, FINISH.metal);
    for (const y of [1.56, 1.76]) f.add(rod([3.7, y, side * 0.92], [3.72, y, side * 1.14], 0.016), BLACK, 0.2);
    // rear doors: glass, hinges, a lamp cluster up each side
    f.add(module.patch("rear", side * 0.13, side * 0.76, 1.84, 2.36, { round: 0.06 }), 0x222b31, FINISH.gloss);
    f.add(block(0.03, 0.5, 0.6, -1.602, 2.1, side * 0.445, 0.008), 0x222b31, FINISH.gloss, "rear-door-glass");
    for (const y of [0.72, 1.55, 2.4])
      f.add(block(0.05, 0.12, 0.07, -1.61, y, side * 0.8), CHROME, FINISH.metal, "patient-door-hinges");
    f.add(
      module.line(
        "rear",
        [
          [side * 0.83, 0.56],
          [side * 0.83, 2.5],
        ],
        0.012,
        { lift: 0.0035 },
      ),
      SEAM,
    );
    f.add(
      module.patch("rear", side * 0.86, side * 1.045, 0.62, 1.5, { lift: 0.008, round: 0.04 }),
      CHROME,
      FINISH.metal,
    );
    f.add(
      module.patch("rear", side * 0.885, side * 1.02, 0.66, 0.84, { lift: 0.013, round: 0.03 }),
      0xd8dde0,
      FINISH.gloss,
    );
    f.add(block(0.03, 0.06, 0.16, -1.6, 2.655, side * 0.9, 0.01), REFLECT_RED, FINISH.gloss, "rear-clearance-markers");
  }
  paint.push(finished(module.patch("rear", -0.82, 0.82, 0.56, 1.32, { lift: 0.0025 }), YELLOW, 0));
  paint.push(finished(module.chevrons("rear", 0.82, 0.56, 1.32, 0.15, { lift: 0.0035 }), RED, 0));
  f.add(block(0.03, 1.9, 0.02, -1.606, 1.52, 0, 0.006), SEAM, 0, "rear-door-divider");
  f.add(block(0.07, 0.24, 0.05, -1.63, 1.45, 0.1), CHROME, FINISH.metal, "rear-door-grip");
  f.add(block(0.22, 0.07, 1.7, -1.67, 0.42, 0), STEEL, FINISH.alloy, "loading-step-grip");
  // windshield, grille and bumper
  f.add(cab.patch("front", -0.9, 0.9, 1.42, 2.1, { lift: 0.004, round: 0.1, cols: 8 }), BLACK, FINISH.gloss);
  glass.push(cab.patch("front", [-0.85, -0.76], [0.85, 0.76], 1.52, 2.05, { lift: 0.01, round: 0.08, cols: 8 }));
  for (const side of [-1, 1])
    f.add(
      cab.line(
        "front",
        [
          [side * 0.1 - 0.12, 1.47],
          [side * 0.36 + 0.24, 1.55],
        ],
        0.02,
        { lift: 0.03 },
      ),
      BLACK,
    );
  f.add(cab.wrap(wb + 0.53, 0.37, 0.68, { lift: 0.028 }), 0xaeb4b9, FINISH.alloy);
  f.add(cab.patch("front", -0.3, 0.3, 0.42, 0.62, { lift: 0.036, round: 0.02, cols: 4 }), BLACK);
  f.add(cab.patch("front", -0.54, 0.54, 0.74, 1.1, { lift: 0.008, round: 0.05, cols: 6 }), BLACK, FINISH.gloss);
  for (const y of [0.81, 0.89, 0.97, 1.05])
    f.add(cab.patch("front", -0.5, 0.5, y - 0.013, y + 0.013, { lift: 0.018, cols: 6 }), CHROME, FINISH.metal);
  const head = [],
    lenses = [];
  for (const side of [-1, 1]) {
    f.add(
      cab.patch("front", side * 0.58, side * 0.975, 0.76, 1.09, { lift: 0.008, round: 0.05, cols: 5 }),
      0x141619,
      FINISH.gloss,
    );
    head.push(
      merged([
        cab.patch("front", side * 0.63, side * 0.77, 0.89, 1.03, { lift: 0.014, round: 0.04, cols: 2 }),
        cab.patch("front", side * 0.8, side * 0.94, 0.89, 1.03, { lift: 0.014, round: 0.04, cols: 2 }),
      ]),
    );
    const name = side < 0 ? "left" : "right";
    lenses.push(
      [name, cab.patch("front", side * 0.62, side * 0.96, 0.785, 0.835, { lift: 0.014, cols: 5 })],
      [name, module.patch("rear", side * 0.885, side * 1.02, 0.87, 1.06, { lift: 0.013, round: 0.03 })],
    );
  }
  f.add(cab.liner(0.42), 0x111214, 0, null, 0.35);
  f.add(module.liner(0.6), 0x111214, 0, null, 0.35);
  f.add(block(6.0, 0.2, 1.3, 1.7, 0.4, 0), 0x111214, 0, null, 0.3);
  // on the roof: an air conditioner, and an aerial over the cab
  f.add(block(1.1, 0.16, 1.1, 0.4, 2.82, 0, 0.05), 0xdcdedb, 0.2);
  f.add(rod([2.9, 2.2, 0.55], [2.75, 2.75, 0.55], 0.008, 5), BLACK);
  return {
    paint: merged(paint),
    glass: cabGlass(glass, { belt: 1.45, roof: 2.15, seat: 2.75 }),
    fittings: f.shape(),
    head,
    brake: merged(
      [-1, 1].map((side) => module.patch("rear", side * 0.885, side * 1.02, 1.09, 1.46, { lift: 0.013, round: 0.04 })),
    ),
    lenses,
    bars: [
      { x: 3.0, y: 2.33, z: 0, len: 0.28, span: 1.4 }, // on the cab
      { x: 2.45, y: 2.61, z: 0, len: 0.07, span: 1.9 }, // across the front of the box
      { x: -1.6, y: 2.56, z: 0, len: 0.07, span: 1.5 }, // and its tail
    ],
    tire,
    colors: [0xff1a1a, 0xffffff, 0x1a4dff],
  };
}

function fireShapes(spec) {
  const tire = 0.5,
    wb = spec.wheelbase,
    cabRear = 3.42,
    slat = detail([0.1, 0.007], [0.1, 0.007], [0.2, 0.014]); // a shutter's lines: how far apart, and half their width
  const cab = new Coach({
    arches: [{ x: wb, y: tire, r: 0.64 }],
    stations: [6.2, 4.1],
    rows: [
      { y: 0.52, front: 6.84, rear: cabRear, half: 1.18, nose: 0.2, tail: 0.04, bow: 0.12, color: RED },
      { y: 0.66, front: 6.9, half: 1.215 },
      { y: 1.6, front: 6.9, half: 1.222 },
      { y: 1.74, front: 6.89, half: 1.222, color: WHITE },
      { y: 2.62, front: 6.76, half: 1.19 },
      { y: 2.84, front: 6.68, half: 1.165, nose: 0.22 },
      { y: 2.95, front: 6.55, half: 1.08, rear: cabRear + 0.04 },
      { y: 3.0, front: 6.3, half: 0.94, rear: cabRear + 0.12 },
    ],
  });
  const body = new Coach({
    arches: [{ x: 0, y: tire, r: 0.64 }],
    stations: [2.0, 1.0, -1.6],
    rows: [
      { y: 0.52, front: 2.62, rear: -2.62, half: 1.2, nose: 0.03, tail: 0.04, bow: 0, color: RED },
      { y: 0.58, rear: -2.64, half: 1.222 },
      { y: 1.3 },
      { y: 2.42 },
      { y: 2.47, rear: -2.62, half: 1.2 },
      { y: 2.49, rear: -2.58, half: 1.16 },
    ],
  });
  const paint = [cab.skin(), body.skin(0)];
  const f = new Fittings();
  const glass = [];
  for (const side of [-1, 1]) {
    // a broad white reflective band with a fine gold edge, the length of the truck
    for (const [coach, x0, x1] of [
      [body, -2.6, 2.6],
      [cab, 3.46, detail(6.75, 3.62)], // (up close the rest of it is under the cab's skin)
    ])
      for (const [lo, hi, hex] of [
        [1.18, 1.38, WHITE],
        [1.41, 1.435, YELLOW],
      ])
        paint.push(finished(coach.patch("side", x0, x1, lo, hi, { side, lift: 0.003 }), hex, 0));
    // crew cab: two doors a side
    const cut = (points, options) => f.add(cab.line("side", points, 0.014, { side, lift: 0.0045, ...options }), SEAM);
    cut(
      [
        [5.72, 0.72],
        [5.72, 2.7],
        [6.5, 2.7],
        [6.5, 1.66],
        [6.58, 1.5],
        [6.58, 0.72],
      ],
      { closed: true },
    );
    cut(
      [
        [3.52, 1.0],
        [3.52, 2.7],
        [4.3, 2.7],
        [4.3, 1.0],
      ],
      { closed: true },
    );
    for (const [x0, x1] of [
      [5.8, 6.47],
      [4.44, 5.6],
      [3.6, 4.24],
    ]) {
      const frame = (m) => [
        [x0 - m, 1.84 - m],
        [x1 + m, 1.84 - m],
        [x1 + m, 2.56 + m],
        [x0 - m, 2.56 + m],
      ];
      f.add(cab.pane("side", frame(0.045), { side, round: 0.07, lift: 0.0045 }), BLACK, FINISH.gloss);
      glass.push(cab.pane("side", frame(0), { side, round: 0.06, lift: 0.009 }));
    }
    for (const x of [5.82, 3.62]) {
      f.add(block(0.2, 0.06, 0.05, x + 0.1, 1.58, side * 1.235), CHROME, FINISH.metal);
      f.add(rod([x - 0.16, 1.0, side * 1.27], [x - 0.16, 1.75, side * 1.27], 0.016), CHROME, FINISH.metal);
    }
    f.add(block(0.75, 0.05, 0.24, 6.12, 0.56, side * 1.14), STEEL, FINISH.alloy, "cab-entry-tread");
    f.add(block(0.7, 0.05, 0.24, 3.85, 0.56, side * 1.14), STEEL, FINISH.alloy);
    // mirrors on their long arms
    f.add(block(0.14, 0.46, 0.22, 6.86, 2.2, side * 1.42, 0.04), CHROME, FINISH.metal);
    f.add(block(0.012, 0.4, 0.17, 6.785, 2.2, side * 1.42, 0.005), 0x1a2126, FINISH.gloss);
    f.add(rod([6.6, 2.5, side * 1.18], [6.86, 2.46, side * 1.4], 0.018), CHROME, FINISH.metal);
    f.add(rod([6.7, 1.9, side * 1.2], [6.86, 1.96, side * 1.4], 0.018), CHROME, FINISH.metal);
    // the pump: a steel panel of gauges, outlets and levers between the cab and the lockers
    const at = (x) => [x, side * 1.215];
    f.add(block(0.76, 1.72, 0.05, 3.02, 1.52, side * 1.19, 0.01), 0x9da3a9, FINISH.alloy, "pump-panel");
    for (const [x, y, r] of [
      [2.86, 2.1, 0.1],
      [3.17, 2.1, 0.1],
      [2.76, 1.82, 0.05],
      [2.92, 1.82, 0.05],
      [3.08, 1.82, 0.05],
      [3.24, 1.82, 0.05],
    ]) {
      const dial = (radius, depth, out) =>
        detail(
          () => new THREE.CylinderGeometry(radius, radius, depth, 12).rotateX(Math.PI / 2),
          () =>
            new THREE.CircleGeometry(radius, sidesOf(radius, 12))
              .rotateY(side < 0 ? Math.PI : 0)
              .translate(0, 0, (side * depth) / 2),
        )().translate(at(x)[0], y, side * (1.215 + out));
      f.add(dial(r, 0.03, 0.005), CHROME, FINISH.metal);
      f.add(dial(r * 0.84, 0.03, 0.008), 0xe9ebe8, 0.3);
    }
    for (const [k, x] of [2.78, 2.94, 3.1, 3.26].entries()) {
      f.add(block(0.05, 0.13, 0.08, x, 1.56, side * 1.24), [0xc3202f, 0xe6c51e, 0x1d5fb0, 0x2f8a4a][k], 0.4);
      if (k % 2)
        f.add(
          new THREE.CylinderGeometry(0.075, 0.085, 0.16, sidesOf(0.08, 12))
            .rotateX(Math.PI / 2)
            .translate(x - 0.08, 1.28, side * 1.28),
          CHROME,
          FINISH.metal,
          "hose-outlet-caps",
        );
    }
    f.add(
      new THREE.CylinderGeometry(0.12, 0.13, 0.18, sidesOf(0.13, 14))
        .rotateX(Math.PI / 2)
        .translate(3.02, 0.9, side * 1.28),
      CHROME,
      FINISH.metal,
      "hose-outlet-caps",
    );
    // lockers behind roll-up shutters
    for (const [x0, x1, y0] of [
      [1.72, 2.52, 0.68],
      [0.84, 1.62, 0.68],
      [-0.78, 0.74, 1.52],
      [-1.7, -0.86, 0.68],
      [-2.54, -1.8, 0.68],
    ]) {
      const [y1, m] = [2.32, 0.03];
      f.add(body.patch("side", x0 - m, x1 + m, y0 - m, y1 + m, { side, lift: 0.005 }), 0x6e747a, FINISH.alloy);
      f.add(body.patch("side", x0, x1, y0, y1, { side, lift: 0.009 }), 0xb6bbc0, FINISH.alloy);
      for (let y = y0 + 0.1; y < y1 - 0.04; y += slat[0])
        f.add(body.patch("side", x0, x1, y - slat[1], y + slat[1], { side, lift: 0.0105 }), 0x6b7076, 0.3);
      f.add(block((x1 - x0) * 0.8, 0.035, 0.03, (x0 + x1) / 2, y0 + 0.05, side * 1.24), CHROME, FINISH.metal);
    }
    f.add(block(0.9, 0.05, 0.2, 2.1, 0.56, side * 1.14), STEEL, FINISH.alloy);
    // the tail: steps, reflectors, grab rails, lamps
    f.add(block(0.2, 0.06, 0.66, -2.7, 0.58, side * 0.85), STEEL, FINISH.alloy, "rear-step-grip");
    f.add(rod([-2.7, 0.7, side * 1.1], [-2.7, 2.1, side * 1.1], 0.018), CHROME, FINISH.metal);
    f.add(block(0.03, 0.09, 0.3, -2.646, 2.34, side * 0.98, 0.008), REFLECT_RED, FINISH.gloss, "rear-reflector-strips");
    f.add(body.patch("rear", side * 0.86, side * 1.16, 0.72, 1.34, { lift: 0.009, round: 0.03 }), CHROME, FINISH.metal);
    f.add(body.patch("rear", side * 0.89, side * 1.13, 0.75, 0.9, { lift: 0.014 }), 0xd8dde0, FINISH.gloss);
    f.add(block(0.1, 0.05, 0.1, 6.6, 2.985, side * 0.88, 0.02), REFLECT_AMBER, FINISH.gloss, "roof-clearance-markers");
    // the ladder on its rack, and a hard suction hose
    f.add(block(4.6, 0.09, 0.05, 0.1, 2.86, side * 0.24 + 0.68, 0.01), 0xb9bec3, FINISH.alloy);
    f.add(rod([-2.3, 2.72, -0.86 + side * 0.12], [2.3, 2.72, -0.86 + side * 0.12], 0.07, 10), 0x24262a, 0.2);
  }
  for (let x = -2.05; x < 2.4; x += 0.34)
    f.add(rod([x, 2.86, 0.44], [x, 2.86, 0.92], 0.018, 6), 0xb9bec3, FINISH.alloy);
  for (const x of [-1.9, 1.9]) {
    f.add(block(0.08, 0.36, 0.7, x, 2.66, 0.68, 0.01), STEEL, FINISH.alloy);
    f.add(block(0.08, 0.2, 0.5, x, 2.58, -0.86, 0.01), STEEL, FINISH.alloy);
  }
  // hoses folded in their bed, and the deck gun over the pump
  f.add(block(4.6, 0.12, 0.72, -0.1, 2.52, -0.06), 0xc9c19a, 0);
  for (let z = -0.36; z < 0.3; z += 0.12) f.add(box(4.5, 0.02, 0.02, -0.1, 2.585, z), 0x8c8560, 0);
  f.add(block(0.76, 1.9, 2.3, 3.02, 1.5, 0, 0.02), 0x3a3e43, 0.2, null, 0.6);
  f.add(rod([3.02, 2.4, 0], [3.02, 2.86, 0], 0.07), CHROME, FINISH.metal);
  f.add(rod([2.9, 2.84, 0], [3.42, 3.08, 0], 0.055), CHROME, FINISH.metal);
  // tail: chevrons, a roll-up locker between the lamps
  paint.push(finished(body.patch("rear", -0.84, 0.84, 0.66, 2.24, { lift: 0.0025 }), YELLOW, 0));
  paint.push(finished(body.chevrons("rear", 0.84, 0.66, 2.24, 0.16, { lift: 0.0035 }), RED, 0));
  f.add(body.patch("rear", -0.42, 0.42, 0.74, 1.72, { lift: 0.008 }), 0x6e747a, FINISH.alloy);
  f.add(body.patch("rear", -0.39, 0.39, 0.77, 1.69, { lift: 0.012 }), 0xb6bbc0, FINISH.alloy);
  for (let y = 0.86; y < 1.66; y += slat[0])
    f.add(body.patch("rear", -0.39, 0.39, y - slat[1], y + slat[1], { lift: 0.0135 }), 0x6b7076, 0.3);
  // the face: a tall split windshield, a chromed grille, twin lamps in bright bezels, a deep bumper
  f.add(cab.patch("front", -1.12, 1.12, 1.72, 2.68, { lift: 0.0045, round: 0.1, cols: 8 }), BLACK, FINISH.gloss);
  for (const side of [-1, 1]) {
    glass.push(cab.patch("front", side * 0.03, side * 1.08, 1.8, 2.6, { lift: 0.01, round: 0.07, cols: 6 }));
    f.add(
      cab.line(
        "front",
        [
          [side * 0.5, 1.8],
          [side * 0.36, 2.34],
        ],
        0.022,
        { lift: 0.03 },
      ),
      BLACK,
    );
  }
  f.add(cab.patch("front", -0.52, 0.52, 0.9, 1.56, { lift: 0.012, round: 0.05, cols: 6 }), CHROME, FINISH.metal);
  f.add(cab.patch("front", -0.47, 0.47, 0.95, 1.51, { lift: 0.017, round: 0.03, cols: 6 }), 0x0b0c0d, 0.3);
  for (let z = -0.4; z < 0.42; z += 0.1)
    f.add(cab.patch("front", z - 0.014, z + 0.014, 0.96, 1.5, { lift: 0.026 }), CHROME, FINISH.metal);
  paint.push(finished(cab.letters("front", "FIRE", 0, 1.605, 0.1, { lift: 0.004 }), WHITE, 0));
  const head = [],
    lenses = [];
  for (const side of [-1, 1]) {
    f.add(
      cab.patch("front", side * 0.62, side * 1.1, 0.92, 1.36, { lift: 0.012, round: 0.05, cols: 5 }),
      CHROME,
      FINISH.metal,
    );
    f.add(
      cab.patch("front", side * 0.65, side * 1.07, 0.95, 1.33, { lift: 0.016, round: 0.04, cols: 5 }),
      0x17191c,
      FINISH.gloss,
    );
    head.push(
      merged([
        spot(cab, "front", side * 0.75, 1.05, 0.08, { lift: 0.022 }),
        spot(cab, "front", side * 0.95, 1.05, 0.08, { lift: 0.022 }),
      ]),
    );
    const name = side < 0 ? "left" : "right";
    lenses.push(
      [name, cab.patch("front", side * 0.68, side * 1.04, 1.19, 1.29, { lift: 0.022, cols: 5 })],
      [name, body.patch("rear", side * 0.89, side * 1.13, 0.93, 1.08, { lift: 0.014 })],
    );
    f.add(rod([7.1, 0.62, side * 0.92], [7.1, 0.95, side * 0.95], 0.012, 6), REFLECT_AMBER, 0.4);
  }
  f.add(block(0.34, 0.3, 2.36, 6.99, 0.6, 0, 0.05), CHROME, FINISH.metal);
  f.add(block(0.26, 0.03, 2.2, 6.98, 0.76, 0), STEEL, 0.6);
  f.add(block(0.08, 0.1, 0.22, 7.17, 0.6, 0), BLACK, 0.2, "bumper-recovery-eye");
  f.add(cab.liner(0.6), 0x111214, 0, null, 0.35);
  f.add(body.liner(0.7), 0x111214, 0, null, 0.35);
  f.add(block(9.0, 0.26, 1.3, 2.1, 0.5, 0), 0x111214, 0, null, 0.3);
  return {
    paint: merged(paint),
    glass: cabGlass(glass, { belt: 1.72, roof: 2.85, seat: 5.75 }),
    fittings: f.shape(),
    head,
    brake: merged([-1, 1].map((side) => body.patch("rear", side * 0.89, side * 1.13, 1.11, 1.31, { lift: 0.014 }))),
    lenses,
    bars: [
      { x: 6.1, y: 3.11, z: 0, len: 0.3, span: 1.9 },
      { x: -2.5, y: 2.6, z: 0, len: 0.2, span: 2.2 },
    ],
    tire,
    colors: [0xff1a1a, 0xffffff],
  };
}

export const WIGWAG_S = 0.5;
export function createEmergencyMesh(kind, id = kind) {
  const fire = kind === "fire_truck",
    spec = fire ? FIRE_TRUCK : AMBULANCE;
  const shapes = model(kind, () => {
    const all = fire ? fireShapes(spec) : ambulanceShapes(spec);
    // (the left lamp and the right lamp each their own material, for the wig-wag)
    const half = all.head[0].attributes.position.count;
    const head = merged(all.head);
    head.addGroup(0, half, 0);
    head.addGroup(half, half, 1);
    return { ...all, head };
  });
  const g = new THREE.Group();
  g.name = `emergency-${kind}`;
  const body = new THREE.Group();
  g.add(body);
  const add = addCoachwork(body, shapes);
  const head = shared.head.clone(),
    headRight = shared.head.clone(),
    brake = brakeLamp();
  add(shapes.head, [head, headRight], "headlamps", false);
  add(shapes.brake, brake, "brake-lamps", false);
  const lenses = addLightBars(body, shapes.bars, shapes.colors);
  // (turn indicators at the four corners, for when it turns or pulls over with the siren off)
  const turns = shapes.lenses.map(([side, shape]) => ({ mesh: add(shape, turnLens(), "turn-indicator", false), side }));
  addContact(g, spec);
  const wheels = addTruckWheels(g, spec, shapes.tire);
  g.userData = {
    head,
    headRight,
    brake,
    body,
    wheelbase: spec.wheelbase,
    prevV: null,
    brakeLevel: 0,
    emergency: true,
    kind,
    spec,
    wheels,
    tire: shapes.tire,
    spin: 0,
    lenses,
    turns,
    phase: hash01(id, 7) * FLASH_S,
    spill: addBeaconSpill(g, spec.length + 5, spec.width + 6, spec.length / 2 - spec.rearOverhang),
  };
  return g;
}

// Light bars (`bars`: { x, y, z, len, span } in the vehicle's frame) on `body`: lenses alternating
// colour along each bar, split into a left and a right half. Returns the halves, for flashLights: a mesh
// for each colour on each side.
export function addLightBars(body, bars, colors) {
  const { base, halves } = model(`light-bars:${JSON.stringify([bars, colors])}`, () => {
    const n = 6,
      bases = [],
      sides = new Map();
    for (const { x, y, z, len, span } of bars) {
      bases.push(
        finished(block(len + 0.04, 0.05, span + 0.05, x, y - 0.075, z), BLACK, 0.3),
        ...[-1, 1].map((s) => finished(block(len * 0.7, 0.06, 0.1, x, y - 0.11, z + s * span * 0.36), BLACK, 0.2)),
      );
      for (let k = 0; k < n; k++) {
        const at = z - span / 2 + ((k + 0.5) * span) / n;
        const key = `${at < z ? "left" : "right"}:${colors[k % colors.length]}`;
        if (!sides.has(key)) sides.set(key, []);
        const lens = block(len, 0.1, span / n - 0.018, x, y, at, Math.min(len, 0.1) * 0.3);
        sides.get(key).push(bare(lens, "-y", k > 0 && "-z", k < n - 1 && "+z"));
      }
    }
    return { base: merged(bases), halves: [...sides].map(([key, list]) => [key.split(":"), merged(list)]) };
  });
  const stand = new THREE.Mesh(base, carMaterials.part);
  stand.name = "light-bar-base";
  stand.receiveShadow = true;
  body.add(stand);
  const lenses = { left: [], right: [] };
  for (const [[side, color], shape] of halves) {
    const lens = new THREE.Mesh(shape, lamp(Number(color)));
    lens.name = "light-bar-lens";
    body.add(lens);
    lenses[side].push(lens);
  }
  return lenses;
}

// Left and right halves of the bars in turn, each lens strobing twice per half-cycle, while `on`.
export function flashLights(lenses, on, t, offset = 0) {
  const phase = flashPhase(t, FLASH_S, offset);
  const left = phase < 0.5,
    strobe = (phase * 4) % 1 < 0.6;
  for (const [side, list] of Object.entries(lenses)) {
    const lit = on && strobe && (side === "left") === left;
    for (const m of list) m.material.emissiveIntensity = lit ? 9 : 0;
  }
}

export function syncEmergency(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  syncHeadMaterial(u.head, lightsOn);
  if (u.headRight) syncHeadMaterial(u.headRight, lightsOn);
  // With the siren on, the headlamps wig-wag: left and right flash in turn, twice a second.
  const wigwag = !!vehicle.siren && !!u.headRight,
    left = flashPhase(t, WIGWAG_S, u.phase) < 0.5;
  if (wigwag) {
    (left ? u.headRight : u.head).emissiveIntensity = 0.2;
    (left ? u.head : u.headRight).emissiveIntensity = 9;
  }
  setLampGlare(u.glare, wigwag && !left ? 0 : lightsOn, wigwag && left ? 0 : lightsOn);
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay);
  if (u.turns) syncAmberLenses(u.turns, vehicle, flashPhase(t, 0.8) < 0.45 / 0.8);
  rollWheels(u, vehicle, dt, u.tire);
  syncBodySway(u, u.body, vehicle, dt, { pitchPer: 0.0035, rollPer: 0.006, pivot: [u.wheelbase / 2, 1] });
  flashLights(u.lenses, !!vehicle.siren, t, u.phase);
  // (the bars' colours wash over the road round the vehicle as they flash)
  syncBeaconSpill(u.spill, litLensColor(t, u.lenses.left, u.lenses.right), lightsOn);
}

const emergencyVehicle = {
  create: (v) => createEmergencyMesh(v.kind, v.id),
  sync: syncEmergency,
  minimap: "emergency",
};
export const view = { vehicles: { ambulance: emergencyVehicle, fire_truck: emergencyVehicle } };
