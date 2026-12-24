// Three.js geometries of shapes built without it (solid.js), over the same arrays, and shapes like them to turn and
// merge, which is quicker without it too.
import * as THREE from "three";
import { Solid } from "./solid.js";

const SIZE = { position: 3, normal: 3, uv: 2, color: 3, aLeaf: 4 }; // how many numbers a vertex has of each

export function geometryOf({ attributes, index, groups, shaded, parts }) {
  const g = new THREE.BufferGeometry();
  for (const [name, array] of Object.entries(attributes))
    g.setAttribute(name, new THREE.BufferAttribute(array, SIZE[name]));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  for (const { start, count, materialIndex } of groups) g.addGroup(start, count, materialIndex);
  if (shaded) g.userData.shaded = true; // (its uv holds shading: car-finish.js)
  if (parts) g.userData.parts = parts;
  return g;
}

// A copy of a geometry's shape.
export function solidLike({ attributes, index }) {
  const arrays = Object.entries(attributes).map(([name, { array }]) => [name, array]);
  return new Solid(Object.fromEntries(arrays), index.array).clone();
}
