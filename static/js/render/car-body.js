// A car's solid parts, merged per material so a car is a handful of draws: the body and glass
// (car-loft.js), its face (car-fascia.js), and the trim, mirrors, lines and cabin that go on them.
// `carShapes` is the full car; `parkedShapes` the cheaper bodies a street of parked cars steps down to.
// Local +X is forward, +Y up, +Z right, with the rear axle at the origin.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CAR } from "../sim/vehicle.js";
import { shareActorResources } from "./actor-resources.js";
import { band, DETAIL, disc, Glasshouse, glassSkin, seam, topSeam, Tub, tubSkin } from "./car-loft.js";
import { DESIGN_HEIGHT, designFor } from "./car-designs.js";
import { carFace, facePlaces, LIFT } from "./car-fascia.js";
import { finished, FINISH, packCabin } from "./car-finish.js";
import { detailedWheel, plainWheel, RIMS, WHEEL_HALF } from "./car-wheels.js";
import { hash01 } from "./geo.js";

const BLACK = 0x101113,
  PLASTIC = 0x1d1f22,
  CHROME = 0xd8dde2,
  GLASSY = 0x0b0d10;

// ---- which car a street car is ----

const STYLE_NAMES = ["sedan", "liftback", "hatch", "suv", "crossover", "sport", "wagon", "pickup"];
// The rims a style comes with, the garage's own first.
const RIM_CHOICES = {
  sedan: ["touring", "estate"],
  liftback: ["aero", "coupe"],
  hatch: ["city", "steel"],
  suv: ["trail", "work"],
  crossover: ["estate", "aero"],
  sport: ["coupe", "touring"],
  wagon: ["estate", "touring"],
  pickup: ["work", "trail"],
};
const RACKS = { wagon: 0.4, suv: 0.34, crossover: 0.26, hatch: 0.2 };

// The look of a street car from its id (and its style number, when it has one): body, rims, and what is
// on the roof. Render-only: nothing the simulation decides reads it.
export function streetLook(id, styleIndex) {
  const n = STYLE_NAMES.length;
  const style = STYLE_NAMES[Number.isInteger(styleIndex) ? ((styleIndex % n) + n) % n : Math.floor(hash01(id, 4) * n)];
  const rim = hash01(id, 23) < 0.62 ? 0 : 1;
  const carries = hash01(id, 24),
    share = RACKS[style] ?? 0;
  const rack = carries < share * 0.3 ? "box" : carries < share ? "bars" : "";
  return { style, rim, rack, key: `${style}:${rim}:${rack}` };
}

// What Canadians drive: white, black, grey and silver, some blue and red, and few of anything else. The
// simulation's palette has three earthy colours; a street car wears one of these instead of them.
const COMMON = [0xf0f1ef, 0x202327, 0x5c6167, 0xb9bdc1, 0xf0f1ef, 0x2f4d78, 0x3b3f45, 0x8f1d20, 0x24503f, 0x26292e];
const RARE = new Set([0x6b7f5e, 0xb9b3a5, 0x6e5a44]);
export function streetPaint(color, id) {
  return RARE.has(color) ? COMMON[Math.floor(hash01(id, 25) * COMMON.length)] : color;
}

// ---- small shapes ----

const tag = (name, parts) => {
  for (const part of parts) part.userData.part = name;
  return parts;
};
const painted = (g, shade = 1) => {
  const uv = new Float32Array(g.attributes.position.count * 2);
  for (let i = 0; i < uv.length; i += 2) uv[i] = shade;
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
};
const box = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
const both = (make) => [-1, 1].map(make);

// A rounded block (a superellipsoid): mirror caps, seats, handles. `power` 2 is an ellipsoid, 8 a box.
function pod(sx, sy, sz, x, y, z, { power = 3.4, around = 10, up = 6, tilt = 0 } = {}) {
  const g = new THREE.SphereGeometry(1, around, up);
  const p = g.attributes.position,
    n = g.attributes.normal;
  const half = [sx / 2, sy / 2, sz / 2];
  for (let i = 0; i < p.count; i++) {
    const d = [p.getX(i), p.getY(i), p.getZ(i)];
    const t = d.reduce((sum, c) => sum + Math.abs(c) ** power, 0) ** (-1 / power);
    const at = d.map((c) => c * t);
    p.setXYZ(i, at[0] * half[0], at[1] * half[1], at[2] * half[2]);
    const out = at.map((c, k) => (Math.sign(c) * Math.abs(c) ** (power - 1)) / half[k]);
    const l = Math.hypot(...out) || 1;
    n.setXYZ(i, out[0] / l, out[1] / l, out[2] / l);
  }
  return g.rotateZ(tilt).translate(x, y, z);
}

// Flat quads as one shape, each facing `out`.
export function flatQuads(quads) {
  const positions = [],
    normals = [],
    index = [];
  const [ab, ac, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const { corners, out } of quads) {
    const [a, b, c] = corners.map((p) => new THREE.Vector3(...p));
    n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
    const turn = n.dot(new THREE.Vector3(...out)) < 0;
    if (turn) n.negate();
    const first = positions.length / 3;
    for (const p of corners) {
      positions.push(...p);
      normals.push(n.x, n.y, n.z);
    }
    for (const k of turn ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) index.push(first + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2).fill(1), 2));
  g.setIndex(index);
  return g;
}

// A round bar through `points`, for rails and exhaust tips.
function bar(points, radius, sides = 5) {
  const parts = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = new THREE.Vector3(...points[i]),
      b = new THREE.Vector3(...points[i + 1]);
    const along = b.clone().sub(a);
    parts.push(
      new THREE.CylinderGeometry(radius, radius, along.length(), sides, 1, false)
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize()))
        .translate(...a.add(b).multiplyScalar(0.5).toArray()),
    );
  }
  return mergeGeometries(parts);
}

