import { addBeaconSpill, litLensColor, REFLECT_RED, syncBeaconSpill } from "./actor-details.js";
import {
  rollWheels,
  flashPhase,
  syncHeadMaterial,
  syncBrakeMaterial,
  syncBodySway,
  syncAmberLenses,
} from "./actor-motion.js";
import { finished, FINISH } from "./car-finish.js";
import {
  addCoachwork,
  addContact,
  addTruckWheels,
  beacon,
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
  rail,
  rod,
  slab,
  spot,
} from "./coachwork.js";
// The garbage truck (sim/collection-truck.js): a rear-loader at its simulated size, a white low-entry cab
// ahead of a ribbed packer body in the city's colour, its open hopper and tailgate at the back with a
// riding step and a grab handle each side for the crew, amber beacons turning while it works its round,
// and the hazard lights flashing while it stands at a stop. Local +X is forward, +Z is right, rear axle at
// the origin, as for cars.

import * as THREE from "three";
import { COLLECTION_TRUCK } from "../sim/vehicle.js";
import { lamp, shared } from "./emergency.js";
import { hash01 } from "./geo.js";

const AMBER = 0xffa21a;
const BEACON_S = 0.8,
  HAZARD_S = 0.8;
const TIRE = 0.52;
const WHITE = 0xeeeeea,
  BLACK = 0x17191c,
  STEEL = 0x4b5056,
  BRIGHT = 0xb4b9be,
  SEAM = 0x2a2d30;

