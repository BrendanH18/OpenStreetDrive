import { REFLECT_AMBER, REFLECT_RED, REFLECT_WHITE } from "./actor-details.js";
import {
  rollWheels,
  flashPhase,
  followAnimation,
  syncBrakeMaterial,
  syncCabinLights,
  CABIN_LIGHT,
  syncHeadMaterial,
  syncBodySway,
} from "./actor-motion.js";
import { carMaterials, coachGlass, finished, FINISH } from "./car-finish.js";
import {
  addCoachwork,
  addContact,
  addTruckWheels,
  block,
  brakeLamp,
  Coach,
  detail,
  Fittings,
  merged,
  model,
  rail,
  rod,
  sidesOf,
  spot,
} from "./coachwork.js";
// Buses (sim/bus.js) and their stops. A 12 m low-floor city bus at its simulated size: a white body over a
// blue skirt that sweeps up at the tail, dark glass from end to end with seats and riders behind it, two
// doors on the curb side that open at a stop, a lit destination sign with the route number, indicators,
// brake lights and headlamps. Local +X is forward, +Z is right, rear axle at the origin, as for cars. Each
// stop is a pole with a blue bus-stop flag facing along the street; a streetcar stop's flag is the TTC's,
// red and white.

import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { BUS } from "../sim/vehicle.js";

const WHITE = 0xf1f1ec,
  BLUE = 0x1d4f9a,
  GOLD = 0xf2b21b,
  BLACK = 0x14171a,
  STEEL = 0x8d9399,
  SEAM = 0x2a2d30;
const TIRE = 0.5,
  FLOOR = 0.34;
// The cabin behind the glass, in metres along the bus and up from the road.
const CABIN = {
  front: BUS.length - BUS.rearOverhang - 0.1,
  rear: 0.2 - BUS.rearOverhang,
  belt: 1.32,
  roof: 2.66,
  seat: 0x1c3a63,
  light: CABIN_LIGHT,
};
const shared = {
  // (the windows glow warm from the cabin lights after dark: syncCabinLights)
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
  pole: new THREE.MeshStandardMaterial({ color: 0x7b8585, roughness: 0.6, metalness: 0.65 }),
};
shareActorResources(Object.values(shared));
const signs = new Map(); // destination sign text -> material

// The destination sign: amber LED lettering on black, route number first.
function destination(text) {
  if (signs.has(text)) return signs.get(text);
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#050505";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#ffb21e";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  let size = 44;
  ctx.font = `bold ${size}px sans-serif`;
  while (ctx.measureText(text).width > c.width - 24 && size > 18) ctx.font = `bold ${--size}px sans-serif`;
  ctx.fillText(text, c.width / 2, c.height / 2 + 2, c.width - 24);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    emissive: 0xffffff,
    emissiveMap: texture,
    emissiveIntensity: 1.4,
    roughness: 0.4,
  });
  shareActorResources([material]);
  signs.set(text, material);
  return material;
}

// The two doors: the middle of each, and half its width.
const DOORS = [
  { x: 7.86, half: 0.56 },
  { x: 1.42, half: 0.62 },
];

