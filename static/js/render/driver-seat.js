// The inside of the driven car as its driver sees it: the dashboard and doors, the windshield pillars, a
// steering wheel that turns with the front wheels, lit instruments and two mirrors that show the road
// behind (rear-mirrors.js). The cabin builds in the background or as the camera moves to the seat.
// Only the seated view shows it, hiding the exterior model's plain cabin, driver and windows.
//
// Everything is placed from the driver's eye, so the instruments and the road keep the same places in the
// picture in a coupe and in a pickup, and is fitted to the car's own windshield, sills and roof. In the
// car's frame: +X forward, +Y up, +Z right, the middle of the rear axle at the origin. The driver sits on
// the left.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { seatSurfaces } from "./car-body.js";
import { carMaterials, FINISH, finished } from "./car-finish.js";
import { carSuspension } from "./cars.js";
import { shareActorResources } from "./actor-resources.js";
import { RearMirrors } from "./rear-mirrors.js";
import { geometryOf } from "./solid-geometry.js";

// A layer of its own: the rear mirrors and the wet road's reflection leave the cabin out.
export const CABIN_LAYER = 3;
export const STEERING_RATIO = 14; // turns of the steering wheel to one of the road wheels
const steeringAngle = (delta) => -(Number.isFinite(delta) ? delta : 0) * STEERING_RATIO;
const PAD_M = 0.62; // the dashboard's near edge, ahead of the eye
const WHEEL = Object.freeze({ ahead: 0.47, below: 0.42, radius: 0.178, tilt: 0.42 });
const PLASTIC = 0x34383d,
  FABRIC = 0x8a8f94,
  LIT = 0x767c83; // what the cabin's own colours are mixed with, so its shapes read in the roof's shade
// The parts of the car's own body a driver's eye would see from the wrong side or twice.
const HIDDEN = ["cabin", "mirror-cap", "mirror-stem", "mirror-glass"];

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The driver's eye in a car of this shape, in the car's frame. A little nearer the middle than a real
// driver's, which moves the left pillar off the road ahead.
export function driverEye({ seat, d, house }) {
  const back = seat.recline - 0.28;
  const x = seat.x + 0.01 - 0.62 * Math.tan(seat.recline),
    z = seat.z * 0.7;
  return { x, y: Math.min(seat.y + 0.745 - 0.25 * back, house.roofY(Math.min(x, d.header), z) - 0.11), z };
}

// ---- the shapes ----

// A smooth sheet through rows of points, each row with how open to the sky it is. Faces turn toward `out`.
function sheet(rows, shades, out) {
  const across = rows[0].length;
  const positions = [],
    uv = [],
    index = [];
  rows.forEach((row, i) => {
    for (const p of row) {
      positions.push(...p);
      uv.push(shades[i], 0);
    }
  });
  for (let i = 0; i + 1 < rows.length; i++)
    for (let j = 0; j + 1 < across; j++) {
      const a = i * across + j;
      index.push(a, a + 1, a + across + 1, a, a + across + 1, a + across);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  let facing = 0;
  for (let i = 0; i < n.count; i++) facing += n.getX(i) * out[0] + n.getY(i) * out[1] + n.getZ(i) * out[2];
  if (facing < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    g.setIndex(index);
    g.computeVertexNormals();
  }
  return g;
}

function tube(points, radius, sides = 8, steps = 14) {
  const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(path, steps, radius, sides);
}

// A box with its long edges rounded, `turn` about the upright axis.
function block(sx, sy, sz, [x, y, z], { turn = 0, tilt = 0, round = 0.3 } = {}) {
  const r = Math.min(sy, sz) * round;
  const shape = roundedRect(sz, sy, r);
  const g = new THREE.ExtrudeGeometry(shape, { depth: sx, bevelEnabled: false, curveSegments: 4 });
  // (extruded along z: stand it so that the outline faces back along x)
  return g
    .translate(0, 0, -sx / 2)
    .rotateY(-Math.PI / 2)
    .rotateZ(tilt)
    .rotateY(turn)
    .translate(x, y, z);
}

function roundedRect(w, h, r) {
  const [x, y] = [w / 2, h / 2];
  const s = new THREE.Shape();
  s.moveTo(-x + r, -y)
    .lineTo(x - r, -y)
    .quadraticCurveTo(x, -y, x, -y + r)
    .lineTo(x, y - r);
  s.quadraticCurveTo(x, y, x - r, y)
    .lineTo(-x + r, y)
    .quadraticCurveTo(-x, y, -x, y - r);
  return s.lineTo(-x, -y + r).quadraticCurveTo(-x, -y, -x + r, -y);
}

// A flat pane facing back at the eye, with `frame` ([u, v, width, height]) of its texture on it. Its own
// +X is to the viewer's right.
function pane(w, h, radius, frame = [0, 0, 1, 1]) {
  const g = new THREE.ShapeGeometry(roundedRect(w, h, radius), 5);
  const p = g.attributes.position,
    uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++)
    uv.setXY(i, frame[0] + frame[2] * (p.getX(i) / w + 0.5), frame[1] + frame[3] * (p.getY(i) / h + 0.5));
  return g;
}

