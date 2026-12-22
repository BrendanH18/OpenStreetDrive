// The glare round a lit headlamp: a hot spot over the lens and a wide, faint halo. A projector's lens is a few
// centimetres across, so without it a car coming the other way at night looks unlit from 45 m. Trucks and buses get
// their brake lamps' glow here too. The sprites only mark where a glare goes and never draw: the traffic batches draw
// every one with the cars' brake glows (BrakeGlows in traffic-cars.js), a headlamp's for a camera in front of it.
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

// How far on the left and the right lamp of an emergency vehicle are, 0 to 1.
export function setLampGlare(glare, left, right) {
  glare?.slice(0, 2 * GLARE.length).forEach((sprite, i) => {
    sprite.material.opacity = i < GLARE.length ? left : right;
  });
}

// The middle of the lamps on each side of a lens shape, a little outside the glass: `end` is 1 for headlamps and
// -1 for brake lamps, of which one over the doors, near the middle, is left out.
const centres = new WeakMap();
function lampCentres(shape, end) {
  if (!centres.has(shape)) {
    const at = shape.getAttribute("position"),
      point = new THREE.Vector3(),
      sides = [new THREE.Box3(), new THREE.Box3()];
    for (let i = 0; i < at.count; i++) {
      point.fromBufferAttribute(at, i);
      if (end > 0 || Math.abs(point.z) > 0.3) sides[point.z < 0 ? 0 : 1].expandByPoint(point);
    }
    centres.set(
      shape,
      sides
        .filter((box) => !box.isEmpty())
        .map((box) => box.getCenter(new THREE.Vector3()).setX(end > 0 ? box.max.x + 0.06 : box.min.x - 0.1)),
    );
  }
  return centres.get(shape);
}

// Give a vehicle's headlamps their glare. An emergency vehicle's flash in turn with the siren, so each of its lamps
// has a glare of its own for syncEmergency to set (setLampGlare). A truck's or a bus's brake lamps, which are lenses
// alone (coachwork.js brakeLamp), get the glow a car's have, for syncBrakeMaterial (actor-motion.js) to set.
export function addHeadGlare(vehicle) {
  const { brake } = vehicle.userData;
  let head = null,
    stop = null;
  vehicle.traverse((part) => {
    if (part.isMesh && /^headlamp(s|-lenses)$/.test(part.name)) head = part;
    if (part.isMesh && brake?.userData?.deep && part.material === brake) stop = part;
  });
  const glows = [];
  const mark = (lens, centre, size, material) => {
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(centre);
    sprite.scale.setScalar(size);
    sprite.visible = false;
    lens.parent.add(sprite);
    glows.push(sprite);
  };
  if (head) {
    const own = Array.isArray(head.material);
    for (const centre of lampCentres(head.geometry, 1))
      for (const { size, material } of GLARE) mark(head, centre, size, own ? material.clone() : material);
  }
  if (stop) {
    const glow = new THREE.SpriteMaterial({ color: 0xff1a0a, opacity: 0 });
    for (const centre of lampCentres(stop.geometry, -1)) mark(stop, centre, 0.75, glow);
    vehicle.userData.brakeGlow = glow;
  }
  if (glows.length) vehicle.userData.glare = glows;
}
