import { addBeaconSpill, litLensColor, REFLECT_AMBER, REFLECT_RED, syncBeaconSpill } from "./actor-details.js";
import {
  rollWheels,
  flashPhase,
  syncHeadMaterial,
  syncBrakeMaterial,
  syncBodySway,
  syncAmberLenses,
  advanceRotation,
} from "./actor-motion.js";
import { carMaterials, finished, FINISH } from "./car-finish.js";
import {
  addCoachwork,
  addContact,
  addTruckWheels,
  beacon,
  block,
  box,
  brakeLamp,
  cabGlass,
  Coach,
  detail,
  Fittings,
  fleetPaint,
  merged,
  model,
  rail,
  rod,
  sidesOf,
  slab,
} from "./coachwork.js";
// The snow plow (sim/snow-plow.js): a single-axle dump truck at its simulated size, a long hood ahead of
// its cab, a load of salt in its ribbed box and a spreader at the back, a one-way blade angled across its
// nose (its left end leading, so the snow comes off to the right), the wing blade folded up along its
// right side, raised headlamps above the blade, and amber and blue lamps on the cab roof and at the back
// of the box, flashing in turn while it works. Local +X is forward, +Z is right, rear axle at the origin,
// as for cars.

import * as THREE from "three";
import { SNOW_PLOW } from "../sim/vehicle.js";
import { PLOW_COLOR } from "../sim/snow-plow.js";
import { lamp, shared, turnLens } from "./emergency.js";
import { hash01 } from "./geo.js";

const AMBER = 0xffa21a,
  BLUE = 0x2a6bff;
const FLASH_S = 0.7; // amber, then blue
const TIRE = 0.52;
const BLADE_DEG = 30,
  BLADE_M = 2.9; // across the nose at 30 degrees, within the truck's width
const BLACK = 0x17191c,
  STEEL = 0x4b5056,
  BRIGHT = 0xb4b9be,
  SEAM = 0x3a2015,
  BLADE = 0xf2b52a;

// A curved moldboard, `length` along z: a face that rolls the snow over, ribs behind, a steel cutting edge.
// Its face is toward +X.
function moldboard(length, height) {
  const f = new Fittings();
  const steps = detail(7, 5, 3);
  const curl = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    return [0.24 * (t - 0.45) ** 2 * 2.4 - 0.05 + 0.12 * t ** 4, (t - 0.5) * height];
  });
  // (the ribs' front, behind the whole of the curve)
  const straight = [curl[0], curl[steps]].map(([, y]) => [Math.min(...curl.map(([x]) => x)), y]);
  const plate = slab([...curl, ...curl.map(([x, y]) => [x - 0.05, y]).reverse()], length / 2, 0);
  for (const z of [-0.42, -0.21, 0, 0.21, 0.42])
    f.add(
      slab(
        [
          ...detail(curl, curl, straight).map(([x, y]) => [x - 0.045, y]),
          [curl[steps][0] - 0.12, height / 2],
          [-0.2, 0],
          [curl[0][0] - 0.12, -height / 2],
        ],
        0.02,
        0,
        z * length,
      ),
      0xa8791c,
      0.3,
    );
  return { plate: finished(plate, BLADE, 0, 0.9), f, curl };
}

