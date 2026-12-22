import { addBeaconSpill, REFLECT_AMBER, REFLECT_RED, REFLECT_WHITE, syncBeaconSpill } from "./actor-details.js";
import {
  rollWheels,
  flashPhase,
  followAnimation,
  syncBrakeMaterial,
  syncHeadMaterial,
  syncBodySway,
} from "./actor-motion.js";
import { carMaterials, coachGlass, finished, FINISH } from "./car-finish.js";
import {
  addCoachwork,
  addContact,
  addTruckWheels,
  bare,
  block,
  box,
  brakeLamp,
  Coach,
  detail,
  Fittings,
  merged,
  model,
  rail,
  spot,
} from "./coachwork.js";
// School buses (sim/school-bus.js): a Type C bus at its simulated size, in school bus yellow with black
// rub rails and bumpers, a hood over the engine, a row of sash windows with seats and children behind
// them, the entrance door on the curb side behind the front wheel, "SCHOOL BUS" front and rear, and the
// eight-lamp warning system: an amber and a red lamp at each top corner, front and rear, flashing
// left and right in turn (the ambers as it slows to stop, the reds while it stands), and a red STOP
// arm that swings out from the driver's side while the reds flash. Indicators, brake lamps and
// headlamps as on the city bus. Local +X is forward, +Z is right, rear axle at the origin.

import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { SCHOOL_BUS } from "../sim/vehicle.js";
import { lamp } from "./emergency.js";

const FLASH_S = 1.1; // one cycle: left lamps, then right
const YELLOW = 0xf2a900,
  BLACK = 0x14171a,
  STEEL = 0x8d9399,
  SEAM = 0x3a2c08;
const TIRE = 0.5,
  FLOOR = 0.5;
const XR = -SCHOOL_BUS.rearOverhang,
  XF = SCHOOL_BUS.length - SCHOOL_BUS.rearOverhang,
  COWL = XF - 1.5, // where the hood meets the body
  DOOR = [4.52, 5.42]; // just behind the front wheel
const CABIN = {
  front: COWL - 0.1,
  rear: XR + 0.2,
  belt: 1.72,
  roof: 2.78,
  seat: 0x2b3a2e,
  pitch: 0.72,
  half: 1.12,
  riders: 0.4,
};
const shared = {
  black: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.6 }),
  yellow: new THREE.MeshStandardMaterial({ color: YELLOW, roughness: 0.42 }),
  armLampOff: new THREE.MeshStandardMaterial({ color: 0x4a0a0a, roughness: 0.3, emissiveIntensity: 0 }),
  armLampOn: new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff1a0a, emissiveIntensity: 7 }),
  glass: coachGlass(CABIN),
  inside: coachGlass(CABIN, true),
  head: new THREE.MeshStandardMaterial({
    color: 0xdfe6ee,
    emissive: 0xfff1dc,
    emissiveIntensity: 0.6,
    roughness: 0.1,
    metalness: 0.4,
  }),
  blink: new THREE.MeshBasicMaterial({ color: 0xffa21a }),
};
shareActorResources(Object.values(shared));
let stopMaterial = null;

// The crossing arm's reach out in front of the bumper, when it is out.
export const CROSSING_ARM_M = 1.75;

// The stop arm's sign: a red octagon with a white border and STOP.
function stopSign() {
  if (stopMaterial) return stopMaterial;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#c8102e";
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    ctx.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56);
  }
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 34px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("STOP", 64, 66);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  stopMaterial = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.5,
    side: THREE.DoubleSide,
    emissive: 0x000000,
  });
  shareActorResources([stopMaterial]);
  return stopMaterial;
}