function truckShapes(color) {
  const spec = COLLECTION_TRUCK,
    xr = -spec.rearOverhang,
    wb = spec.wheelbase;
  const cab = new Coach({
    arches: [{ x: wb, y: TIRE, r: 0.66 }],
    stations: [6.0],
    rows: [
      { y: 0.56, front: 6.5, rear: 4.28, half: 1.13, nose: 0.24, tail: 0.04, bow: 0.1, color: WHITE },
      { y: 0.74, front: 6.6, half: 1.17 },
      { y: 1.5, front: 6.61, half: 1.175 },
      { y: 1.7, front: 6.6, half: 1.172 },
      { y: 2.62, front: 6.47, half: 1.13 },
      { y: 2.84, front: 6.38, half: 1.09 },
      { y: 2.95, front: 6.2, half: 0.98, rear: 4.32 },
      { y: 3.0, front: 5.9, half: 0.82, rear: 4.42 },
    ],
  });
  const packer = new Coach({
    rows: [
      { y: 1.08, front: 4.14, rear: -1.34, half: 1.1, nose: 0.04, tail: 0.02, bow: 0, color },
      { y: 1.24, half: 1.165 },
      { y: 2.2, half: 1.19 },
      { y: 3.06, half: 1.165 },
      { y: 3.28, half: 1.1 },
      { y: 3.4, half: 0.98 },
      { y: 3.45, half: 0.8 },
    ],
  });
  const tone = new THREE.Color(color);
  const pale = tone.getHSL({ h: 0, s: 0, l: 0 }).l > 0.6;
  const band = pale ? 0x2f6b3a : tone.clone().lerp(new THREE.Color(0xffffff), 0.72).getHex();
  const paint = [cab.skin(), packer.skin(0.01)];
  const f = new Fittings(),
    glass = [];
  // the tailgate: cheeks either side of the hopper's mouth, a hood over it and a trough below
  const cheek = [
    [-1.3, 3.42],
    [-1.86, 3.4],
    [-2.42, 3.02],
    [-2.62, 2.42],
    [-2.64, 2.2],
    [-2.86, 1.36],
    [-2.8, 1.02],
    [-2.3, 0.8],
    [-1.3, 0.8],
  ];
  const hood = [
    [-1.3, 3.41],
    [-1.86, 3.39],
    [-2.41, 3.01],
    [-2.61, 2.42],
    [-2.5, 2.32],
    [-1.9, 2.42],
    [-1.3, 2.62],
  ];
  const trough = [
    [-1.3, 0.81],
    [-2.3, 0.81],
    [-2.79, 1.03],
    [-2.85, 1.34],
    [-2.68, 1.34],
    [-2.48, 1.12],
    [-2.05, 1.02],
    [-1.3, 1.06],
  ];
  paint.push(
    ...[-1, 1].map((side) => finished(slab(cheek, 0.045, 0.015, side * 1.13), color, 0, 0.92)),
    finished(slab(hood, 1.09, 0.02), color, 0, 0.95),
  );
  f.add(slab(trough, 1.09, 0.02), STEEL, 0.4, null, 0.8);
  f.add(box(0.05, 1.7, 2.18, -1.5, 1.85, 0), 0x1b1d1f, 0.2, null, 0.35);
  f.add(
    slab(
      [
        [-1.5, 2.4],
        [-2.05, 1.9],
        [-2.0, 1.75],
        [-1.5, 1.95],
      ],
      1.06,
      0.02,
    ),
    0x5c6167,
    0.45,
    null,
    0.6,
  );
  // bags in the hopper
  for (const [x, y, z, r] of [
    [-2.2, 1.24, -0.6, 0.27],
    [-2.05, 1.26, -0.05, 0.3],
    [-2.3, 1.22, 0.42, 0.24],
    [-1.9, 1.3, 0.72, 0.26],
  ])
    f.add(
      new THREE.IcosahedronGeometry(r, detail(1, 1, 0)).scale(1.1, 0.85, 1).translate(x, y, z),
      0x1d1e22,
      0.34,
      null,
      0.7,
    );

  for (const side of [-1, 1]) {
    // the packer body: posts, rails, a band in the city's second colour, reflective tape
    for (let x = -1.24; x < 4.2; x += 1.06) {
      paint.push(finished(block(0.1, 1.96, 0.06, x, 2.2, side * 1.195, 0.02), color, 0, 0.92));
    }
    for (let x = -1.18; x < 3.9; x += 1.06)
      paint.push(finished(packer.patch("side", x + 0.06, x + 0.94, 1.96, 2.44, { side, lift: 0.004 }), band, 0));
    f.add(block(5.4, 0.09, 0.11, 1.4, 1.2, side * 1.2, 0.02), BRIGHT, FINISH.alloy, "packer-lower-rail");
    for (let x = -1.2; x < 4; x += 0.44)
      f.add(
        bare(box(0.2, 0.05, 0.004, x, 1.2, side * 1.258), "+x", "-x", "+y", "-y", side > 0 ? "-z" : "+z"),
        REFLECT_RED,
        0.4,
      );
    f.add(block(0.32, 0.2, 0.08, -1.36, 3.24, side * 1.19), BRIGHT, FINISH.alloy, "tailgate-hinges");
    // the rams that close the tailgate and swing the packer blade
    f.add(rod([-1.5, 3.08, side * 1.23], [-1.95, 2.3, side * 1.23], 0.06, 10), BLACK, 0.4);
    f.add(rod([-1.95, 2.3, side * 1.23], [-2.3, 1.7, side * 1.23], 0.034, 8), BRIGHT, FINISH.metal);
    f.add(block(0.24, 0.32, 0.08, -2.35, 1.5, side * 1.2, 0.02), 0xe0a92a, 0.3, "hopper-control-panel");
    for (const [y, hex] of [
      [1.58, 0xc3202f],
      [1.48, 0x2f8a4a],
      [1.4, 0x1b1d20],
    ])
      f.add(block(0.05, 0.05, 0.03, -2.35, y, side * 1.245, 0.01), hex, 0.4);
    // riding steps and grab rails for the crew
    f.add(block(0.42, 0.05, 0.52, xr - 0.16, 0.58, side * 0.86, 0.012), 0x2a2d30, 0.1, "rear-worker-step-surface");
    f.add(block(0.44, 0.03, 0.54, xr - 0.16, 0.545, side * 0.86, 0.01), 0xe0a92a, 0.3);
    f.add(rod([xr + 0.02, 0.6, side * 1.04], [xr + 0.3, 0.86, side * 1.04], 0.03), STEEL, 0.4);
    f.add(
      rail(
        [
          [-2.62, 2.3, side * 1.2],
          [-2.8, 2.2, side * 1.2],
          [-2.98, 1.5, side * 1.2],
          [-2.85, 1.42, side * 1.2],
        ],
        0.018,
      ),
      0xe0a92a,
      0.4,
    );
    f.add(block(0.03, 0.1, 0.34, -2.87, 1.24, side * 0.7, 0.008), REFLECT_RED, FINISH.gloss, "rear-hopper-reflectors");
    f.add(block(0.05, 0.5, 0.26, -2.68, 0.72, side * 0.98, 0.02), BLACK, 0.4);
    // cab: a deep window for watching the curb, door, step, mirrors
    const pane = (m) => [
      [4.66 - m, 1.62 - m],
      [6.26 + m, 1.62 - m],
      [6.16 + m, 2.58 + m],
      [4.66 - m, 2.58 + m],
    ];
    f.add(cab.pane("side", pane(0.05), { side, round: 0.09, lift: 0.0045 }), BLACK, FINISH.gloss);
    glass.push(cab.pane("side", pane(0), { side, round: 0.08, lift: 0.009 }));
    f.add(
      cab.line(
        "side",
        [
          [5.72, 0.7],
          [6.34, 0.7],
          [6.34, 2.68],
          [4.56, 2.68],
          [4.56, 1.2],
        ],
        0.014,
        { side, lift: 0.003 },
      ),
      SEAM,
    );
    f.add(block(0.2, 0.055, 0.05, 4.76, 1.44, side * 1.19), BLACK, 0.3);
    f.add(rod([6.3, 1.0, side * 1.22], [6.3, 1.55, side * 1.22], 0.016), BRIGHT, FINISH.metal);
    f.add(block(0.55, 0.05, 0.22, 6.04, 0.5, side * 1.06), BRIGHT, FINISH.alloy, "cab-access-step");
    f.add(block(0.13, 0.46, 0.22, 6.66, 2.3, side * 1.4, 0.04), BLACK, 0.3);
    f.add(block(0.012, 0.4, 0.17, 6.59, 2.3, side * 1.4, 0.005), 0x8fa0ad, FINISH.metal);
    f.add(
      rail(
        [
          [6.3, 2.7, side * 1.08],
          [6.62, 2.62, side * 1.36],
          [6.62, 1.98, side * 1.36],
          [6.42, 1.92, side * 1.14],
        ],
        0.016,
      ),
      BLACK,
      0.3,
    );
    // under the body: fuel tank, air tanks, mudguards
    f.add(
      rod([2.7, 0.72, side * 0.92], [3.7, 0.72, side * 0.92], 0.27, 14),
      side > 0 ? BRIGHT : STEEL,
      side > 0 ? FINISH.alloy : 0.4,
    );
    f.add(rod([1.3, 0.72, side * 0.95], [2.2, 0.72, side * 0.95], 0.14, 12), STEEL, 0.4);
    f.add(block(1.4, 0.05, 0.6, 0, 1.1, side * 0.92), 0x141517, 0.1);
    f.add(block(0.05, 0.46, 0.5, -0.72, 0.44, side * 0.95), 0x141517, 0);
  }
  for (const z of [-0.42, 0.42]) f.add(block(8.6, 0.26, 0.1, 1.7, 0.92, z), 0x1d1f22, 0.2);
  f.add(block(0.12, 0.17, 2.2, xr + 0.16, 0.5, 0), STEEL, 0.4, "rollaway-protection");
  f.add(block(0.1, 0.09, 0.14, -2.4, 3.1, 0), BLACK, 0.4, "rear-camera");
  // the cab's face
  f.add(cab.patch("front", -1.1, 1.1, 1.5, 2.7, { lift: 0.0045, round: 0.12, cols: 8 }), BLACK, FINISH.gloss);
  glass.push(cab.patch("front", -1.05, 1.05, 1.56, 2.62, { lift: 0.01, round: 0.1, cols: 8 }));
  for (const side of [-1, 1])
    f.add(
      cab.line(
        "front",
        [
          [side * 0.6, 1.56],
          [side * 0.36, 2.1],
        ],
        0.022,
        { lift: 0.028 },
      ),
      BLACK,
    );
  for (let i = 0; i < 4; i++) f.add(block(0.05, 0.05, 1.16, 6.6, 1.06 + i * 0.1, 0, 0.012), BLACK, 0.3, "cab-grille");
  f.add(cab.wrap(wb + 0.68, 0.56, 0.84, { lift: 0.03 }), STEEL, 0.4);
  const head = [],
    hazards = [];
  for (const side of [-1, 1]) {
    f.add(
      cab.patch("front", side * 0.62, side * 1.1, 0.9, 1.22, { lift: 0.008, round: 0.05, cols: 5 }),
      BLACK,
      FINISH.gloss,
    );
    head.push(
      spot(cab, "front", side * 0.73, 1.1, 0.075, { lift: 0.015 }),
      spot(cab, "front", side * 0.91, 1.1, 0.075, { lift: 0.015 }),
    );
    const name = side < 0 ? "left" : "right";
    hazards.push(
      [name, cab.patch("front", side * 0.66, side * 1.07, 0.93, 0.99, { lift: 0.015, cols: 5 })],
      [name, block(0.03, 0.12, 0.2, -2.71, 0.56, side * 0.98, 0.01)],
    );
  }
  f.add(cab.liner(0.5), 0x111214, 0, null, 0.35);
  return {
    paint: merged(paint),
    glass: cabGlass(glass, { belt: 1.56, roof: 2.86, seat: 5.1 }),
    fittings: f.shape(),
    head: merged(head),
    brake: merged([-1, 1].map((side) => block(0.03, 0.22, 0.2, -2.71, 0.8, side * 0.98, 0.01))),
    hazards,
    beacons: [
      [5.2, 3.0, -0.55],
      [5.2, 3.0, 0.55],
      [-1.7, 3.4, -0.95],
      [-1.7, 3.4, 0.95],
    ].map(([x, y, z]) => beacon(x, y, z, 0.1, 0.18)),
  };
}

