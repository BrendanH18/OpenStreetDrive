// Take a few sections from the full car's side and plan outlines. These meshes are
// small enough to draw in the mirror and shadow passes too. The axles, end panels,
// wheel cut-outs, windshield, roof and pickup bed stay at the same stations.
import * as THREE from "three";
import { buildLoft, outlineSpan, sectionRing } from "./car-loft.js";

function stations(xs, min, max) {
  const sorted = xs.filter((x) => x >= min && x <= max).sort((a, b) => a - b);
  return sorted.filter((x, i) => !i || x - sorted[i - 1] > 0.001);
}

function section(x, bottom, top, half, inset, far) {
  const t = Math.max(bottom + 0.004, top);
  const width = half - inset;
  const corner = Math.min(0.1, (t - bottom) * 0.35);
  const shoulder = t - Math.min(0.025, corner / 2);
  const pts = far
    ? [
        [half, bottom],
        [width, t],
        [-width, t],
        [-half, bottom],
      ]
    : [
        [half, bottom],
        [half, t - corner],
        [width, shoulder],
        [0, t],
        [-width, shoulder],
        [-half, t - corner],
        [-half, bottom],
      ];
  return { x, pts };
}

export function parkedShell(st, profile, far) {
  const { min, max, poly, half, glassPoly, glassHalf, glassRing, roof, header } = profile;
  const bodyX = [min + 0.018, st.xr + 0.08, st.glass[0][0], st.glass[1][0], max - 0.018];
  if (!far) bodyX.push(min + 0.18, max - 0.16, max - 0.45);
  if (st.name === "pickup") bodyX.push(st.glass[0][0] - 0.08);
  for (const axle of [0, st.spec.wheelbase]) {
    for (const fraction of far ? [-1.02, 0, 1.02] : [-1.02, -0.9, -0.54, 0, 0.54, 0.9, 1.02]) {
      bodyX.push(axle + fraction * (st.tire + 0.07));
    }
  }
  const body = stations(bodyX, min, max).map((x) => {
    const [low, high] = outlineSpan(poly, x);
    return section(x, low, high, half(x), far ? 0.04 : 0.106, far);
  });
  const xs = glassPoly.map(([x]) => x);
  const glassX = stations([...xs, ...header], Math.min(...xs), Math.max(...xs));
  const roofSections = [];
  const glass = glassX.map((x) => {
    const [low, high] = outlineSpan(glassPoly, x);
    // Sample the same sloped glass as the full car. Keep the bottom corners,
    // both eaves and the crown. The middle distance also rounds the shoulders.
    const rows = {};
    const ring = sectionRing(low, high, glassHalf(x), glassRing, rows);
    const { foot, eave, crown } = rows;
    const right = far ? [eave] : [eave, eave + glassRing.k / 2];
    const top = [...right.map((i) => ring[i]), ring[crown], ...right.reverse().map((i) => ring[2 * crown - i])];
    if (high >= roof - 1e-6) {
      roofSections.push({ x, pts: top.map(([z, y]) => [z, y + 0.008]) });
    }
    return { x, pts: [ring[foot], ...top, ring[2 * crown - foot]] };
  });
  return {
    min,
    max,
    paint: buildLoft(body, true, Math.PI / 3),
    glass: buildLoft(glass, true, Math.PI / 3),
    roofSkin: buildLoft(roofSections, false, Math.PI / 3),
  };
}

