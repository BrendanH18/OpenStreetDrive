// The street mesh carries the dropped kerb and flared concrete through the boulevard.
// Keep the public sidewalk continuous, then pick the apron up on its garden side.
// White reversing lamps are render-only.

import * as THREE from "three";
import { apronSites } from "./street-space.js";
import { wetReflective } from "./reflection.js";
import { groundLayer, LAYER } from "./scene.js";
import { concreteTexture, glowTexture } from "./textures.js";
import { GeoBuilder } from "./geo.js";
import { snowable } from "./weather.js";

const APRON_ORDER = LAYER.curb + 1;

export function buildDriveways(map) {
  const group = new THREE.Group();
  group.name = "driveways";
  const surface = new GeoBuilder({ colors: true });
  const concrete = new THREE.Color(0xd2cdc2),
    joint = new THREE.Color(0x807b72);
  for (const { cx, cy, ux, uy, hl, hw } of apronSites(map)) {
    const slab = (from, to, color) => {
      const at = (from + to) / 2;
      surface.rect(cx + ux * at, cy + uy * at, Math.atan2(uy, ux), to - from, hw * 2, 0, color, 1.5);
    };
    slab(-hl, -hl + 0.028, joint);
    slab(-hl + 0.028, hl, concrete);
  }
  if (surface.empty) return group;
  const mesh = new THREE.Mesh(
    surface.toGeometry(),
    wetReflective(
      snowable(
        new THREE.MeshStandardMaterial({ map: concreteTexture(), vertexColors: true, roughness: 0.92 }),
        "concrete",
      ),
      0.35,
    ),
  );
  mesh.receiveShadow = true;
  mesh.name = "driveway-aprons";
  group.add(groundLayer(mesh, APRON_ORDER));
  return group;
}

// White reverse lamps at the rear of a car mesh (render/cars.js createCarMesh), lit while it backs out.
export function syncReverseLamps(mesh, vehicle, enabled = true) {
  if (!mesh) return;
  const u = mesh.userData;
  const lit = enabled && !!vehicle.reverseLamps;
  if (!u.reverseLamps) {
    if (!lit) return;
    const spec = vehicle.spec ?? u.spec;
    if (!spec) return;
    const xr = -spec.rearOverhang,
      w = spec.width;
    u.reverseLamps = [];
    for (const z of [-(w / 2 - 0.45), w / 2 - 0.45]) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture(),
          color: 0xffffff,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0.95,
        }),
      );
      sprite.position.set(xr - 0.12, u.body ? 0.78 : 0.8, z);
      sprite.scale.setScalar(0.85);
      (u.body || mesh).add(sprite);
      u.reverseLamps.push(sprite);
    }
  }
  for (const s of u.reverseLamps) s.visible = lit;
}

export const view = {
  // The apron belongs to the street even on a drive with no reversing cars.
  scenery: { order: 4, build: buildDriveways },
  // (the cars backing out are outside the fleet: sim/driveway-reversers.js)
  traffic: { order: 2, list: (world) => world.driveways?.cars, after: (mesh, car) => syncReverseLamps(mesh, car) },
};
