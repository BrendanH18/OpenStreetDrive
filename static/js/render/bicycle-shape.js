// The shapes of a bicycle's rigid parts, in metres from the back axle's foot (x forward, y up). Every
// bicycle shares one copy of each, so the moving-traffic batches (traffic-cars.js) see one shape a part.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { BIKE } from "../sim/vehicle.js";
import { shareActorResources } from "./actor-resources.js";
import { BIKE_BAR, BIKE_CRANK, BIKE_SEAT, CRANK_M, PEDAL_H } from "./bike-rig.js";

export const BIKE_R = 0.34;
export const BIKE_HEAD = [0.92, 0.82];
// The steering turns about the head tube, from the front axle's crown up to the stem.
const HEAD_TOP = [0.903, 0.882],
  HEAD_FOOT = [0.945, 0.727];
export const STEER_AXIS = new THREE.Vector3(HEAD_TOP[0] - HEAD_FOOT[0], HEAD_TOP[1] - HEAD_FOOT[1], 0).normalize();

// A round tube through `points` [x, y, z, radius].
function tube(points, sides = 7) {
  const position = [],
    normal = [],
    uv = [],
    index = [];
  const along = new THREE.Vector3(),
    across = new THREE.Vector3(),
    other = new THREE.Vector3(),
    n = new THREE.Vector3();
  points.forEach(([x, y, z, r], i) => {
    const a = points[Math.max(0, i - 1)],
      b = points[Math.min(points.length - 1, i + 1)];
    along.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    across.set(0, 0, 1).addScaledVector(along, -along.z);
    if (across.lengthSq() < 0.01) across.set(1, 0, 0).addScaledVector(along, -along.x);
    across.normalize();
    other.crossVectors(along, across);
    for (let j = 0; j <= sides; j++) {
      const t = (j / sides) * Math.PI * 2;
      n.copy(across).multiplyScalar(Math.cos(t)).addScaledVector(other, Math.sin(t));
      position.push(x + n.x * r, y + n.y * r, z + n.z * r);
      normal.push(n.x, n.y, n.z);
      uv.push(j / sides, i);
    }
  });
  const row = sides + 1;
  for (let i = 0; i + 1 < points.length; i++)
    for (let j = 0; j < sides; j++) {
      const a = i * row + j;
      index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  const g = new THREE.BufferGeometry();
  g.setIndex(index);
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

const join = (parts) => {
  const g = mergeGeometries(
    parts.map((part) => (part.index ? part.toNonIndexed() : part)),
    false,
  );
  for (const part of parts) part.dispose();
  return g;
};

// A saddle: broad at the back, a narrow nose, dished a little between.
function saddleShape() {
  const g = new THREE.SphereGeometry(1, 14, 8);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i);
    const wide = 0.022 + 0.056 * THREE.MathUtils.smoothstep(-x, -0.25, 0.75);
    // (its back drops away under the rider, or it would show through their seat)
    const drop = 0.022 + 0.014 * THREE.MathUtils.smoothstep(-x, 0.2, 1);
    p.setXYZ(i, x * 0.138, y * (y > 0 ? 0.016 : 0.028) + 0.012 * x * x - drop, p.getZ(i) * wide);
  }
  g.computeVertexNormals();
  return g;
}

// A helmet: long and low, with ridges and the vents between them, tipped down at the back.
function helmetShape() {
  const g = new THREE.SphereGeometry(0.13, 24, 9, 0, Math.PI * 2, 0, Math.PI * 0.54);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / 0.13,
      y = p.getY(i) / 0.13,
      z = p.getZ(i) / 0.13;
    const round = Math.atan2(z, Math.max(y, 0.001)); // from the crown down to either side
    const vents = Math.cos(round * 5.2) * THREE.MathUtils.smoothstep(y, 0.12, 0.45) * (1 - 0.7 * x * x);
    const out = 1 + 0.045 * vents;
    p.setXYZ(
      i,
      (x * 1.14 - 0.03) * 0.13 * out,
      (y * 0.86 + (x < 0 ? 0.2 * x : 0.06 * x)) * 0.13 * out,
      z * 0.87 * 0.13 * out,
    );
  }
  g.computeVertexNormals();
  return g;
}

