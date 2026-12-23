import {
  rollWheels,
  flashPhase,
  syncHeadMaterial,
  syncBrakeMaterial,
  syncBodySway,
  syncAmberLenses,
} from "./actor-motion.js";
import { REFLECT_RED, REFLECT_WHITE } from "./actor-details.js";
import { detailedWheel, plainWheel, WHEEL_HALF } from "./car-wheels.js";
import { FINISH, finished } from "./car-finish.js";
import { geometryOf } from "./solid-geometry.js";
import {
  addCoachwork,
  addContact,
  addWheels,
  block,
  brakeLamp,
  cabGlass,
  Coach,
  detail,
  drum,
  Fittings,
  merged,
  model,
  rod,
  spot,
} from "./coachwork.js";
// The delivery van (sim/double-parked.js): a high-roof long-wheelbase cargo van at its simulated size
// (a short sloping hood under a raked windshield, a tall body with a sliding side door and twin rear
// doors, a courier's stripe and parcel on its sides), its amber corner lamps blinking together while its
// hazards are on. The same mesh drives off as traffic once its driver is back. Local +X is forward, +Z is
// right, rear axle at the origin, as for cars.

import * as THREE from "three";
import { DELIVERY_VAN } from "../sim/vehicle.js";
import { lamp, shared } from "./emergency.js";
import { hash01 } from "./geo.js";

const AMBER = 0xffa21a;
const BLINK_S = 0.8; // hazards blink about 75 times a minute, as indicators do
const TIRE = 0.36;
const wheelNear = (radius, rim) => geometryOf(detailedWheel(radius, rim));
const wheelPlain = (radius, rim) => geometryOf(plainWheel(radius, rim));
const wheelDistant = (radius, rim) => geometryOf(plainWheel(radius, rim, true));
const BLACK = 0x1b1d20,
  SEAM = 0x24272b,
  CHROME = 0xb9bec4;
// The stripe and parcel on each fleet's vans.
const LIVERY = new Map([
  [0xf2f2ee, [0x1d6fb8, 0xf39a1f]],
  [0xe9e9e4, [0xc3202f, 0x2a2d33]],
  [0x5b2a86, [0xf4f3ee, 0xf08a1d]],
  [0x7a5230, [0xe0a72e, 0xe0a72e]],
]);