// Turn a pane at `at` to face the point `eye`.
function facing(at, eye) {
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(...eye), new THREE.Vector3(...at), new THREE.Vector3(0, 1, 0));
  return m.setPosition(...at);
}

// What stays put: everything but the wheel and the panes that light up. Returns one shape and the
// places the rest goes.
export function cabinShape(surfaces) {
  const making = shaping(surfaces);
  let step = making.next();
  while (!step.done) step = making.next();
  return step.value;
}

// The same, a part at a time.
function* shaping(surfaces) {
  const { d, tub, house, lining, colours } = surfaces;
  const eye = driverEye(surfaces);
  const [dark, accent] = colours.map((c, i) => new THREE.Color(c).lerp(new THREE.Color(LIT), i ? 0.1 : 0.42));
  const parts = [];
  const add = (g, color, finish = 0, shade = null) => {
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes))
      if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    parts.push(finished(g, color, finish, shade));
  };
  const shaded = (g, color, finish = 0) => {
    const flat = g.toNonIndexed();
    flat.userData.shaded = true;
    add(flat, color, finish);
  };

  // The dashboard: from the foot of the glass back to its padded edge, over it and down the fascia.
  const padX = eye.x + PAD_M;
  const glassY = house.point(0, 0)[1];
  const padY = clamp(glassY + 0.03, eye.y - 0.25, eye.y - 0.185);
  const wall = tub.edgeZ(padX) - 0.05;
  const columns = Array.from({ length: 17 }, (_, i) => i / 8 - 1);
  const row = (x, y, curve = 0.05) => columns.map((s) => [x + curve * s * s, y - 0.012 * s * s, s * wall]);
  const foot = columns.map((s) => {
    const [x, y, z] = house.point(Math.min(0.98, Math.abs(s)), 0);
    return [x - 0.012, Math.min(y, padY + 0.01), Math.sign(s) * z];
  });
  const middle = row((foot[8][0] + padX) / 2, padY + 0.006, 0);
  shaded(
    sheet(
      [
        foot,
        middle,
        row(padX + 0.02, padY),
        row(padX, padY - 0.006),
        row(padX - 0.013, padY - 0.024),
        row(padX - 0.012, padY - 0.05),
        row(padX + 0.012, padY - 0.13),
        row(padX + 0.05, padY - 0.24),
        row(padX + 0.12, padY - 0.42),
      ],
      [0.62, 0.75, 0.8, 0.8, 0.7, 0.55, 0.42, 0.3, 0.16],
      [-0.6, 1, 0],
    ),
    dark,
  );
  // a stitched seam along the edge and a strip in the cabin's second colour under it
  add(
    tube(
      columns.map((s) => [padX - 0.008 + 0.05 * s * s, padY - 0.069 - 0.012 * s * s, s * (wall - 0.01)]),
      0.0065,
      6,
      32,
    ),
    accent,
    FINISH.satin,
    0.6,
  );
  // air vents: at each end and a pair in the middle
  const strips = (z, w) => {
    const s = z / wall,
      x = padX - 0.004 + 0.05 * s * s,
      y = padY - 0.108 - 0.012 * s * s;
    add(block(0.02, 0.044, w, [x, y, z]), 0x08090a, 0.1, 0.3);
    for (const k of [-1, 0, 1]) add(block(0.024, 0.004, w - 0.014, [x - 0.004, y + k * 0.012, z]), 0x2c3036, 0.3, 0.6);
  };
  // Keep the second display and its vents within the driver's portrait field of view,
  // including in wide cabins where the passenger door is further from the driver.
  const centre = eye.z + 0.28;
  for (const z of [-wall + 0.1, wall - 0.1]) strips(z, 0.13);
  for (const z of [centre - 0.08, centre + 0.08]) strips(z, 0.13);

  yield;

  // The displays stand free on the dashboard, so nothing covers them: the driver's, over the wheel's rim,
  // and one in the middle, turned toward the driver.
  const at = (dx, y, z) => [padX + dx, y, z];
  const cluster = { at: at(-0.035, padY + 0.012, eye.z), size: [0.272, 0.077] };
  const display = { at: at(-0.03, padY + 0.03, centre), size: [0.19, 0.095] };
  const facingEye = [eye.x, eye.y, eye.z];
  for (const { at: place, size } of [cluster, display]) {
    const turn = Math.atan2(place[2] - eye.z, place[0] - eye.x);
    const tilt = -Math.atan2(eye.y - place[1], Math.hypot(place[0] - eye.x, place[2] - eye.z));
    add(
      block(0.016, size[1] + 0.012, size[0] + 0.012, [place[0] + 0.012, place[1] - 0.001, place[2]], {
        turn: -turn,
        tilt,
        round: 0.14,
      }),
      0x0b0d0f,
      0.4,
      0.6,
    );
    const behind = [place[0] + 0.03 * Math.cos(turn), padY - 0.02, place[2] + 0.03 * Math.sin(turn)];
    add(block(0.03, 0.05, size[0] * 0.3, behind, { turn: -turn }), PLASTIC, 0.1, 0.5);
  }

  yield;

  // The doors: a padded sill along each window, and the panel under it.
  for (const s of [-1, 1]) {
    const from = house.point(1, 0)[0] - 0.02,
      to = eye.x - 0.55;
    const xs = Array.from({ length: 9 }, (_, i) => lerp(from, to, i / 8));
    const line = (inset, below) => xs.map((x) => [x, d.shoulder(x) - below, s * (tub.edgeZ(x) - inset)]);
    shaded(
      sheet(
        [
          line(0.015, 0.012),
          line(0.06, 0.004),
          line(0.085, 0.016),
          line(0.092, 0.05),
          line(0.09, 0.3),
          line(0.06, 0.6),
        ],
        [0.55, 0.75, 0.7, 0.5, 0.3, 0.15],
        [0, 0.6, -s],
      ),
      dark,
    );
    add(
      tube(
        xs.map((x) => [x, d.shoulder(x) - 0.11, s * (tub.edgeZ(x) - 0.094)]),
        0.007,
        6,
        12,
      ),
      accent,
      FINISH.satin,
      0.45,
    );
  }

  yield;

  // The pillars either side of the windshield, its top rail, the lining and the sun visors folded up.
  for (const s of [-1, 1]) {
    const pillar = [-0.03, 0.2, 0.45, 0.7, 1.02].map((w) => {
      const [x, y, z] = house.point(1.06, clamp(w, 0, 1));
      return [x - 0.02, y + Math.min(w, 0), s * (z - 0.012)];
    });
    add(tube(pillar, 0.023, 10, 16), FABRIC, 0, 0.55);
  }
  const rail = Array.from({ length: 11 }, (_, i) => i / 5 - 1).map((s) => {
    const [x, y, z] = house.point(Math.min(1, Math.abs(s)), 1);
    return [x - 0.03, y + 0.004, Math.sign(s) * z];
  });
  add(tube(rail, 0.03, 8, 20), FABRIC, 0, 0.5);
  add(geometryOf(lining()), FABRIC, 0, 0.5);
  for (const s of [-1, 1])
    add(
      block(0.15, 0.016, 0.34, [d.header - 0.11, house.point(0, 1)[1] - 0.012, s * 0.3], { tilt: 0.12 }),
      FABRIC,
      0,
      0.6,
    );

  yield;

  // The mirrors' housings: one hung from the top of the windshield, one on the driver's door. Both stand
  // nearer the road ahead than on a real car, whose door mirror is outside a screen's field of view.
  const mirrors = {
    centre: { at: [eye.x + 0.6, eye.y + 0.198, eye.z + 0.215], size: [0.236, 0.062], radius: 0.018 },
    left: { at: [eye.x + 0.72, eye.y - 0.128, eye.z - 0.53], size: [0.19, 0.115], radius: 0.022 },
  };
  for (const [name, mirror] of Object.entries(mirrors)) {
    const [x, y, z] = mirror.at,
      [w, h] = mirror.size;
    const turn = -Math.atan2(z - eye.z, x - eye.x),
      tilt = Math.atan2(y - eye.y, Math.hypot(x - eye.x, z - eye.z));
    const back = [x + 0.017 * Math.cos(turn), y, z - 0.017 * Math.sin(turn)];
    add(
      block(0.03, h + 0.014, w + 0.014, back, { turn, tilt, round: 0.32 }),
      name === "centre" ? 0x101214 : PLASTIC,
      0.3,
      0.7,
    );
    if (name === "centre") {
      // (hung from a pad on the glass)
      const [px, py, pz] = [x + 0.045, y + h / 2 + 0.05, z];
      const stem = [
        [x + 0.03, y + 0.01, z],
        [x + 0.05, y + h / 2 + 0.015, z],
        [px, py, pz],
      ];
      add(tube(stem, 0.008, 8, 6), 0x101214, 0.2, 0.6);
      add(block(0.012, 0.03, 0.044, [px, py, pz], { turn, tilt, round: 0.45 }), 0x101214, 0.2, 0.6);
    } else {
      const doorZ = -(tub.edgeZ(x) - 0.01);
      add(
        block(0.07, 0.03, Math.abs(doorZ - z) + 0.12, [x + 0.05, y - h / 2 - 0.004, (z + doorZ) / 2]),
        PLASTIC,
        0.2,
        0.6,
      );
    }
  }
  yield;
  return { shape: mergeGeometries(parts, false), eye, facingEye, cluster, display, mirrors };
}

