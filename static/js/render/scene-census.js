// A count of what a scene graph holds and what it would cost to draw, from the graph alone (no
// renderer): objects by kind, the meshes that are visible, cast shadows or are transparent, the
// instances and triangles behind them, and the distinct geometries, materials and textures. Two
// censuses taken before and after a change (or a few minutes apart on one drive) say what was
// added: censusDiff. Read-only.
import { materialTextures } from "./gpu-memory.js";

// Visibility is inherited. Layers apply only to the object itself.
export function visibleInTree(object) {
  if (object.layers.mask === 0) return false;
  for (let o = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

// The triangles one draw of a mesh's geometry holds (its draw range, indexed or not).
export function geometryTriangles(geometry) {
  if (!geometry) return 0;
  const total = geometry.index ? geometry.index.count : (geometry.attributes?.position?.count ?? 0);
  const { start = 0, count = Infinity } = geometry.drawRange ?? {};
  const end = Math.min(total, start + count);
  return Math.max(0, Math.floor((end - Math.max(0, start)) / 3));
}

// Three sets the geometry's capacity on its first draw. Before then, read the instanced attribute.
export function meshInstances(object) {
  if (object.isInstancedMesh) return object.count;
  const geometry = object.geometry;
  if (!geometry?.isInstancedBufferGeometry) return null;
  let capacity = geometry._maxInstanceCount;
  if (capacity === undefined) {
    for (const attribute of Object.values(geometry.attributes)) {
      const data = attribute.isInterleavedBufferAttribute ? attribute.data : attribute;
      if (data.isInstancedBufferAttribute || data.isInstancedInterleavedBuffer) {
        capacity = data.count * data.meshPerAttribute;
        break;
      }
    }
  }
  const count = Math.min(geometry.instanceCount, capacity ?? Infinity);
  return Number.isFinite(count) ? count : 0;
}

// Use the live slots before camera culling. Deleted slots can leave holes between active ids.
function batchTriangles(batch) {
  let triangles = 0;
  const range = {};
  for (const { active, visible, geometryIndex } of batch._instanceInfo)
    if (active && visible) triangles += Math.floor(batch.getGeometryRangeAt(geometryIndex, range).count / 3);
  return triangles;
}

export function sceneCensus(scene) {
  const census = {
    objects: 0,
    meshes: 0,
    visible_meshes: 0,
    instanced: 0,
    batched: 0,
    skinned: 0,
    sprites: 0,
    lines: 0,
    points: 0,
    lights: 0,
    shadow_lights: 0,
    lods: 0,
    shadow_casters: 0,
    transparent_meshes: 0,
    instances: 0,
    triangles: 0,
    geometries: 0,
    materials: 0,
    textures: 0,
  };
  const geometries = new Set(),
    materials = new Set(),
    textures = new Set();
  scene.traverse((object) => {
    census.objects++;
    if (object.isLight) {
      census.lights++;
      if (object.castShadow) census.shadow_lights++;
    }
    if (object.isLOD) census.lods++;
    if (object.isSprite) census.sprites++;
    if (object.isLine) census.lines++;
    if (object.isPoints) census.points++;
    if (object.geometry) geometries.add(object.geometry);
    let transparent = false;
    if (object.material)
      for (const material of [object.material].flat()) {
        if (!material) continue;
        if (material.transparent) transparent = true;
        if (materials.has(material)) continue;
        materials.add(material);
        materialTextures(material, textures);
      }
    if (!object.isMesh) return;
    census.meshes++;
    if (object.isSkinnedMesh) census.skinned++;
    const copies = meshInstances(object);
    if (copies !== null) {
      census.instanced++;
      census.instances += copies;
    } else if (object.isBatchedMesh) {
      census.batched++;
      census.instances += object.instanceCount;
    }
    if (!visibleInTree(object)) return;
    census.visible_meshes++;
    if (transparent) census.transparent_meshes++;
    if (object.castShadow) census.shadow_casters++;
    if (object.isBatchedMesh) census.triangles += batchTriangles(object);
    else census.triangles += geometryTriangles(object.geometry) * (copies ?? 1);
  });
  census.geometries = geometries.size;
  census.materials = materials.size;
  census.textures = textures.size;
  return census;
}

// What changed from one census to another: every count that differs, as after minus before. An
// empty object means nothing changed.
export function censusDiff(before, after) {
  const diff = {};
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    const delta = (after?.[key] ?? 0) - (before?.[key] ?? 0);
    if (delta !== 0) diff[key] = delta;
  }
  return diff;
}

// The census under each top-level object of the scene, the one with the most triangles first.
export function censusByRoot(scene, { top = 0 } = {}) {
  const rows = scene.children
    .map((root) => ({ root: root.name || root.type, ...sceneCensus(root) }))
    .filter((row) => row.meshes || row.lights || row.sprites || row.lines || row.points);
  rows.sort((a, b) => b.triangles - a.triangles || b.meshes - a.meshes);
  return top > 0 ? rows.slice(0, top) : rows;
}