function plowShapes(color) {
  const spec = SNOW_PLOW,
    xr = -spec.rearOverhang,
    wb = spec.wheelbase;
  const cabRear = 3.42;
  const cab = new Coach({
    rows: [
      { y: 0.86, front: 5.0, rear: cabRear, half: 1.02, nose: 0.12, tail: 0.1, bow: 0, color },
      { y: 1.0, half: 1.05 },
      { y: 1.9, front: 5.02, half: 1.06, nose: 0.16, bow: 0.05 },
      { y: 2.0, front: 5.02, half: 1.06, bow: 0.12 },
      { y: 2.72, front: 4.78, half: 1.0, bow: 0.14 },
      { y: 2.88, front: 4.68, half: 0.96, rear: cabRear + 0.02 },
      { y: 2.97, front: 4.5, half: 0.86, rear: cabRear + 0.08 },
      { y: 3.0, front: 4.2, half: 0.7, rear: cabRear + 0.2 },
    ],
  });
  const hood = new Coach({
    rows: [
      { y: 0.9, front: 6.38, rear: 4.8, half: 0.86, nose: 0.12, tail: 0.02, bow: 0.05, color },
      { y: 1.5, front: 6.42, half: 0.88 },
      { y: 1.74, front: 6.4, half: 0.86, nose: 0.16 },
      { y: 1.86, front: 6.32, half: 0.8, nose: 0.2 },
      { y: 1.95, front: 6.05, half: 0.68, nose: 0.24 },
      { y: 2.02, front: 5.4, half: 0.56, nose: 0.2 },
    ],
  });
  // the fenders over the front wheels
  const fender = new Coach({
    arches: [{ x: wb, y: TIRE, r: 0.66 }],
    rows: [
      { y: 0.72, front: 6.36, rear: 4.42, half: 1.2, nose: 0.3, tail: 0.1, bow: 0.1, color },
      { y: 0.95, front: 6.4, half: 1.22 },
      { y: 1.24, front: 6.36, half: 1.2, nose: 0.34 },
      { y: 1.36, front: 6.2, half: 1.12, nose: 0.36, rear: 4.6 },
      { y: 1.44, front: 5.95, half: 0.98, nose: 0.34, rear: 4.8 },
    ],
  });
  const paint = [cab.skin(), hood.skin(), fender.skin()];
  const f = new Fittings(),
    glass = [];
  // the box: sloped ends, a rolled top rail, ribs down its sides, salt heaped inside
  const box0 = xr + 0.62,
    box1 = 3.2,
    top = 2.62,
    half = 1.16;
  const wall = [
    [box0, 1.24],
    [box1, 1.24],
    [box1, top],
    [box0 - 0.12, top],
  ];
  paint.push(...[-1, 1].map((side) => finished(slab(wall, 0.04, 0.012, side * (half - 0.04)), color, 0, 0.92)));
  paint.push(
    finished(block(0.08, top - 1.24 + 0.34, half * 2, box1, (top + 1.24) / 2 + 0.17, 0), color, 0, 0.95),
    finished(
      slab(
        [
          [box0, 1.24],
          [box0 + 0.07, 1.24],
          [box0 - 0.05, top - 0.1],
          [box0 - 0.12, top - 0.1],
        ],
        half - 0.02,
        0.01,
      ),
      color,
      0,
      0.9,
    ),
    finished(block(0.75, 0.06, half * 1.9, box1 + 0.3, 3.06, 0), color, 0), // the guard over the cab
  );
  for (const side of [-1, 1]) {
    f.add(block(box1 - box0 + 0.16, 0.1, 0.12, (box0 + box1) / 2 - 0.05, top, side * half, 0.03), STEEL, 0.4);
    for (let x = box0 + 0.42; x < box1 - 0.2; x += 0.62)
      paint.push(
        finished(block(0.09, top - 1.3, 0.07, x, (top + 1.24) / 2, side * (half + 0.03), 0.02), color, 0, 0.9),
      );
  }
  const salt = new THREE.SphereGeometry(1, detail(18, 14, 8), detail(6, 4, 3), 0, Math.PI * 2, 0, Math.PI / 2);
  salt.scale((box1 - box0) / 2 - 0.05, 0.5, half - 0.08).translate((box0 + box1) / 2, 2.36, 0);
  f.add(salt, 0xc9c4b8, 0);
  f.add(box(box1 - box0 - 0.05, 0.04, half * 2 - 0.08, (box0 + box1) / 2, 2.37, 0), 0xb9b4a8, 0);
  f.add(
    block(0.18, 0.08, half * 2 + 0.06, box0 - 0.1, top - 0.02, 0, 0.03),
    BRIGHT,
    FINISH.alloy,
    "dump-body-top-rail",
  );

  for (const side of [-1, 1]) {
    // cab: window, door, step, mirrors, a grab rail and the exhaust stack
    const outline = (m) => [
      [3.62 - m, 2.04 - m],
      [4.84 + m * 1.6, 2.04 - m],
      [4.62 + m, 2.68 + m],
      [3.62 - m, 2.68 + m],
    ];
    // (up close the skin rises over the front of it: the plainer versions show the part that is seen)
    const frame = detail(
      [outline(0.04)],
      [
        [
          [3.58, 2.0],
          [3.71, 2.0],
          [3.71, 2.72],
          [3.58, 2.72],
        ],
      ],
    );
    const panes = detail(
      [outline(0)],
      [
        [
          [3.62, 2.04],
          [4.176, 2.04],
          [4.168, 2.39],
          [4.284, 2.68],
          [3.62, 2.68],
        ],
        [
          [4.8, 2.05],
          [4.83, 2.06],
          [4.62, 2.67],
          [4.55, 2.68],
        ],
      ],
    );
    for (const shape of frame)
      f.add(cab.pane("side", shape, { side, round: detail(0.06, 0), lift: 0.0045 }), BLACK, FINISH.gloss);
    for (const shape of panes) glass.push(cab.pane("side", shape, { side, round: detail(0.05, 0), lift: 0.009 }));
    f.add(
      cab.line(
        "side",
        [
          [3.56, 0.96],
          [4.9, 0.96],
          [4.9, 1.98],
          [4.66, 2.76],
          [3.56, 2.76],
        ],
        0.014,
        { side, closed: true, lift: 0.003 },
      ),
      SEAM,
    );
    f.add(block(0.2, 0.055, 0.05, 3.74, 1.72, side * 1.075), BLACK, 0.3);
    f.add(rod([3.46, 1.2, side * 1.1], [3.46, 2.4, side * 1.1], 0.017), BRIGHT, FINISH.metal);
    f.add(
      block(1.05, 0.62, 0.42, 3.86, 0.62, side * 0.9, 0.05),
      side > 0 ? BRIGHT : STEEL,
      side > 0 ? FINISH.alloy : 0.4,
    );
    f.add(block(0.8, 0.04, 0.44, 3.86, 0.95, side * 0.92), BRIGHT, FINISH.alloy);
    f.add(block(0.13, 0.42, 0.22, 5.1, 2.3, side * 1.34, 0.04), BLACK, 0.3);
    f.add(block(0.012, 0.36, 0.17, 5.03, 2.3, side * 1.34, 0.005), 0x8fa0ad, FINISH.metal);
    f.add(
      rail(
        [
          [4.86, 2.62, side * 1.0],
          [5.1, 2.58, side * 1.3],
          [5.1, 2.02, side * 1.3],
          [4.98, 1.98, side * 1.04],
        ],
        0.016,
      ),
      BLACK,
      0.3,
    );
    f.add(
      hood.line(
        "side",
        [
          [4.95, 1.5],
          [6.2, 1.5],
        ],
        0.018,
        { side, lift: 0.004 },
      ),
      SEAM,
    );
    for (const x of [5.5, 5.62, 5.74, 5.86])
      f.add(hood.patch("side", x, x + 0.06, 1.56, 1.68, { side, lift: 0.005 }), BLACK, 0.2);
    // raised headlamps on their posts
    const z = side * (spec.width / 2 - 0.45);
    f.add(block(0.06, 0.4, 0.06, 6.42, 1.92, z), STEEL, 0.4, "headlamp-supports");
    f.add(block(0.2, 0.24, 0.34, 6.42, 2.16, z, 0.05), BLACK, 0.4);
    f.add(block(0.12, 0.36, 0.07, box0 - 0.06, 2.0, side * (half + 0.03), 0.02), STEEL, 0.4, "tailgate-chain-housing");
    f.add(
      block(0.024, 0.08, 0.24, xr - 0.012, 1.42, side * 0.88, 0.006),
      REFLECT_RED,
      FINISH.gloss,
      "spreader-reflectors",
    );
    f.add(block(0.05, 0.46, 0.5, -0.72, 0.42, side * 0.98), 0x141517, 0);
    f.add(block(0.05, 0.62, 0.28, xr - 0.02, 1.02, side * 0.98, 0.02), BLACK, 0.4);
    f.add(block(1.5, 0.05, 0.6, 0, 1.12, side * 0.95), 0x141517, 0.1);
  }
  f.add(rod([3.32, 1.0, -0.78], [3.32, 3.35, -0.78], 0.065, 10), BRIGHT, FINISH.metal);
  f.add(rod([3.32, 1.5, -0.78], [3.32, 2.5, -0.78], 0.095, 10), 0x7e848a, FINISH.alloy);
  // windshield, grille
  f.add(
    cab.patch("front", [-0.98, -0.92], [0.98, 0.92], 2.0, 2.76, { lift: 0.0045, round: 0.08, cols: 6 }),
    BLACK,
    FINISH.gloss,
  );
  glass.push(cab.patch("front", [-0.93, -0.87], [0.93, 0.87], 2.06, 2.7, { lift: 0.01, round: 0.07, cols: 6 }));
  for (const side of [-1, 1])
    f.add(
      cab.line(
        "front",
        [
          [side * 0.55, 2.06],
          [side * 0.3, 2.42],
        ],
        0.02,
        { lift: 0.025 },
      ),
      BLACK,
    );
  f.add(hood.patch("front", -0.62, 0.62, 1.0, 1.72, { lift: 0.008, round: 0.06, cols: 4 }), BRIGHT, FINISH.metal);
  f.add(hood.patch("front", -0.57, 0.57, 1.05, 1.67, { lift: 0.013, round: 0.04, cols: 4 }), 0x0c0d0e, 0.3);
  for (let y = 1.12; y < 1.66; y += 0.085)
    f.add(hood.patch("front", -0.56, 0.56, y - 0.014, y + 0.014, { lift: 0.02, cols: 4 }), BRIGHT, FINISH.metal);
  f.add(block(4.5, 0.2, 2.1, 0.95, 1.16, 0, 0.02), 0x1d1f22, 0.1);
  // under it all: frame rails, the plow's push frame and its lift ram, the spreader at the tail
  for (const z of [-0.42, 0.42]) f.add(block(8.0, 0.26, 0.1, 2.25, 0.86, z), 0x1d1f22, 0.2);
  f.add(block(0.22, 0.3, 1.5, 6.36, 0.72, 0, 0.05), STEEL, 0.4);
  // (each arm reaches back or forward to the angled blade)
  for (const z of [-0.5, 0.5]) f.add(rod([6.4, 0.55, z], [7.0 - z * 0.58, 0.42, z], 0.06), STEEL, 0.4);
  f.add(rod([6.5, 1.0, 0], [6.98, 0.72, 0], 0.05), BRIGHT, FINISH.metal);
  f.add(
    slab(
      [
        [xr + 0.02, 0.9],
        [xr + 0.46, 0.9],
        [xr + 0.62, 1.7],
        [xr + 0.02, 1.7],
      ],
      0.98,
      0.03,
    ),
    STEEL,
    0.4,
  );
  f.add(block(0.4, 0.09, 0.6, xr + 0.16, 0.76, 0), BLACK, 0.2, "spreader-spinner");
  f.add(block(0.34, 0.2, 0.14, cabRear - 0.55, 1.64, spec.width / 2 - 0.05), STEEL, 0.4, "wing-pivot-bracket");
  f.add(fender.liner(0.42), 0x111214, 0, null, 0.35);

  // the blade, and the wing folded up along the right of the box
  const main = moldboard(BLADE_M, 1.05);
  main.f.add(
    block(0.05, 0.1, BLADE_M, main.curl[0][0] + 0.005, -0.49, 0, 0.012),
    BRIGHT,
    FINISH.metal,
    "blade-cutting-edge",
  );
  main.f.sides((side) => [
    [
      rod([0.06, 0.5, side * (BLADE_M / 2 - 0.06)], [0.06, 0.95, side * (BLADE_M / 2 - 0.06)], 0.02),
      REFLECT_AMBER,
      0.3,
      "blade-edge-guides",
    ],
    [block(0.13, 0.3, 0.05, 0, -0.32, side * (BLADE_M / 2 - 0.025)), BLACK, 0.1, "blade-end-grip"],
  ]);
  const wing = moldboard(2.6, 0.7);
  wing.f.add(block(0.04, 0.08, 2.6, wing.curl[0][0] + 0.005, -0.32, 0, 0.01), BRIGHT, FINISH.metal);
  const heads = [-1, 1].map((side) => block(0.03, 0.17, 0.26, 6.525, 2.16, side * (spec.width / 2 - 0.45), 0.012));
  return {
    paint: merged(paint),
    glass: cabGlass(glass, { belt: 2.0, roof: 2.9, seat: 3.95 }),
    fittings: f.shape(),
    head: merged(heads),
    brake: merged([-1, 1].map((side) => block(0.03, 0.3, 0.2, xr - 0.05, 1.12, side * 0.98, 0.01))),
    turns: [-1, 1].flatMap((side) => [
      [
        side < 0 ? "left" : "right",
        fender.patch("front", side * 0.86, side * 1.13, 1.0, 1.1, { lift: 0.008, cols: 4 }),
      ],
      [side < 0 ? "left" : "right", block(0.03, 0.14, 0.2, xr - 0.05, 0.86, side * 0.98, 0.01)],
    ]),
    blade: main.plate,
    bladeParts: main.f.shape(),
    wing: wing.plate,
    wingParts: wing.f.shape(),
    beacons: [
      [cabRear + 0.7, 3.0, -0.55, AMBER],
      [cabRear + 0.7, 3.0, 0.55, BLUE],
      [xr + 0.5, top + 0.06, -(half - 0.02), BLUE],
      [xr + 0.5, top + 0.06, half - 0.02, AMBER],
    ].map(([x, y, z, hex]) => [beacon(x, y, z, 0.1, 0.18), hex]),
    // the salt spreader's spinner: a dished disc with four fins
    spinner: merged([
      finished(new THREE.CylinderGeometry(0.24, 0.24, 0.02, sidesOf(0.24, 14)), STEEL, 0.4),
      ...[0, 1, 2, 3].map((k) =>
        finished(new THREE.BoxGeometry(0.46, 0.05, 0.02).rotateY((k * Math.PI) / 4).translate(0, 0.03, 0), BRIGHT, 0.5),
      ),
    ]),
  };
}