function busShapes() {
  const xr = -BUS.rearOverhang,
    xf = BUS.length - BUS.rearOverhang,
    wb = BUS.wheelbase,
    arch = 0.63;
  const bus = new Coach({
    arches: [0, wb].map((x) => ({ x, y: TIRE, r: arch })),
    stations: [7.2, 4.6, 3.0, 1.4, -1.4, -2.4],
    rows: [
      { y: 0.3, front: xf - 0.1, rear: xr + 0.08, half: 1.235, nose: 0.38, tail: 0.18, bow: 0.12, color: BLUE },
      { y: 0.42, front: xf - 0.03, rear: xr + 0.02, half: 1.262 },
      { y: 0.96, front: xf, rear: xr, half: 1.272, color: WHITE },
      { y: 1.24, front: xf },
      { y: 2.5, front: xf - 0.04, half: 1.258 },
      { y: 2.8, front: xf - 0.08, rear: xr + 0.02, half: 1.235 },
      { y: 2.92, front: xf - 0.17, rear: xr + 0.08, half: 1.17 },
      { y: 3.0, front: xf - 0.36, rear: xr + 0.2, half: 1.02 },
      { y: 3.03, front: xf - 0.62, rear: xr + 0.4, half: 0.8 },
    ],
  });
  const paint = [bus.skin(0.015)];
  const f = new Fittings(),
    glass = [];
  const [, rearDoor] = DOORS;
  for (const side of [-1, 1]) {
    // the livery: the skirt's blue swept up over the tail, a gold line along its edge
    const sweep = (s) => 0.955 + 1.62 * smooth((0.62 - s) / 0.62);
    const tail = xr + detail(0.12, 0.2); // (up close its first step dips under the round corner)
    paint.push(
      finished(
        bus.patch("side", tail, 2.4, 0.95, (s) => sweep(s) + 0.002, { side, lift: 0.003, cols: 18 }),
        BLUE,
        0,
      ),
      finished(
        bus.patch("side", tail, 2.4, sweep, (s) => sweep(s) + 0.075, { side, lift: 0.0035, cols: 18 }),
        GOLD,
        0,
      ),
      finished(bus.patch("side", 2.4, xf - 0.42, 0.955, 1.03, { side, lift: 0.0035 }), GOLD, 0),
    );
    // dark glass from the tail to the driver, a pane at a time, each with its opening light
    const spans =
      side < 0
        ? [[-2.62, 7.24]]
        : [
            [-2.62, rearDoor.x - rearDoor.half - 0.06],
            [rearDoor.x + rearDoor.half + 0.06, 7.24],
          ];
    for (const [x0, x1] of spans) {
      f.add(bus.patch("side", x0, x1, 1.26, 2.5, { side, lift: 0.005, round: 0.1 }), BLACK, FINISH.gloss);
      const n = Math.round((x1 - x0) / 1.42),
        each = (x1 - x0 - 0.06) / n;
      for (let i = 0; i < n; i++) {
        const a = x0 + 0.03 + i * each + 0.025,
          b = a + each - 0.05;
        glass.push(bus.patch("side", a, b, 1.31, 2.45, { side, lift: 0.01, round: 0.06 }));
        if (i % 2 === 0) f.add(bus.patch("side", a, b, 2.09, 2.115, { side, lift: 0.0125 }), BLACK, 0.3);
      }
    }
    if (side < 0) {
      f.add(bus.patch("side", 7.32, 8.42, 1.06, 2.5, { side, lift: 0.005, round: 0.1 }), BLACK, FINISH.gloss);
      glass.push(bus.patch("side", 7.37, 8.37, 1.12, 2.45, { side, lift: 0.01, round: 0.07 }));
    }
    // skirt panels
    for (const x of [-2.2, -1.2, 2.4, 3.4, 4.4, 5.3])
      f.add(
        bus.line(
          "side",
          [
            [x, 0.33],
            [x, 0.94],
          ],
          0.01,
          { side, lift: 0.003 },
        ),
        SEAM,
      );
    f.add(
      bus.line(
        "side",
        [
          [0.8, 0.94],
          [5.4, 0.94],
        ],
        0.01,
        { side, lift: 0.003 },
      ),
      SEAM,
    );
    f.add(block(0.18, 0.07, 0.024, 3.0, 0.72, side * 1.278, 0.008), REFLECT_AMBER, FINISH.gloss, "side-marker");
    // mirrors on arms that reach forward of the corners
    f.add(
      rail(
        [
          [xf - 0.5, 2.74, side * 1.16],
          [xf + 0.1, 2.72, side * 1.3],
          [xf + 0.12, 2.5, side * 1.34],
        ],
        0.022,
        8,
      ),
      BLACK,
      0.3,
      "cab-mirror-stalk",
    );
    f.add(block(0.13, 0.44, 0.23, xf + 0.12, 2.3, side * 1.34, 0.05), BLACK, 0.35, "cab-mirror");
    f.add(block(0.012, 0.38, 0.18, xf + 0.05, 2.3, side * 1.34, 0.005), 0x8fa0ad, FINISH.metal);
    // the face's lamps, in one dark wing each side
    f.add(
      bus.patch("front", side * 0.62, side * 1.19, 0.5, 0.8, { lift: 0.008, round: 0.07, cols: 5 }),
      BLACK,
      FINISH.gloss,
    );
    f.add(bus.patch("front", side * 0.66, side * 1.17, 0.535, 0.575, { lift: 0.013, cols: 5 }), 0x7a4a10, FINISH.gloss);
    // the tail's lamps: round lenses in a dark strip up each corner
    f.add(bus.patch("rear", side * 0.94, side * 1.17, 0.72, 1.62, { lift: 0.008, round: 0.1 }), BLACK, FINISH.gloss);
    f.add(spot(bus, "rear", side * 1.05, 1.12, 0.085, { lift: 0.013 }), 0x7a4a10, FINISH.gloss);
    f.add(spot(bus, "rear", side * 1.05, 0.86, 0.085, { lift: 0.013 }), 0xcdd2d5, FINISH.gloss);
    f.add(block(0.024, 0.08, 0.36, xr + 0.006, 0.5, side * 0.9, 0.008), REFLECT_RED, FINISH.gloss, "rear-reflector");
    f.add(block(0.05, 0.42, 0.56, -0.74, 0.38, side * 0.96), 0x141517, 0, "rear-mudflap");
  }
  // doors: a yellow edge to the step in each doorway, frames on the leaves
  const doorways = [],
    leaves = [];
  for (const { x, half } of DOORS) {
    const on = { side: 1 };
    f.add(
      bus.patch("side", x - half - 0.05, x + half + 0.05, FLOOR - 0.02, 2.5, { ...on, lift: 0.004, round: 0.05 }),
      BLACK,
      0.3,
    );
    doorways.push(bus.patch("side", x - half, x + half, FLOOR, 2.44, { ...on, lift: 0.0065 }));
    f.add(block(half * 2, 0.04, 0.09, x, FLOOR - 0.005, 1.255, 0.01), REFLECT_AMBER, 0.2, "boarding-edge");
    for (const direction of [-1, 1]) {
      const [a, b] = [x + (direction < 0 ? -half : 0.008), x + (direction < 0 ? -0.008 : half)];
      const frame = new Fittings();
      const outline = [
        [a + 0.03, FLOOR + 0.05],
        [b - 0.03, FLOOR + 0.05],
        [b - 0.03, 2.4],
        [a + 0.03, 2.4],
      ];
      frame.add(bus.line("side", outline, 0.07, { ...on, closed: true, lift: 0.024 }), BLACK, 0.3);
      frame.add(rod([x + direction * 0.075, 1.0, 1.32], [x + direction * 0.075, 1.75, 1.32], 0.014), GOLD, 0.4);
      leaves.push({
        direction,
        pane: bus.patch("side", a, b, FLOOR + 0.02, 2.43, { ...on, lift: 0.02 }),
        frame: frame.shape(),
      });
    }
  }
  // the face: one tall dark screen that holds the windshield and the sign above it
  f.add(bus.patch("front", -1.21, 1.21, 0.98, 2.86, { lift: 0.005, round: 0.16, cols: 8 }), BLACK, FINISH.gloss);
  for (const side of [-1, 1])
    glass.push(bus.patch("front", side * 0.015, side * 1.17, 1.06, 2.44, { lift: 0.01, round: 0.09, cols: 6 }));
  f.add(
    merged(
      [-1, 1].map((side) =>
        bus.line(
          "front",
          [
            [side * 0.2, 1.08],
            [side * 0.86, 1.24],
          ],
          0.026,
          { lift: 0.032 },
        ),
      ),
    ),
    BLACK,
    0.2,
    "driver-wiper",
  );
  f.add(bus.wrap(wb + arch + 0.01, 0.31, 0.46, { lift: 0.022 }), 0x24272b, 0.15);
  f.add(spot(bus, "front", 0, 0.76, 0.085, { lift: 0.006 }), GOLD, 0.5);
  // the tail: rear window, engine door and its louvres, bumper, plate
  f.add(bus.patch("rear", -0.86, 0.86, 1.86, 2.44, { lift: 0.005, round: 0.1 }), BLACK, FINISH.gloss);
  glass.push(bus.patch("rear", -0.81, 0.81, 1.91, 2.39, { lift: 0.01, round: 0.08 }));
  f.add(bus.patch("rear", -0.84, 0.84, 0.6, 1.72, { lift: 0.004, round: 0.04 }), 0x2a3440, 0.3);
  for (let i = 0; i < 9; i++)
    f.add(block(0.03, 0.045, 1.5, xr - 0.006, 1.02 + i * 0.072, 0, 0.01), 0x5b646e, 0.35, "radiator-grille");
  f.add(block(0.16, 0.2, 2.3, xr + 0.02, 0.4, 0, 0.05), 0x24272b, 0.15);
  f.add(block(0.016, 0.15, 0.31, xr - 0.012, 0.78, 0, 0.004), REFLECT_WHITE, 0.3, "rear-plate");
  f.add(bus.liner(0.62), 0x111214, 0, null, 0.35);
  f.add(block(11.4, 0.12, 2.0, 2.8, 0.34, 0), 0x111214, 0, null, 0.3);
  // on the roof: the climate unit at the back, battery packs ahead of it, two hatches
  f.add(block(2.7, 0.3, 1.8, -1.3, 3.12, 0, 0.09), 0xdfe1de, 0.25);
  for (const z of [-0.45, 0.45])
    f.add(new THREE.CylinderGeometry(0.3, 0.3, 0.03, sidesOf(0.3, 14)).translate(-1.3, 3.28, z), 0x2a2d30, 0.2);
  f.add(block(3.4, 0.22, 1.7, 3.3, 3.1, 0, 0.07), 0xe6e8e5, 0.25);
  for (const x of [2.2, 3.3, 4.4]) f.add(block(0.03, 0.225, 1.71, x, 3.1, 0, 0.005), 0xa9adae, 0.2);
  for (const x of [0.75, 6.4]) f.add(block(0.62, 0.07, 0.62, x, 3.06, 0, 0.02), 0xc9ccca, 0.2);
  // a folded bike rack on the front bumper: two wheel trays across it and the hook arm upright
  for (const y of [0.64, 0.78])
    f.add(
      rail(
        [
          [xf + 0.16, y, -0.78],
          [xf + 0.2, y - 0.04, -0.7],
          [xf + 0.2, y - 0.04, 0.7],
          [xf + 0.16, y, 0.78],
        ],
        0.02,
      ),
      STEEL,
      FINISH.alloy,
      "bike-rack-tray",
    );
  for (const z of [-0.42, 0.42])
    f.add(rod([xf + 0.13, 0.44, z], [xf + 0.27, 1.1, z], 0.022), STEEL, FINISH.alloy, "bike-rack-arm");
  f.add(block(0.2, 0.07, 1.1, xf + 0.08, 0.42, 0), BLACK, 0.3, "bike-rack-mount");

  return {
    paint: merged(paint),
    glass: merged(glass),
    fittings: f.shape(),
    head: merged(
      [-1, 1].flatMap((side) => [
        spot(bus, "front", side * 0.76, 0.685, 0.07, { lift: 0.014 }),
        spot(bus, "front", side * 0.95, 0.685, 0.07, { lift: 0.014 }),
      ]),
    ),
    brake: merged(
      [-1, 1].flatMap((side) => [
        spot(bus, "rear", side * 1.05, 1.48, 0.085, { lift: 0.013 }),
        spot(bus, "rear", side * 1.05, 1.3, 0.085, { lift: 0.013 }),
      ]),
    ),
    sign: bus.patch("front", 1.06, -1.06, 2.53, 2.79, { lift: 0.011 }),
    rearSign: bus.patch("rear", 0.28, 0.8, 2.53, 2.76, { lift: 0.008 }),
    doorways: merged(doorways),
    leaves,
    blinkers: Object.fromEntries(
      [
        ["left", -1],
        ["right", 1],
      ].map(([name, side]) => [
        name,
        merged([
          bus.patch("front", side * 0.66, side * 1.17, 0.535, 0.575, { lift: 0.017, cols: 5 }),
          spot(bus, "rear", side * 1.05, 1.12, 0.085, { lift: 0.017 }),
          block(0.1, 0.05, 0.03, 7.2, 1.16, side * 1.28, 0.01),
        ]),
      ]),
    ),
  };
}

