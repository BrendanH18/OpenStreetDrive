import { REFLECT_AMBER, REFLECT_RED } from "./actor-details.js";
import {
  CABIN_LIGHT,
  followAnimation,
  syncBodySway,
  syncBrakeMaterial,
  syncCabinLights,
  syncHeadMaterial,
} from "./actor-motion.js";
import { carMaterials, coachGlass, finished, FINISH } from "./car-finish.js";
import {
  addCoachwork,
  addContact,
  bare,
  bars,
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
// Streetcars (sim/streetcar.js), their tracks and the trolley wire above them. A Flexity Outlook at its
// simulated size: five sections in TTC red joined by dark bellows, a band of windows over a white
// stripe with seats and riders behind it, a raked black-glass cab at the front with the route and
// destination lit above it, four double doors on the curb side that slide open at a stop, the
// pantograph and the equipment pods on the roof, bogies under a skirt, headlamps and brake lamps.
// Local +X is forward, +Z is right, its reference point (the rear axle, for other vehicles) at the
// origin. The tracks are a pair of rails along the lane each run of each streetcar route is laid in,
// with the wire 5.6 m over their middle.

import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { STREETCAR } from "../sim/vehicle.js";
import { DOOR_M } from "../sim/streetcar.js";
import { GeoBuilder } from "./geo.js";
import { LAYER, groundLayer } from "./scene.js";
import { glowTexture } from "./textures.js";
import { addHeadlampPool, syncHeadlampPool, trolleyArcing } from "./rail.js";

const GAUGE_M = 1.495; // the TTC's track gauge, between the rails' inner faces
const RAIL_M = 0.07; // a rail's head, as seen from above
const WIRE_Y = 5.6;
const RED = 0xc4122c,
  WHITE = 0xf0f0ea,
  ROOF = 0x9da2a6,
  BLACK = 0x14171a,
  SEAM = 0x4a0a12,
  AMBER = 0x9a5c12;
const FLOOR = 0.36,
  BELT = 1.42;
const XR = -STREETCAR.rearOverhang,
  XF = STREETCAR.length - STREETCAR.rearOverhang;
// The cabin behind the glass, in metres along the car and up from the road.
const CABIN = {
  front: XF - 1.9,
  rear: XR + 0.3,
  belt: BELT,
  roof: 2.96,
  half: 1.17,
  pitch: 0.84,
  riders: 0.35,
  seat: 0x7c1c22,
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
  rail: new THREE.MeshStandardMaterial({ color: 0x8c8f93, metalness: 0.85, roughness: 0.35 }),
  wire: new THREE.MeshBasicMaterial({ color: 0x1c1c1c }),
};
shareActorResources(Object.values(shared));
const signs = new Map();

// The route and destination sign: amber LED lettering on black.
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

// Where its doors are, ahead of its rear bumper (as sim/streetcar.js doorPoints), and the joints
// between its five sections.
const DOORS = [STREETCAR.length - 3.4, STREETCAR.length * 0.62, STREETCAR.length * 0.36, DOOR_M + 0.6];
const JOINTS = [8.2, 13.0, 17.2, 22.0];
const BOGIES = [3.6, 15.1, 26.4]; // under the first, middle and last sections
const DOOR_W = 1.3;

// One section's outline: straight sides that turn in to the roof. `front` and `rear` say how far each row
// stands back from an end that is a cab or the car's tail.
function section(from, to, front = null, rear = null) {
  const heights = [0.3, 0.44, 1.0, BELT, 2.06, 2.74, 3.02, 3.24, 3.4, 3.48];
  const half = [1.225, 1.258, 1.27, 1.27, 1.268, 1.255, 1.215, 1.12, 0.94, 0.74];
  return new Coach({
    stations: [from + (to - from) / 3, from + ((to - from) * 2) / 3],
    rows: heights.map((y, i) => ({
      y,
      half: half[i],
      front: to - (front?.[i] ?? 0),
      rear: from + (rear?.[i] ?? 0),
      nose: front ? 0.5 + 0.012 * i : 0.03,
      tail: rear ? 0.42 : 0.03,
      bow: front ? 0.16 : 0,
      color: y >= 3.24 ? ROOF : RED,
    })),
  });
}

function streetcarShapes() {
  const w = STREETCAR.width;
  const ends = [0, ...JOINTS, STREETCAR.length].map((d) => XR + d);
  const last = ends.length - 2;
  const sections = ends
    .slice(1)
    .map((end, i) =>
      section(
        ends[i] + (i ? 0.25 : 0),
        end - (i < last ? 0.25 : 0),
        i === last ? [0.2, 0.05, 0, 0.05, 0.26, 0.62, 0.82, 1.04, 1.34, 1.72] : null,
        i === 0 ? [0.1, 0.03, 0, 0.01, 0.07, 0.18, 0.28, 0.42, 0.64, 0.92] : null,
      ),
    );
  const [tail, cab] = [sections[0], sections[last]];
  const doorsAt = DOORS.map((d) => XR + d);
  const paint = [],
    glass = [],
    doorways = [],
    leaves = [];
  const f = new Fittings();
  sections.forEach((car, i) => {
    const a = ends[i] + (i ? 0.25 : 0),
      b = ends[i + 1] - (i < last ? 0.25 : 0);
    paint.push(car.skin(0.02));
    // (straight to the last of the flat side: the tail and the cab carry on round their corners)
    const from = i ? a + 0.02 : a + 0.5,
      to = i < last ? b - 0.02 : b - 0.62;
    for (const side of [-1, 1]) {
      paint.push(finished(car.patch("side", from, to, 1.2, 1.31, { side, lift: 0.003 }), WHITE, 0));
      f.add(
        car.line(
          "side",
          [
            [from, 0.62],
            [to, 0.62],
          ],
          0.012,
          { side, lift: 0.003 },
        ),
        SEAM,
      );
      // the window band, a pane at a time, broken by the doors on the curb side
      const low = i ? a + 0.16 : a + 0.55,
        high = i < last ? b - 0.16 : XF - 1.42;
      const door = side > 0 ? doorsAt.find((x) => x > a && x < b) : undefined;
      const spans =
        door === undefined
          ? [[low, high]]
          : [
              [low, door - DOOR_W / 2 - 0.07],
              [door + DOOR_W / 2 + 0.07, high],
            ];
      for (const [x0, x1] of spans) {
        if (x1 - x0 < 0.3) continue;
        f.add(car.patch("side", x0, x1, BELT - 0.04, 2.74, { side, lift: 0.005, round: 0.1 }), BLACK, FINISH.gloss);
        const n = Math.max(1, Math.round((x1 - x0) / 1.6)),
          each = (x1 - x0 - 0.06) / n;
        for (let k = 0; k < n; k++) {
          const p = x0 + 0.03 + k * each + 0.025,
            q = p + each - 0.05;
          glass.push(car.patch("side", p, q, BELT + 0.02, 2.68, { side, lift: 0.01, round: 0.07 }));
          if (each > 1) f.add(car.patch("side", p, q, 2.3, 2.325, { side, lift: 0.0125 }), BLACK, 0.3);
        }
      }
      // vents low on the skirt over the bogies, a rail along the edge of the roof
      f.add(
        block(
          b - a - (i === last ? 1.9 : i ? 0.1 : 0.9),
          0.12,
          0.1,
          (a + b) / 2 - (i === last ? 0.85 : i ? 0 : -0.4),
          3.46,
          side * 0.86,
          0.03,
        ),
        ROOF,
        0.4,
      );
      if (i % 2 === 0)
        for (let k = 0; k < 6; k++)
          f.add(
            car.patch("side", (a + b) / 2 - 0.72 + k * 0.25, (a + b) / 2 - 0.55 + k * 0.25, 0.36, 0.54, {
              side,
              lift: 0.004,
            }),
            BLACK,
            0.2,
          );
    }
    f.add(car.liner(0.3), 0x111214, 0, null, 0.35);
  });
  // bellows: a dark tube in even folds, a little inside the skin
  const fold = (dx, scale, depth) => {
    const outline = [
      [1.2, 0.4],
      [1.2, 2.9],
      [1.13, 3.12],
      [0.9, 3.3],
    ];
    const shape = new THREE.Shape(
      [...outline, ...outline.map(([z, y]) => [-z, y]).reverse()].map(([z, y]) => new THREE.Vector2(z * scale, y)),
    );
    return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).rotateY(Math.PI / 2).translate(dx, 0, 0);
  };
  for (const joint of JOINTS) {
    f.add(fold(XR + joint - 0.26, detail(0.94, 0.94, 0.98), 0.52), detail(0x17181a, 0x17181a, 0x202225), 0);
    for (let k = 0; k < detail(5, 5, 0); k++)
      f.add(fold(XR + joint + (k - 2) * 0.1 - 0.02, 1, 0.04), 0x2d2f33, 0.05, "bellows-ribs");
  }
  // doors: a yellow edge to the step in each doorway, frames on the leaves
  for (const x of doorsAt) {
    const car = sections[ends.findIndex((end) => end > x) - 1];
    const half = DOOR_W / 2,
      on = { side: 1 };
    f.add(
      car.patch("side", x - half - 0.05, x + half + 0.05, FLOOR - 0.03, 2.74, { ...on, lift: 0.004, round: 0.05 }),
      BLACK,
      0.3,
    );
    doorways.push(car.patch("side", x - half, x + half, FLOOR, 2.68, { ...on, lift: 0.0065 }));
    f.add(block(DOOR_W, 0.04, 0.08, x, FLOOR - 0.01, w / 2 + 0.01, 0.01), REFLECT_AMBER, 0.2, "platform-threshold");
    for (const side of [-1, 1]) {
      const [p, q] = [x + (side < 0 ? -half : 0.008), x + (side < 0 ? -0.008 : half)];
      const frame = new Fittings();
      const outline = [
        [p + 0.03, FLOOR + 0.05],
        [q - 0.03, FLOOR + 0.05],
        [q - 0.03, 2.64],
        [p + 0.03, 2.64],
      ];
      frame.add(car.line("side", outline, 0.06, { ...on, closed: true, lift: 0.024 }), BLACK, 0.3);
      leaves.push({
        side,
        pane: car.patch("side", p, q, FLOOR + 0.02, 2.67, { ...on, lift: 0.02 }),
        frame: frame.shape(),
      });
    }
  }
  // the cab: one dark mask from the bumper to the roof that holds the windshield and the sign over it
  f.add(cab.patch("front", -1.16, 1.16, 1.12, 2.98, { lift: 0.005, round: 0.2, cols: 10 }), BLACK, FINISH.gloss);
  glass.push(cab.patch("front", [-1.12, -1.02], [1.12, 1.02], 1.3, 2.5, { lift: 0.01, round: 0.12, cols: 10 }));
  for (const side of [-1, 1]) {
    f.add(
      cab.pane(
        "side",
        [
          [XF - 1.36, BELT - 0.04],
          [XF - 0.7, BELT - 0.04],
          [XF - 0.98, 2.5],
          [XF - 1.36, 2.74],
        ],
        { side, round: 0.08, lift: 0.005 },
      ),
      BLACK,
      FINISH.gloss,
    );
    glass.push(
      cab.pane(
        "side",
        [
          [XF - 1.32, BELT + 0.02],
          [XF - 0.78, BELT + 0.02],
          [XF - 1.02, 2.44],
          [XF - 1.32, 2.66],
        ],
        { side, round: 0.06, lift: 0.01 },
      ),
    );
    // the red corner posts beside the windshield
    f.add(
      cab.patch("front", [side * 1.17, side * 1.1], [side * 1.24, side * 1.18], 1.3, 2.6, { lift: 0.006, cols: 2 }),
      RED,
      0.5,
      "cab-corner-post",
    );
    f.add(
      cab.patch("front", side * 0.52, side * 1.1, 0.72, 1.02, { lift: 0.008, round: 0.08, cols: 5 }),
      BLACK,
      FINISH.gloss,
    );
    f.add(cab.patch("front", side * 0.58, side * 1.07, 0.755, 0.795, { lift: 0.013, cols: 5 }), AMBER, FINISH.gloss);
    f.add(
      tail.patch("rear", side * 0.78, side * 1.1, 0.72, 1.12, { lift: 0.008, round: 0.08, cols: 3 }),
      BLACK,
      FINISH.gloss,
    );
    f.add(spot(tail, "rear", side * 0.94, 0.8, 0.055, { lift: 0.014 }), AMBER, FINISH.gloss);
    f.add(
      block(0.03, 0.09, 0.13, XR + 0.27, 3.0, side * 0.62, 0.01),
      REFLECT_RED,
      FINISH.gloss,
      "rear-visibility-marker",
    );
    f.add(
      block(0.28, 0.062, 0.025, XR + 4.5, FLOOR + 0.23, side * 1.27, 0.008),
      REFLECT_AMBER,
      FINISH.gloss,
      "low-side-reflector",
    );
    // a camera arm on each corner, in place of a mirror
    f.add(block(0.2, 0.09, 0.2, XF - 1.05, 2.66, side * 1.33, 0.03), BLACK, 0.4);
  }
  f.add(
    cab.line(
      "front",
      [
        [-0.1, 1.33],
        [0.62, 1.52],
      ],
      0.024,
      { lift: 0.03 },
    ),
    BLACK,
    0.2,
  );
  for (const [car, face] of [
    [cab, "front"],
    [tail, "rear"],
  ]) {
    paint.push(
      finished(car.patch(face, -0.98, 0.98, 1.1, 1.18, { lift: face === "front" ? 0.008 : 0.004, cols: 8 }), WHITE, 0),
    );
    f.add(car.patch(face, -1.05, 1.05, 0.33, 0.6, { lift: 0.03, round: 0.05, cols: 8 }), 0x24272b, 0.2);
  }
  f.add(tail.patch("rear", -0.96, 0.96, 1.36, 2.6, { lift: 0.005, round: 0.16, cols: 6 }), BLACK, FINISH.gloss);
  glass.push(tail.patch("rear", -0.9, 0.9, 1.44, 2.5, { lift: 0.01, round: 0.12, cols: 6 }));
  f.add(block(0.19, 0.17, 0.39, XF + 0.1, FLOOR + 0.1, 0, 0.03), 0x8c969b, FINISH.alloy, "front-coupler-socket");
  // bogies: their frames, and wheels just showing under the skirt
  for (const d of BOGIES) {
    f.add(block(2.3, 0.26, 1.7, XR + d, 0.3, 0, 0.05), 0x15171a, 0.1);
    for (const x of [-0.9, 0.9])
      for (const z of [-1, 1])
        f.add(
          (detail(false, false, true)
            ? new THREE.CircleGeometry(0.31, 8).rotateY(z > 0 ? 0 : Math.PI).translate(0, 0, z * 0.06)
            : new THREE.CylinderGeometry(0.3, 0.3, 0.12, sidesOf(0.3, 16)).rotateX(Math.PI / 2)
          ).translate(XR + d + x, 0.3, (z * GAUGE_M) / 2),
          0x5b6066,
          FINISH.alloy,
          null,
          0.7,
        );
  }
  // on the roof: pods with sloped sides, the vents on one of them
  for (const [d, length, tall] of [
    [4.5, 3.2, 0.42],
    [25.2, 3.2, 0.42],
    [10.6, 2.6, 0.3],
    [19.6, 2.6, 0.3],
  ]) {
    f.add(block(length, tall, w - 0.95, XR + d, 3.48 + tall / 2, 0, 0.09), ROOF, 0.35);
    for (const x of [-0.25, 0.25])
      f.add(
        bare(block(0.02, tall + 0.01, w - 0.94, XR + d + x * length, 3.48 + tall / 2, 0, 0.004), "-y"),
        0x767b80,
        0.2,
      );
  }
  for (let k = 0; k < 7; k++)
    f.add(bare(block(0.064, 0.03, 1.15, XR + 24.7 + k * 0.16, 3.905, 0, 0.008), "-y"), 0x24272a, 0, "roof-vent-slats");
  // the pantograph over the middle section: a lower arm to its knee, an upper one to the head on the wire
  const px = XR + 15.1,
    armTop = WIRE_Y - 0.08;
  f.add(block(0.55, 0.16, 0.66, px, 3.6, 0, 0.03), 0xad6f4e, 0.3, "pantograph-insulator");
  const pantograph = new Fittings();
  pantograph.add(block(1.1, 0.07, 0.8, px, 3.72, 0, 0.02), 0x33363a, 0.4);
  for (const z of [-0.16, 0.16]) {
    pantograph.add(rod([px + 0.45, 3.76, z], [px - 0.75, 4.6, z * 0.6], 0.03), 0x33363a, 0.4);
    pantograph.add(rod([px - 0.75, 4.6, z * 0.6], [px, armTop, z * 1.6], 0.02), 0x33363a, 0.4);
  }
  for (const x of [-0.14, 0.14])
    pantograph.add(
      rail(
        [
          [px + x, armTop - 0.16, -0.86],
          [px + x, armTop + 0.05, -0.62],
          [px + x, armTop + 0.05, 0.62],
          [px + x, armTop - 0.16, 0.86],
        ],
        0.022,
      ),
      0x33363a,
      0.4,
    );
  return {
    paint: merged(paint),
    glass: merged(glass),
    fittings: f.shape(),
    pantograph: bars(pantograph.shape()),
    head: merged(
      [-1, 1].flatMap((side) => [
        spot(cab, "front", side * 0.68, 0.905, 0.065, { lift: 0.014 }),
        spot(cab, "front", side * 0.87, 0.905, 0.065, { lift: 0.014 }),
      ]),
    ),
    brake: merged([-1, 1].map((side) => spot(tail, "rear", side * 0.94, 0.98, 0.085, { lift: 0.014 }))),
    sign: cab.patch("front", 0.92, -0.92, 2.6, 2.86, { lift: 0.011, cols: 6 }),
    doorways: merged(doorways),
    leaves,
  };
}

