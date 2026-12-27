import * as THREE from "three";
import { rollWheels, syncBrakeMaterial, syncHeadMaterial } from "./actor-motion.js";
import { shareActorResources } from "./actor-resources.js";

export const headlampTemplate = new THREE.MeshStandardMaterial({
  color: 0xdfe6ee,
  emissive: 0xfff1dc,
  emissiveIntensity: 0.6,
  roughness: 0.1,
  metalness: 0.4,
});

export function syncCommercialVehicle(mesh, vehicle, dt, lightsOn, replay, radius) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  syncHeadMaterial(u.head, lightsOn);
  syncBrakeMaterial(u, vehicle, dt, lightsOn, replay);
  rollWheels(u, vehicle, dt, radius);
  return u;
}

// Each fleet keeps its own cache so matching destinations can be lit independently.
export function destination(signs, text) {
  if (signs.has(text)) return signs.get(text);
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#050505";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#ffb21e";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  let size = 44;
  ctx.font = `bold ${size}px sans-serif`;
  while (ctx.measureText(text).width > c.width - 24 && size > 18) ctx.font = `bold ${--size}px sans-serif`;
  ctx.fillText(text, c.width / 2, c.height / 2 + 2, c.width - 24);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    emissive: 0xffffff,
    emissiveMap: texture,
    emissiveIntensity: 1.4,
    roughness: 0.4,
  });
  shareActorResources([material]);
  signs.set(text, material);
  return material;
}
