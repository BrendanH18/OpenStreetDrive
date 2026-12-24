// Materials and geometries may outlive an actor when another mesh or a factory cache shares them.
// Textures are managed by the modules that cache them.
const shared = new WeakSet();
const replaceableMaterials = new WeakMap();

export function shareActorResources(resources) {
  for (const resource of resources) shared.add(resource);
}

export function rememberActorMaterial(root, material) {
  let materials = replaceableMaterials.get(root);
  if (!materials) {
    materials = new Set();
    replaceableMaterials.set(root, materials);
  }
  materials.add(material);
  return material;
}

export function retireActor(root) {
  retire([root], shared);
}

// Many at once, a whole drive's (drive-stage.js), leaving what the scenes in `inUse` still draw with.
export function retireActors(roots, inUse) {
  const kept = new Set();
  for (const scene of inUse)
    scene.traverse((object) => {
      if (object.geometry) kept.add(object.geometry);
      for (const material of [object.material].flat()) if (material) kept.add(material);
    });
  retire(roots, { has: (resource) => shared.has(resource) || kept.has(resource) });
}

function retire(roots, kept) {
  const geometry = new Set();
  const materials = new Set();
  for (const root of roots) {
    root.removeFromParent();
    for (const material of replaceableMaterials.get(root) ?? []) if (!kept.has(material)) materials.add(material);
    root.traverse((object) => {
      // (every Sprite shares one geometry three.js owns: leave it for the sprites still drawn)
      if (object.geometry && !object.isSprite && !kept.has(object.geometry)) geometry.add(object.geometry);
      if (object.material) {
        for (const material of Array.isArray(object.material) ? object.material : [object.material])
          if (!kept.has(material)) materials.add(material);
      }
      // Instanced and batched meshes allocate instance attributes and textures separately from their geometry.
      if (object.isInstancedMesh || object.isBatchedMesh) object.dispose();
      if (object.isSkinnedMesh) object.skeleton.dispose();
    });
    replaceableMaterials.delete(root);
  }
  for (const resource of geometry) resource.dispose();
  for (const material of materials) material.dispose();
}
