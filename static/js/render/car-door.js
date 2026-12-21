// A parked front door. The moving panel stays centred on the simulation box.
// +X is forward toward the hinge, and the same frame fits either kerb.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { shareActorResources } from "./actor-resources.js";

const lining = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74 });
shareActorResources([lining]);

// All the small trim parts on one side of a hinge are a single draw.
function trimParts(name) {
  const parts = [];
  function block(color, x, y, z, length, height, depth, tilt = 0, rows = 1) {
    const g = new THREE.BoxGeometry(length, height, depth, 1, rows, 1);
    g.rotateZ(tilt).translate(x, y, z);
    const tint = new THREE.Color(color);
    const rgb = new THREE.BufferAttribute(new Float32Array(3 * g.attributes.position.count), 3);
    for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, tint.r, tint.g, tint.b);
    g.setAttribute("color", rgb);
    parts.push(g);
  }
  function build() {
    const mesh = new THREE.Mesh(mergeGeometries(parts), lining);
    mesh.name = name;
    mesh.receiveShadow = true;
    return mesh;
  }
  function bendParts(offset) {
    for (const g of parts) bend(g, offset);
  }
  return { block, build, bendParts };
}

// Every row gives the height on the car, the leading edge at that height and
// the inset from the outer skin. The rear jamb stays vertical in side view.
function aperture(length, depth, rows) {
  const bottom = rows[0][0],
    height = rows.at(-1)[0] - bottom;
  const g = new THREE.BoxGeometry(length, height, depth, 1, rows.length - 1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const j = Math.round((p.getY(i) / height + 0.5) * (rows.length - 1));
    const [y, front, z] = rows[j];
    p.setXYZ(i, p.getX(i) > 0 ? front : -length / 2, y - bottom - height / 2, p.getZ(i) + z);
  }
  g.computeVertexNormals();
  return g;
}

function bend(g, offset) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + offset(p.getY(i)));
  g.computeVertexNormals();
}