// The steering wheel about its own column: the rim, three spokes, the hub and its switches. The column runs
// along x, away from the driver.
function wheelShape(accent) {
  const R = WHEEL.radius;
  const parts = [];
  const add = (g, color, finish = 0, shade = 0.7) =>
    parts.push(finished(g.index ? g.toNonIndexed() : g, color, finish, shade));
  add(new THREE.TorusGeometry(R, 0.0145, 10, 48).rotateY(Math.PI / 2), 0x202327, 0.1);
  // (a mark at the top of the rim shows at a glance which way the wheels point)
  add(new THREE.TorusGeometry(R, 0.0152, 8, 6, 0.16).rotateZ(Math.PI / 2 - 0.08).rotateY(Math.PI / 2), accent, 0.2);
  for (const angle of [0, Math.PI, -Math.PI / 2]) {
    const down = angle === -Math.PI / 2;
    add(
      block(0.014, down ? 0.044 : 0.032, R - 0.05, [0.012, 0, 0.05 + (R - 0.05) / 2]).rotateX(-angle),
      down ? 0x8b9197 : 0x2a2e33,
      down ? 0.65 : 0.3,
    );
  }
  add(block(0.04, 0.105, 0.15, [0.012, -0.004, 0], { round: 0.42 }), 0x1a1d20, 0.12);
  add(block(0.004, 0.024, 0.024, [-0.01, 0.002, 0], { round: 0.5 }), 0xa9b0b6, 0.8);
  for (const s of [-1, 1]) add(block(0.004, 0.016, 0.034, [0.003, 0, s * 0.1]), 0x3c4248, 0.4);
  return mergeGeometries(parts, false);
}

