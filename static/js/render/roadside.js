import { syncHeadMaterial } from "./actor-motion.js";
import { REFLECT_RED, REFLECT_AMBER, addBeaconSpill, syncBeaconSpill, litLensColor } from "./actor-details.js";
// Vehicles stopped at the roadside with their lights flashing (sim/roadside.js): a light-duty tow
// truck at its simulated size (a one-ton cab, a wrecker body with tool boxes, its boom and the
// wheel-lift folded under the rear), with amber light bars on the cab and the headboard; and a police
// SUV, the traffic's SUV in white with a red and blue light bar and a push bar. Local +X is forward,
// +Z is right, rear axle at the origin, as for cars.

import * as THREE from "three";
import { TOW_TRUCK } from "../sim/vehicle.js";
import { addLightBars, flashLights, shared } from "./emergency.js";
import { createCarMesh, syncCar } from "./cars.js";
import { designFor } from "./car-designs.js";
import { carMaterials, finished, FINISH } from "./car-finish.js";
import { Tub } from "./car-loft.js";
import {
  addCoachwork,
  addContact,
  addWheels,
  block,
  cabGlass,
  CarSide,
  Coach,
  detail,
  Fittings,
  fleetPaint,
  merged,
  model,
  rod,
  sidesOf,
  slab,
  truckWheel,
} from "./coachwork.js";
import { hash01 } from "./geo.js";

const AMBER = 0xffa21a;
const BLACK = 0x15171a,
  STEEL = 0x3f444a,
  BRIGHT = 0xb1b6bb,
  SEAM = 0x3a2d10;
const TIRE = 0.4;

