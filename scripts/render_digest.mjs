// Hash one scene object for render parity or the actor adapter's historical --scene-digest format.
import * as THREE from "three";

export function objectDigest(object, hash, { legacy = false } = {}) {
  const add = (value) => hash.update(JSON.stringify(value));
  const fields = [
    object.name,
    object.type,
    object.children.length,
    object.position.toArray(),
    object.quaternion.toArray(),
    object.scale.toArray(),
    object.visible,
    object.castShadow,
    object.receiveShadow,
    object.renderOrder,
    object.intensity,
  ];
  if (!legacy) fields.push(object.count);
  add(fields);
  if (object.geometry) {
    for (const [name, attribute] of Object.entries(object.geometry.attributes)) {
      add([name, attribute.itemSize, attribute.normalized]);
      hash.update(Buffer.from(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength));
    }
    if (object.geometry.index) hash.update(Buffer.from(object.geometry.index.array.buffer));
    add(object.geometry.groups);
  }
  if (object.instanceMatrix) hash.update(Buffer.from(object.instanceMatrix.array.buffer));
  if (object.instanceColor) hash.update(Buffer.from(object.instanceColor.array.buffer));
  if (!legacy && object.isBatchedMesh) {
    // Each instance's pose, colour, shape and visibility (a batch's buffers hold every shape).
    const matrix = new THREE.Matrix4(),
      color = new THREE.Color();
    const instances = [];
    for (let i = 0; i < object.instanceCount; i++) {
      const visible = object.getVisibleAt(i);
      instances.push([
        visible,
        visible ? object.getGeometryIdAt(i) : -1,
        visible ? object.getMatrixAt(i, matrix).toArray() : null,
        visible && object._colorsTexture ? object.getColorAt(i, color).getHex() : null,
      ]);
    }
    add(instances);
  }
  for (const material of [object.material].flat().filter(Boolean)) {
    const settings = [
      material.type,
      material.color?.getHex(),
      material.emissive?.getHex(),
      material.emissiveIntensity,
      material.roughness,
      material.metalness,
      material.visible,
      material.opacity,
      material.transparent,
      material.depthWrite,
      material.depthTest,
      material.side,
    ];
    if (!legacy) settings.push(material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits);
    settings.push(material.map?.image?.trace);
    add(settings);
  }
}