// ---- the displays ----

const SCREEN = Object.freeze({ width: 1024, height: 512, cluster: [0, 0, 1024, 290], display: [0, 290, 444, 222] });
const INK = Object.freeze({
  text: "#e7ebf3",
  soft: "#8a94a6",
  glass: "#0b0e13",
  good: "#57d27f",
  warn: "#f2b84b",
});
const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";

// The navigation tile uses thicker strokes than the HUD icon. At driving distance
// it is only a few dozen pixels across. Mirror the same movement for the other side.
function movement(at, { action, exit }) {
  at.save();
  at.translate(90, 401);
  at.fillStyle = "#123249";
  at.beginPath();
  at.roundRect(-72, -86, 144, 172, 25);
  at.fill();
  at.lineWidth = 15;
  at.lineJoin = at.lineCap = "round";
  at.strokeStyle = "#69d5ff";
  at.beginPath();
  if (action.endsWith("left")) at.scale(-1, 1);
  if (action === "roundabout") {
    at.moveTo(0, 54);
    at.lineTo(0, 25);
    at.arc(0, -14, 39, Math.PI / 2, Math.PI * 0.95, true);
    at.moveTo(-53, -24);
    at.lineTo(-38, -4);
    at.lineTo(-20, -24);
  } else if (action === "uturn") {
    at.moveTo(34, 51);
    at.lineTo(34, -18);
    at.arc(0, -18, 34, 0, -Math.PI, true);
    at.lineTo(-34, 25);
    at.moveTo(-54, 3);
    at.lineTo(-34, 25);
    at.lineTo(-14, 3);
  } else if (action.startsWith("slight")) {
    at.moveTo(-35, 50);
    at.lineTo(-35, 23);
    at.lineTo(37, -49);
    at.moveTo(-7, -49);
    at.lineTo(37, -49);
    at.lineTo(37, -5);
  } else if (action.startsWith("sharp")) {
    at.moveTo(-38, 52);
    at.lineTo(-38, -52);
    at.lineTo(40, 26);
    at.moveTo(40, -14);
    at.lineTo(40, 26);
    at.lineTo(0, 26);
  } else if (action === "right" || action === "left") {
    at.moveTo(-37, 52);
    at.lineTo(-37, 4);
    at.quadraticCurveTo(-37, -24, -9, -24);
    at.lineTo(43, -24);
    at.moveTo(13, -54);
    at.lineTo(43, -24);
    at.lineTo(13, 6);
  } else {
    at.moveTo(0, 52);
    at.lineTo(0, -52);
    at.moveTo(-36, -16);
    at.lineTo(0, -52);
    at.lineTo(36, -16);
  }
  at.stroke();
  if (action === "roundabout" && exit > 0) {
    at.fillStyle = INK.text;
    at.font = `700 48px ${FONT}`;
    at.textAlign = "center";
    at.fillText(String(exit), 0, -14, 46);
  }
  at.restore();
}

