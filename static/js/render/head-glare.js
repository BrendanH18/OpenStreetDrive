// The glare round a lit headlamp: a hot spot over the lens and a wide, faint halo. A projector's lens is a few
// centimetres across, so without it a car coming the other way at night looks unlit from 45 m. The sprites
// here only mark where a glare goes and never draw: the traffic batches draw every one with the brake glows
// (BrakeGlows in traffic-cars.js), for a camera in front of the vehicle.
import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { glowTexture } from "./textures.js";

const GLARE = [
  { size: 0.4, strength: 5 },
  { size: 1.8, strength: 0.25 },
].map(({ size, strength }) => ({
  size,
  material: new THREE.SpriteMaterial({
    map: glowTexture(),
    color: new THREE.Color(1, 0.95, 0.87).multiplyScalar(strength),
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0,
  }),
}));
for (const { material } of GLARE) material.userData.beam = true; // (it shines ahead of the vehicle only)
shareActorResources(GLARE.map(({ material }) => material));

// `level`: how far on the traffic's headlamps are, 0 to 1 (headlampLevel).
export function setHeadGlare(level) {
  for (const { material } of GLARE) material.opacity = level;
}

// The middle of the lamps on each side of a lens shape, at the front of the glass.
const centres = new WeakMap();
function lampCentres(shape) {
  if (!centres.has(shape)) {
    const at = shape.getAttribute("position"),
      point = new THREE.Vector3(),
      sides = [new THREE.Box3(), new THREE.Box3()];
    for (let i = 0; i < at.count; i++) sides[point.fromBufferAttribute(at, i).z < 0 ? 0 : 1].expandByPoint(point);
    centres.set(
      shape,
      sides.filter((box) => !box.isEmpty()).map((box) => box.getCenter(new THREE.Vector3()).setX(box.max.x + 0.06)),
    );
  }
  return centres.get(shape);
}

// Give a vehicle's headlamps their glare. (An emergency vehicle's flash in turn with the siren: they go without.)
export function addHeadGlare(vehicle) {
  let lens = null;
  vehicle.traverse((part) => {
    if (part.isMesh && /^headlamp(s|-lenses)$/.test(part.name) && !Array.isArray(part.material)) lens = part;
  });
  if (!lens) return;
  vehicle.userData.glare = lampCentres(lens.geometry).flatMap((centre) =>
    GLARE.map(({ size, material }) => {
      const sprite = new THREE.Sprite(material);
      sprite.position.copy(centre);
      sprite.scale.setScalar(size);
      sprite.visible = false;
      lens.parent.add(sprite);
      return sprite;
    }),
  );
}
