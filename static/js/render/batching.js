// Scenery and traffic drawn through BatchedMesh: every instance of every shape that shares a
// material, across a wide cell (BatchCells) and every detail level, in one multi-draw call per pass.
// BatchedMesh culls each instance against the camera's frustum on its own, and BatchLOD swaps an
// instance's shape with its distance from the camera, so a batch needs no THREE.LOD per chunk.
//
// Without WEBGL_multi_draw Three draws a BatchedMesh one instance at a time, which is far more draw
// calls than the instanced chunks it replaces. SceneView records whether the extension exists
// (setMultiDraw) before the scenery is built, and builders keep their instanced layout without it.
import * as THREE from "three";
import { detailLevel } from "./lod.js";
import { usesSceneFog } from "./pass-culling.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// A mirror's oblique projection clips at the road, but loses the normal
// far plane. Use the same view with a fog-limited frustum for the instance
// list only. Three still draws with the real camera, and onBeforeShadow
// builds a separate list for the light.
export class SceneBatch extends THREE.BatchedMesh {
  // Each instance's bounding sphere in the batch's own space (x, y, z, radius), worked out when its
  // matrix or shape changes rather than again for every camera.
  bounds = null;
  bounded = null; // 1 where an instance's entry in `bounds` is up to date

  onBeforeRender(renderer, scene, camera, geometry, material, group) {
    const frustum = camera.instanceCamera && usesSceneFog(material) ? camera.instanceCamera : camera;
    super.onBeforeRender(renderer, scene, frustum, geometry, material, group);
  }

  // Three's own version of this culls each instance through shared Matrix4, Vector3 and Sphere objects.
  // Their fields hold boxed numbers, so it leaves megabytes of garbage a frame at a city's instance
  // counts. This one gives the same draws in the same order from typed arrays. What the app does not use
  // (sorting, array cameras, wireframes) still goes to Three.
  _updateDrawParameters(camera, geometry, material, drawFormat = "multiDraw") {
    if (
      drawFormat !== "multiDraw" ||
      this.sortObjects ||
      !this.perObjectFrustumCulled ||
      camera.isArrayCamera ||
      material.wireframe
    )
      return super._updateDrawParameters(camera, geometry, material, drawFormat);
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld);
    frustumOf.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth);
    for (let p = 0; p < 6; p++) {
      const { normal, constant } = frustumOf.planes[p];
      planes[p * 4] = normal.x;
      planes[p * 4 + 1] = normal.y;
      planes[p * 4 + 2] = normal.z;
      planes[p * 4 + 3] = constant;
    }
    const instances = this._instanceInfo,
      shapes = this._geometryInfo,
      starts = this._multiDrawStarts,
      counts = this._multiDrawCounts,
      indirect = this._indirectTexture.image.data,
      index = geometry.getIndex(),
      bytes = index === null ? 1 : index.array.BYTES_PER_ELEMENT;
    if (this.bounded?.length !== this.maxInstanceCount) {
      this.bounds = new Float64Array(this.maxInstanceCount * 4);
      this.bounded = new Uint8Array(this.maxInstanceCount);
    }
    const { bounds, bounded } = this;
    let drawn = 0;
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      if (!instance.visible || !instance.active) continue;
      if (bounded[i] === 0) this.boundInstance(i, instance.geometryIndex);
      const x = bounds[i * 4],
        y = bounds[i * 4 + 1],
        z = bounds[i * 4 + 2],
        outside = -bounds[i * 4 + 3];
      let seen = true;
      for (let p = 0; p < 24 && seen; p += 4)
        seen = !(planes[p] * x + planes[p + 1] * y + planes[p + 2] * z + planes[p + 3] < outside);
      if (!seen) continue;
      const shape = shapes[instance.geometryIndex];
      starts[drawn] = shape.start * bytes;
      counts[drawn] = shape.count;
      indirect[drawn++] = i;
    }
    this._indirectTexture.needsUpdate = true;
    this._multiDrawCount = drawn;
    this._mergedDrawCount = 0;
    this._multiDrawBytesPerElement = bytes;
    this._visibilityChanged = false;
  }

  boundInstance(i, shape) {
    this.getMatrixAt(i, clip);
    const { center, radius } = this.getBoundingSphereAt(shape, sphere).applyMatrix4(clip);
    this.bounds[i * 4] = center.x;
    this.bounds[i * 4 + 1] = center.y;
    this.bounds[i * 4 + 2] = center.z;
    this.bounds[i * 4 + 3] = radius;
    this.bounded[i] = 1;
  }

  addInstance(shape) {
    const i = super.addInstance(shape);
    if (this.bounded) this.bounded[i] = 0;
    return i;
  }

  setMatrixAt(i, matrix) {
    if (this.bounded) this.bounded[i] = 0;
    return super.setMatrixAt(i, matrix);
  }

  setGeometryIdAt(i, shape) {
    if (this.bounded) this.bounded[i] = 0;
    return super.setGeometryIdAt(i, shape);
  }

  setGeometryAt(shape, geometry) {
    this.bounded = null; // (any instance may draw it)
    return super.setGeometryAt(shape, geometry);
  }
}

