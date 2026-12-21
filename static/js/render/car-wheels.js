// Wheels: a tire with a tread, shoulders and a bead, and an alloy with depth: a dark barrel, a brake disc
// and caliper behind spokes that stand proud of it. Rims are part of what tells one model from another.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { finished, FINISH } from "./car-finish.js";

const RUBBER = 0x17181a,
  SIDEWALL = 0x202124,
  BARREL = 0x1c1e21,
  DISC = 0x8d9094,
  SILVER = 0x777d85,
  GRAPHITE = 0x474c53,
  BLACK = 0x2a2c30;

// Each rim: how much of the tire's radius it fills, its colour, and its spokes. `pair` splits a spoke into
// a V; `foot` and `tip` are half widths at the hub and the lip; `dish` how far the hub sits behind the lip;
// `cover` closes the gaps with a flat aero disc.
export const RIMS = {
  touring: { fill: 0.74, spokes: 5, pair: 0.17, foot: 0.026, tip: 0.017, dish: 0.03, color: SILVER },
  city: { fill: 0.72, spokes: 7, pair: 0, foot: 0.022, tip: 0.036, dish: 0.018, color: SILVER },
  coupe: { fill: 0.79, spokes: 10, pair: 0, foot: 0.018, tip: 0.013, dish: 0.045, color: GRAPHITE, caliper: 0xb3221c },
  estate: { fill: 0.745, spokes: 9, pair: 0, foot: 0.018, tip: 0.026, dish: 0.024, color: SILVER },
  trail: { fill: 0.655, spokes: 6, pair: 0, foot: 0.045, tip: 0.03, dish: 0.012, color: BLACK },
  work: { fill: 0.63, spokes: 6, pair: 0.13, foot: 0.03, tip: 0.022, dish: 0.016, color: SILVER },
  aero: { fill: 0.76, spokes: 5, pair: 0, foot: 0.05, tip: 0.072, dish: 0.006, color: GRAPHITE, cover: BLACK },
  steel: { fill: 0.68, spokes: 8, pair: 0, foot: 0.03, tip: 0.045, dish: 0.004, color: BLACK },
};

export const WHEEL_HALF = 0.115; // half the width of a tire

// A surface turned about the axle from [radius, across] points; it faces the right of the way they run.
function ring(profile, sides, reversed = false) {
  const points = profile.map(([r, z]) => new THREE.Vector2(r, z));
  const g = new THREE.LatheGeometry(reversed ? points.reverse() : points, sides);
  return g.rotateX(Math.PI / 2); // (the lathe's axis turns to the axle)
}

// Both faces of a wheel are the same, so one shape serves either side of the car.
export function detailedWheel(radius, name) {
  const rim = RIMS[name],
    inner = radius * rim.fill,
    w = WHEEL_HALF;
  const tire = mergeGeometries([
    finished(
      ring(
        [
          [radius - 0.012, -w + 0.022],
          [radius, -w + 0.05],
          [radius, w - 0.05],
          [radius - 0.012, w - 0.022],
        ],
        24,
      ),
      RUBBER,
      0.05,
      0.8,
    ),
    ...[-1, 1].map((side) =>
      finished(
        ring(
          [
            [inner - 0.004, w - 0.012],
            [inner + 0.012, w + 0.002],
            [(inner + radius) / 2, w + 0.006],
            [radius - 0.012, w - 0.022],
          ].map(([r, z]) => [r, side * z]),
          24,
          side > 0,
        ),
        SIDEWALL,
        0.12,
      ),
    ),
  ]);
  const metal = [
    // the lip, and the barrel going in behind it
    ...[-1, 1].map((side) =>
      finished(
        ring(
          [
            [inner, w - 0.004],
            [inner - 0.014, w - 0.001],
            [inner - 0.02, w - 0.02],
          ].map(([r, z]) => [r, side * z]),
          24,
          side < 0,
        ),
        rim.color,
        FINISH.alloy,
      ),
    ),
    finished(
      inward(
        ring(
          [
            [inner - 0.02, -w + 0.02],
            [inner - 0.02, w - 0.02],
          ],
          20,
        ),
      ),
      BARREL,
      FINISH.satin,
      0.35,
    ),
    finished(
      new THREE.CylinderGeometry(inner * 0.76, inner * 0.76, 0.024, 20).rotateX(Math.PI / 2),
      DISC,
      FINISH.metal,
      0.6,
    ),
    finished(
      new THREE.CylinderGeometry(inner * 0.34, inner * 0.34, 0.12, 10).rotateX(Math.PI / 2),
      BARREL,
      FINISH.satin,
      0.4,
    ),
  ];
  // the caliper grips the disc behind the axle
  metal.push(
    finished(
      new THREE.BoxGeometry(0.075, inner * 0.72, 0.1).translate(-inner * 0.68, inner * 0.12, 0),
      rim.caliper ?? 0x4a4d52,
      FINISH.satin,
      0.8,
    ),
  );
  for (const side of [-1, 1]) metal.push(...face(rim, inner, w, side));
  const g = mergeGeometries([tire, mergeGeometries(metal)], true);
  return g;
}

// The inside of a tube: its faces turned to look in at the axle.
function inward(g) {
  const n = g.attributes.normal,
    index = g.index.array;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  return g;
}