export function createTruckMesh(vehicle) {
  const spec = COLLECTION_TRUCK,
    color = vehicle.color ?? 0x2f6b3a;
  const g = new THREE.Group(),
    body = new THREE.Group();
  g.name = "collection-truck";
  g.add(body);
  const shapes = model(`collection:${color}`, () => truckShapes(color));
  const add = addCoachwork(body, shapes);
  const head = shared.head.clone(),
    brake = brakeLamp();
  add(shapes.head, head, "headlamps", false);
  add(shapes.brake, brake, "tail-lamps", false);
  // (amber beacons on the cab roof and the tailgate's top corners; amber hazards front and back)
  const beacons = shapes.beacons.map((shape) => add(shape, lamp(AMBER), "beacon", false));
  const hazards = shapes.hazards.map(([side, shape]) => ({ mesh: add(shape, lamp(AMBER), "hazard", false), side }));
  addContact(g, spec, 0.8);
  const wheels = addTruckWheels(g, spec, TIRE);
  g.userData = {
    head,
    brake,
    body,
    wheelbase: spec.wheelbase,
    prevV: null,
    brakeLevel: 0,
    truck: true,
    wheels,
    spin: 0,
    beacons,
    hazards,
    phase: hash01(vehicle.id, 13) * BEACON_S,
    spill: addBeaconSpill(
      g,
      COLLECTION_TRUCK.length + 4,
      COLLECTION_TRUCK.width + 5,
      COLLECTION_TRUCK.length / 2 - COLLECTION_TRUCK.rearOverhang,
    ),
  };
  g.position.set(vehicle.x, 0, -vehicle.y);
  g.rotation.y = vehicle.psi;
  return g;
}

export function syncTruck(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  if (!mesh) return;
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  syncHeadMaterial(u.head, lightsOn);
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay);
  rollWheels(u, vehicle, dt, TIRE);
  syncBodySway(u, u.body, vehicle, dt, { pitchPer: 0.0025, rollPer: 0.0055, pivot: [u.wheelbase / 2, 1.1] });
  // (the beacons turn in pairs, the hazards blink together)
  const phase = flashPhase(t, BEACON_S, u.phase);
  u.beacons.forEach((m, i) => {
    m.material.emissiveIntensity = vehicle.beacons && phase < 0.5 === (i % 2 === 0) ? 7 : 0;
  });
  syncAmberLenses(u.hazards, vehicle, flashPhase(t, HAZARD_S) < 0.5);
  if (u.spill) syncBeaconSpill(u.spill, litLensColor(t, u.beacons), lightsOn);
}

export const view = {
  vehicles: { collection_truck: { create: createTruckMesh, sync: syncTruck } },
  transientPeople: ["crew_"],
};