// Merge parts into one indexed buffer, keeping the vertex ranges of named parts for inspection.
function merge(parts) {
  const shared = parts.filter(Boolean);
  const g = mergeGeometries(shared, false);
  const ranges = {};
  let start = 0;
  for (const p of shared) {
    const count = p.attributes.position.count;
    if (p.userData.part) (ranges[p.userData.part] ??= []).push({ start, count });
    start += count;
  }
  g.userData.parts = ranges;
  return g;
}
// The depth pass reads positions and indices only.
function shadowOf(parts) {
  const g = mergeGeometries(
    parts.map((p) => {
      const plain = new THREE.BufferGeometry();
      plain.setAttribute("position", p.getAttribute("position"));
      plain.setIndex(p.getIndex());
      return plain;
    }),
  );
  return g;
}

export const wheelsAt = (spec) => [
  [spec.wheelbase, spec.track / 2],
  [spec.wheelbase, -spec.track / 2],
  [0, spec.track / 2],
  [0, -spec.track / 2],
];

// ---- the parts of a car ----

// Where the driver sits, which stays put whatever the body round it looks like.
const SEATING = {
  sedan: { sill: 0.3, belt: 0.99, cowl: 0.75, raise: 0.15 },
  hatch: { sill: 0.3, belt: 0.99, cowl: 0.75, raise: 0.18 },
  sport: { sill: 0.25, belt: 0.87, cowl: 0.76, raise: 0.055, back: 0.69, recline: 0.4 },
  wagon: { sill: 0.3, belt: 1.01, cowl: 0.75, raise: 0.18 },
  suv: { sill: 0.4, belt: 1.12, cowl: 0.75, raise: 0.3 },
  pickup: { sill: 0.4, belt: 1.25, cowl: 0.86, raise: 0.3 },
};
SEATING.liftback = SEATING.sedan;
SEATING.crossover = SEATING.suv;

function seating(d) {
  const s = SEATING[d.name];
  const front = d.wb * s.cowl; // (the windshield's foot, for a view over the hood)
  const x = front - (s.back ?? 0.55);
  return {
    x: x - 0.13,
    y: s.sill + s.raise,
    z: -d.spec.width * 0.23,
    wheel: [x + 0.21, s.belt - 0.1],
    recline: s.recline ?? 0.28,
    floor: s.sill - 0.04,
    camera: { x: front + 0.28, y: s.belt + 0.2 },
  };
}

// Dark tubs over the wheels, and the floor pan, so nobody sees through the car from the kerb.
function underneath(d, coarse) {
  const parts = [];
  for (const [x, z] of wheelsAt(d.spec)) {
    const side = Math.sign(z),
      outer = d.half - 0.045,
      depth = 0.34;
    parts.push(
      ...tag("arch-liner", [
        finished(
          archLiner(d.arch + 0.004, side * (outer - depth / 2), x, d.tire, depth, side, coarse ? 6 : 12),
          BLACK,
          0,
          0.35,
        ),
      ]),
    );
  }
  const between = d.wb - 2 * d.arch - 0.04;
  parts.push(
    finished(
      box(d.spec.length - 0.5, 0.12, d.spec.track - 0.42, (d.xr + d.xf) / 2, d.sill(d.wb / 2) + 0.05, 0),
      BLACK,
      0,
      0.3,
    ),
    finished(box(between, 0.06, d.spec.width - 0.16, d.wb / 2, d.sill(d.wb / 2) + 0.045, 0), BLACK, 0, 0.3),
  );
  return parts;
}

// The inside of a wheel arch: a half tube facing the wheel, closed on its inner side.
function archLiner(radius, z, x, y, depth, side, sides) {
  const tube = new THREE.CylinderGeometry(radius, radius, depth, sides, 1, true, -Math.PI / 2, Math.PI);
  const n = tube.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  const index = tube.index.array;
  for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  const wall = new THREE.CircleGeometry(radius, sides, 0, Math.PI);
  if (side < 0) wall.rotateY(Math.PI);
  return mergeGeometries([tube.rotateX(-Math.PI / 2).translate(x, y, z), wall.translate(x, y, z - (side * depth) / 2)]);
}

// (a mirror reaches at most 13 cm past the body, whose width is the one the simulation uses)
const MIRROR = { reach: 0.03, rise: 0.1 };
function mirrors(tub, { paint, trim, chrome }, full) {
  const { d } = tub;
  const x = d.cowl - (d.name === "pickup" ? 0.2 : 0.3),
    y = d.shoulder(x) + MIRROR.rise;
  const tall = d.rugged ? 0.17 : 0.115;
  paint.push(
    ...tag(
      "mirror-cap",
      both((s) =>
        painted(
          pod(
            0.17,
            tall,
            0.2,
            x,
            y,
            s * (d.half + MIRROR.reach),
            full ? { power: 2.9 } : { power: 2.9, around: 6, up: 3 },
          ),
        ),
      ),
    ),
  );
  const foot = tub.edgeZ(x) - 0.03,
    reach = d.half + 0.03 - foot;
  trim.push(
    ...tag(
      "mirror-stem",
      both((s) =>
        finished(
          new THREE.BoxGeometry(0.095, 0.045, Math.hypot(reach, MIRROR.rise))
            .rotateX(-s * Math.atan2(MIRROR.rise - 0.02, reach))
            .translate(x, d.shoulder(x) + 0.035, s * (foot + reach / 2)),
          BLACK,
          FINISH.satin,
        ),
      ),
    ),
  );
  if (full)
    chrome.push(
      ...tag(
        "mirror-glass",
        both((s) =>
          finished(box(0.006, tall * 0.72, 0.155, x - 0.082, y, s * (d.half + MIRROR.reach)), 0x9fb0bd, FINISH.metal),
        ),
      ),
    );
  return { x, y, tall };
}