// The spokes, hub and centre cap on one face of the rim. A spoke is a front and two sides, so light picks
// out its edges.
function face(rim, inner, w, side, simple = false) {
  const out = [];
  const lip = w - 0.008,
    hub = lip - rim.dish;
  const points = [],
    normals = [],
    shades = [],
    index = [];
  // `bend` rounds a spoke's front: its edges lean away from each other, so each spoke catches the light its own way
  const quad = (a, b, c, d, n, bend = [0, 0]) => {
    const first = points.length / 3;
    for (const [i, p] of [a, b, c, d].entries()) {
      const lean = i < 2 ? -1 : 1;
      points.push(p[0], p[1], p[2] * side);
      normals.push(n[0] + bend[0] * lean, n[1] + bend[1] * lean, n[2] * side);
      shades.push(i === 0 || i === 3 ? 0.5 : 0.9, 0);
    }
    for (const k of side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) index.push(first + k);
  };
  const arms = rim.pair ? [-rim.pair, rim.pair] : [0];
  for (let k = 0; k < rim.spokes; k++) {
    const middle = (k / rim.spokes) * Math.PI * 2;
    for (const lean of arms) {
      const r0 = 0.045,
        r1 = inner - 0.012;
      const a0 = middle + lean * 0.35,
        a1 = middle + lean;
      const at = (r, a, across, z) => [
        Math.cos(a) * r - Math.sin(middle) * across,
        Math.sin(a) * r + Math.cos(middle) * across,
        z,
      ];
      const s = [-Math.sin(middle), Math.cos(middle), 0];
      const front = [
        at(r0, a0, -rim.foot, hub),
        at(r1, a1, -rim.tip, lip),
        at(r1, a1, rim.tip, lip),
        at(r0, a0, rim.foot, hub),
      ];
      quad(...front, [0, 0, 0.88], [s[0] * 0.47, s[1] * 0.47]);
      if (simple) continue;
      const back = front.map(([x, y, z]) => [x, y, z - 0.032]);
      quad(front[3], front[2], back[2], back[3], [s[0] * 0.9, s[1] * 0.9, 0.43]);
      quad(front[1], front[0], back[0], back[1], [-s[0] * 0.9, -s[1] * 0.9, 0.43]);
    }
  }
  const spokes = new THREE.BufferGeometry();
  spokes.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  spokes.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  spokes.setAttribute("uv", new THREE.Float32BufferAttribute(shades, 2));
  spokes.userData.shaded = true;
  spokes.setIndex(index);
  out.push(finished(spokes, rim.color, FINISH.alloy));
  const turn = (g) => (side > 0 ? g : g.rotateY(Math.PI));
  out.push(
    finished(
      turn(
        new THREE.CylinderGeometry(0.05, 0.062, 0.03, 10, 1, false).rotateX(Math.PI / 2).translate(0, 0, hub - 0.008),
      ),
      rim.color,
      FINISH.alloy,
    ),
    finished(turn(new THREE.CircleGeometry(0.026, 8).translate(0, 0, hub + 0.009)), BLACK, FINISH.gloss),
  );
  if (rim.cover !== undefined)
    out.push(
      finished(
        turn(new THREE.RingGeometry(0.05, inner - 0.014, 20).translate(0, 0, lip - 0.02)),
        rim.cover,
        FINISH.gloss,
      ),
    );
  return out;
}

// The two cheaper wheels: spokes as flat blades over a dark dish, then a plain disc. Each keeps the
// colours of the full one, and the tire's face meets the rim at one edge.
export function plainWheel(radius, name, distant = false) {
  const rim = RIMS[name];
  const sides = distant ? 8 : 12;
  const inner = radius * rim.fill,
    w = WHEEL_HALF;
  const both = (g) => [g, g.clone().rotateY(Math.PI)];
  const tire = [
    finished(new THREE.CylinderGeometry(radius, radius, 2 * w, sides, 1, true).rotateX(Math.PI / 2), RUBBER, 0.05, 0.8),
    ...both(finished(new THREE.RingGeometry(inner, radius, sides).translate(0, 0, w), SIDEWALL, 0.12)),
  ];
  const metal = [];
  if (distant) {
    // (half spokes, half shadow: the tone the open rim has from here)
    const tone = new THREE.Color(rim.color).lerp(new THREE.Color(BARREL), 0.45);
    metal.push(...both(finished(new THREE.CircleGeometry(inner, sides).translate(0, 0, w), tone, FINISH.alloy)));
  } else {
    metal.push(
      ...both(
        finished(new THREE.RingGeometry(inner * 0.72, inner, sides).translate(0, 0, 0.05), BARREL, FINISH.satin, 0.5),
      ),
      ...both(finished(new THREE.CircleGeometry(inner * 0.72, sides).translate(0, 0, 0.05), DISC, FINISH.metal, 0.6)),
      ...both(finished(new THREE.RingGeometry(inner - 0.02, inner, sides).translate(0, 0, w), rim.color, FINISH.alloy)),
      ...face(rim, inner, w, 1, true).slice(0, 1),
      ...face(rim, inner, w, -1, true).slice(0, 1),
      ...both(
        finished(new THREE.CircleGeometry(0.055, 8).translate(0, 0, w - 0.004 - rim.dish), rim.color, FINISH.alloy),
      ),
    );
  }
  return mergeGeometries([mergeGeometries(tire), mergeGeometries(metal)], true);
}