const clip = new THREE.Matrix4(),
  frustumOf = new THREE.Frustum(),
  sphere = new THREE.Sphere(),
  planes = new Float64Array(24);

let multiDraw = false;

// Record whether this renderer can draw a batch in one call (or force it with a boolean, as the
// renderer tests do to cover both layouts). Returns the answer.
export function setMultiDraw(renderer) {
  multiDraw = typeof renderer === "boolean" ? renderer : !!renderer?.extensions?.has?.("WEBGL_multi_draw");
  return multiDraw;
}

export const multiDrawAvailable = () => multiDraw;

// One geometry per material group, sharing the source's attributes (a wheel's tire and rim, say).
export function splitGroups(geometry) {
  if (!geometry.groups.length) return [geometry];
  const index = geometry.getIndex();
  return geometry.groups.map(({ start, count }) => {
    const part = new THREE.BufferGeometry();
    if (index) {
      for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
      part.setIndex(new THREE.BufferAttribute(index.array.slice(start, start + count), 1));
    } else {
      for (const [name, attribute] of Object.entries(geometry.attributes)) {
        const { itemSize, normalized } = attribute;
        const array = new attribute.array.constructor(count * itemSize);
        for (let i = 0; i < count; i++)
          for (let k = 0; k < itemSize; k++) array[i * itemSize + k] = attribute.getComponent(start + i, k);
        part.setAttribute(name, new THREE.BufferAttribute(array, itemSize, normalized));
      }
    }
    return part;
  });
}

// Every geometry in a batch needs the same attributes and the same indexing. Keep the attributes
// all of them share (with matching item sizes), and give unindexed shapes a trivial index when any
// shape is indexed. The returned views share the source buffers.
export function harmonize(geometries) {
  const common = Object.entries(geometries[0].attributes)
    .filter(([name, a]) =>
      geometries.every((g) => {
        const other = g.getAttribute(name);
        return other && other.itemSize === a.itemSize && other.normalized === a.normalized;
      }),
    )
    .map(([name]) => name);
  const indexed = geometries.some((g) => g.getIndex());
  return geometries.map((g) => {
    const view = new THREE.BufferGeometry();
    for (const name of common) view.setAttribute(name, g.getAttribute(name));
    let index = g.getIndex();
    if (!index && indexed) {
      const n = g.getAttribute("position").count;
      const array = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
      for (let i = 0; i < n; i++) array[i] = i;
      index = new THREE.BufferAttribute(array, 1);
    }
    if (index) view.setIndex(index);
    return view;
  });
}

// A view of `geometry` with exactly the attributes and indexing of a batch's own geometry, so it can
// join that batch, or null when it lacks one of them (or the batch is unindexed and it is not).
export function conform(target, geometry) {
  const view = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(target.attributes)) {
    const other = geometry.getAttribute(name);
    if (!other || other.itemSize !== a.itemSize || other.normalized !== a.normalized) return null;
    view.setAttribute(name, other);
  }
  let index = geometry.getIndex();
  if (!target.getIndex()) return index ? null : view;
  if (!index) {
    const n = geometry.getAttribute("position").count;
    const array = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
    for (let i = 0; i < n; i++) array[i] = i;
    index = new THREE.BufferAttribute(array, 1);
  }
  view.setIndex(index);
  return view;
}