function schoolBusShapes() {
  const wb = SCHOOL_BUS.wheelbase,
    arch = 0.62;
  const bus = new Coach({
    arches: [0, wb].map((x) => ({ x, y: TIRE, r: arch })),
    stations: [4.4, 2.8, 1.2, -1.6],
    rows: [
      { y: 0.46, front: COWL - 0.03, rear: XR + 0.12, half: 1.17, nose: 0.06, tail: 0.1, bow: 0, color: YELLOW },
      { y: 0.58, front: COWL, rear: XR + 0.1, half: 1.205 },
      { y: 1.6, front: COWL },
      { y: 2.36, front: COWL - 0.05, rear: XR + 0.11, half: 1.19 },
      { y: 2.54, front: COWL - 0.06, half: 1.15, nose: 0.08, tail: 0.12 },
      { y: 2.7, front: COWL - 0.07, half: 1.05 },
      { y: 2.84, front: COWL - 0.09, rear: XR + 0.14, half: 0.87 },
      { y: 2.94, front: COWL - 0.16, rear: XR + 0.2, half: 0.62 },
      { y: 2.99, front: COWL - 0.26, rear: XR + 0.3, half: 0.36 },
    ],
  });
  const hood = new Coach({
    stations: [7.4],
    rows: [
      { y: 0.6, front: XF - 0.12, rear: COWL - 0.1, half: 1.02, nose: 0.3, tail: 0.02, bow: 0.1, color: YELLOW },
      { y: 0.76, front: XF - 0.05, half: 1.06 },
      { y: 1.2, front: XF - 0.04, half: 1.05, nose: 0.34 },
      { y: 1.38, front: XF - 0.11, half: 0.98, nose: 0.4 },
      { y: 1.5, front: XF - 0.3, half: 0.84, nose: 0.4 },
      { y: 1.57, front: XF - 0.62, half: 0.66, nose: 0.36 },
      { y: 1.62, front: COWL + 0.25, half: 0.5, nose: 0.2 },
    ],
  });
  const paint = [bus.skin(0.01), hood.skin(0.01)];
  const f = new Fittings(),
    glass = [];
  const lamps = { amber: { left: [], right: [] }, red: { left: [], right: [] } };
  // the caps that carry the warning lamps and the name, over the windshield and the rear door
  for (const [x, way] of [
    [COWL - 0.04, 1],
    [XR + 0.13, -1],
  ]) {
    paint.push(finished(block(0.12, 0.36, 2.14, x, 2.68, 0, 0.04), YELLOW, 0));
    const cap = new Coach({
      rows: [2.4, 3].map((y) => ({ y, front: x + 0.06, rear: x - 0.06, half: 1.07, nose: 0.01, tail: 0.01 })),
    });
    const face = way > 0 ? "front" : "rear",
      inward = way > 0 ? "-x" : "+x";
    f.add(cap.letters(face, "SCHOOL BUS", 0, 2.61, 0.14, { weight: 0.2, wide: 0.78, lift: 0.004 }), BLACK);
    for (const [side, z] of [
      ["left", -1],
      ["right", 1],
    ])
      for (const [color, at] of [
        ["amber", 0.68],
        ["red", 0.91],
      ]) {
        f.add(spot(cap, face, z * at, 2.68, 0.112, { lift: 0.004 }), BLACK, 0.2);
        // (each under a small hood, so the sun does not wash it out)
        f.add(bare(block(0.09, 0.02, 0.2, x + way * 0.1, 2.785, z * at, 0.006), inward), BLACK, 0.2);
        for (const s of [-1, 1])
          f.add(
            bare(block(0.07, 0.09, 0.016, x + way * 0.095, 2.745, z * at + s * 0.095, 0.005), inward, "+y"),
            BLACK,
            0.2,
          );
        lamps[color][side].push(spot(cap, face, z * at, 2.68, 0.088, { lift: 0.012 }));
      }
  }
  for (const side of [-1, 1]) {
    // black rub rails, broken by the door
    for (const y of [0.84, 1.14, 1.56])
      for (const [a, b] of side > 0
        ? [
            [XR + 0.2, DOOR[0] - 0.08],
            [DOOR[1] + 0.06, COWL - 0.06],
          ]
        : [[XR + 0.2, COWL - 0.06]])
        for (const [x0, x1] of y < 1.13 ? cutBy(a, b, [0, wb], arch + 0.02, y) : [[a, b]])
          if (x1 - x0 > 0.08)
            f.add(
              bare(block(x1 - x0, 0.065, 0.045, (x0 + x1) / 2, y, side * 1.215, 0.014), side > 0 ? "-z" : "+z"),
              BLACK,
              0.2,
            );
    // sash windows, one to each row of seats
    const last = side > 0 ? DOOR[0] - 0.12 : 5.3;
    const n = side > 0 ? 10 : 11,
      each = (last - XR - 0.36) / n;
    for (let i = 0; i < n; i++) {
      const a = XR + 0.36 + i * each,
        b = a + each;
      f.add(bus.patch("side", a + 0.02, b - 0.02, 1.7, 2.38, { side, lift: 0.005, round: 0.06 }), BLACK, 0.35);
      glass.push(bus.patch("side", a + 0.05, b - 0.05, 1.73, 2.35, { side, lift: 0.01, round: 0.05 }));
      f.add(bus.patch("side", a + 0.05, b - 0.05, 2.035, 2.06, { side, lift: 0.0125 }), 0x9aa0a5, FINISH.alloy);
    }
    const quarter = side > 0 ? [5.56, 6.6] : [5.42, 6.6];
    f.add(bus.patch("side", ...quarter, 1.7, 2.38, { side, lift: 0.005, round: 0.06 }), BLACK, 0.35);
    glass.push(
      bus.patch("side", quarter[0] + 0.035, quarter[1] - 0.035, 1.735, 2.345, { side, lift: 0.01, round: 0.05 }),
    );
    f.add(
      bus.line(
        "side",
        [
          [XR + 0.2, 2.47],
          [COWL - 0.14, 2.47],
        ],
        0.014,
        { side, lift: 0.004 },
      ),
      SEAM,
    );
    f.add(block(0.09, 0.07, 0.02, -1.4, 1.36, side * 1.215, 0.006), REFLECT_AMBER, FINISH.gloss);
    // the hood: a shut line, a marker, and the crossover mirrors on their bent arms
    f.add(
      hood.line(
        "side",
        [
          [COWL + 0.02, 1.28],
          [XF - 0.5, 1.28],
        ],
        0.014,
        { side, lift: 0.004 },
      ),
      SEAM,
    );
    f.add(block(0.1, 0.06, 0.08, COWL + 0.2, 1.62, side * 0.62), REFLECT_AMBER, FINISH.gloss, "hood-marker");
    f.add(
      rail(
        [
          [XF - 0.5, 1.3, side * 0.94],
          [XF - 0.28, 1.76, side * 1.14],
          [XF - 0.2, 1.84, side * 1.2],
        ],
        0.018,
      ),
      BLACK,
      0.3,
    );
    f.add(
      new THREE.SphereGeometry(0.14, detail(12, 9, 6), detail(8, 5, 4))
        .scale(0.55, 0.85, 1)
        .translate(XF - 0.2, 1.84, side * 1.2),
      BLACK,
      FINISH.gloss,
    );
    f.add(
      rail(
        [
          [COWL - 0.1, 2.44, side * 1.14],
          [COWL + 0.32, 2.36, side * 1.4],
          [COWL + 0.32, 1.66, side * 1.4],
          [COWL + 0.1, 1.5, side * 1.06],
        ],
        0.016,
      ),
      BLACK,
      0.3,
      "extension-mirror-stalk",
    );
    f.add(block(0.09, 0.4, 0.22, COWL + 0.32, 2.12, side * 1.4, 0.03), BLACK, 0.3, "extension-mirror");
    f.add(block(0.012, 0.34, 0.17, COWL + 0.27, 2.12, side * 1.4, 0.005), 0x8fa0ad, FINISH.metal);
    // the tail: the emergency door's frame, windows either side, lamps
    f.add(block(0.02, 1.62, 0.02, XR + 0.095, 1.5, side * 0.5, 0.006), SEAM, 0, "rear-door-outline");
    f.add(bus.patch("rear", side * 0.62, side * 1.06, 1.74, 2.34, { lift: 0.005, round: 0.06 }), BLACK, 0.35);
    glass.push(bus.patch("rear", side * 0.65, side * 1.03, 1.77, 2.31, { lift: 0.01, round: 0.05 }));
    f.add(block(0.024, 0.06, 0.12, COWL - 0.02, 2.905, side * 0.5, 0.008), REFLECT_AMBER, FINISH.gloss);
    f.add(
      block(0.024, 0.06, 0.12, XR + 0.06, 2.9, side * 0.5, 0.008),
      REFLECT_RED,
      FINISH.gloss,
      "upper-clearance-marker",
    );
    f.add(spot(bus, "rear", side * 0.84, 1.36, 0.115, { lift: 0.006 }), BLACK, 0.3);
    f.add(spot(bus, "rear", side * 0.84, 1.36, 0.09, { lift: 0.01 }), 0x7a4a10, FINISH.gloss);
    for (const y of [0.84, 1.1]) f.add(spot(bus, "rear", side * 0.84, y, 0.13, { lift: 0.006 }), BLACK, 0.3);
    f.add(block(0.05, 0.4, 0.56, -0.74, 0.38, side * 0.9), 0x141517, 0);
    // the grille's lamps
    f.add(hood.patch("front", side * 0.56, side * 0.98, 0.86, 1.2, { lift: 0.008, round: 0.05, cols: 5 }), BLACK, 0.4);
    f.add(hood.patch("front", side * 0.6, side * 0.95, 0.89, 0.94, { lift: 0.013, cols: 5 }), 0x7a4a10, FINISH.gloss);
  }
  // windshield, in two panes, and its wipers
  f.add(bus.patch("front", -1.12, 1.12, 1.62, 2.44, { lift: 0.005, round: 0.1 }), BLACK, 0.35);
  for (const side of [-1, 1]) {
    glass.push(bus.patch("front", side * 0.02, side * 1.08, 1.68, 2.4, { lift: 0.01, round: 0.08 }));
    f.add(
      bus.line(
        "front",
        [
          [side * 0.6, 1.7],
          [side * 0.3, 2.12],
        ],
        0.02,
        { lift: 0.028 },
      ),
      BLACK,
    );
  }
  f.add(hood.patch("front", -0.5, 0.5, 0.84, 1.28, { lift: 0.008, round: 0.05, cols: 4 }), BLACK, 0.4);
  for (let y = 0.9; y < 1.26; y += 0.075)
    f.add(hood.patch("front", -0.47, 0.47, y - 0.012, y + 0.012, { lift: 0.018, cols: 4 }), STEEL, FINISH.alloy);
  f.add(block(0.016, 0.15, 0.31, XF + 0.145, 0.56, 0, 0.004), REFLECT_WHITE, 0.3, "front-plate");
  // the emergency door
  f.add(bus.patch("rear", -0.42, 0.42, 1.74, 2.34, { lift: 0.005, round: 0.06 }), BLACK, 0.35);
  glass.push(bus.patch("rear", -0.39, 0.39, 1.77, 2.31, { lift: 0.01, round: 0.05 }));
  f.add(bus.patch("rear", -0.42, 0.42, 0.9, 1.3, { lift: 0.005, round: 0.06 }), BLACK, 0.35);
  glass.push(bus.patch("rear", -0.39, 0.39, 0.93, 1.27, { lift: 0.01, round: 0.05 }));
  f.add(block(0.05, 0.05, 0.2, XR + 0.07, 1.5, 0.36), STEEL, FINISH.metal, "rear-emergency-door-handle");
  f.add(block(0.26, 0.05, 0.8, XR - 0.02, 0.44, 0), BLACK, 0.1, "rear-door-step");
  f.add(block(0.24, 0.2, 0.06, COWL - 1.7, 1.75 - 0.36, -1.225), BLACK, 0.3, "swing-arm-housing");
  // the door, its step and its frame
  const door = { side: 1 };
  f.add(
    bus.patch("side", DOOR[0] - 0.05, DOOR[1] + 0.05, FLOOR - 0.02, 2.44, { ...door, lift: 0.004, round: 0.05 }),
    BLACK,
    0.3,
  );
  f.add(
    block(DOOR[1] - DOOR[0], 0.05, 0.12, (DOOR[0] + DOOR[1]) / 2, FLOOR - 0.04, 1.2),
    STEEL,
    FINISH.alloy,
    "boarding-step",
  );
  const frame = new Fittings();
  for (const [a, b] of [
    [DOOR[0], (DOOR[0] + DOOR[1]) / 2 - 0.006],
    [(DOOR[0] + DOOR[1]) / 2 + 0.006, DOOR[1]],
  ]) {
    const outline = [
      [a + 0.03, FLOOR + 0.05],
      [b - 0.03, FLOOR + 0.05],
      [b - 0.03, 2.36],
      [a + 0.03, 2.36],
    ];
    frame.add(bus.line("side", outline, 0.06, { ...door, closed: true, lift: 0.024 }), BLACK, 0.3);
    frame.add(
      bus.line(
        "side",
        [
          [a, 1.3],
          [b, 1.3],
        ],
        0.07,
        { ...door, lift: 0.024 },
      ),
      BLACK,
      0.3,
    );
  }
  for (const c of [bus, hood]) f.add(c.liner(c === bus ? 0.55 : 0.1), 0x111214, 0, null, 0.35);
  f.add(box(9.6, 0.14, 1.9, 1.8, 0.5, 0), 0x111214, 0, null, 0.3);
  f.add(box(1.4, 0.3, 1.5, 7.4, 0.62, 0), 0x111214, 0, null, 0.3);
  for (const x of [-1.2, 2.6]) f.add(block(0.62, 0.05, 0.62, x, 3.0, 0, 0.016), 0xe3a000, 0.2);
  const bumpers = new Fittings();
  bumpers.add(block(0.22, 0.28, 2.3, XF + 0.03, 0.56, 0, 0.05), BLACK, 0.25);
  bumpers.add(block(0.16, 0.28, 2.38, XR + 0.04, 0.6, 0, 0.04), BLACK, 0.25);
  return {
    paint: merged(paint),
    glass: merged(glass),
    fittings: f.shape(),
    bumpers: bumpers.shape(),
    head: merged([-1, 1].map((side) => spot(hood, "front", side * 0.76, 1.07, 0.085, { lift: 0.014 }))),
    brake: merged(
      [-1, 1].flatMap((side) => [0.84, 1.1].map((y) => spot(bus, "rear", side * 0.84, y, 0.114, { lift: 0.011 }))),
    ),
    lamps: Object.fromEntries(
      Object.entries(lamps).map(([color, sides]) => [
        color,
        Object.fromEntries(Object.entries(sides).map(([side, list]) => [side, merged(list)])),
      ]),
    ),
    doorway: bus.patch("side", ...DOOR, FLOOR, 2.4, { ...door, lift: 0.0065 }),
    door: bus.patch("side", ...DOOR, FLOOR + 0.02, 2.39, { ...door, lift: 0.02 }),
    doorFrame: frame.shape(),
    armLamps: [0.19, -0.19].map((y) =>
      new THREE.SphereGeometry(0.032, detail(8, 6, 4), detail(6, 4, 2)).translate(-0.3, y, 0),
    ),
    blinkers: Object.fromEntries(
      [
        ["left", -1],
        ["right", 1],
      ].map(([name, side]) => [
        name,
        merged([
          hood.patch("front", side * 0.6, side * 0.95, 0.89, 0.94, { lift: 0.017, cols: 5 }),
          spot(bus, "rear", side * 0.84, 1.36, 0.09, { lift: 0.014 }),
        ]),
      ]),
    ),
  };
}