// Shut lines, handles and markers.
function panelLines(tub, { trim, chrome }) {
  const { d } = tub;
  const line = (end, path, half) => tag("shut-line", [finished(seam(tub, end, path, half), 0x08090a, 0)])[0];
  const top = (x) => d.shoulder(x) - 0.012;
  const low = (x) => d.sill(x) + d.cladding(x) + 0.025;
  const front = Math.min(d.cowl - 0.06, d.wb - d.arch - 0.13);
  const post = (d.windows[1][0] + d.windows[1][1]) / 2;
  const doors = [front, post];
  trim.push(
    line("side", [
      [front, low(front)],
      [front, d.crease(front)],
      [front - 0.03, top(front)],
    ]),
    line("side", [
      [post, low(post)],
      [post, top(post)],
    ]),
  );
  if (d.name === "sport")
    trim.push(
      line("side", [
        [post, low(post)],
        [front, low(front)],
      ]),
    );
  else {
    // (the rear door is cut away round the wheel arch)
    const rear = d.bed ? d.bed.front + 0.07 : 0.02;
    const cut = d.arch + d.ring + 0.045;
    const path = d.bed
      ? [
          [rear, top(rear)],
          [rear, low(rear)],
        ]
      : [
          [rear, top(rear)],
          [rear + 0.03, d.tire + cut + 0.04],
          ...[0.9, 0.55, 0.2].map((a) => [Math.cos(a) * cut, d.tire + Math.sin(a) * cut]),
          [cut + 0.02, low(cut)],
        ];
    trim.push(
      line("side", path),
      line("side", [
        [path.at(-1)[0], low(path.at(-1)[0])],
        [front, low(front)],
      ]),
    );
    doors.push(rear);
  }
  // the hood: along both fenders and across just behind the lamps
  const hood = [];
  for (let k = 0; k <= 5; k++) {
    const x = d.cowl - d.cowlBow - 0.02 + ((d.xf - 0.2 - d.cowl + d.cowlBow) * k) / 5;
    hood.push([x, tub.edgeZ(Math.min(x, d.xf - 0.16)) * (0.93 - 0.02 * k)]);
  }
  const [lastX, lastZ] = hood.at(-1);
  hood.push([lastX + 0.05, lastZ * 0.82], [d.xf - 0.085, lastZ * 0.4], [d.xf - 0.07, 0]);
  trim.push(...tag("hood-line", [finished(topSeam(tub, hood), 0x08090a, 0)]));
  // the lid of a trunk, or the foot of a tailgate
  const lid = d.backlight - 0.02,
    tail = tub.point(3, 3)[0] + 0.02;
  if (["sedan", "liftback", "sport"].includes(d.name))
    trim.push(
      ...tag("trunk-lid", [
        finished(
          topSeam(tub, [
            [lid + d.backlightBow, tub.edgeZ(lid) * 0.84],
            [(lid + tail) / 2, tub.edgeZ((lid + tail) / 2) * 0.8],
            [tail + 0.02, tub.edgeZ(tail + 0.05) * 0.7],
          ]),
          0x08090a,
          0,
        ),
      ]),
    );
  const plate = facePlaces(tub).plateY;
  const wide = d.half / 0.95;
  trim.push(
    ...tag("lid-line", [
      finished(
        seam(tub, "rear", [
          [0, plate - 0.13],
          [0.7 * wide, plate - 0.12],
          [0.8 * wide, plate - 0.02],
        ]),
        0x08090a,
        0,
      ),
    ]),
  );
  // Handles sit flush in the doors, just behind each front edge's far end.
  const handle = (x) => {
    const y = d.crease(x) + (d.shoulder(x) - d.crease(x)) * 0.52;
    return tag(
      "door-handle",
      both((s) =>
        finished(
          pod(0.17, 0.024, 0.03, x, y, s * (tub.sideZ(x, y) + 0.004), { around: 8, up: 4 }),
          0xaeb4ba,
          FINISH.metal,
        ),
      ),
    );
  };
  chrome.push(...handle(post + 0.17));
  if (doors.length > 2) chrome.push(...handle(doors[2] + (d.bed ? 0.17 : 0.24)));
  // North American side markers, amber ahead and red behind (the rear one is part of the tail lamps).
  const marker = (x, y, half) => [
    [x - half, y - 0.014, y + 0.014],
    [x + half, y - 0.012, y + 0.012],
  ];
  const ahead = d.wb + d.arch + d.ring + 0.09;
  trim.push(
    ...tag("side-marker", [
      finished(
        band(tub, "side", marker(ahead, d.crease(ahead) - 0.12, 0.05), { lift: 0.004, step: 0.1 }),
        0x9a5410,
        FINISH.gloss,
      ),
    ]),
  );
}

function roofGear(house, d, { trim, chrome }, { rack, full }) {
  const xs = [d.rearHeader + 0.16, d.header - 0.16];
  const rail = 0.9;
  const at = (x, up) => [x, house.roofY(x, d.roofHalf(x) * rail) + up, d.roofHalf(x) * rail];
  if (d.rails || rack) {
    const steps = full ? [0, 0.04, 0.35, 0.65, 0.96, 1] : [0.02, 0.98];
    const path = steps.map((t, i) =>
      at(xs[0] + (xs[1] - xs[0]) * t, full && (i === 0 || i === steps.length - 1) ? 0.005 : 0.038),
    );
    chrome.push(
      ...tag(
        "roof-rail",
        both((s) =>
          finished(
            bar(
              path.map(([x, y, z]) => [x, y, z * s]),
              0.013,
              full ? 5 : 3,
            ),
            d.name === "wagon" ? CHROME : PLASTIC,
            d.name === "wagon" ? FINISH.metal : FINISH.satin,
          ),
        ),
      ),
    );
  }
  if (!rack) return;
  const bars = BARS.map((t) => xs[0] + (xs[1] - xs[0]) * t);
  for (const x of bars) {
    const [, y, z] = at(x, 0.062);
    trim.push(...tag("roof-rack", [finished(box(0.055, 0.024, z * 2.04, x, y, 0), BLACK, FINISH.satin)]));
  }
  if (rack === "box") {
    const shape = full ? { power: 4.5, around: 16, up: 8 } : { power: 4.5, around: 6, up: 4 };
    trim.push(...tag("roof-box", [finished(pod(...ROOF_BOX, ...boxPlace(house, d), shape), 0x1b1d20, 0.34)]));
  }
}
// A roof box, and where it rides: on the two bars, a little to the right.
const BARS = [0.22, 0.7];
const ROOF_BOX = [1.75, 0.27, 0.74];
function boxPlace(house, d) {
  const from = d.rearHeader + 0.16,
    to = d.header - 0.16;
  const x = from + ((to - from) * (BARS[0] + BARS[1])) / 2 + 0.05;
  return [x, house.roofY(x, 0) + 0.2, 0.12];
}

