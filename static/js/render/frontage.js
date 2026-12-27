// Street details fit the opaque wall's texture bays. Keep glass, its
// curtains, reflections and lit windows on the original wall at depth zero.
// All trim shares the building chunk's solid material and shadow pass.
import * as THREE from "three";
import { hash01 } from "./geo.js";
import { facadeLayout } from "./textures.js";

const STONE = new THREE.Color(0xd4c5ac);
const REVEAL = new THREE.Color(0x756258);
const CASING = new THREE.Color(0xe1dace);
const PANE = new THREE.Color(0x66727c);
const LATCH = new THREE.Color(0xdcb770);
const PAINT = [0x413832, 0x325760, 0x8b443b, 0x395446, 0x404c67].map((c) => new THREE.Color(c));

// A bay is three metres wide. u0 is the first point on a wall in the
// unwrapped coordinate system used by the facade atlas; a house wall lays its
// bays from its corners instead, from `origin` (buildings.js bayOrigin) metres
// along it, and its run goes on straight `on` metres past its start and its end
// (buildings.js wallEdges), so a bay centred on it may stand across the point
// between two of the run's walls. Only fit complete openings with room on both
// sides. Never attach one to a party wall.
function bayCentres({ l, u0, origin, on = [0, 0] }, margin) {
  const out = [];
  if (origin === undefined) {
    for (let u = Math.ceil((u0 + margin - 1.5) / 3) * 3 + 1.5; u <= u0 + l - margin; u += 3) out.push(u - u0);
  } else {
    // (a bay centred at its end is the next wall's)
    const lo = Math.max(0, margin - on[0]),
      hi = on[1] > 0 ? Math.min(l - 1e-6, l + on[1] - margin) : l - margin;
    for (let s = origin + 1.5 + 3 * Math.ceil((lo - origin - 1.5) / 3); s <= hi + 1e-9; s += 3) out.push(s);
  }
  return out;
}
function* bays(wall, margin, footprints) {
  const { p, tx, ty, nx, ny } = wall;
  for (const s of bayCentres(wall, margin)) {
    const x = p[0] + tx * s,
      y = p[1] + ty * s;
    // Test the whole span of the frame, including both outer corners.
    if (footprints.overlaps({ cx: x + nx * 0.21, cy: y + ny * 0.21, ux: nx, uy: ny, hl: 0.205, hw: margin })) continue;
    yield { s, point: (a, z, out) => [x + tx * a + nx * out, y + ty * a + ny * out, z] };
  }
}

// x across the wall, z up, d out towards the street.
function panel(builder, P, x, half, z0, z1, d, color) {
  const first = builder.vertexCount * 3;
  builder.quad(P(x - half, z0, d), P(x + half, z0, d), P(x + half, z1, d), P(x - half, z1, d), null, color);
  // Pick up a strip of sky near the top like the neighbouring windows.
  if (color === PANE) {
    const { pos, col } = builder;
    const bottom = pos[first + 1];
    for (let i = first; i < pos.length; i += 3) {
      if (pos[i + 1] === bottom) for (let j = 0; j < 3; j++) col[i + j] *= 0.2;
    }
  }
}

// A shared frame with separate tall coloured doors, glazed lights, a
// transom above each and brass hardware at the centre of the pair. The path
// it returns says where it stands (`entrance`: its wall and its centre along
// it), so the wall can leave out the windows it covers.
export function pairedEntrance(builder, walls, footprints, key, eave, pathFrom) {
  // The lintel finishes at 2.68 m and the gutter hangs below the soffit.
  if (eave < 2.72) return null;
  for (const w of walls.toSorted((a, b) => a.streetDistance - b.streetDistance)) {
    if (w.streetDistance > 16) break;
    // Work outwards from the centre. Reserve a full bay so the lintel
    // clears the 16.5 cm used by the downspout at a corner.
    const places = [...bays(w, 1.5, footprints)].sort((a, b) => Math.abs(a.s - w.l / 2) - Math.abs(b.s - w.l / 2));
    for (const { s, point: P } of places) {
      const [thresholdX, thresholdY] = P(0, 0, 0);
      const path = pathFrom({ x: thresholdX, y: thresholdY, ux: w.nx, uy: w.ny });
      if (!path) continue;
      drawPair(builder, w, P, key);
      return { ...path, entrance: { wall: w, at: s } };
    }
  }
  return null;
}