let shapes = null;
export function bikeGeometry() {
  if (shapes) return shapes;
  const R = BIKE_R,
    front = BIKE.wheelbase;
  const [cx, cy] = BIKE_CRANK,
    [sx, sy] = BIKE_SEAT,
    [bx, by] = BIKE_BAR;
  const cluster = [0.352, 0.71];
  const sides = (build) => [-1, 1].map(build);
  // spokes laced across one another from both flanges of the hub to the rim
  const spokes = Array.from({ length: 18 }, (_, i) => {
    const at = (i / 18) * Math.PI * 2,
      from = at + (i % 4 < 2 ? 0.9 : -0.9),
      flange = i % 2 ? 0.026 : -0.026;
    return tube(
      [
        [0.021 * Math.cos(from), 0.021 * Math.sin(from), flange, 0.0022],
        [0.3 * Math.cos(at), 0.3 * Math.sin(at), 0, 0.0022],
      ],
      3,
    );
  });
  shapes = {
    tire: new THREE.TorusGeometry(R - 0.019, 0.019, 7, 32),
    hub: join([
      ...spokes,
      new THREE.TorusGeometry(0.3, 0.011, 5, 30),
      new THREE.CylinderGeometry(0.022, 0.022, 0.066, 10).rotateX(Math.PI / 2),
      new THREE.CylinderGeometry(0.008, 0.008, 0.12, 6).rotateX(Math.PI / 2),
    ]),
    frame: join([
      // seat tube, top tube, down tube and head tube
      tube([
        [cx, cy, 0, 0.018],
        [...cluster, 0, 0.017],
      ]),
      tube([
        [cluster[0] + 0.004, cluster[1] - 0.03, 0, 0.016],
        [HEAD_TOP[0] + 0.012, HEAD_TOP[1] - 0.042, 0, 0.018],
      ]),
      tube([
        [cx, cy, 0, 0.021],
        [HEAD_FOOT[0] - 0.012, HEAD_FOOT[1] + 0.035, 0, 0.02],
      ]),
      tube(
        [
          [...HEAD_FOOT, 0, 0.0245],
          [...HEAD_TOP, 0, 0.0235],
        ],
        9,
      ),
      new THREE.CylinderGeometry(0.026, 0.026, 0.074, 10).rotateX(Math.PI / 2).translate(cx, cy, 0),
      // seat stays and chain stays, spread round the wheel to the axle
      ...sides((z) =>
        tube(
          [
            [cluster[0] - 0.004, cluster[1] - 0.025, z * 0.014, 0.009],
            [cluster[0] - 0.05, cluster[1] - 0.075, z * 0.034, 0.009],
            [0, R, z * 0.052, 0.008],
          ],
          6,
        ),
      ),
      ...sides((z) =>
        tube(
          [
            [cx - 0.01, cy, z * 0.028, 0.011],
            [cx - 0.09, cy + 0.008, z * 0.042, 0.01],
            [0, R, z * 0.052, 0.008],
          ],
          6,
        ),
      ),
    ]),
    // the fork, turning with the bars about the head tube (its foot is the origin)
    fork: join([
      tube(
        [
          [-0.008, 0.01, -0.052, 0.013],
          [-0.004, 0.016, 0, 0.016],
          [-0.008, 0.01, 0.052, 0.013],
        ],
        6,
      ),
      ...sides((z) =>
        tube(
          [
            [-0.006, 0.012, z * 0.05, 0.0125],
            [0.028, -0.13, z * 0.052, 0.012],
            [0.058, -0.27, z * 0.052, 0.0105],
            [front - HEAD_FOOT[0], R - HEAD_FOOT[1], z * 0.052, 0.008],
          ],
          6,
        ),
      ),
    ]),
    // the bars, their stem down to the head tube, brake levers and a bell (the middle of the bar is the origin)
    bars: join([
      tube(
        [
          [0, 0, -0.285, 0.0165],
          [0, 0, -0.17, 0.0165],
          [0, 0, -0.165, 0.012],
          [0, 0, 0.165, 0.012],
          [0, 0, 0.17, 0.0165],
          [0, 0, 0.285, 0.0165],
        ],
        7,
      ),
      tube(
        [
          [0.004, -0.002, 0, 0.016],
          [HEAD_TOP[0] - bx - 0.012, HEAD_TOP[1] - by + 0.045, 0, 0.016],
          [HEAD_TOP[0] - bx, HEAD_TOP[1] - by - 0.004, 0, 0.017],
        ],
        7,
      ),
      ...sides((z) =>
        tube(
          [
            [0.012, 0, z * 0.155, 0.007],
            [0.045, -0.012, z * 0.185, 0.006],
            [0.05, -0.022, z * 0.265, 0.005],
          ],
          5,
        ),
      ),
      new THREE.SphereGeometry(0.02, 8, 5).translate(0.004, 0.022, 0.1),
    ]),
    pedal: new THREE.BoxGeometry(0.09, PEDAL_H, 0.1),
    helmet: helmetShape(),
    // the saddle on its post, and the chain (black, with the tires)
    saddle: join([
      saddleShape(),
      tube([
        [cluster[0] - sx - 0.02, cluster[1] - sy - 0.03, 0, 0.0135],
        [0.004, -0.02, 0, 0.0135],
      ]),
      // the arm that holds the rear light, out behind the post
      tube(
        [
          [-0.17, -0.095, 0, 0.007],
          [-0.02, -0.075, 0, 0.007],
        ],
        4,
      ),
      ...[0.088, -0.088].map((up) =>
        tube(
          [
            [cx - sx - 0.02, cy - sy - 0.005 + up, 0.05, 0.005],
            [-sx - 0.02, R - sy - 0.005 + up * 0.42, 0.05, 0.005],
          ],
          4,
        ),
      ),
    ]),
    lampFront: new THREE.SphereGeometry(0.036, 10, 7).scale(0.9, 1, 1),
    lampRear: new THREE.SphereGeometry(0.031, 8, 6).scale(0.6, 1.25, 1),
    blob: new THREE.PlaneGeometry(1.9, 0.6).rotateX(-Math.PI / 2),
  };
  shareActorResources(Object.values(shapes));
  return shapes;
}
// Where the fork stands on the frame.
export const FORK_FOOT = HEAD_FOOT;