// One opaque caster per street fixture. The colour passes need separate
// materials, but a lamp or signal can be culled and drawn whole for depth.
export function shadowGeometry(parts) {
  const views = harmonize(parts);
  for (const view of views) {
    for (const name of Object.keys(view.attributes)) if (name !== "position") view.deleteAttribute(name);
  }
  return mergeGeometries(views);
}

// Collects the instances of one material, then builds a BatchedMesh sized exactly for them.
export class BatchBuilder {
  constructor(material, { name = "", castShadow = false, receiveShadow = true } = {}) {
    this.material = material;
    this.options = { name, castShadow, receiveShadow };
    this.shapes = new Map(); // source geometry -> slot
    this.instances = [];
  }

  // A shape this batch can draw; returns its slot. Geometry null means "draw nothing".
  shape(geometry) {
    if (!geometry) return -1;
    let slot = this.shapes.get(geometry);
    if (slot === undefined) {
      slot = this.shapes.size;
      this.shapes.set(geometry, slot);
    }
    return slot;
  }

  // Queue an instance; returns its instance id in the built batch.
  add(geometry, matrix, color = null) {
    return this.instances.push({ slot: this.shape(geometry), matrix, color }) - 1;
  }

  get empty() {
    return this.instances.length === 0;
  }

  build() {
    if (this.batch) return this.batch;
    if (this.empty) return null;
    const sources = [...this.shapes.keys()];
    const views = harmonize(sources);
    let vertices = 0,
      indices = 0;
    for (const view of views) {
      vertices += view.getAttribute("position").count;
      indices += view.getIndex()?.count ?? 0;
    }
    const batch = new SceneBatch(this.instances.length, vertices, Math.max(indices, 1), this.material);
    batch.name = this.options.name;
    batch.castShadow = this.options.castShadow;
    batch.receiveShadow = this.options.receiveShadow;
    // Opaque scenery needs no per-pass depth sort; culling is enough (as the instanced chunks did).
    batch.sortObjects = false;
    const ids = views.map((view) => batch.addGeometry(view));
    batch.userData.geometryIds = new Map(sources.map((source, i) => [source, ids[i]]));
    for (const { slot, matrix, color } of this.instances) {
      // A shape-less instance (a part with no distant level, say) starts on the first shape, hidden.
      const id = batch.addInstance(ids[Math.max(0, slot)]);
      batch.setMatrixAt(id, matrix);
      if (color) batch.setColorAt(id, color);
      if (slot < 0) batch.setVisibleAt(id, false);
    }
    batch.computeBoundingBox();
    batch.computeBoundingSphere();
    batch.matrixAutoUpdate = false;
    this.instances.length = 0;
    this.batch = batch;
    return batch;
  }
}

// Builders keyed by material and a coarse ground cell. A cell keeps the per-instance culling work
// to the batches the camera can see (the renderer culls a whole batch by its bounds first), while
// one cell still covers several of the old instanced chunks. Every instance is culled on its own
// either way. Centre the grid on the map origin. The 4 km span also covers most streets that
// continue past the survey, so short extensions don't duplicate every car and tree shape.
export const BATCH_CELL_M = 4000;
export class BatchCells {
  constructor(cell = BATCH_CELL_M) {
    this.cell = cell;
    this.builders = new Map();
  }

  // x, z in Three's ground plane.
  at(key, material, x, z, options) {
    const id = `${key}|${Math.round(x / this.cell)},${Math.round(z / this.cell)}`;
    let builder = this.builders.get(id);
    if (!builder) {
      builder = new BatchBuilder(material, options);
      this.builders.set(id, builder);
    }
    return builder;
  }

  // Build every batch into `group`; returns the batches.
  build(group) {
    const batches = [];
    for (const builder of this.builders.values()) {
      const batch = builder.build();
      if (!batch) continue;
      group.add(batch);
      batches.push(batch);
    }
    return batches;
  }
}