export function drawInstruments(at, { speed, unit, limit, gear, left, right, over, clock, guidance }) {
  at.fillStyle = INK.glass;
  at.fillRect(0, 0, SCREEN.width, SCREEN.height);
  at.textBaseline = "middle";
  const say = (text, x, y, size, color, align = "center", weight = 600, width = SCREEN.width) => {
    at.font = `${weight} ${size}px ${FONT}`;
    at.textAlign = align;
    at.fillStyle = color;
    at.fillText(text, x, y, width);
  };
  say(String(speed), 512, 128, 214, over ? INK.warn : INK.text);
  say(unit, 512, 254, 38, INK.soft, "center", 500);
  at.fillStyle = "#192735";
  at.beginPath();
  at.roundRect(174, 75, 124, 134, 22);
  at.fill();
  say(gear, 236, 142, 98, gear === "R" ? INK.warn : "#adcee8");
  // the limit, as on the sign beside the road
  if (limit !== null) {
    at.fillStyle = "#f4f6f8";
    at.beginPath();
    at.roundRect(726, 62, 124, 160, 16);
    at.fill();
    say("MAX", 788, 94, 30, "#14181d", "center", 700);
    say(String(limit), 788, 160, 84, "#14181d", "center", 700);
  }
  const arrow = (x, way, lit) => {
    at.fillStyle = lit ? INK.good : "#1b2430";
    at.beginPath();
    at.moveTo(x + way * 50, 142);
    at.lineTo(x, 92);
    at.lineTo(x, 122);
    at.lineTo(x - way * 40, 122);
    at.lineTo(x - way * 40, 162);
    at.lineTo(x, 162);
    at.lineTo(x, 192);
    at.fill();
  };
  arrow(84, -1, left);
  arrow(940, 1, right);
  if (guidance) {
    movement(at, guidance);
    say(guidance.distance, 298, 360, 88, INK.text, "center", 650, 246);
    say(clock, 298, 453, 58, "#a4bed2", "center", 500, 242);
  } else {
    say(clock, 222, 392, 104, INK.text, "center", 500, 400);
    at.fillStyle = "#1b2430";
    at.fillRect(72, 468, 300, 4);
  }
}

const screenFrame = ([x, y, w, h]) => [
  x / SCREEN.width,
  1 - (y + h) / SCREEN.height,
  w / SCREEN.width,
  h / SCREEN.height,
];