// `text`: its route number and where it goes, for its destination sign.
export function createStreetcarMesh(id = "streetcar", text = "") {
  const g = new THREE.Group();
  g.name = `streetcar-${id}`;
  const body = new THREE.Group();
  g.add(body);
  const shapes = model("streetcar", streetcarShapes);
  const add = addCoachwork(body, shapes, shared.glass);
  add(shapes.pantograph, carMaterials.part, "pantograph", true);
  // the pantograph head arcs on the wire now and then after dark (render/rail.js trolleyArcing)
  const arc = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture(),
      color: 0xbfd8ff,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    }),
  );
  arc.name = "pantograph-arc";
  arc.position.set(XR + 15.1, WIRE_Y + 0.02, 0);
  arc.visible = false;
  body.add(arc);
  const head = shared.head.clone(),
    brake = brakeLamp();
  add(shapes.head, head, "headlamps", false);
  add(shapes.brake, brake, "brake-lamps", false);
  const sign = add(shapes.sign, destination(text || " "), "destination", false);
  // doors on the curb side (+Z): double leaves that slide apart, the lit cabin behind them
  add(shapes.doorways, shared.inside, "doorway", false);
  const doors = shapes.leaves.map(({ side, pane, frame }) => {
    const leaf = add(pane, shared.glass, "door", false);
    const edge = new THREE.Mesh(frame, carMaterials.part);
    edge.name = "door-frame";
    leaf.add(edge);
    return { leaf, side };
  });
  addContact(g, STREETCAR);
  g.userData = {
    head,
    streetcar: true,
    doors,
    brake,
    prevV: null,
    brakeLevel: 0,
    open: 0,
    body,
    swayPivot: [(XR + XF) / 2, 1.2],
    sign: sign.material,
    arc,
    arcSeed: id,
    // (its headlamps light the road ahead after dark: rail vehicles get no road beam of their own)
    pool: addHeadlampPool(g, XF + 7),
  };
  return g;
}