// Per-instance detail by distance. Each object is a point with parts; each part names one batch
// instance and a geometry for every level (null hides it at that level). Levels change where the
// distance crosses `limits[k] = [inward, outward]`: an object farther than `outward` leaves level k
// for k + 1, and comes back once it is nearer than `inward`, so detail does not flicker. In photo
// mode the closest level reaches the last limit.
export class BatchLOD extends THREE.Object3D {
  constructor(limits, { projected = false } = {}) {
    super();
    this.projected = projected;
    this.isLOD = true; // SceneView updates it once a frame from the viewing camera (addScenery)
    this.autoUpdate = false;
    this.baseLimits = limits.map((pair) => [...pair]);
    this.setDetailScale(1);
    this.objects = [];
    this.last = new THREE.Vector3(Infinity, Infinity, Infinity);
  }

  setDetailScale(scale) {
    this.limits = this.baseLimits.map(([inward, outward]) => [inward * scale, outward * scale]);
    this.lastPhoto = null; // force an update even when the camera has not moved
  }

  levelCounts() {
    const counts = Array(this.limits.length + 1).fill(0);
    for (const object of this.objects) if (!object.hidden) counts[object.level]++;
    return counts;
  }

  // x, z in Three's ground plane. `parts`: [{ batch, id, levels: [geometry | null, ...] }], or
  // { builder, id, levels } once the builder has built its batch.
  addObject(x, z, parts) {
    for (const part of parts) {
      part.batch ??= part.builder.batch;
      delete part.builder;
      const geometries = part.batch.userData.geometryIds;
      part.ids = part.levels.map((g) => (g ? geometries.get(g) : -1));
    }
    this.lastPhoto = null;
    return this.objects.push({ x, z, parts, level: 0, hidden: false }) - 1;
  }

  // Hide an object at every level (a parked car pulling out), or bring it back.
  setHidden(index, hidden) {
    const object = this.objects[index];
    if (!object || object.hidden === hidden) return;
    object.hidden = hidden;
    this.apply(object);
  }

  apply(object) {
    for (const { batch, id, ids } of object.parts) {
      const geometry = ids[Math.min(object.level, ids.length - 1)];
      const visible = !object.hidden && geometry >= 0;
      if (visible && batch.getGeometryIdAt(id) !== geometry) batch.setGeometryIdAt(id, geometry);
      if (batch.getVisibleAt(id) !== visible) batch.setVisibleAt(id, visible);
    }
  }

  levelFor(object, d2, photoMode) {
    return detailLevel(object.level, d2, this.limits, photoMode);
  }

  update(camera, photoMode = false, projection = 1) {
    const p = camera.position;
    const scale = this.projected ? projection : 1;
    // Small camera moves cannot carry an object across a limit's hysteresis band.
    if (this.lastPhoto === photoMode && this.lastScale === scale && p.distanceToSquared(this.last) < 0.25) return;
    this.lastScale = scale;
    this.last.copy(p);
    this.lastPhoto = photoMode;
    for (const object of this.objects) {
      const dx = object.x - p.x,
        dz = object.z - p.z;
      const level = this.levelFor(object, (dx * dx + dz * dz + p.y * p.y) / (scale * scale), photoMode);
      if (level === object.level) continue;
      object.level = level;
      if (!object.hidden) this.apply(object);
    }
  }
}

const IDENTITY = new THREE.Matrix4();