function vanShapes(color) {
  const arch = 0.47,
    wb = DELIVERY_VAN.wheelbase;
  const van = new Coach({
    arches: [0, wb].map((x) => ({ x, y: TIRE, r: arch })),
    stations: [2.95, 2.3, 1.6, 0.9, -0.85],
    rows: [
      { y: 0.3, front: 4.6, rear: -1.18, half: 0.985, nose: 0.3, tail: 0.1, bow: 0.1, color },
      { y: 0.5, front: 4.69, rear: -1.2, half: 1.015, bow: 0.12 },
      { y: 0.84, front: 4.7, half: 1.025 },
      { y: 1.0, front: 4.66, nose: 0.34 },
      { y: 1.1, front: 4.54, nose: 0.38 },
      { y: 1.2, front: 4.27, nose: 0.4, bow: 0.15 },
      { y: 1.31, front: 3.86, nose: 0.36, bow: 0.22 },
      { y: 1.36, front: 3.72, half: 1.02, bow: 0.28 },
      { y: 2.16, front: 3.02, half: 0.965, nose: 0.3, bow: 0.24 },
      { y: 2.36, front: 2.72, half: 0.935 },
      { y: 2.5, front: 2.36, half: 0.885, rear: -1.18 },
      { y: 2.58, front: 2.0, half: 0.81, rear: -1.12 },
      { y: 2.62, front: 1.6, half: 0.66, rear: -0.98 },
    ],
  });
  const [stripe, parcel] = LIVERY.get(color) ?? LIVERY.get(0xf2f2ee);
  const paint = [van.skin()];
  const mark = (side, outline, hex, options) =>
    paint.push(finished(van.pane("side", outline, { side, lift: 0.003, ...options }), hex, 0));
  for (const side of [-1, 1]) {
    // the stripe sweeps up from the sill to the tail, with a parcel over it
    for (const [from, wide, hex] of [
      [0.0, 0.34, stripe],
      [-0.12, 0.09, parcel],
    ])
      paint.push(
        finished(
          van.patch(
            "side",
            -1.08,
            2.2,
            (s) => 0.76 + (from + 0.62) * (1 - s) ** 2,
            (s) => 0.765 + (from + 0.62) * (1 - s) ** 2 + wide * (1 - s),
            { side, lift: 0.003, cols: 16 },
          ),
          hex,
          0,
        ),
      );
    const at = (a, b) => [0.62 + a * 0.3, 1.98 + b * 0.3];
    mark(side, [at(-1, 0.45), at(0, 0.85), at(1, 0.45), at(0, 0.05)], parcel);
    // (up close the skin shows through the middle of its lid)
    if (detail(false, true))
      mark(side, [at(-0.5, 0.57), at(0, 0.7), at(0.5, 0.57), at(0, 0.42)], color, { lift: 0.0045 });
    mark(side, [at(-1, 0.38), at(-0.04, -0.02), at(-0.04, -0.95), at(-1, -0.55)], stripe);
    mark(side, [at(1, 0.38), at(0.04, -0.02), at(0.04, -0.95), at(1, -0.55)], stripe);
  }

  const f = new Fittings();
  const glass = [];
  // windshield, over a black cowl with its wipers
  f.add(van.patch("front", -0.94, 0.94, 1.3, 2.2, { lift: 0.004, round: 0.12, cols: 8 }), BLACK, FINISH.gloss);
  glass.push(van.patch("front", [-0.88, -0.78], [0.88, 0.78], 1.42, 2.14, { lift: 0.01, round: 0.09, cols: 8 }));
  for (const side of [-1, 1])
    f.add(
      van.line(
        "front",
        [
          [side * 0.1 - 0.12, 1.36],
          [side * 0.36 + 0.24, 1.44],
        ],
        0.02,
        { lift: 0.03 },
      ),
      BLACK,
    );
  // the nose: a dark grille between dark lamp housings, a plain bumper below
  f.add(van.wrap(wb + arch + 0.01, 0.31, 0.6, { lift: 0.022 }), 0x2d3034, 0.12);
  f.add(van.patch("front", -0.5, 0.5, 0.66, 0.96, { lift: 0.008, round: 0.05, cols: 6 }), BLACK, FINISH.gloss);
  for (const y of [0.73, 0.81, 0.89])
    f.add(van.patch("front", -0.47, 0.47, y - 0.012, y + 0.012, { lift: 0.018, cols: 6 }), 0x4a4e54, FINISH.alloy);
  f.add(spot(van, "front", 0, 0.81, 0.07, { lift: 0.024 }), CHROME, FINISH.metal);
  f.add(van.patch("front", -0.42, 0.42, 0.38, 0.5, { lift: 0.027, round: 0.03, cols: 6 }), 0x0c0d0e);
  const head = [];
  for (const side of [-1, 1]) {
    f.add(
      van.patch("front", side * 0.54, side * 0.99, 0.72, (s) => 0.97 + 0.05 * s, { lift: 0.008, round: 0.05, cols: 5 }),
      0x141619,
      FINISH.gloss,
    );
    head.push(
      van.patch(
        "front",
        side * 0.6,
        side * 0.985,
        (s) => 0.92 + 0.045 * s,
        (s) => 0.945 + 0.045 * s,
        {
          lift: 0.015,
          cols: 5,
        },
      ),
      spot(van, "front", side * 0.67, 0.845, 0.045, { lift: 0.015 }),
      spot(van, "front", side * 0.79, 0.855, 0.045, { lift: 0.015 }),
    );
  }
  // sides: cab window, shut lines, handles, mirrors, rubbing strips, the sliding door's rails
  for (const side of [-1, 1]) {
    const window = [
      [2.4, 1.43],
      [3.24, 1.43],
      [3.16, 1.55],
      [2.79, 2.06],
      [2.4, 2.06],
    ];
    // (up close the skin covers part of its frame: the plainer versions show the rest)
    const frame = detail(
      [
        [
          [2.35, 1.38],
          [3.33, 1.38],
          [3.22, 1.58],
          [2.82, 2.11],
          [2.35, 2.11],
        ],
      ],
      [
        [
          [2.35, 1.38],
          [2.62, 1.38],
          [2.44, 1.5],
          [2.44, 2.11],
          [2.35, 2.11],
        ],
        [
          [3.2, 1.38],
          [3.33, 1.38],
          [3.22, 1.58],
          [3.0, 1.87],
          [2.97, 1.82],
        ],
      ],
    );
    for (const shape of frame)
      f.add(van.pane("side", shape, { side, round: detail(0.06, 0), lift: 0.004 }), BLACK, FINISH.gloss);
    glass.push(van.pane("side", window, { side, round: 0.05, lift: 0.009 }));
    const cut = (points, options) => f.add(van.line("side", points, 0.012, { side, lift: 0.003, ...options }), SEAM);
    cut([
      [3.17, 0.8],
      [3.17, 1.36],
    ]);
    cut([
      [2.3, 2.2],
      [2.3, 0.44],
      [3.1, 0.44],
    ]);
    cut([
      [2.3, 2.2],
      [2.72, 2.2],
    ]);
    if (side > 0) {
      cut([
        [0.98, 0.44],
        [0.98, 2.28],
        [2.26, 2.28],
      ]);
      f.add(
        van.line(
          "side",
          [
            [-1.02, 1.24],
            [0.94, 1.24],
          ],
          0.035,
          { side, lift: 0.006 },
        ),
        BLACK,
        0.2,
      );
      f.add(
        van.line(
          "side",
          [
            [0.96, 0.4],
            [2.26, 0.4],
          ],
          0.03,
          { side, lift: 0.006 },
        ),
        BLACK,
        0.2,
      );
      f.add(block(0.2, 0.05, 0.05, 1.14, 1.3, side * 1.04), BLACK, 0.3, "slider-door-grip");
    } else
      cut([
        [0.98, 0.44],
        [0.98, 2.28],
      ]);
    f.add(
      van.line(
        "side",
        [
          [0.56, 0.62],
          [3.12, 0.62],
        ],
        0.1,
        { side, lift: 0.014 },
      ),
      0x2d3034,
      0.12,
    );
    f.add(
      van.line(
        "side",
        [
          [-1.05, 0.62],
          [-0.56, 0.62],
        ],
        0.1,
        { side, lift: 0.014 },
      ),
      0x2d3034,
      0.12,
    );
    f.add(block(0.19, 0.045, 0.045, 2.48, 1.24, side * 1.035), BLACK, 0.3, "cab-door-grips");
    f.add(block(0.15, 0.32, 0.19, 3.0, 1.62, side * 1.18, 0.045), BLACK, 0.3, "cab-mirror-housing");
    f.add(block(0.012, 0.25, 0.14, 2.922, 1.63, side * 1.18, 0.005), 0x8fa0ad, FINISH.metal);
    for (const y of [1.52, 1.72]) f.add(rod([3.0, y, side * 0.95], [3.0, y, side * 1.12], 0.016), BLACK, 0.2);
    f.add(block(0.05, 0.34, 0.24, -0.5, 0.25, side * 0.86), 0x141517, 0, "rear-mudflaps");
    // the tail: a lamp up each corner post, hinges, glass in both doors
    f.add(
      van.patch("rear", side * 0.86, side * 0.965, 0.74, 1.5, { lift: 0.007, round: 0.03 }),
      0x17090a,
      FINISH.gloss,
    );
    f.add(van.patch("rear", side * 0.875, side * 0.96, 0.77, 0.89, { lift: 0.012 }), 0xc9ced2, FINISH.gloss);
    f.add(van.patch("rear", side * 0.11, side * 0.78, 1.46, 2.1, { lift: 0.005, round: 0.06 }), BLACK, FINISH.gloss);
    f.add(
      van.line(
        "rear",
        [
          [side * 0.84, 0.5],
          [side * 0.84, 2.3],
        ],
        0.012,
        { lift: 0.003 },
      ),
      SEAM,
    );
    for (const y of [0.7, 1.4, 2.2])
      f.add(block(0.05, 0.11, 0.07, -1.215, y, side * 0.86), 0x8c9095, 0.4, "cargo-door-hinges");
    f.add(
      block(0.024, 0.06, 0.24, -1.262, 0.42, side * 0.72, 0.005),
      REFLECT_RED,
      FINISH.gloss,
      "rear-bumper-reflectors",
    );
  }
  f.add(
    van.line(
      "rear",
      [
        [0, 0.5],
        [0, 2.32],
      ],
      0.016,
      { lift: 0.003 },
    ),
    SEAM,
  );
  f.add(
    van.line(
      "rear",
      [
        [-0.84, 2.32],
        [0.84, 2.32],
      ],
      0.012,
      { lift: 0.003 },
    ),
    SEAM,
  );
  f.add(block(0.14, 0.17, 1.94, -1.18, 0.41, 0), 0x2d3034, 0.12);
  f.add(block(0.06, 0.09, 0.2, -1.215, 1.24, 0.16), BLACK, 0.3, "rear-door-release");
  f.add(block(0.016, 0.15, 0.31, -1.208, 0.9, -0.42, 0.004), REFLECT_WHITE, 0.3, "rear-registration-plate");
  f.add(van.liner(0.46), 0x111214, 0, null, 0.35);
  f.add(block(4.9, 0.16, 1.5, 1.7, 0.32, 0), 0x111214, 0, null, 0.3);

  const lenses = [];
  for (const side of [-1, 1])
    lenses.push(
      ["hazard-lamp", side, van.patch("front", side * 0.62, side * 0.985, 0.745, 0.785, { lift: 0.016, cols: 5 })],
      ["hazard-lamp", side, van.patch("rear", side * 0.875, side * 0.96, 0.91, 1.04, { lift: 0.012 })],
      ["hazard-repeater", side, block(0.1, 0.05, 0.03, 3.02, 1.66, side * 1.272, 0.01)],
    );
  return {
    paint: merged(paint),
    glass: cabGlass(glass, { belt: 1.36, roof: 2.3, seat: 2.35 }),
    fittings: f.shape(),
    head: merged(head),
    // (one up each corner post and one over the doors)
    brake: merged([
      ...[-1, 1].map((side) =>
        van.patch("rear", side * 0.861, side * 0.965, 1.045, 1.495, { lift: 0.012, round: 0.02 }),
      ),
      block(0.03, 0.07, 0.6, -1.2, 2.4, 0, 0.01),
    ]),
    lenses,
  };
}