// Seats, dashboard and wheel behind clear glass (the garage's cars).
const TRIM_COLOURS = {
  hatch: [0x2c3036, 0x51606e],
  sedan: [0x26282d, 0x6d5a47],
  sport: [0x17181b, 0x7d1f1f],
  wagon: [0x2a2420, 0x8a6544],
  suv: [0x24272a, 0x4c5046],
  pickup: [0x23262a, 0x4e4a45],
};
function cabin(tub, house, seat) {
  const { d } = tub;
  const [dark, accent] = TRIM_COLOURS[d.name] ?? TRIM_COLOURS.sedan;
  const out = [];
  const add = (g, color, finish = 0, shade = 0.8) => out.push(finished(g, color, finish, shade));
  const front = d.cowl - 0.05,
    back = d.bed ? d.bed.front + 0.05 : Math.max(d.backlight + 0.1, d.xr + 0.35);
  const belt = d.shoulder(d.wb / 2) - 0.02,
    floor = seat.floor + 0.004;
  const wall = tub.edgeZ(d.wb / 2) - 0.07;
  add(
    flatQuads([
      {
        corners: [
          [back, floor, -wall],
          [front, floor, -wall],
          [front, floor, wall],
          [back, floor, wall],
        ],
        out: [0, 1, 0],
      },
      {
        corners: [
          [front, floor, -wall],
          [front, belt - 0.03, -wall],
          [front, belt - 0.03, wall],
          [front, floor, wall],
        ],
        out: [-1, 0, 0],
      },
      {
        corners: [
          [back, floor, -wall],
          [back, belt, -wall],
          [back, belt, wall],
          [back, floor, wall],
        ],
        out: [1, 0, 0],
      },
    ]),
    0x14161a,
    0,
    0.5,
  );
  const middle = (floor + belt) / 2 + 0.06;
  add(
    flatQuads(
      both((s) => s).flatMap((s) => [
        {
          corners: [
            [back, floor, s * wall],
            [front, floor, s * wall],
            [front, middle, s * wall],
            [back, middle, s * wall],
          ],
          out: [0, 0, -s],
        },
      ]),
    ),
    dark,
    0,
    0.6,
  );
  add(
    flatQuads(
      both((s) => ({
        corners: [
          [back, middle, s * wall],
          [front, middle, s * wall],
          [front, belt, s * (wall + 0.03)],
          [back, belt, s * (wall + 0.03)],
        ],
        out: [0, 0, -s],
      })),
    ),
    accent,
    0,
    0.7,
  );
  if (!d.bed && d.backlight + d.backlightBow > d.xr + 0.7)
    add(
      flatQuads([
        {
          corners: [
            [d.backlight + 0.02, belt - 0.01, -wall],
            [seat.x - 1.02, belt - 0.03, -wall],
            [seat.x - 1.02, belt - 0.03, wall],
            [d.backlight + 0.02, belt - 0.01, wall],
          ],
          out: [0, 1, 0],
        },
      ]),
      dark,
      0,
      0.6,
    );
  // the dashboard, a brow over the instruments, a screen, and the column to the wheel
  const [wheelX, wheelY] = seat.wheel;
  const dash = Math.max(wheelX + 0.2, d.cowl - 0.42);
  add(
    pod(Math.max(0.3, d.cowl - dash) * 1.5, 0.22, wall * 2 - 0.02, dash + 0.22, belt - 0.13, 0, {
      power: 4,
      around: 12,
      up: 6,
    }),
    dark,
  );
  add(pod(0.2, 0.08, 0.36, dash + 0.12, belt - 0.02, seat.z, { around: 8, up: 4 }), 0x121417);
  add(box(0.02, 0.15, 0.27, dash + 0.0, belt - 0.035, 0.03), GLASSY, FINISH.gloss, 1);
  add(box(dash - seat.x + 0.42, 0.24, 0.22, (dash + seat.x - 0.42) / 2, floor + 0.17, 0), dark);
  const column = dash + 0.1 - wheelX;
  add(
    new THREE.CylinderGeometry(0.035, 0.05, column, 8)
      .rotateZ(-Math.PI / 2)
      .translate(wheelX + column / 2, wheelY, seat.z),
    0x121417,
  );
  add(pod(0.05, 0.1, 0.13, wheelX, wheelY, seat.z, { around: 8, up: 4 }), 0x121417, 0.2);
  add(box(0.02, 0.026, 0.28, wheelX, wheelY, seat.z), 0x2f3237, 0.3);
  add(
    new THREE.TorusGeometry(0.15, 0.017, 6, 18).rotateY(Math.PI / 2).translate(wheelX, wheelY, seat.z),
    0x15171a,
    0.15,
  );
  // the seats: a cushion, a back that leans, and a headrest
  const lean = (y) => seat.x - 0.09 - y * Math.tan(seat.recline);
  const place = (x, y, z, wide) => {
    add(pod(0.5, 0.15, wide, x, y - 0.02, z, { around: 10, up: 5 }), dark);
    const back = (h, up, w, deep, color) =>
      add(pod(deep, h, w, lean(up) + (x - seat.x), y + up, z, { around: 10, up: 6, tilt: seat.recline }), color);
    back(0.56, 0.27, wide, 0.14, dark);
    back(0.42, 0.28, wide * 0.62, 0.155, accent);
    back(0.15, 0.61, wide * 0.52, 0.1, dark);
  };
  for (const s of [-1, 1]) place(seat.x, seat.y, s * Math.abs(seat.z), 0.45);
  const rear = Math.max(back + 0.42, seat.x - (d.name === "sport" ? 0.68 : 0.86));
  if (rear < seat.x - 0.5) {
    add(pod(0.46, 0.14, wall * 1.8, rear, seat.y, 0, { power: 4, around: 10, up: 5 }), dark);
    add(pod(0.14, 0.52, wall * 1.8, rear - 0.24, seat.y + 0.24, 0, { power: 4, around: 10, up: 5, tilt: 0.28 }), dark);
    for (const s of [-1, 1])
      add(pod(0.09, 0.13, 0.24, rear - 0.33, seat.y + 0.55, s * wall * 0.5, { around: 8, up: 4, tilt: 0.28 }), dark);
  }
  // (the roof's lining, seen through the windows from below)
  const lining = glassSkin(house, DETAIL.shell).geometry("roof", { flip: true, inset: 0.02 });
  add(lining, 0x8f9194, 0, 0.55);
  return tag("cabin", out);
}