// The stretches of [a, b] outside the wheel arches of radius `r` at a height `y`.
function cutBy(a, b, axles, r, y) {
  let spans = [[a, b]];
  for (const x of axles) {
    const reach = Math.sqrt(Math.max(0, r ** 2 - (y - 0.035 - TIRE) ** 2));
    spans = spans.flatMap(([p, q]) =>
      x + reach < p || x - reach > q
        ? [[p, q]]
        : [
            [p, x - reach],
            [x + reach, q],
          ].filter(([s, t]) => t > s),
    );
  }
  return spans;
}

export function createSchoolBusMesh(id = "school_bus") {
  const spec = SCHOOL_BUS,
    xh = COWL,
    xf = XF,
    w = spec.width;
  const g = new THREE.Group();
  g.name = `school-bus-${id}`;
  const body = new THREE.Group();
  g.add(body);
  const shapes = model("school-bus", schoolBusShapes);
  const add = addCoachwork(body, shapes, shared.glass);
  add(shapes.bumpers, carMaterials.part, "bumpers", false);
  const head = shared.head.clone(),
    brake = brakeLamp();
  add(shapes.head, head, "headlamps", false);
  add(shapes.brake, brake, "brake-lamps", false);
  // the entrance door, curb side (+Z), just behind the front wheel
  add(shapes.doorway, shared.inside, "doorway", false);
  const door = add(shapes.door, shared.glass, "door", false);
  const edge = new THREE.Mesh(shapes.doorFrame, carMaterials.part);
  edge.name = "door-frame";
  door.add(edge);
  // warning lamps: amber inboard, red outboard, at each top corner front and rear
  const lamps = {
    amber: { left: lamp(0xffa000), right: lamp(0xffa000) },
    red: { left: lamp(0xe0101a), right: lamp(0xe0101a) },
  };
  for (const color of ["amber", "red"])
    for (const side of ["left", "right"]) add(shapes.lamps[color][side], lamps[color][side], `${color}-lamp`, false);
  // the stop arm, hinged on the driver's side (-Z) behind the driver's window: folded flat against
  // the body, it swings out square to it
  const arm = new THREE.Group();
  arm.position.set(xh - 1.7, 1.75, -(w / 2 + 0.03));
  const plate = new THREE.Mesh(
    new THREE.CircleGeometry(0.24, 8).rotateZ(Math.PI / 8).translate(-0.3, 0, 0),
    stopSign(),
  );
  plate.name = "stop-arm";
  const hinge = new THREE.Mesh(block(0.34, 0.055, 0.045, -0.15, 0, 0), shared.black);
  hinge.name = "stop-arm-linkage";
  arm.add(hinge, plate);
  // two red lamps on the stop arm's sign, top and bottom, flashing in turn while it is out
  const armLamps = shapes.armLamps.map((shape) => {
    const lens = new THREE.Mesh(shape, shared.armLampOff);
    lens.name = "stop-arm-lamp";
    arm.add(lens);
    return lens;
  });
  body.add(arm);
  // The crossing arm on the front bumper's curb corner: folded across the bumper, it swings out
  // square ahead of it with the stop arm, so children cross where the driver can see them.
  const gate = new THREE.Group();
  gate.name = "crossing-arm";
  gate.position.set(xf + 0.24, 0.55, w / 2 - 0.12);
  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.028, CROSSING_ARM_M, 8)
      .rotateZ(Math.PI / 2)
      .translate(CROSSING_ARM_M / 2, 0, 0),
    shared.yellow,
  );
  rod.name = "crossing-arm-rod";
  const tip = new THREE.Mesh(block(0.06, 0.1, 0.1, CROSSING_ARM_M, 0, 0), shared.black);
  tip.name = "crossing-arm-tip";
  gate.add(rod, tip);
  gate.rotation.y = Math.PI / 2;
  body.add(gate);
  // indicators front and rear at each corner
  const blinkers = {};
  for (const side of ["left", "right"]) {
    const lens = add(shapes.blinkers[side], shared.blink, "turn-indicator", false);
    lens.visible = false;
    blinkers[side] = [lens];
  }
  addContact(g, spec);
  const wheels = addTruckWheels(g, spec, TIRE);
  g.userData = {
    head,
    body,
    wheelbase: spec.wheelbase,
    schoolBus: true,
    wheels,
    tire: TIRE,
    spin: 0,
    door,
    lamps,
    arm,
    armLamps,
    gate,
    swing: 0,
    blinkers,
    brake,
    prevV: null,
    brakeLevel: 0,
    open: 0,
    // (its flashing warning lamps wash the road round it, amber then red, as a beacon's do)
    spill: addBeaconSpill(g, spec.length + 4, spec.width + 5, spec.length / 2 - spec.rearOverhang),
  };
  return g;
}