export function createVanMesh(vehicle) {
  const spec = DELIVERY_VAN,
    color = vehicle.color ?? 0xf2f2ee;
  const g = new THREE.Group(),
    body = new THREE.Group();
  g.name = "delivery-van";
  g.add(body);
  const shapes = model(`van:${color}`, () => vanShapes(color));
  const add = addCoachwork(body, shapes);
  const head = shared.head.clone(),
    brake = brakeLamp();
  add(shapes.head, head, "headlamps", false);
  add(shapes.brake, brake, "tail-lamps", false);
  // (the hazards: amber lamps at the four corners and on the mirrors, blinking together)
  const lenses = shapes.lenses.map(([name, side, shape]) => ({
    mesh: add(shape, lamp(AMBER), name, false),
    side: side < 0 ? "left" : "right",
  }));
  addContact(g, spec);
  const { wheel } = model("van-wheel", () => ({
    wheel: drum(merged([detail(wheelNear, wheelPlain, wheelDistant)(TIRE, "work")]), TIRE, 2 * WHEEL_HALF),
  }));
  const wheels = addWheels(g, spec, TIRE, () => wheel);
  g.userData = {
    head,
    brake,
    body,
    wheelbase: spec.wheelbase,
    prevV: null,
    brakeLevel: 0,
    van: true,
    wheels,
    spin: 0,
    lenses,
    phase: hash01(vehicle.id, 7) * BLINK_S,
  };
  g.position.set(vehicle.x, 0, -vehicle.y);
  g.rotation.y = vehicle.psi;
  return g;
}

export function syncVan(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  if (!mesh) return;
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  syncHeadMaterial(u.head, lightsOn);
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay);
  rollWheels(u, vehicle, dt, TIRE);
  syncBodySway(u, u.body, vehicle, dt, { pitchPer: 0.0035, rollPer: 0.0075, pivot: [u.wheelbase / 2, 0.9] });
  syncAmberLenses(u.lenses, vehicle, flashPhase(t, BLINK_S, u.phase) < 0.5);
}

export const view = {
  vehicles: { delivery_van: { create: createVanMesh, sync: syncVan } },
  parked: {
    order: 5,
    flag: "doubleParked",
    create(car) {
      const mesh = createVanMesh(car);
      syncVan(mesh, car);
      return mesh;
    },
    // (a garbage truck at a stop is in traffic, and drawn there: sim/collection-truck.js)
    sync(world, meshOf, { dt, t, lightsOn, replay }) {
      for (const d of world.doubleParked.vans) if (!d.truck) syncVan(meshOf(d.van), d.van, dt, t, lightsOn, replay);
    },
  },
};