export function createPlowMesh(vehicle) {
  const spec = SNOW_PLOW,
    xf = spec.length - spec.rearOverhang,
    color = vehicle.color ?? PLOW_COLOR;
  const g = new THREE.Group(),
    body = new THREE.Group();
  g.name = "snow-plow";
  g.add(body);
  const shapes = model(`plow:${color}`, () => plowShapes(color));
  const add = addCoachwork(body, shapes);
  // (the blade, angled back toward the right)
  const blade = (name, plate, parts) => {
    const mesh = add(plate, fleetPaint, name, true);
    const fittings = new THREE.Mesh(parts, carMaterials.part);
    fittings.name = "body-details";
    fittings.receiveShadow = true;
    mesh.add(fittings);
    return mesh;
  };
  const main = blade("blade", shapes.blade, shapes.bladeParts);
  main.rotation.y = (-BLADE_DEG * Math.PI) / 180;
  main.position.set(xf - 0.07 - (BLADE_M / 2) * Math.sin((BLADE_DEG * Math.PI) / 180), 0.6, 0);
  const wing = blade("wing", shapes.wing, shapes.wingParts);
  wing.rotation.set(0, -Math.PI / 2, 0.12);
  wing.position.set(1.62, 1.75, spec.width / 2 + 0.04);
  const head = shared.head.clone(),
    brake = brakeLamp();
  add(shapes.head, head, "headlamps", false);
  add(shapes.brake, brake, "tail-lamps", false);
  // (amber and blue lamps: a pair on the cab roof, a pair on the box's back corners)
  const amber = [],
    blue = [];
  for (const [shape, hex] of shapes.beacons)
    (hex === BLUE ? blue : amber).push(add(shape, lamp(hex), hex === BLUE ? "blue-lamp" : "amber-lamp", false));
  addContact(g, spec, 0.8);
  const wheels = addTruckWheels(g, spec, TIRE);
  // The salt spreader's spinner, under its housing at the back: it turns while the plow works.
  const spinner = add(shapes.spinner, carMaterials.part, "spreader-spinner-disc", false);
  spinner.position.set(-spec.rearOverhang + 0.16, 0.66, 0);
  const turns = shapes.turns.map(([side, shape]) => ({ mesh: add(shape, turnLens(), "turn-indicator", false), side }));
  g.userData = {
    head,
    brake,
    body,
    wheelbase: spec.wheelbase,
    spinner,
    turns,
    spinAngle: 0,
    prevV: null,
    brakeLevel: 0,
    plow: true,
    wheels,
    spin: 0,
    amber,
    blue,
    phase: hash01(vehicle.id, 11) * FLASH_S,
    spill: addBeaconSpill(g, SNOW_PLOW.length + 5, SNOW_PLOW.width + 6, SNOW_PLOW.length / 2 - SNOW_PLOW.rearOverhang),
  };
  g.position.set(vehicle.x, 0, -vehicle.y);
  g.rotation.y = vehicle.psi;
  return g;
}