const cache = new Map();
const keep = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};
const surfaces = (style, spec) =>
  keep(`surface:${style}:${spec.length}:${spec.width}:${spec.wheelbase}`, () => {
    const d = designFor(style, spec);
    const tub = new Tub(d);
    return { d, tub, house: new Glasshouse(d, tub) };
  });

// What the view from the driver's seat is fitted to (driver-seat.js): the body's surfaces, where the
// driver sits, the cabin's colours, and a way to make the roof's lining.
export function seatSurfaces(style, spec = CAR) {
  const { d, tub, house } = surfaces(style, spec);
  const lining = () => glassSkin(house, DETAIL.shell).geometry("roof", { flip: true, inset: 0.02 });
  return { d, tub, house, seat: seating(d), lining, colours: TRIM_COLOURS[d.name] ?? TRIM_COLOURS.sedan };
}

// The street cars' glass carries the cabin its shader draws (car-finish.js).
function cabinGlass(geometry, d) {
  const seat = seating(d);
  const belt = d.shoulder(d.wb / 2),
    front = seat.x - 0.25;
  const uv = [packCabin(belt, d.height), packCabin(front, front - (d.name === "sport" ? 0.7 : 0.88))];
  const a = geometry.getAttribute("uv");
  for (let i = 0; i < a.count; i++) a.setXY(i, uv[0], uv[1]);
  return geometry;
}

// The body panels and glass at one level of detail.
function skins({ d, tub, house }, detail) {
  const lower = tubSkin(tub, detail),
    upper = glassSkin(house, detail);
  const paint = [
    ...tag("body", [lower.geometry("paint")]),
    ...tag("roof", [upper.geometry("roof")]),
    ...tag("pillar", [upper.geometry("paint")].filter(Boolean)),
  ];
  const trim = [];
  const dark = (name, g, color, finish) => g && trim.push(...tag(name, [finished(g, color, finish)]));
  dark("cladding", lower.geometry("clad"), PLASTIC, 0.12);
  dark("bed-liner", lower.geometry("bed"), 0x141517, 0.1);
  dark("bed-rail", lower.geometry("rail"), PLASTIC, 0.15);
  dark("window-frame", upper.geometry("seal"), GLASSY, d.floating ? FINISH.gloss : 0.42);
  return { paint, trim, glass: upper.geometry("glass") };
}