// The colour the school bus's flashing warning lamps throw on the road at time t, or null.
export function warningWash(lights, t) {
  if (lights !== "amber" && lights !== "red") return null;
  // (lit during each half of the flash: one side or the other, so the road is lit throughout)
  return Number.isFinite(t) ? WASH[lights] : null;
}
const WASH = { amber: 0xffa21a, red: 0xff2414 };

export function syncSchoolBus(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData,
    sb = vehicle.school || {};
  syncHeadMaterial(u.head, lightsOn);
  rollWheels(u, vehicle, dt, u.tire);
  syncBodySway(u, u.body, vehicle, dt, { pitchPer: 0.003, rollPer: 0.007, pivot: [u.wheelbase / 2, 1.1] });
  // the door slides in and back over half a second
  u.open = followAnimation(u.open, Number(!!vehicle.doors), dt, 4);
  u.door.position.z = -0.06 * u.open;
  u.door.position.x = -0.8 * u.open;
  // the stop arm swings out with the reds, over about a second
  u.swing = followAnimation(u.swing, Number(!!sb.arm), dt, 3);
  u.arm.rotation.y = (-Math.PI / 2) * u.swing;
  if (u.gate) u.gate.rotation.y = (Math.PI / 2) * (1 - u.swing);
  const armOut = u.swing > 0.5;
  (u.armLamps ?? []).forEach((lens, i) => {
    lens.material = armOut && flashPhase(t, FLASH_S) < 0.5 === (i === 0) ? shared.armLampOn : shared.armLampOff;
  });
  if (u.spill) syncBeaconSpill(u.spill, warningWash(sb.lights, t), lightsOn);
  const left = flashPhase(t, FLASH_S) < 0.5;
  for (const color of ["amber", "red"]) {
    const on = sb.lights === color;
    u.lamps[color].left.emissiveIntensity = on && left ? 6 : 0;
    u.lamps[color].right.emissiveIntensity = on && !left ? 6 : 0;
  }
  const blink = flashPhase(t, 0.8) < 0.45 / 0.8;
  for (const m of u.blinkers.left) m.visible = blink && vehicle.signal === "left";
  for (const m of u.blinkers.right) m.visible = blink && vehicle.signal === "right";
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay);
}

export const view = {
  vehicles: { school_bus: { create: (v) => createSchoolBusMesh(v.id), sync: syncSchoolBus, minimap: "transit" } },
  // (children get off and go home: sim/pedestrians.js)
  transientPeople: ["kid_"],
};