// Merge a group's static, world-space child meshes (the road layers and building walls of every
// chunk, say) into one BatchedMesh per material and render state. Each source mesh becomes one
// instance, so the chunk is still the culling unit, but a material costs one draw per pass instead
// of one per chunk in view. Only plain meshes qualify: one material, an identity transform that
// never updates, no children and no per-object render hooks; anything else stays as it was. The
// sources' geometry is copied into the batch and released. Returns the group.
export function batchStaticMeshes(group) {
  if (!multiDraw) return group;
  group.updateMatrixWorld(true);
  if (!group.matrixWorld.equals(IDENTITY)) return group;
  const sets = new Map();
  for (const mesh of group.children) {
    if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh) continue;
    if (Array.isArray(mesh.material) || mesh.matrixAutoUpdate || !mesh.visible || mesh.children.length) continue;
    if (!mesh.matrix.equals(IDENTITY) || mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) continue;
    if (Object.keys(mesh.geometry.morphAttributes).length || mesh.geometry.groups.length > 1) continue;
    const key = [
      mesh.material.id,
      mesh.renderOrder,
      mesh.castShadow,
      mesh.receiveShadow,
      mesh.layers.mask,
      mesh.frustumCulled,
    ].join("|");
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(mesh);
  }
  for (const meshes of sets.values()) {
    if (meshes.length < 2) continue;
    const [first] = meshes;
    const builder = new BatchBuilder(first.material, {
      name: first.name || `${group.name || "Static"} batch`,
      castShadow: first.castShadow,
      receiveShadow: first.receiveShadow,
    });
    for (const mesh of meshes) builder.add(mesh.geometry, IDENTITY);
    const batch = builder.build();
    batch.renderOrder = first.renderOrder;
    batch.layers.mask = first.layers.mask;
    batch.frustumCulled = first.frustumCulled;
    batch.userData.sources = meshes.length;
    // Static instances never change shape. Disposing a source does not free
    // its attribute arrays while the geometry is still a key in this map.
    batch.userData.geometryIds.clear();
    const at = group.children.indexOf(first);
    for (const mesh of meshes) mesh.removeFromParent();
    const kept = new Set(group.children.map((o) => o.geometry));
    for (const mesh of meshes) if (!kept.has(mesh.geometry)) mesh.geometry.dispose();
    // Keep the batch where its first source was, so draw order among equal render orders holds.
    group.add(batch);
    group.children.splice(group.children.length - 1, 1);
    group.children.splice(Math.min(at, group.children.length), 0, batch);
  }
  return group;
}

// Merge a group's instanced chunk meshes that draw the same shape with the same material into one
// instanced mesh: tiny map-wide props (street-name plates and their posts, say) gain nothing from
// chunk culling, but every chunk in view costs a draw. Meshes merge when their geometries are the
// same object, or the same kind of built-in shape with the same parameters and the same non-instanced
// attributes, and their render state matches; their instanced attributes, transforms (world space)
// and colours are concatenated in order. Works with or without multi-draw. Returns the group.
export function mergeInstancedChunks(group) {
  group.updateMatrixWorld(true);
  const sets = new Map();
  for (const mesh of group.children) {
    if (!mesh.isInstancedMesh || mesh.isBatchedMesh || Array.isArray(mesh.material) || mesh.children.length) continue;
    if (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender || mesh.morphTexture) continue;
    const g = mesh.geometry;
    const shape = g.parameters ? `${g.type}:${JSON.stringify(g.parameters)}` : `#${g.id}`;
    const attributes = Object.entries(g.attributes)
      .map(([name, a]) => `${name}/${a.itemSize}/${a.isInstancedBufferAttribute ? "i" : "v"}`)
      .sort()
      .join(",");
    const key = [
      shape,
      attributes,
      g.index ? "indexed" : "flat",
      mesh.material.id,
      mesh.renderOrder,
      mesh.castShadow,
      mesh.receiveShadow,
      mesh.layers.mask,
      mesh.frustumCulled,
      !!mesh.instanceColor,
    ].join("|");
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(mesh);
  }
  const m = new THREE.Matrix4();
  for (const meshes of sets.values()) {
    if (meshes.length < 2) continue;
    const [first] = meshes;
    const count = meshes.reduce((n, mesh) => n + mesh.count, 0);
    const shared = meshes.every((mesh) => mesh.geometry === first.geometry);
    const geometry = shared ? first.geometry : first.geometry.clone();
    if (!shared) {
      for (const [name, attribute] of Object.entries(first.geometry.attributes)) {
        if (!attribute.isInstancedBufferAttribute) continue;
        const { itemSize } = attribute;
        const array = new attribute.array.constructor(count * itemSize);
        let offset = 0;
        for (const mesh of meshes) {
          const source = mesh.geometry.getAttribute(name);
          array.set(source.array.subarray(0, mesh.count * itemSize), offset);
          offset += mesh.count * itemSize;
        }
        geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, itemSize, attribute.normalized));
      }
    }
    const merged = new THREE.InstancedMesh(geometry, first.material, count);
    merged.name = first.name;
    merged.castShadow = first.castShadow;
    merged.receiveShadow = first.receiveShadow;
    merged.renderOrder = first.renderOrder;
    merged.layers.mask = first.layers.mask;
    merged.frustumCulled = first.frustumCulled;
    merged.matrixAutoUpdate = false;
    let i = 0;
    for (const mesh of meshes) {
      for (let k = 0; k < mesh.count; k++, i++) {
        merged.setMatrixAt(i, mesh.getMatrixAt(k, m).premultiply(mesh.matrixWorld));
        if (mesh.instanceColor) merged.setColorAt(i, mesh.getColorAt(k, new THREE.Color()));
      }
    }
    merged.computeBoundingSphere();
    const at = group.children.indexOf(first);
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.dispose(); // the instance buffers
      if (!shared && mesh.geometry !== geometry) mesh.geometry.dispose();
    }
    group.add(merged);
    group.children.splice(group.children.length - 1, 1);
    group.children.splice(Math.min(at, group.children.length), 0, merged);
  }
  return group;
}