// The full car. `driver`: the driven car (finer panels, its own printed plate); `cabin`: seats behind
// clear glass; `rim` and `rack` from a street car's look.
export function carShapes(style, spec = CAR, { driver = false, cabin: seats = false, rack = "" } = {}) {
  const key = `full:${style}:${driver}:${seats}:${rack}:${spec.length}:${spec.width}:${spec.wheelbase}`;
  return keep(key, () => {
    const at = surfaces(style, spec);
    const { d, tub, house } = at;
    const { paint, trim, glass } = skins(at, driver ? DETAIL.driver : DETAIL.full);
    const chrome = [],
      plate = [];
    const lists = { paint, trim, chrome };
    const seat = seating(d);
    const utility = d.rugged,
      coupe = d.name === "sport";
    trim.push(...underneath(d));
    const mirror = mirrors(tub, lists, true);
    panelLines(tub, lists);
    roofGear(house, d, lists, { rack, full: true });
    const face = carFace(tub);
    const place = facePlaces(tub);
    trim.push(...face.trim);
    chrome.push(...face.chrome);

    // Under the tail: a diffuser with strakes, exhausts, and what a truck tows with.
    const low = d.sill(d.xr);
    const strakes = coupe ? 4 : 2;
    trim.push(
      ...tag("diffuser", [finished(box(0.42, 0.03, d.spec.width * 0.6, d.xr + 0.3, low - 0.01, 0), BLACK, 0.1, 0.5)]),
    );
    for (let i = 0; i < strakes; i++) {
      const z = ((i + 0.5) / strakes - 0.5) * d.spec.width * (coupe ? 0.42 : 0.3);
      trim.push(...tag("diffuser-strake", [finished(box(0.3, 0.07, 0.014, d.xr + 0.29, low + 0.01, z), PLASTIC, 0.2)]));
    }
    if (!utility && !d.valance) {
      const reach = 0.62 * place.wide;
      trim.push(
        ...tag("valance", [
          finished(
            band(
              tub,
              "rear",
              [
                [0, low + 0.005, low + 0.115],
                [reach, low + 0.005, low + 0.105],
                [reach + 0.12, low + 0.02, low + 0.06],
              ],
              { lift: 0.004 },
            ),
            BLACK,
            0.2,
          ),
        ]),
      );
    }
    const tips =
      style === "liftback"
        ? []
        : coupe
          ? [-0.27, 0.27]
          : style === "wagon" || style === "suv"
            ? [-0.31, -0.25]
            : [-0.29];
    const pipeX = d.xr + 0.13;
    for (const f of tips) {
      const z = f * d.spec.width;
      chrome.push(
        ...tag("exhaust", [
          finished(
            new THREE.CylinderGeometry(0.036, 0.036, 0.16, 12, 1, true)
              .rotateZ(Math.PI / 2)
              .translate(pipeX, low + 0.03, z),
            CHROME,
            FINISH.metal,
          ),
        ]),
      );
      trim.push(
        finished(
          new THREE.CircleGeometry(0.034, 10).rotateY(-Math.PI / 2).translate(pipeX - 0.055, low + 0.03, z),
          0x050505,
          0,
          0.3,
        ),
      );
    }
    if (coupe) {
      const edge = [
        [0, d.sill(d.xf) - 0.012, d.sill(d.xf) + 0.016],
        [0.95 * place.wide, d.sill(d.xf) - 0.01, d.sill(d.xf) + 0.018],
      ];
      trim.push(...tag("splitter", [finished(band(tub, "front", edge, { lift: 0.035 }), BLACK, 0.12)]));
    }
    if (utility)
      trim.push(...tag("tow-hitch", [finished(box(0.24, 0.06, 0.06, d.xr + 0.06, low - 0.03, 0), BLACK, 0.1)]));
    if (style === "pickup")
      trim.push(
        ...tag(
          "mud-flap",
          wheelsAt(spec).map(([x, z]) =>
            finished(
              box(0.012, 0.28, 0.24, x - d.arch - 0.035, d.tire * 0.72, Math.sign(z) * (d.half - 0.16)),
              BLACK,
              0.05,
            ),
          ),
        ),
      );
    if (utility) {
      const length = spec.wheelbase - 2 * (d.arch + d.ring + 0.05);
      trim.push(
        ...tag(
          "running-board",
          both((s) =>
            finished(
              pod(length, 0.05, 0.15, spec.wheelbase / 2, d.sill(spec.wheelbase / 2) - 0.02, s * (d.half - 0.035), {
                power: 6,
                around: 8,
                up: 4,
              }),
              PLASTIC,
              0.2,
            ),
          ),
        ),
      );
    }

    // Spoilers, the fin on the roof, wipers and the high stop lamp at the top of the rear glass.
    const last = house.stretches.length;
    const hatchback = ["hatch", "wagon", "suv", "crossover"].includes(style);
    if (hatchback) {
      const x = d.rearHeader - 0.02;
      paint.push(
        ...tag("roof-spoiler", [
          painted(
            pod(0.2, 0.036, d.backHead * 2 + 0.06, x, house.roofY(d.rearHeader, 0) - 0.014, 0, {
              power: 5,
              around: 12,
              up: 4,
              tilt: 0.06,
            }),
          ),
        ]),
      );
      const [fx, fy] = house.point(last, 0.12);
      trim.push(...tag("rear-wiper", [finished(box(0.016, 0.014, 0.42, fx - 0.016, fy, 0.09), BLACK, 0.1)]));
    }
    if (coupe) {
      const x = d.xr + 0.12;
      paint.push(
        ...tag("deck-lip", [
          painted(
            pod(0.22, 0.045, tub.edgeZ(x) * 1.7, x, d.shoulder(x) + 0.03, 0, {
              power: 5,
              around: 12,
              up: 4,
              tilt: -0.12,
            }),
          ),
        ]),
      );
    }
    const stopAt = hatchback
      ? [d.rearHeader - 0.122, house.roofY(d.rearHeader, 0) - 0.02]
      : coupe
        ? [d.xr + 0.008, d.shoulder(d.xr) + 0.026]
        : [house.point(last, 0.93)[0] - 0.006, house.point(last, 0.93)[1]];
    trim.push(
      ...tag("stop-housing", [
        finished(box(0.02, 0.03, 0.36, stopAt[0] + 0.008, stopAt[1], 0), 0x2a0606, FINISH.gloss),
      ]),
    );
    const finX = Math.max(d.rearHeader + 0.14, d.glassRoof ? d.glassRoof[1] - 0.12 : -9);
    trim.push(
      ...tag("antenna", [
        finished(
          new THREE.CylinderGeometry(0.008, 0.034, 0.05, 6, 1)
            .scale(2.9, 1, 0.75)
            .translate(finX, house.roofY(finX, 0) + 0.02, 0),
          BLACK,
          FINISH.gloss,
        ),
      ]),
    );

    // Plates and the unlit lenses. (the printed plate takes the rear one's place on the driver's car)
    const white = (g, color = 0xc6cacd, finish = 0.2) => finished(g, color, finish);
    const [frontX, frontY] = place.frontPlate;
    plate.push(
      white(box(0.014, 0.115, 0.4, frontX + 0.016, frontY, 0)),
      white(box(0.015, 0.022, 0.4, frontX + 0.0165, frontY - 0.046, 0), 0x2c5a94),
    );
    if (!driver)
      plate.push(
        white(box(0.014, 0.15, 0.32, place.plateX - 0.012, place.plateY, 0)),
        white(box(0.015, 0.024, 0.32, place.plateX - 0.0125, place.plateY + 0.06, 0), 0x2c5a94),
      );
    const reversing = (lift) => {
      const y = low + 0.17;
      return both((side) =>
        band(
          tub,
          "rear",
          [
            [0.4 * place.wide, y - 0.018, y + 0.018],
            [0.53 * place.wide, y - 0.017, y + 0.017],
          ],
          { lift, side, step: 0.1, edges: false },
        ),
      );
    };
    const fogs = (lift) =>
      both((side) => disc(tub, "front", place.fogAt[0] * place.wide, place.fogAt[1], 0.032, { lift, side, sides: 10 }));
    plate.push(
      ...tag(
        "reverse-lamp",
        reversing(0.005).map((g) => white(g, 0xa9b0b7, FINISH.gloss)),
      ),
      ...tag(
        "fog-lamp",
        fogs(LIFT.full + 0.0095).map((g) => white(g, 0xb4bcc4, FINISH.gloss)),
      ),
    );

    const repeater = (s) =>
      tag("side-repeater", [
        painted(box(0.012, 0.016, 0.1, mirror.x + 0.084, mirror.y - 0.012, s * (d.half + MIRROR.reach + 0.03))),
      ])[0];
    // Red markers low on the rear quarters are lit with the tail lamps.
    const markerX = d.xr + Math.max(0.2, (-d.xr - d.arch - d.ring) * 0.62);
    const markerY = d.crease(markerX) - 0.17;
    const markers = both((side) =>
      band(
        tub,
        "side",
        [
          [markerX - 0.05, markerY - 0.013, markerY + 0.013],
          [markerX + 0.05, markerY - 0.013, markerY + 0.013],
        ],
        { lift: 0.005, side, step: 0.1 },
      ),
    );
    const tail = [...face.tail, ...tag("side-marker", markers)];

    if (seats) trim.push(...cabin(tub, house, seat));
    const shapes = {
      paint: merge(paint),
      glass: seats ? glass : cabinGlass(glass, d),
      trim: merge(trim),
      chrome: merge(chrome),
      plate: merge(plate),
      head: merge(face.head),
      drl: merge(face.drl),
      tail: merge(tail),
      stop: painted(box(0.012, 0.022, 0.34, stopAt[0] - 0.006, stopAt[1], 0)),
      reverse: merge(tag("reverse-lamp", reversing(0.008))),
      fog: merge(tag("fog-lamp", fogs(LIFT.full + 0.0125))),
      blinkL: merge([...face.left, repeater(-1)]),
      blinkR: merge([...face.right, repeater(1)]),
    };
    // (kept while any car wears them: actor-resources.js)
    shareActorResources(Object.values(shapes));
    return {
      ...shapes,
      d,
      tub,
      house,
      place,
      seat,
      exhaust: { x: d.xr - 0.06, y: low + 0.03, z: tips.map((f) => f * d.spec.width) },
      windshield: windshield(house, d),
      door: doorFit(tub, house, d),
    };
  });
}