const smooth = (t) => {
  const v = Math.max(0, Math.min(1, t));
  return v * v * (3 - 2 * v);
};

// `text`: the route number and where it goes, for its destination sign.
export function createBusMesh(id = "bus", text = "") {
  const spec = BUS;
  const g = new THREE.Group();
  g.name = `bus-${id}`;
  const body = new THREE.Group();
  g.add(body);
  const shapes = model("bus", busShapes);
  const add = addCoachwork(body, shapes, shared.glass);
  const head = shared.head.clone(),
    brake = brakeLamp();
  add(shapes.head, head, "headlamps", false);
  add(shapes.brake, brake, "brake-lamps", false);
  const sign = add(shapes.sign, destination(text || " "), "destination", false);
  const rearSign = add(shapes.rearSign, destination(text.split(" ")[0] || " "), "rear-route", false);
  // doors on the curb side (+Z): front, by the driver, and centre; closed leaves hide the opening
  add(shapes.doorways, shared.inside, "doorway", false);
  const doors = shapes.leaves.map(({ direction, pane, frame }) => {
    const leaf = add(pane, shared.glass, "door", false);
    const edge = new THREE.Mesh(frame, carMaterials.part);
    edge.name = "door-frame";
    leaf.add(edge);
    return { leaf, direction };
  });
  // amber indicators front and rear at each corner, and on the sides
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
    bus: true,
    wheels,
    tire: TIRE,
    spin: 0,
    doors,
    blinkers,
    brake,
    prevV: null,
    brakeLevel: 0,
    open: 0,
    body,
    signs: [sign.material, rearSign.material],
    wheelbase: spec.wheelbase,
  };
  return g;
}