// The chainring, its spider and both arms, about the bottom bracket.
let cranks = null;
export function crankGeometry() {
  if (cranks) return cranks;
  const parts = [
    new THREE.TorusGeometry(0.088, 0.006, 4, 24).translate(0, 0, 0.05),
    new THREE.CylinderGeometry(0.02, 0.02, 0.15, 8).rotateX(Math.PI / 2),
  ];
  for (let i = 0; i < 5; i++) {
    const at = (i / 5) * Math.PI * 2;
    parts.push(
      tube(
        [
          [0, 0, 0.05, 0.009],
          [0.085 * Math.cos(at), 0.085 * Math.sin(at), 0.05, 0.006],
        ],
        4,
      ),
    );
  }
  for (const side of [-1, 1])
    parts.push(
      tube(
        [
          [0, 0, side * 0.07, 0.015],
          [0, side * CRANK_M, side * 0.076, 0.0105],
          [0, side * (CRANK_M + 0.012), side * 0.076, 0.004],
        ],
        6,
      ),
    );
  cranks = join(parts);
  shareActorResources([cranks]);
  return cranks;
}

// Mudguards over both wheels and, by `rack`, a carrier over the back one: 1 bare, 2 with a pannier each side.
const fittings = new Map();
export function fittingsGeometry(rack) {
  if (fittings.has(rack)) return fittings.get(rack);
  const R = BIKE_R;
  const parts = [];
  const guard = (x, from, to) => {
    const g = new THREE.TorusGeometry(R + 0.018, 0.024, 5, 18, to - from).scale(1, 1, 1.05).rotateZ(from);
    // (only the outer half of the tube: a shell over the tire)
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getY(i));
      const k = Math.max(r, R + 0.012) / r;
      p.setXY(i, p.getX(i) * k, p.getY(i) * k);
    }
    return g.translate(x, R, 0);
  };
  parts.push(guard(0, 0.3, 2.75), guard(BIKE.wheelbase, 0.75, 2.9));
  if (rack) {
    const top = R * 2 + 0.075;
    for (const z of [-0.055, 0, 0.055])
      parts.push(
        tube(
          [
            [-0.19, top, z, 0.006],
            [0.2, top, z, 0.006],
          ],
          4,
        ),
      );
    for (const x of [-0.19, 0, 0.2])
      parts.push(
        tube(
          [
            [x, top, -0.06, 0.006],
            [x, top, 0.06, 0.006],
          ],
          4,
        ),
      );
    for (const z of [-1, 1]) {
      parts.push(
        tube(
          [
            [-0.06, top, z * 0.06, 0.006],
            [0, R + 0.02, z * 0.062, 0.006],
          ],
          4,
        ),
      );
      parts.push(
        tube(
          [
            [0.2, top, z * 0.03, 0.005],
            [BIKE_SEAT[0] + 0.045, 0.68, z * 0.015, 0.005],
          ],
          4,
        ),
      );
      if (rack > 1) {
        const bag = new THREE.BoxGeometry(0.3, 0.27, 0.1, 3, 3, 2);
        const p = bag.attributes.position;
        for (let i = 0; i < p.count; i++) {
          // (full in the middle, narrower at the foot)
          const x = p.getX(i) / 0.15,
            y = p.getY(i) / 0.135;
          p.setX(i, p.getX(i) * (0.94 + 0.06 * y));
          p.setZ(i, p.getZ(i) * (1.12 - 0.18 * x * x - 0.16 * y * y));
        }
        bag.computeVertexNormals();
        parts.push(bag.translate(-0.04, top - 0.14, z * 0.12));
      }
    }
  }
  const g = join(parts);
  shareActorResources([g]);
  fittings.set(rack, g);
  return g;
}