// Where the wipers rest: a place on the windshield and the way out of it.
function windshield(house, d) {
  const at = (z, w) => {
    const q = Math.min(0.97, Math.abs(z) / d.pillarFoot);
    const flip = ([x, y, side]) => [x, y, Math.sign(z || 1) * side];
    return { p: flip(house.point(q, w)), n: flip(house.normal(q, w)) };
  };
  return { base: [d.cowl, house.footY(d.cowl, 0)], top: [d.header, house.roofY(d.header, 0)], width: d.spec.width, at };
}

// What an opened door needs of the body it leaves (car-door.js).
function doorFit(tub, house, d) {
  return {
    bottom: d.sill(1.5) + d.cladding(1.5) + 0.01,
    belt: d.shoulder(1.5) - 0.01,
    roof: Math.min(house.point(1, 1)[1], house.point(2, 1)[1]) + 0.02,
    pillarX: (y) => house.pillarX(y),
    sideZ: (x, y) => tub.sideZ(x, y),
    glassZ: (x, y) => house.sideZ(x, y),
  };
}

// A car's dark, bright and white parts and its lamps, unlit, in one shape: what a parked car draws of them.
const UNLIT = { head: [0xc9d0d8, FINISH.gloss], drl: [0xd6dbe0, FINISH.gloss], tail: [0x6d0a0a, FINISH.gloss] };
const unlit = (name, g) => finished(g.clone(), ...UNLIT[name]);

// The bodies parked cars step down to: "near" is the full car, "shell" from about 30 m, "distant" past
// 110 m. Each samples the same surfaces more coarsely, so the outline holds through a switch.
export function parkedShapes({ style, rack }, level) {
  if (level === "near")
    return keep(`parked:${style}:${rack}:near`, () => {
      const car = carShapes(style, CAR, { rack });
      const parts = [car.trim, car.chrome, car.plate, ...Object.keys(UNLIT).map((name) => unlit(name, car[name]))];
      return { paint: car.paint, glass: car.glass, trim: withParts(parts) };
    });
  return keep(`parked:${style}:${rack}:${level}`, () => {
    const at = surfaces(style, CAR);
    const { d, tub, house } = at;
    const shell = level === "shell";
    const { paint, trim, glass } = skins(at, DETAIL[level]);
    const chrome = [];
    trim.push(...underneath(d, true).slice(shell ? 0 : 4));
    if (shell) mirrors(tub, { paint, trim, chrome }, false);
    if (shell || rack === "box") roofGear(house, d, { trim, chrome }, { rack, full: false });
    const face = carFace(tub, level);
    trim.push(...face.trim, ...chrome, ...face.chrome);
    for (const name of Object.keys(UNLIT))
      for (const g of face[name]) trim.push(...tag(g.userData.part ?? name, [unlit(name, g)]));
    const place = facePlaces(tub);
    if (shell)
      trim.push(
        ...tag("plate", [
          finished(box(0.014, 0.15, 0.32, place.plateX - LIFT.shell - 0.004, place.plateY, 0), 0xc6cacd, 0.2),
        ]),
      );
    const shapes = { paint: merge(paint), glass: cabinGlass(glass, d), trim: merge(trim) };
    shapes.shadow = shadowOf([shapes.paint, shapes.glass, ...(rack === "box" ? [shapes.trim] : [])]);
    return shapes;
  });
}
function withParts(shapes) {
  const g = mergeGeometries(shapes, false);
  const ranges = {};
  let base = 0;
  for (const shape of shapes) {
    for (const [name, list] of Object.entries(shape.userData.parts ?? {}))
      (ranges[name] ??= []).push(...list.map(({ start, count }) => ({ start: start + base, count })));
    base += shape.attributes.position.count;
  }
  g.userData.parts = ranges;
  return g;
}

// ---- wheels ----

export const rimOf = (style, choice = 0) => RIM_CHOICES[style][choice];
export const wheelRadius = (style) => designFor(style, CAR).tire;
export function wheelShape(style, rim, level = "near") {
  const name = rimOf(style, rim),
    radius = wheelRadius(style);
  return keep(`wheel:${name}:${radius}:${level}`, () => {
    const g = level === "near" ? detailedWheel(radius, name) : plainWheel(radius, name, level === "distant");
    shareActorResources([g]);
    return g;
  });
}
export const rimRadius = (style, rim = 0) => wheelRadius(style) * RIMS[rimOf(style, rim)].fill;

// ---- the cheapest parked car ----