// Merge a static prop's meshes (a barricade's rails, legs, signs and cones, say) into one
// mesh per material and render state, baked into the root's own frame: a prop built from dozens of
// boxes then costs a draw per material instead of one per box. Only plain meshes merge: one material,
// no children, no per-object render hooks or morphs, visible all the way up to the root, and not
// kept by `keep(mesh)` (a part something animates); everything else stays as it was. Call it before
// the prop is first drawn: the sources' geometry (which may be shared with other props) is left alone
// and, never drawn, never reaches the GPU. Works with or without multi-draw. Returns the root.
export function mergeByMaterial(root, { keep = () => false } = {}) {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const sets = new Map();
  root.traverse((mesh) => {
    if (mesh === root || !mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh) return;
    if (Array.isArray(mesh.material) || mesh.children.length || keep(mesh)) return;
    if (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender || mesh.morphTargetInfluences) return;
    for (let o = mesh; o && o !== root; o = o.parent) if (!o.visible) return;
    const key = [
      mesh.material.id,
      mesh.castShadow,
      mesh.receiveShadow,
      mesh.renderOrder,
      mesh.layers.mask,
      mesh.frustumCulled,
    ].join("|");
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(mesh);
  });
  const m = new THREE.Matrix4();
  const emptied = new Set();
  for (const meshes of sets.values()) {
    if (meshes.length < 2) continue;
    const [first] = meshes;
    const placed = meshes.map((mesh) =>
      mesh.geometry.clone().applyMatrix4(m.multiplyMatrices(inverse, mesh.matrixWorld)),
    );
    // (every piece needs the same attributes and indexing to merge)
    const names = Object.keys(placed[0].attributes).filter((name) =>
      placed.every((g) => g.getAttribute(name)?.itemSize === placed[0].getAttribute(name).itemSize),
    );
    const indexed = placed.every((g) => g.getIndex());
    const pieces = placed.map((g) => {
      const piece = indexed ? g : g.getIndex() ? g.toNonIndexed() : g;
      for (const name of Object.keys(piece.attributes)) if (!names.includes(name)) piece.deleteAttribute(name);
      piece.clearGroups();
      return piece;
    });
    const merged = mergeGeometries(pieces);
    for (const g of new Set([...placed, ...pieces])) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.name = first.name;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    mesh.layers.mask = first.layers.mask;
    mesh.frustumCulled = first.frustumCulled;
    mesh.userData.sources = meshes.length;
    for (const source of meshes) {
      const parent = source.parent;
      source.removeFromParent();
      emptied.add(parent);
    }
    root.add(mesh);
  }
  // (and the groups that held only merged meshes go too: fewer objects to walk every frame)
  for (let group of emptied) {
    while (group && group !== root && group.isGroup && !group.children.length) {
      const parent = group.parent;
      group.removeFromParent();
      group = parent;
    }
  }
  return root;
}