// `fit`: the parked car's own body (car-body.js doorFit).
export function frontDoor({ length, width, side, carWidth, fit, paint, glass, trim }) {
  const { bottom, belt } = fit;
  const group = new THREE.Group(),
    swing = new THREE.Group();
  const half = length / 2,
    skin = width / 2;
  const h = belt - bottom;
  const panel = new THREE.Mesh(new THREE.BoxGeometry(length, h, width), paint);
  panel.name = "door-panel";
  panel.position.y = bottom + h / 2;
  // Recess the painted skin on the inside to make room for the door card.
  const p = panel.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, side * skin * (p.getZ(i) * side < 0 ? -0.5 : 0.88));
  const centre = 2.1 - half;
  const rear = -half + 0.032;
  // Leave a frame on both axes, behind the leaning windshield pillar. (A coupe's pillar runs so far back
  // that its window ends below the roof.)
  const pillarAt = (y) => Math.min(half - 0.032, fit.pillarX(y + 0.018) - centre - 0.024);
  let top = fit.roof - 0.024;
  while (top > belt + 0.15 && pillarAt(top) < rear + 0.12) top -= 0.01;
  const front = pillarAt(belt),
    tip = pillarAt(top);
  // Inset the top of the moving frame as far as the thickness of the
  // simulated panel allows. The fixed opening follows the full body taper.
  const lean = side * Math.max(0, skin - 0.029);
  const window = new THREE.Mesh(
    aperture(length - 0.064, 0.018, [
      [belt, front, lean],
      [top, tip, -lean],
    ]),
    glass,
  );
  window.name = "door-window";
  window.position.y = (top + belt) / 2;
  swing.add(panel, window);
  const card = trimParts("door-lining");
  const seal = 0x171c23;
  const bar = (x0, y0, x1, y1) =>
    card.block(
      seal,
      (x0 + x1) / 2,
      (y0 + y1) / 2,
      0,
      Math.hypot(x1 - x0, y1 - y0) + 0.02,
      0.04,
      0.05,
      Math.atan2(y1 - y0, x1 - x0),
    );
  bar(rear, belt, rear, top);
  bar(rear, top, tip, top);
  bar(tip, top, front, belt);
  card.block(seal, 0, belt, 0, length - 0.01, 0.042, 0.05);
  // Only the seal follows the pane. The tall door card comes almost up
  // to the belt but must stay flat against the inner face of the paint.
  card.bendParts((y) => lean * (1 - 2 * THREE.MathUtils.clamp((y - belt) / (top - belt), 0, 1)));
  // A padded interior with a pull, a silver latch, a lower pocket and an
  // edge reflector. Keep the entire assembly inside the swept door width.
  const inset = (color, x, y, w, dy, depth) =>
    card.block(
      color,
      x * length,
      bottom + y * h,
      (-side * skin * (0.46 + depth)) / 2,
      w * length,
      dy * h,
      (depth - 0.46) * skin,
    );
  inset(0x222831, 0, 0.5, 0.95, 0.94, 0.64);
  inset(0x49505c, -0.02, 0.65, 0.82, 0.38, 0.77);
  inset(0x121922, -0.01, 0.49, 0.7, 0.1, 1);
  inset(0x10161c, 0.04, 0.24, 0.65, 0.21, 0.77);
  inset(0x373d45, 0.04, 0.19, 0.7, 0.17, 0.96);
  inset(0xc6ced5, 0.22, 0.77, 0.14, 0.045, 0.94);
  inset(0xad241d, -0.405, 0.16, 0.095, 0.061, 0.85);
  card.block(0xc7ced2, -length * 0.28, belt - 0.14, side * skin * 0.91, 0.15, 0.029, skin * 0.18);
  const liningMesh = card.build();
  swing.add(liningMesh);
  panel.castShadow = liningMesh.castShadow = true;
  panel.receiveShadow = true;

  // An individual dark recess covers the closed skin on the parked batch.
  // The headrest and seat are silhouetted against its warm light after dusk.
  const shoulder = belt - 0.065,
    foot = belt + 0.075;
  const insetAt = (y) => fit.glassZ(centre + rear + 0.08, y) + 0.025 - carWidth / 2;
  const inner = side * insetAt(foot),
    upper = side * insetAt(top);
  const revealAt = (y) =>
    y < foot
      ? inner * THREE.MathUtils.clamp((y - shoulder) / (foot - shoulder), 0, 1)
      : THREE.MathUtils.lerp(inner, upper, (y - foot) / (top - foot));
  const opening = new THREE.Mesh(
    aperture(length - 0.02, 0.025, [
      [bottom, half - 0.01, 0],
      [shoulder, half - 0.01, 0],
      [foot, pillarAt(foot), inner],
      [top, tip, upper],
    ]),
    trim,
  );
  opening.name = "door-opening";
  opening.position.set(centre, (top + bottom) / 2, side * (carWidth / 2 + 0.015));
  const reveal = trimParts("door-reveal");
  reveal.block(0x0d1015, 0, -(top - bottom) / 2 + 0.025, side * 0.018, length, 0.05, 0.016);
  reveal.block(0x393e45, -0.135 * length, bottom + 0.2 - opening.position.y, side * 0.022, 0.56 * length, 0.145, 0.018);
  reveal.block(
    0x303741,
    -0.38 * length,
    bottom + h * 0.63 - opening.position.y,
    side * 0.026,
    0.135 * length,
    h * 0.92,
    0.019,
    0.18,
    10,
  );
  reveal.block(0x272e37, -0.41 * length, belt + 0.085 - opening.position.y, side * 0.023, 0.115 * length, 0.15, 0.03);
  const seat = reveal.build();
  bend(seat.geometry, (y) => revealAt(y + opening.position.y));
  opening.add(seat);
  group.add(opening, swing);
  group.userData.swing = swing;
  group.userData.opening = opening;
  return group;
}