// For a lighter preset (far-detail.js), a dozen pixels tall where it takes over: a closed hull without
// wheel cut-outs, a greenhouse under a roof of one slope a side, dark ends, and a wheel as a disc.
export function hullShapes({ style, rim, rack = "" }) {
  const carries = rack === "box";
  return keep(`hull:${style}:${rim}:${carries}`, () => {
    const { d, tub, house } = surfaces(style, CAR);
    const paint = [],
      glass = [],
      dark = [];
    const sill = d.sill(d.wb / 2);
    const back = d.bed ? d.bed.front : d.backlight;
    const stations = [tub.point(0, 1)[0] - 0.03, d.cowl, back, tub.point(3, 1)[0] + 0.03];
    const lines = stations.map((x, i) => {
      const inside = i === 0 ? d.xf - 0.12 : i === 3 ? d.xr + 0.1 : x;
      const top = i === 3 && d.bed ? d.shoulder(back) : d.shoulder(inside);
      const wide = tub.sideZ(inside, d.crease(inside));
      return [
        [x, sill, wide],
        [x, d.crease(inside), wide],
        [x, top, tub.edgeZ(inside)],
        [x, top + d.crown(inside) * 0.7, 0],
      ];
    });
    const quad = (list, corners, out) => list.push({ corners, out });
    const mirrored = (corners) => corners.map(([x, y, z]) => [x, y, -z]);
    const pair = (list, corners, [x, y, z]) => {
      quad(list, corners, [x, y, z]);
      quad(list, mirrored(corners), [x, y, -z]);
    };
    for (let i = 0; i < 3; i++) {
      const [a, b] = [lines[i], lines[i + 1]];
      pair(paint, [a[0], b[0], b[2], a[2]], [0, 0, 1]);
      if (i !== 1) pair(paint, [a[2], b[2], b[3], a[3]], [0, 1, 0]);
    }
    for (const [line, out] of [
      [lines[0], 1],
      [lines[3], -1],
    ])
      quad(paint, [line[0], line[2], ...mirrored([line[2], line[0]])], [out, 0, 0]);
    // (the four corners of the glass, foot and head)
    const n = house.stretches.length;
    // (the ends are flat, and stand where the middle of the curved glass does)
    const post = (q, out = q) => [0, 1].map((w) => [house.point(out, w)[0], ...house.point(q, w).slice(1)]);
    const [ws, side, rear, bl] = [post(1, 0), post(1.5), post(n - 1.5), post(n - 1, n)];
    quad(glass, [ws[0], ws[1], ...mirrored([ws[1], ws[0]])], [1, 0.4, 0]);
    quad(glass, [bl[0], bl[1], ...mirrored([bl[1], bl[0]])], [-1, 0.4, 0]);
    pair(glass, [side[0], side[1], rear[1], rear[0]], [0, 0.3, 1]);
    pair(glass, [ws[0], ws[1], side[1], side[0]], [0.7, 0.3, 1]);
    pair(glass, [bl[0], bl[1], rear[1], rear[0]], [-0.7, 0.3, 1]);
    const ridge = (x) => [x, house.roofY(x, 0), 0];
    const [front, tail] = [ridge(ws[1][0]), ridge(bl[1][0])],
      peak = ridge((ws[1][0] + bl[1][0]) / 2);
    for (const [a, b, c, e] of [
      [ws[1], [peak[0], house.point((n - 1) / 2 + 0.5, 1)[1], d.roofHalf(peak[0])], peak, front],
      [[peak[0], house.point((n - 1) / 2 + 0.5, 1)[1], d.roofHalf(peak[0])], bl[1], tail, peak],
    ])
      pair(paint, [a, b, c, e], [0, 1, 0]);
    const face = (x, low, high, wide, out) =>
      quad(
        dark,
        [
          [x, low, -wide],
          [x, low, wide],
          [x, high, wide],
          [x, high, -wide],
        ],
        [out, 0, 0],
      );
    face(stations[0] + 0.01, sill, sill + 0.2, d.half * 0.6, 1);
    const place = facePlaces(tub);
    face(stations[3] - 0.01, sill, sill + 0.16, d.half * 0.84, -1);
    const lamps = [];
    quad(
      lamps,
      [
        [stations[3] - 0.012, place.tail[1] - 0.05, -d.half * 0.84],
        [stations[3] - 0.012, place.tail[1] - 0.05, d.half * 0.84],
        [stations[3] - 0.012, place.tail[1] + 0.05, d.half * 0.84],
        [stations[3] - 0.012, place.tail[1] + 0.05, -d.half * 0.84],
      ],
      [-1, 0, 0],
    );
    if (carries) {
      const [x, y, z] = boxPlace(house, d);
      const [a, b, c] = ROOF_BOX.map((size) => size * 0.48);
      const side = (corners, out) =>
        quad(
          dark,
          corners.map(([i, j, k]) => [x + i * a, y + j * b, z + k * c]),
          out,
        );
      for (const k of [-1, 1]) {
        side(
          [
            [-1, -1, k],
            [1, -1, k],
            [1, 1, k],
            [-1, 1, k],
          ],
          [0, 0, k],
        );
        side(
          [
            [k, -1, -1],
            [k, -1, 1],
            [k, 1, 1],
            [k, 1, -1],
          ],
          [k, 0, 0],
        );
      }
      side(
        [
          [-1, 1, -1],
          [1, 1, -1],
          [1, 1, 1],
          [-1, 1, 1],
        ],
        [0, 1, 0],
      );
    }
    // A wheel is an outer disc, its rim, and the upright tread seen from its own end of the car.
    const rims = [];
    const circle = (list, x, z, r, sides) => {
      const ring = Array.from({ length: sides }, (_, i) => {
        const a = ((i + 0.5) / sides) * Math.PI * 2;
        return [x + Math.cos(a) * r, d.tire + Math.sin(a) * r, z];
      });
      for (let i = 1; i + 2 < sides; i += 2) quad(list, [ring[0], ring[i], ring[i + 1], ring[i + 2]], [0, 0, z]);
    };
    for (const [x, z] of wheelsAt(CAR)) {
      const s = Math.sign(z);
      circle(dark, x, z + s * 0.12, d.tire * 1.06, 6);
      circle(rims, x, z + s * 0.125, rimRadius(style, rim) * 1.2, 4);
      quad(
        dark,
        [
          [x, 0.01, z - WHEEL_HALF],
          [x, 0.01, z + WHEEL_HALF],
          [x, 2 * d.tire, z + WHEEL_HALF],
          [x, 2 * d.tire, z - WHEEL_HALF],
        ],
        [x > 0 ? 1 : -1, 0, 0],
      );
    }
    const shapes = {
      paint: flatQuads(paint),
      glass: cabinGlass(flatQuads(glass), d),
      trim: merge([
        finished(flatQuads(dark), 0x141517, 0.1),
        finished(flatQuads(lamps), 0x4a0a0a, 0.4),
        finished(flatQuads(rims), new THREE.Color(RIMS[rimOf(style, rim)].color).multiplyScalar(0.7), FINISH.metal),
      ]),
    };
    shapes.shadow = shadowOf([shapes.paint, shapes.glass]);
    return shapes;
  });
}

export const carHeight = (style) => DESIGN_HEIGHT[style];
