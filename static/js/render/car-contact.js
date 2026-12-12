// Soft occlusion under the chassis, with four much tighter patches where rubber meets the
// street. The wheelbase, overhang and track belong to the vehicle, including garage models.
import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { skipInMirror } from "./reflection.js";

const contacts = new WeakMap();

function contact(spec) {
  if (contacts.has(spec)) return contacts.get(spec);
  const length = spec.length + 1.5,
    width = spec.width + 1.5;
  const centre = spec.length / 2 - spec.rearOverhang;
  const cols = 192,
    rows = 112;
  const pixels = new Uint8Array(cols * rows * 4);
  for (let j = 0; j < rows; j++) {
    const z = Math.abs(((j + 0.5) / rows - 0.5) * width);
    for (let i = 0; i < cols; i++) {
      const x = ((i + 0.5) / cols - 0.5) * length;
      // A rounded rectangle with a soft edge, inset slightly from the overhangs.
      const dx = Math.max(0, Math.abs(x) - spec.length / 2 + 0.51);
      const dz = Math.max(0, z - spec.width / 2 + 0.35);
      const chassis = 0.78 * Math.exp(-4.8 * (dx * dx + dz * dz));
      const axle = Math.min(Math.abs(x + centre), Math.abs(x + centre - spec.wheelbase));
      const tire = 0.95 * Math.exp(-12 * axle ** 2 - 27 * (z - spec.track / 2) ** 2);
      pixels[(j * cols + i) * 4 + 3] = Math.round(255 * (1 - (1 - chassis) * (1 - tire)));
    }
  }
  const map = new THREE.DataTexture(pixels, cols, rows);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    // Keep pavement detail where the sun shadow and Ultra's ambient
    // occlusion already darken the space beneath the car.
    opacity: 0.83,
    depthWrite: false,
    // At several hundred metres the 2 cm lift can be below one depth step.
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -1,
  });
  const geometry = new THREE.PlaneGeometry(length, width).rotateX(-Math.PI / 2);
  shareActorResources([geometry, material]);
  const kit = { geometry, material, centre };
  contacts.set(spec, kit);
  return kit;
}

// Faces up, so it never contributes to the wet-road mirror.
export function carContact(spec) {
  const { geometry, material, centre } = contact(spec);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(centre, 0.02, 0);
  mesh.renderOrder = 1;
  return skipInMirror(mesh);
}

// One extra draw for the entire parked fleet, shared by both detail paths. Each instance
// disappears with its body when a parked car pulls out, including on a replay seek.
export function addParkedContacts(group, cars, spec) {
  if (!cars.length) return;
  const { geometry, material, centre } = contact(spec);
  const mesh = new THREE.InstancedMesh(geometry, material, cars.length);
  mesh.renderOrder = 1;
  mesh.name = "Parked tire contact";
  const offset = new THREE.Matrix4().makeTranslation(centre, 0.02, 0);
  cars.forEach((car, i) => {
    const matrix = new THREE.Matrix4().makeRotationY(car.psi).setPosition(car.x, 0, -car.y).multiply(offset);
    mesh.setMatrixAt(i, matrix);
    const handle = group.userData.instances.get(car);
    handle.contact = { mesh, i, matrix };
  });
  mesh.computeBoundingSphere();
  group.add(skipInMirror(mesh));
}