function towShapes(color) {
  const spec = TOW_TRUCK,
    xr = -spec.rearOverhang,
    wb = spec.wheelbase,
    cabRear = 1.62;
  const cab = new Coach({
    arches: [{ x: wb, y: TIRE, r: 0.53 }],
    stations: [2.4],
    rows: [
      { y: 0.42, front: 4.34, rear: cabRear, half: 0.99, nose: 0.22, tail: 0.04, bow: 0.08, color },
      { y: 0.6, front: 4.4, half: 1.02 },
      { y: 1.04, front: 4.42, half: 1.03 },
      { y: 1.2, front: 4.39, half: 1.025, nose: 0.25 },
      { y: 1.29, front: 4.28, half: 1.01, nose: 0.3 },
      { y: 1.36, front: 3.85, half: 1.0, nose: 0.36, bow: 0.14 },
      { y: 1.42, front: 3.5, bow: 0.2 },
      { y: 1.47, front: 3.36, nose: 0.34, bow: 0.25 },
      { y: 2.04, front: 2.88, half: 0.92, nose: 0.3, bow: 0.22 },
      { y: 2.16, front: 2.7, half: 0.87, rear: cabRear + 0.03 },
      { y: 2.22, front: 2.4, half: 0.76, rear: cabRear + 0.1 },
    ],
  });
  const paint = [cab.skin()];
  const f = new Fittings(),
    glass = [];
  // the wrecker body: a run of tool boxes over each rear wheel, a deck between them
  const box0 = xr + 0.24,
    box1 = 1.5,
    foot = 0.56,
    top = 1.3,
    arch = 0.54;
  const wheelWell = Array.from({ length: 11 }, (_, k) => {
    const a = (1 - k / 10) * Math.PI;
    return [arch * Math.cos(a), TIRE + arch * Math.sin(a)];
  }).filter(([, y]) => y > foot);
  const run = Math.sqrt(arch ** 2 - (foot - TIRE) ** 2);
  const boxes = [[box0, foot], [-run, foot], ...wheelWell, [run, foot], [box1, foot], [box1, top], [box0, top]];
  for (const side of [-1, 1]) {
    paint.push(finished(slab(boxes, 0.24, 0.02, side * 0.86), color, 0, 0.95));
    f.add(block(box1 - box0, 0.03, 0.46, (box0 + box1) / 2, top + 0.012, side * 0.86), STEEL, 0.4);
    f.add(block(1.2, 0.5, 0.3, 0, 0.72, side * 0.74), 0x111214, 0, null, 0.35); // (the inside of the wheel well)
    // its doors, with their handles, and a reflective line under them
    for (const [x0, x1] of [
      [-1.76, -0.74],
      [0.62, 1.42],
    ]) {
      const middle = (x0 + x1) / 2;
      f.add(block(x1 - x0, 0.6, 0.012, middle, 0.95, side * 1.1, 0.004), SEAM, 0, x0 > 0 ? "toolbox-door" : null);
      paint.push(finished(block(x1 - x0 - 0.02, 0.58, 0.02, middle, 0.95, side * 1.1, 0.006), color, 0, 0.95));
      f.add(
        block(0.2, 0.07, 0.03, middle, 1.02, side * 1.112, 0.01),
        BRIGHT,
        FINISH.metal,
        x0 > 0 ? "toolbox-handle" : null,
      );
    }
    f.add(block(1.0, 0.1, 0.012, 0, 1.16, side * 1.102, 0.004), 0xe8e6da, 0.3);
    // lamps and marks at the tail
    f.add(block(0.03, 0.15, 0.36, box0 - 0.012, 1.14, side * 0.86, 0.01), 0x9c1512, FINISH.gloss);
    f.add(block(0.03, 0.1, 0.36, box0 - 0.012, 0.99, side * 0.86, 0.01), 0xb06a12, FINISH.gloss);
    f.add(block(0.03, 0.1, 0.36, box0 - 0.012, 0.87, side * 0.86, 0.01), 0xd3d7d9, FINISH.gloss);
    f.add(block(0.04, 0.4, 0.46, -0.66, 0.36, side * 0.86), 0x141517, 0);
    f.add(block(0.62, 0.06, 0.22, 2.42, 0.4, side * 1.0, 0.02), BRIGHT, FINISH.alloy, "cab-access-step");
    // cab: window, door, mirror
    const outline = (m) => [
      [1.86 - m, 1.5 - m],
      [2.94 + 2 * m, 1.5 - m],
      [2.82 + m, 1.66],
      [2.52 + m, 2.0 + m],
      [1.86 - m, 2.0 + m],
    ];
    f.add(cab.pane("side", outline(0.045), { side, round: 0.06, lift: 0.004 }), BLACK, FINISH.gloss);
    glass.push(cab.pane("side", outline(0), { side, round: 0.05, lift: 0.009 }));
    f.add(
      cab.line(
        "side",
        [
          [1.78, 2.1],
          [1.78, 0.56],
          [2.98, 0.56],
          [3.0, 1.42],
        ],
        0.012,
        { side, lift: 0.003 },
      ),
      SEAM,
    );
    f.add(block(0.18, 0.045, 0.045, 1.98, 1.32, side * 1.04), BLACK, 0.3);
    f.add(block(0.14, 0.34, 0.2, 3.06, 1.7, side * 1.24, 0.045), BLACK, 0.3);
    f.add(block(0.012, 0.27, 0.15, 2.987, 1.71, side * 1.24, 0.005), 0x8fa0ad, FINISH.metal);
    for (const y of [1.6, 1.8]) f.add(rod([3.04, y, side * 0.93], [3.06, y, side * 1.18], 0.016), BLACK, 0.2);
    // the headboard's posts, and work lamps on them
    f.add(block(0.09, 1.42, 0.09, 1.42, 1.4, side * 0.82, 0.02), STEEL, 0.4);
    f.add(block(0.07, 0.14, 0.2, 1.35, 1.86, side * 0.6, 0.02), 0xd8dde0, FINISH.gloss);
    // headlamps in dark wings, amber at their corners
    f.add(
      cab.patch("front", side * 0.56, side * 1.0, 0.84, 1.16, { lift: 0.007, round: 0.05, cols: 5 }),
      0x141619,
      FINISH.gloss,
    );
    f.add(cab.patch("front", side * 0.6, side * 0.98, 0.865, 0.915, { lift: 0.013, cols: 5 }), 0xb06a12, FINISH.gloss);
    // the wheel-lift's arms, folded up at the ends of its crossbar
    const z = side * (spec.width / 2 - 0.39);
    f.add(block(0.12, 0.34, 0.1, xr - 0.4, 0.44, z, 0.02), STEEL, 0.4);
    f.add(block(0.026, 0.071, 0.18, xr - 0.476, 0.3, z, 0.006), REFLECT_RED, FINISH.gloss, "lift-marker-reflectors");
    f.add(block(0.075, 0.07, 0.12, 0.94, 1.5, side * 0.12), BRIGHT, FINISH.metal, "winch-fairlead");
  }
  f.add(block(0.09, 0.1, 1.74, 1.42, 2.06, 0, 0.02), STEEL, 0.4);
  for (const y of [1.34, 1.52, 1.7, 1.88]) f.add(rod([1.42, y, -0.8], [1.42, y, 0.8], 0.016), STEEL, 0.4);
  f.add(block(box1 - box0, 0.08, 1.3, (box0 + box1) / 2, 1.02, 0), 0x6a7076, FINISH.alloy, null, 0.8);
  f.add(block(0.1, 0.3, 1.24, box0 + 0.03, 0.86, 0), STEEL, 0.4);
  f.add(block(0.03, 0.09, 1.1, box0 - 0.03, 0.88, 0, 0.01), REFLECT_AMBER, 0.3, "rear-warning-strip");
  // the boom on its turret: a box beam with a finer one run out of its end, a ram under it, the winch, the
  // cable over its head and the hook
  const beam = (from, to, wide, tall) => {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    return block(Math.hypot(dx, dy), tall, wide, 0, 0, 0, 0.02)
      .rotateZ(Math.atan2(dy, dx) - Math.PI)
      .translate((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 0);
  };
  f.add(block(0.5, 0.42, 0.62, 0.92, 1.26, 0, 0.04), STEEL, 0.4);
  paint.push(finished(beam([1.05, 1.52], [-0.95, 2.08], 0.26, 0.24), color, 0));
  f.add(beam([-0.8, 2.04], [-1.6, 2.264], 0.18, 0.16), BRIGHT, FINISH.alloy);
  f.add(rod([0.62, 1.12, 0], [-0.5, 1.88, 0], 0.055), STEEL, 0.4);
  f.add(rod([0.1, 1.473, 0], [-0.5, 1.88, 0], 0.034), BRIGHT, FINISH.metal);
  f.add(
    new THREE.CylinderGeometry(0.13, 0.13, 0.42, sidesOf(0.13, 14)).rotateX(Math.PI / 2).translate(0.78, 1.66, 0),
    0x6a7076,
    0.5,
  );
  for (const z of [-0.23, 0.23])
    f.add(
      new THREE.CylinderGeometry(0.18, 0.18, 0.03, sidesOf(0.18, 14)).rotateX(Math.PI / 2).translate(0.78, 1.66, z),
      BLACK,
      0.4,
    );
  f.add(
    new THREE.CylinderGeometry(0.1, 0.1, 0.08, sidesOf(0.1, 12)).rotateX(Math.PI / 2).translate(-1.62, 2.28, 0),
    BLACK,
    0.4,
  );
  f.add(rod([0.72, 1.79, 0], [-1.6, 2.39, 0], 0.01, 5), BRIGHT, FINISH.metal);
  f.add(rod([-1.72, 2.28, 0], [-1.72, 1.7, 0], 0.01, 5), BRIGHT, FINISH.metal);
  f.add(
    new THREE.TorusGeometry(0.06, 0.018, detail(6, 4, 3), detail(10, 7, 5), Math.PI * 1.5).translate(-1.72, 1.6, 0),
    0xa01914,
    0.4,
  );
  f.add(block(0.02, 0.17, 0.2, -1.6, 2.13, 0, 0.006), REFLECT_AMBER, 0.3, "boom-warning-marker");
  f.add(block(0.62, 0.14, 0.18, xr - 0.1, 0.32, 0, 0.03), STEEL, 0.4);
  f.add(block(0.14, 0.12, spec.width - 0.5, xr - 0.4, 0.3, 0, 0.03), STEEL, 0.4);
  // the face: windshield, grille, bumper
  f.add(cab.patch("front", -0.9, 0.9, 1.44, 2.08, { lift: 0.004, round: 0.1, cols: 8 }), BLACK, FINISH.gloss);
  glass.push(cab.patch("front", [-0.85, -0.76], [0.85, 0.76], 1.52, 2.03, { lift: 0.01, round: 0.08, cols: 8 }));
  f.add(cab.patch("rear", -0.6, 0.6, 1.5, 1.98, { lift: 0.005, round: 0.07 }), 0x222b31, FINISH.gloss);
  f.add(cab.patch("front", -0.52, 0.52, 0.78, 1.18, { lift: 0.007, round: 0.05, cols: 6 }), BRIGHT, FINISH.metal);
  f.add(cab.patch("front", -0.47, 0.47, 0.82, 1.14, { lift: 0.013, round: 0.04, cols: 6 }), BLACK, 0.3, "front-grille");
  for (const y of [0.9, 0.98, 1.06])
    f.add(cab.patch("front", -0.46, 0.46, y - 0.012, y + 0.012, { lift: 0.021, cols: 6 }), BRIGHT, FINISH.metal);
  f.add(cab.wrap(wb + 0.54, 0.43, 0.7, { lift: 0.028 }), 0x26292d, 0.3);
  f.add(cab.liner(0.42), 0x111214, 0, null, 0.35);
  f.add(block(5.9, 0.2, 1.1, 1.0, 0.44, 0), 0x111214, 0, null, 0.3);
  return {
    paint: merged(paint),
    glass: cabGlass(glass, { belt: 1.47, roof: 2.14, seat: 2.1 }),
    fittings: f.shape(),
    head: merged(
      [-1, 1].flatMap((side) => [
        cab.patch("front", side * 0.61, side * 0.77, 0.95, 1.1, { lift: 0.014, round: 0.04, cols: 2 }),
        cab.patch("front", side * 0.8, side * 0.97, 0.95, 1.1, { lift: 0.014, round: 0.04, cols: 3 }),
      ]),
    ),
    bars: [
      { x: 2.2, y: 2.3, z: 0, len: 0.28, span: 1.5 }, // on the cab roof
      { x: 1.42, y: 2.17, z: 0, len: 0.12, span: 1.5 }, // on the headboard, seen from behind
    ],
  };
}

function towTruck(vehicle) {
  const g = new THREE.Group(),
    body = new THREE.Group();
  g.name = "roadside-tow_truck";
  g.add(body);
  const color = vehicle.color ?? 0xe2a514;
  const shapes = model(`tow:${color}`, () => towShapes(color));
  const add = addCoachwork(body, shapes);
  const head = shared.head.clone();
  add(shapes.head, head, "headlamps", false);
  const lenses = addLightBars(body, shapes.bars, [AMBER, AMBER, 0xffe0a0]);
  addContact(g, TOW_TRUCK);
  addWheels(g, TOW_TRUCK, TIRE, (steer, side) => truckWheel(TIRE, steer ? 0.26 : 0.46, side));
  return { g, lenses, head };
}

function policeCar(vehicle) {
  const g = createCarMesh(vehicle.color ?? 0xf4f4f0, vehicle.id, 3, { rack: "" }); // (the traffic's SUV, its roof clear for the lights)
  g.name = "roadside-police";
  const { height, spec } = g.userData;
  const roof = height,
    nose = spec.length - spec.rearOverhang,
    x = spec.length / 2 - spec.rearOverhang - 0.25;
  const bar = new THREE.Group();
  const lenses = addLightBars(bar, [{ x, y: roof + 0.09, z: 0, len: 0.26, span: 1.25 }], [0xff1a1a, 0x1a4dff]);
  const push = new THREE.Mesh(
    model("push-bar", () => {
      const f = new Fittings();
      f.sides((side) => [
        [block(0.05, 0.56, 0.07, nose + 0.12, 0.63, side * 0.36, 0.015), 0x17191c, 0.25],
        [rod([nose - 0.1, 0.45, side * 0.36], [nose + 0.12, 0.45, side * 0.36], 0.03), 0x17191c, 0.25],
        [rod([nose + 0.12, 0.86, side * 0.36], [nose - 0.06, 0.82, side * 0.74], 0.022), 0x17191c, 0.25],
        [rod([nose + 0.12, 0.42, side * 0.36], [nose - 0.06, 0.46, side * 0.74], 0.022), 0x17191c, 0.25],
      ]);
      for (const y of [0.42, 0.64, 0.87])
        f.add(rod([nose + 0.12, y, -0.4], [nose + 0.12, y, 0.4], 0.024), 0x17191c, 0.25);
      return { bar: f.shape() };
    }).bar,
    carMaterials.part,
  );
  push.name = "push-bar";
  // its livery: a blue and a red line along the body, over its name
  const { livery } = model("police-livery", () => {
    const side = new CarSide(new Tub(designFor("suv", spec)));
    const parts = [-1, 1].flatMap((s) => {
      const lay = (g, hex) => finished(g, hex, 0);
      const on = { side: s, lift: 0.0032 };
      return [
        ...[
          [0.94, 0x1d4e9e],
          [0.975, 0xb3121b],
        ].map(([y, hex]) =>
          lay(side.patch("side", -0.5, spec.wheelbase + 0.42, y, y + 0.024, { ...on, cols: 26 }), hex),
        ),
        lay(
          side.letters("side", "POLICE", spec.wheelbase / 2, 0.6, 0.24, { side: s, lift: 0.0042, weight: 0.2 }),
          0x14264d,
        ),
      ];
    });
    return { livery: merged(parts) };
  });
  const lines = new THREE.Mesh(livery, fleetPaint);
  lines.name = "livery";
  lines.receiveShadow = true;
  g.userData.body.add(lines);
  bar.add(push);
  g.add(bar);
  return { g, lenses };
}

export function createRoadsideMesh(vehicle) {
  const { g, lenses, head } = vehicle.kind === "police" ? policeCar(vehicle) : towTruck(vehicle);
  // (their flashing lights wash the road round them, as an emergency vehicle's do)
  const spec = vehicle.spec ?? TOW_TRUCK;
  const spill = addBeaconSpill(
    g,
    (spec.length ?? 6) + 5,
    (spec.width ?? 2.2) + 6,
    (spec.length ?? 6) / 2 - (spec.rearOverhang ?? 1),
  );
  g.userData.roadside = { kind: vehicle.kind, lenses, head, phase: hash01(vehicle.id, 7), spill };
  g.position.set(vehicle.x, 0, -vehicle.y);
  g.rotation.y = vehicle.psi;
  return g;
}

export function syncRoadside(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  if (!mesh) return;
  const u = mesh.userData.roadside;
  if (u.kind === "police") syncCar(mesh, vehicle, dt, t, lightsOn, replay);
  else {
    syncHeadMaterial(u.head, lightsOn);
    mesh.position.set(vehicle.x, 0, -vehicle.y);
    mesh.rotation.y = vehicle.psi;
  }
  flashLights(u.lenses, !!vehicle.flashing, t, u.phase);
  if (u.spill) syncBeaconSpill(u.spill, litLensColor(t, u.lenses.left, u.lenses.right), lightsOn);
}

export const view = {
  parked: {
    order: 1,
    flag: "roadside",
    create(car) {
      const mesh = createRoadsideMesh(car);
      syncRoadside(mesh, car);
      return mesh;
    },
    sync(world, meshOf, { dt, t, lightsOn, replay }) {
      for (const v of world.roadside.vehicles) syncRoadside(meshOf(v), v, dt, t, lightsOn, replay);
    },
  },
};