// Flat quads as one geometry, each facing `out`.
export function flatQuads(quads) {
  const positions = [],
    normals = [],
    index = [];
  const [ab, ac, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const { corners, out } of quads) {
    const [a, b, c] = corners;
    n.crossVectors(ab.fromArray(b).sub(ac.fromArray(a)), ac.fromArray(c).sub(new THREE.Vector3(...a))).normalize();
    const turn = n.dot(ab.fromArray(out)) < 0;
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
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  g.setIndex(index);
  return g;
}

// A closed loft without its underside, the ends that taper to nothing and what lies under a roof whose
// eaves are at `lid`. The faces left keep the normals they had beside the dropped ones, so panels and
// glass mirror the sky as the fuller shapes' do.
function seenFaces(loft, lid = Infinity) {
  const index = loft.getIndex(),
    position = loft.getAttribute("position");
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const corners = [];
  for (let i = 0; i < index.count; i += 3) {
    const at = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    [a, b, c].forEach((p, k) => p.fromBufferAttribute(position, at[k]));
    if (Math.min(a.y, b.y, c.y) > lid - 1e-6) continue;
    const across = b.sub(a).cross(c.sub(a)), // (twice the area, along the face's normal)
      size = across.length();
    if (size > 0.004 && across.y > -0.5 * size) corners.push(...at);
  }
  loft.setIndex(corners);
  return loft;
}

// The cheapest parked car, for a lighter preset (far-detail.js): about a dozen pixels tall at most where
// it takes over. A hull through the bumpers, the rear deck and the hood without wheel cut-outs or an
// underside, a greenhouse under a painted roof of two slopes, dark end panels, and a wheel as an outer disc and
// the upright tread that shows from its own end of the car. It keeps the full car's length, width, height and roof line.
export function parkedHull(st, profile) {
  const { min, max, poly, half, glassPoly, glassHalf, glassRing } = profile;
  const wheelbase = st.spec.wheelbase;
  const [sill] = outlineSpan(poly, wheelbase / 2); // (between the arches)
  // (a pickup's bed is filled to the top of its walls: nobody sees into it from so far)
  const bed = st.name === "pickup" ? st.glass[0][0] : min;
  const top = (x) => Math.max(outlineSpan(poly, x)[1], x < bed ? st.belt : 0);
  const bodyX = [min + 0.018, st.glass[0][0], st.glass[1][0], max - 0.018];
  const body = stations(bodyX, min, max).map((x) => section(x, sill, top(x), half(x), 0.05, true));
  const xs = glassPoly.map(([x]) => x);
  const glass = stations(xs, Math.min(...xs), Math.max(...xs)).map((x) => {
    const [low, high] = outlineSpan(glassPoly, x);
    const rows = {};
    const ring = sectionRing(low, high, glassHalf(x), glassRing, rows);
    const { foot, eave, crown } = rows;
    const at = [foot, eave, crown, 2 * crown - eave, 2 * crown - foot];
    return { x, pts: at.map((i) => ring[i]) };
  });
  const eaves = Math.max(...glass.map(({ pts }) => pts[1][1]));
  const roof = glass.filter(({ pts }) => pts[1][1] > eaves - 0.08);
  const skin = [roof[0], roof.at(-1)].map(({ x, pts }) => ({ x, pts: pts.slice(1, 4).map(([z, y]) => [z, y + 0.02]) }));
  const crease = Math.PI / 3;
  const panel = (x, low, high, width, out) => ({
    corners: [
      [x, low, -width],
      [x, low, width],
      [x, high, width],
      [x, high, -width],
    ],
    out: [out, 0, 0],
  });
  const wheels = { tire: [], rim: [] };
  const disc = (list, x, z, r, sides) => {
    const ring = Array.from({ length: sides }, (_, i) => {
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      return [x + Math.cos(a) * r, st.tire + Math.sin(a) * r, z];
    });
    for (let i = 1; i + 2 < sides; i += 2)
      list.push({ corners: [ring[0], ring[i], ring[i + 1], ring[i + 2]], out: [0, 0, z] });
  };
  for (const x of [0, wheelbase])
    for (const side of [-1, 1]) {
      const z = (side * st.spec.track) / 2;
      disc(wheels.tire, x, z + side * 0.12, st.tire * 1.06, 6);
      disc(wheels.rim, x, z + side * 0.125, st.tire * st.rimFraction * 1.2, 4);
      wheels.tire.push({
        corners: [
          [x, 0.01, z - 0.12],
          [x, 0.01, z + 0.12],
          [x, 2 * st.tire, z + 0.12],
          [x, 2 * st.tire, z - 0.12],
        ],
        out: [x > 0 ? 1 : -1, 0, 0],
      });
    }
  return {
    paint: [seenFaces(buildLoft(body, true, crease)), buildLoft(skin, false, crease)],
    glass: seenFaces(buildLoft(glass, true, crease), Math.min(...roof.map(({ pts }) => pts[1][1]))),
    // (the tires are as dark as the trim, so both take one draw)
    trim: flatQuads([
      ...wheels.tire,
      panel(max + 0.004, st.sill, st.sill + st.grilleHeight * 1.2, (st.width * st.grilleWidth) / 2, 1),
      panel(min - 0.004, st.sill, st.sill + 0.2, st.width * 0.42, -1),
      panel(min - 0.004, st.tailY - 0.06, st.tailY + 0.06, st.width * 0.42, -1),
    ]),
    rim: flatQuads(wheels.rim),
  };
}