export function syncStreetcar(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  syncHeadMaterial(u.head, lightsOn);
  syncCabinLights(shared.glass, lightsOn, shared.inside);
  // the leaves slide out and apart, over about a second
  u.open = followAnimation(u.open, Number(!!vehicle.doors), dt, 3);
  for (const d of u.doors) {
    d.leaf.position.z = 0.1 * u.open;
    d.leaf.position.x = d.side * 0.55 * u.open;
  }
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay, 0.5);
  if (u.arc) u.arc.visible = trolleyArcing(t, u.arcSeed, vehicle.v, lightsOn);
  syncHeadlampPool(u.pool, lightsOn);
  // (the LED destination sign reads brighter after dark)
  if (u.sign) u.sign.emissiveIntensity = 1.4 + 1.2 * Math.max(0, Math.min(1, lightsOn));
  // (on its bogies, the car body leans out of curves and nods under braking, less than a bus)
  syncBodySway(u, u.body, vehicle, dt, { pitchPer: 0.0012, rollPer: 0.005, pivot: u.swayPivot });
}

// The map's streetcar tracks: two rails along the lane each run is laid in, on every street of it,
// and the trolley wire over them. A street both ways' runs share is drawn once each way.
export function buildTracks(map) {
  const root = new THREE.Group();
  root.name = "streetcar-tracks";
  const rails = new GeoBuilder(),
    wire = new GeoBuilder(),
    seen = new Set();
  for (const route of map.transit?.routes || []) {
    if (route.mode !== "tram") continue;
    for (const run of route.runs)
      for (const id of run.edges) {
        const e = map.edges.get(id);
        if (!e) continue;
        const lane = Math.min(run.lane ?? 0, e.lanes - 1),
          key = `${id}:${lane}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const mid = e.lane_offsets[lane],
          half = GAUGE_M / 2;
        for (const side of [-1, 1]) {
          const inner = mid + side * half,
            outer = inner + side * RAIL_M;
          rails.ribbon(e.pts, Math.min(inner, outer), Math.max(inner, outer), 0, { uv: "along" });
        }
        wire.ribbon(e.pts, mid - 0.012, mid + 0.012, WIRE_Y, { uv: "along" });
      }
  }
  if (!rails.empty) {
    const mesh = new THREE.Mesh(rails.toGeometry(), shared.rail);
    groundLayer(mesh, LAYER.marking);
    root.add(mesh);
    const overhead = new THREE.Mesh(wire.toGeometry(), shared.wire);
    overhead.material.side = THREE.DoubleSide;
    root.add(overhead);
  }
  root.userData.edges = seen.size;
  return root;
}

export const view = {
  scenery: { order: 2, build: buildTracks },
  vehicles: {
    streetcar: {
      create: (v) => createStreetcarMesh(v.id, v.headsign || v.ref || ""),
      sync: syncStreetcar,
      onRails: true,
      minimap: "transit",
    },
  },
  // (riders getting on and off: sim/pedestrians.js)
  transientPeople: ["rider_"],
};
