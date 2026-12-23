// Parked cars through BatchedMesh (see batching.js): one multi-draw per material for every parked
// car in a cell, whatever its body style. Detail uses the car's projected size.
// At a 900 px chase view the ranges below are in metres. Photo mode keeps the
// nearest level until the silhouette switch. A car's four wheels never move once parked, so they are
// two instances per car rather than four: the rear pair, and the front pair turned as it was left.
// cars.js supplies the shapes and materials, so the batched cars look exactly like the chunked ones.
import * as THREE from "three";
import { BatchCells, BatchLOD } from "./batching.js";
import { SHADOW_ONLY_LAYER } from "./lod.js";
import { merged } from "./solid.js";
import { geometryOf, solidLike } from "./solid-geometry.js";

export const PARKED_DETAIL_M = [110, 130];
export const PARKED_WHEEL_M = [12, 16];
export const PARKED_LIMITS = [PARKED_WHEEL_M, [26, 34], PARKED_DETAIL_M];

// Copies of a wheel part at one axle's ends, in the car's frame, turned by `steer` radians (a car left
// with its wheels toward the kerb: cars.js parkedSteer).
function wheelPair(part, offsets, tire, steer = 0) {
  // (one material, so the tire and rim groups are one shape here)
  return geometryOf(
    merged(
      offsets.map(([lx, lz]) => {
        const wheel = solidLike(part);
        if (steer) wheel.rotateY(steer);
        return wheel.translate(lx, tire, lz);
      }),
    ),
  );
}

// `kit`: { styleOf(car), colorOf(car)?, steerOf(car)?, style(name) -> { near, shell, distant, far(),
//   wheels, tire }, wheelOffsets, materials: { paint, glass, trim } }
//   near, shell and distant: { paint, glass, trim }, the last two with a `shadow` for the depth pass
//   far(): a lighter preset's { paint, glass, trim, shadow }, its four wheels in the trim
//   wheels: [detailed, plain, disc]. Wheels take the trim's material, so they draw with it.
// In steps (slices.js): one for each body style that has to be shaped first.
export function* batchedParkedCarSteps(cars, kit) {
  const group = new THREE.Group();
  group.name = "Parked cars";
  const instances = (group.userData.instances = new WeakMap());
  group.userData.count = cars.length;
  group.userData.batched = true;
  if (!cars.length) return group;
  const cells = new BatchCells();
  const lod = new BatchLOD(PARKED_LIMITS, { projected: true, kind: "parked", fixed: true });
  lod.name = "Parked car detail";
  const styles = new Map(),
    pairs = new Map();
  const nose = Math.max(...kit.wheelOffsets.map(([lx]) => lx));
  const axles = { front: [], rear: [] };
  for (const offset of kit.wheelOffsets) axles[offset[0] === nose ? "front" : "rear"].push(offset);
  const styleParts = (name, steer = 0) => {
    const key = `${name}|${steer}`;
    if (styles.has(key)) return styles.get(key);
    const { near, shell, distant, far, wheels, tire } = kit.style(name);
    // (cars that differ in their body or rack but not their wheels share a pair, and all of them the rear one)
    const pair = (axle, angle) =>
      wheels.map((wheel) => {
        const id = `${wheel.uuid}|${tire}|${axle}|${angle}`;
        if (!pairs.has(id)) pairs.set(id, wheelPair(wheel, axles[axle], tire, angle));
        return pairs.get(id);
      });
    // Full, simple wheels, simplified shell and silhouette.
    const parts = {};
    for (const name of ["paint", "glass", "trim"]) parts[name] = [near[name], near[name], shell[name], distant[name]];
    for (const [name, [detailed, plain, disc]] of [
      ["wheels", pair("rear", 0)],
      ["front-wheels", pair("front", steer)],
    ])
      parts[name] = [detailed, plain, disc, disc];
    parts.shadow = [shell.shadow, shell.shadow, shell.shadow, distant.shadow];
    const shapes = Object.entries(parts).map(([part, levels]) => ({
      part,
      levels,
      far: () => far()[part] ?? null, // (its wheels are in its trim)
    }));
    styles.set(key, shapes);
    return shapes;
  };
  const Y = new THREE.Vector3(0, 1, 0),
    one = new THREE.Vector3(1, 1, 1);
  const pending = [];
  for (const car of cars) {
    const shaped = styles.size;
    const parts = styleParts(kit.styleOf(car), kit.steerOf?.(car));
    if (styles.size > shaped) yield;
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(car.x, 0, -car.y),
      new THREE.Quaternion().setFromAxisAngle(Y, car.psi),
      one,
    );
    const color = new THREE.Color(kit.colorOf?.(car) ?? car.color);
    const handles = [];
    for (const { part, levels, far } of parts) {
      const shadow = part === "shadow";
      const drawn = part.endsWith("wheels") ? "trim" : part;
      const builder = cells.at(drawn, kit.materials[drawn] ?? kit.materials.trim, car.x, -car.y, {
        name: `Parked cars ${drawn}`,
        castShadow: shadow,
        receiveShadow: !shadow,
      });
      for (const shape of levels) builder.shape(shape);
      const id = builder.add(levels[0], matrix, part === "paint" ? color : null);
      handles.push({ builder, id, levels, far });
    }
    pending.push([car, handles]);
  }
  yield;
  for (const batch of cells.build(group)) if (batch.castShadow) batch.layers.set(SHADOW_ONLY_LAYER);
  for (const [car, parts] of pending) {
    const index = lod.addObject(car.x, -car.y, parts);
    instances.set(car, { lod, index });
  }
  group.add(lod);
  return group;
}