// ---- the seat ----

// A body part without what HIDDEN names in it: the same vertices, less those triangles. The cabin is drawn
// its own way from inside, and the door mirror where the driver can see it.
const hollowed = new WeakMap();
export function hollow(geometry) {
  const ranges = HIDDEN.flatMap((name) => geometry.userData.parts?.[name] ?? []);
  if (!ranges.length || !geometry.index) return geometry;
  let rest = hollowed.get(geometry);
  if (!rest) {
    const inside = new Uint8Array(geometry.attributes.position.count);
    for (const { start, count } of ranges) inside.fill(1, start, start + count);
    const kept = [];
    const index = geometry.index.array;
    for (let i = 0; i < index.length; i += 3) if (!inside[index[i]]) kept.push(index[i], index[i + 1], index[i + 2]);
    rest = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) rest.setAttribute(name, attribute);
    rest.setIndex(kept);
    shareActorResources([rest]);
    hollowed.set(geometry, rest);
  }
  return rest;
}

export class DriverSeat {
  constructor(view) {
    this.view = view;
    this.mesh = null;
    this.group = null;
    this.work = null; // the cabin being made (making)
    this.key = "";
  }

  // Once a frame, before the car joins the frame's batches (feature-views.js updateEgo) and the camera is
  // placed: show the cabin or the plain car, and what the car is doing. `readings()` is asked only when
  // the instruments are in view: { speed, unit, limit, over, blink, clock, night }.
  update(mesh, ego, dt, readings) {
    const { view } = this;
    // A paused camera cut has no elapsed time for syncCar to move the body.
    // Put back the exterior pose before preparing the next frame.
    if (this.sampled) {
      const u = this.mesh.userData;
      u.pivot.rotation.set(u.roll, 0, u.pitch);
      this.sampled = false;
    }
    if (mesh !== this.mesh) this.take(mesh);
    const seated = view.sits(dt),
      bound = view.mode === "driver",
      made = !!this.group;
    if (!made && (seated || bound)) this.build(); // (as the glide there begins)
    if (seated !== this.seated) this.seat(seated);
    if (view.mirrors) {
      // (a glide into the seat draws them on its way, one to a frame: arriving is then a frame like the next)
      view.mirrors.active = seated || (bound && made);
      view.mirrors.shown = seated;
    }
    if (seated) this.show(ego, readings());
  }

  // Another car: its cabin is made in the frames after it comes, or when it is first sat in. The old one went
  // with its car.
  take(mesh) {
    this.mesh = mesh;
    this.group = this.wheel = this.work = null;
    this.seated = false;
    const u = mesh.userData;
    this.surfaces = seatSurfaces(u.style, u.spec);
    const eye = driverEye(this.surfaces);
    const { x, y } = u.pivot.position;
    const springs = { softness: u.softness };
    this.view.vehicleSeat = {
      eye,
      pivot: [x, y],
      // Sample the Driver shot without advancing the exterior suspension.
      sample: (car, dt) => carSuspension(springs, car, dt),
      pose: (car) => {
        this.sampled = true;
        u.pivot.rotation.set(springs.roll, 0, springs.pitch);
        if (this.wheel) this.wheel.rotation.x = steeringAngle(car.delta);
      },
      get pitch() {
        return u.pivot.rotation.z;
      },
      get roll() {
        return u.pivot.rotation.x;
      },
    };
  }

  seat(seated) {
    this.seated = seated;
    const u = this.mesh.userData;
    u.seated = seated;
    if (this.group) this.group.visible = seated;
    for (const part of u.body.children) {
      if (part.name === "windows") part.visible = !seated;
      if (!part.geometry?.userData.parts && !part.userData.furnished) continue;
      part.userData.furnished ??= part.geometry;
      part.geometry = seated ? hollow(part.userData.furnished) : part.userData.furnished;
    }
    if (u.egoEffects?.driver) u.egoEffects.driver.visible = !seated;
    // (from the way in it saw the door mirror's own housing, which is out of the way now)
    if (seated && this.view.mirrors) this.view.mirrors.left.stale = true;
  }

  // The next few milliseconds of the cabin, in a frame with nothing better to do (main.js). Whether there is more.
  prepare() {
    if (!this.mesh || this.group) return false;
    this.work ??= this.making();
    if (this.work.next().done) this.work = null;
    return !!this.work;
  }