// One door on the wall of a house too near the sidewalk for a step: panelled, with a light over it, between two
// flat pilasters and under a lintel. Its place and its path as pairedEntrance's.
export function streetDoor(builder, walls, footprints, key, eave, pathFrom) {
  if (eave < 2.72) return null;
  for (const w of walls) {
    if (w.streetDistance > 16) break;
    const places = [...bays(w, 1, footprints)].sort((a, b) => Math.abs(a.s - w.l / 2) - Math.abs(b.s - w.l / 2));
    for (const { s, point: P } of places.slice(0, 2)) {
      const [x, y] = P(0, 0, 0);
      const path = pathFrom({ x, y, ux: w.nx, uy: w.ny });
      if (!path) continue;
      const paint = PAINT[Math.floor(hash01(key, 181) * PAINT.length)];
      const box = (c, half, d, z0, z1, colour) => {
        const [bx, by] = P(c, 0, d / 2);
        builder.box(bx, by, w.tx, w.ty, half, d / 2, z0, z1, colour, { bottom: true });
      };
      box(0, 0.72, 0.1, 0, 0.14, STONE);
      for (const sign of [-1, 1]) box(sign * 0.62, 0.1, 0.06, 0.14, 2.5, CASING);
      box(0, 0.8, 0.13, 2.5, 2.66, CASING);
      panel(builder, P, 0, 0.52, 0.14, 2.14, 0.025, paint);
      panel(builder, P, 0, 0.52, 2.2, 2.46, 0.03, PANE);
      panel(builder, P, 0, 0.36, 1.12, 1.98, 0.035, PANE);
      for (const side of [-1, 1])
        panel(builder, P, side * 0.21, 0.16, 0.34, 0.94, 0.035, paint.clone().multiplyScalar(0.72));
      panel(builder, P, 0.42, 0.03, 0.98, 1.1, 0.05, LATCH);
      return { ...path, entrance: { wall: w, at: s } };
    }
  }
  return null;
}

function drawPair(builder, w, P, key) {
  panel(builder, P, 0, 1.28, 0.025, 2.57, 0.02, CASING);
  // Solid ends and a projecting lintel keep the frame attached in a grazing view.
  for (const sign of [-1, 1]) {
    const x = sign * 1.28;
    builder.quad(P(x, 0.025, 0), P(x, 0.025, 0.02), P(x, 2.57, 0.02), P(x, 2.57, 0), null, STONE, [
      w.tx * sign,
      w.ty * sign,
      0,
    ]);
  }
  const [x, y] = P(0, 0, 0.06);
  builder.box(x, y, w.tx, w.ty, 1.32, 0.06, 2.55, 2.68, STONE, { bottom: true });
  const start = Math.floor(hash01(key, 181) * PAINT.length);
  for (const sign of [-1, 1]) {
    const c = sign * 0.595;
    const paint = PAINT[(start + (sign > 0 ? 1 : 0)) % PAINT.length];
    panel(builder, P, c, 0.544, 0.055, 2.18, 0.036, paint);
    panel(builder, P, c, 0.495, 2.25, 2.48, 0.038, PANE);
    panel(builder, P, c, 0.36, 1.04, 1.99, 0.049, CASING);
    for (const side of [-1, 1]) panel(builder, P, c + side * 0.158, 0.139, 1.1, 1.93, 0.061, PANE);
    panel(builder, P, c, 0.37, 0.195, 0.8, 0.052, paint.clone().multiplyScalar(0.64));
    panel(builder, P, c - sign * 0.4, 0.064, 0.91, 0.98, 0.062, LATCH);
  }
}

const upperWindows = facadeLayout("block", "brick").filter((w) => w.bay === 0 && (w.floor === 1 || w.floor === 2));

// Give the lower two rows of upper-storey brick windows stone jambs and
// a shadow under each lintel. Leave the shops and balcony bays alone.
export function masonryWindows(builder, walls, footprints, height, balconies) {
  let count = 0;
  for (const wall of walls) {
    for (const { point: P } of bays(wall, 0.8, footprints)) {
      for (const { y: bottom, h, w } of upperWindows) {
        const top = bottom + h;
        // Allow 27 cm of lintel below the 38 cm brick cornice.
        if (top + 0.68 > height) continue;
        const [x, y] = P(0, 0, 0);
        if (balconies.some((b) => Math.hypot(b.x - x, b.y - y) < 1.45 && Math.abs(b.z - bottom) < 1.3)) continue;
        const half = w / 2;
        for (const sign of [-1, 1]) {
          const a = sign * half,
            b = sign * (half + 0.06);
          builder.quad(
            P(a, bottom, 0),
            P(b, bottom - 0.06, 0.095),
            P(b, top + 0.06, 0.095),
            P(a, top, 0),
            null,
            REVEAL,
            [wall.nx, wall.ny, 0],
          );
          panel(builder, P, sign * (half + 0.105), 0.045, bottom - 0.06, top + 0.06, 0.095, STONE);
          const c = sign * (half + 0.15);
          builder.quad(
            P(c, bottom - 0.06, 0),
            P(c, bottom - 0.06, 0.095),
            P(c, top + 0.06, 0.095),
            P(c, top + 0.06, 0),
            null,
            REVEAL,
            [wall.tx * sign, wall.ty * sign, 0],
          );
        }
        // Close both ends as well as the undersides. These are seen
        // edge-on from the sidewalk and from above in the chase view.
        for (const [base, cap, depth] of [
          [top + 0.06, top + 0.27, 0.125],
          [bottom - 0.15, bottom - 0.06, 0.14],
        ]) {
          const [cx, cy] = P(0, 0, depth / 2);
          builder.box(cx, cy, wall.tx, wall.ty, half + 0.18, depth / 2, base, cap, STONE, { bottom: true });
        }
        count++;
      }
    }
  }
  return count;
}