export function syncPlow(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  if (!mesh) return;
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  syncHeadMaterial(u.head, lightsOn);
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay);
  rollWheels(u, vehicle, dt, TIRE);
  syncBodySway(u, u.body, vehicle, dt, { pitchPer: 0.0025, rollPer: 0.005, pivot: [u.wheelbase / 2, 1.1] });
  const phase = flashPhase(t, FLASH_S, u.phase),
    on = !!vehicle.beacons;
  for (const m of u.amber) m.material.emissiveIntensity = on && phase < 0.5 ? 7 : 0;
  // (the spinner throws salt while the beacons are on and the plow is moving)
  if (u.spinner) {
    u.spinAngle = advanceRotation(u.spinAngle, on && Math.abs(vehicle.v) > 0.5 ? 2.5 : 0, dt, 0.12);
    u.spinner.rotation.y = u.spinAngle;
  }
  if (u.turns) syncAmberLenses(u.turns, vehicle, flashPhase(t, 0.8) < 0.45 / 0.8);
  for (const m of u.blue) m.material.emissiveIntensity = on && phase >= 0.5 ? 9 : 0;
  if (u.spill) syncBeaconSpill(u.spill, litLensColor(t, u.amber, u.blue), lightsOn);
}

export const view = { vehicles: { snow_plow: { create: createPlowMesh, sync: syncPlow } } };