  // What is left of it, at once.
  build() {
    while (this.prepare());
  }

  *making() {
    const { mesh, view } = this;
    const { colours } = this.surfaces,
      u = mesh.userData;
    const cabin = yield* shaping(this.surfaces);
    yield;
    const group = new THREE.Group();
    group.name = "driver-seat";
    const place = (geometry, material, name, parent = group) => {
      const part = new THREE.Mesh(geometry, material);
      part.name = name;
      part.receiveShadow = true;
      parent.add(part);
      return part;
    };
    place(cabin.shape, carMaterials.part, "cabin-shell");
    const { eye } = cabin;
    const column = new THREE.Group();
    column.position.set(eye.x + WHEEL.ahead, eye.y - WHEEL.below, eye.z);
    column.rotation.z = -WHEEL.tilt;
    group.add(column);
    this.wheel = place(wheelShape(colours[1]), carMaterials.part, "steering-wheel", column);
    yield;

    // The displays, one picture between them.
    if (!this.screen) {
      const canvas = document.createElement("canvas");
      canvas.width = SCREEN.width;
      canvas.height = SCREEN.height;
      this.ink = canvas.getContext("2d");
      drawInstruments(this.ink, { speed: 0, unit: "km/h", limit: 50, gear: "D", clock: "00:00" }); // (its fonts)
      this.screen = new THREE.CanvasTexture(canvas);
      this.screen.colorSpace = THREE.SRGBColorSpace;
      this.screen.anisotropy = 4;
      this.glow = new THREE.MeshBasicMaterial({ map: this.screen, fog: false });
      view.mirrors = new RearMirrors(view);
      shareActorResources([this.glow, ...view.mirrors.materials]);
      yield;
    }
    const lit = [
      [cabin.cluster, SCREEN.cluster],
      [cabin.display, SCREEN.display],
    ].map(([{ at, size }, frame]) =>
      pane(size[0], size[1], 0.008, screenFrame(frame)).applyMatrix4(facing(at, cabin.facingEye)),
    );
    place(mergeGeometries(lit, false), this.glow, "instruments").receiveShadow = false;
    for (const [name, { at, size, radius }] of Object.entries(cabin.mirrors)) {
      const glass = pane(size[0], size[1], radius).applyMatrix4(facing(at, cabin.facingEye));
      place(glass, view.mirrors[name].material, `${name}-mirror`).receiveShadow = false;
    }
    group.traverse((part) => part.layers.set(CABIN_LAYER));
    view.camera.layers.enable(CABIN_LAYER);
    view.mirrors.fit(mesh, this.surfaces);
    yield;
    for (const { geometry, userData } of u.body.children) if (geometry) hollow(userData.furnished ?? geometry);
    group.visible = !!this.seated;
    this.group = group;
    this.mount(u.pivot);
    this.key = "";
    view.compile?.(group); // (its few new programs, before the glide into the seat ends)
  }

  mount(home) {
    const { body, pivot } = this.mesh.userData;
    home.add(this.group);
    if (home === pivot) this.group.position.copy(body.position);
    else this.group.position.set(0, 0, 0);
  }

  // The cabin rides on the car's springs, or stands level round a head that keeps still (camera motion
  // off); the wheel turns with the front wheels.
  show(
    ego,
    { limit = null, unit = "km/h", speed = 0, over = false, blink = null, clock = "", night = 0, guidance } = {},
  ) {
    const u = this.mesh.userData;
    const home = this.view.cameraMotion === false ? this.mesh : u.pivot;
    if (this.group.parent !== home) this.mount(home);
    this.wheel.rotation.x = steeringAngle(ego.delta);
    // (bright by day, dim enough after dark to see past)
    this.glow.color.setScalar(lerp(1.1, 0.34, clamp(night, 0, 1)));
    const v = Number.isFinite(ego.v) ? ego.v : 0;
    const shown = {
      speed,
      unit,
      limit,
      gear: v < -0.2 ? "R" : "D",
      left: blink === "left",
      right: blink === "right",
      over,
      clock,
    };
    const key = [...Object.values(shown), guidance?.action, guidance?.distance, guidance?.exit].join("|");
    if (key === this.key) return;
    this.key = key;
    drawInstruments(this.ink, { ...shown, guidance });
    this.screen.needsUpdate = true;
  }
}