export function syncBus(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  syncHeadMaterial(u.head, lightsOn);
  // (the lit cabin shows through the doorways too, while they are open)
  syncCabinLights(shared.glass, lightsOn, shared.inside);
  rollWheels(u, vehicle, dt, u.tire);
  // the doors slide open outward and along, over about a second
  u.open = followAnimation(u.open, Number(!!vehicle.doors), dt, 3);
  for (const d of u.doors) {
    d.leaf.position.z = 0.12 * u.open;
    d.leaf.position.x = d.direction * 0.59 * u.open;
  }
  // The body sways on its air suspension, and kneels at a stop: with the doors open it lowers and
  // leans toward the curb (+Z), so the step is lower for those getting on.
  syncBodySway(
    u,
    u.body,
    vehicle,
    dt,
    { pitchPer: 0.0028, rollPer: 0.0065, pivot: [u.wheelbase / 2, 1.1] },
    kneel(u.open),
  );
  const on = flashPhase(t, 0.8) < 0.45 / 0.8;
  for (const m of u.blinkers.left) m.visible = on && (vehicle.signal === "left" || !!vehicle.hazards);
  for (const m of u.blinkers.right) m.visible = on && (vehicle.signal === "right" || !!vehicle.hazards);
  // (the LED destination signs read brighter after dark)
  for (const sign of u.signs ?? []) sign.emissiveIntensity = 1.4 + 1.2 * Math.max(0, Math.min(1, lightsOn));
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay);
}

// A kneeling bus at its stop, `open` (0 to 1) as far as the doors are open: 9 cm lower, leaning
// 1.7 degrees toward the curb.
export function kneel(open) {
  const k = Number.isFinite(open) ? Math.max(0, Math.min(1, open)) : 0;
  return { drop: 0.09 * k, roll: 0.03 * k, pitch: 0 };
}

// A stop flag: `ground` colour, its name on a white panel at the top, STOP under it.
function flagMaterial(ground, name) {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 96;
  const ctx = c.getContext("2d");
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, 64, 96);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(6, 6, 52, 30);
  ctx.fillStyle = ground;
  ctx.font = `bold ${name.length > 3 ? 16 : 20}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(name, 32, 22);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 13px sans-serif";
  ctx.fillText("STOP", 32, 60);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6, side: THREE.DoubleSide });
}

// The map's bus and streetcar stops: a pole with a flag at each, square to the street beside it.
export function buildBusStops(map) {
  const root = new THREE.Group();
  root.name = "bus-stops";
  const stops = map.transit?.stops || [];
  if (!stops.length) return root;
  const tram = new Set(
    (map.transit.routes || [])
      .filter((r) => r.mode === "tram")
      .flatMap((r) => r.runs.flatMap((run) => run.stops.map((st) => st.id))),
  );
  const count = tram.size;
  const flags = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.42, 0.63),
    flagMaterial("#1d4f9a", "BUS"),
    stops.length - count,
  );
  const tramFlags = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.42, 0.63),
    flagMaterial("#c8102e", "TTC"),
    Math.max(1, count),
  );
  tramFlags.count = count;
  const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.04, 0.04, 2.9, 6), shared.pole, stops.length);
  const o = new THREE.Object3D();
  let nb = 0,
    nt = 0;
  stops.forEach((stop, i) => {
    const road = map.roadDistance(stop.x, stop.y),
      e = road?.edge;
    let heading = 0;
    if (e) {
      let best = Infinity;
      for (let k = 0; k < e.pts.length - 1; k++) {
        const [ax, ay] = e.pts[k],
          [bx, by] = e.pts[k + 1],
          dx = bx - ax,
          dy = by - ay,
          l2 = dx * dx + dy * dy || 1;
        const tt = Math.max(0, Math.min(1, ((stop.x - ax) * dx + (stop.y - ay) * dy) / l2)),
          d = Math.hypot(stop.x - ax - dx * tt, stop.y - ay - dy * tt);
        if (d < best) {
          best = d;
          heading = Math.atan2(dy, dx);
        }
      }
    }
    o.position.set(stop.x, 1.45, -stop.y);
    o.rotation.set(0, 0, 0);
    o.updateMatrix();
    poles.setMatrixAt(i, o.matrix);
    // (the flag sticks out from the pole toward the road, read by traffic coming along it)
    o.position.set(stop.x, 2.55, -stop.y);
    o.rotation.set(0, heading - Math.PI / 2, 0);
    o.updateMatrix();
    if (tram.has(stop.id)) tramFlags.setMatrixAt(nt++, o.matrix);
    else flags.setMatrixAt(nb++, o.matrix);
  });
  for (const m of [flags, tramFlags, poles]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    root.add(m);
  }
  root.userData.stopCount = stops.length;
  root.userData.streetcarStops = count;
  return root;
}

export const view = {
  scenery: { order: 1, build: buildBusStops },
  vehicles: {
    bus: {
      create: (v) => createBusMesh(v.id, `${v.ref || ""} ${v.headsign || ""}`.trim()),
      sync: syncBus,
      minimap: "transit",
    },
  },
  // (riders getting on and off: sim/pedestrians.js)
  transientPeople: ["rider_"],
};
