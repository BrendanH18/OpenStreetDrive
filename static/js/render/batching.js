// Scenery and traffic drawn through BatchedMesh: every instance of every shape that shares a
// material, across a wide cell (BatchCells) and every detail level, in one multi-draw call per pass.
// SceneBatch (scene-batch.js) culls each instance against the camera's frustum on its own, and BatchLOD
// swaps an instance's shape with its distance from the camera, so a batch needs no THREE.LOD per chunk.
//
// Without WEBGL_multi_draw Three draws a BatchedMesh one instance at a time, which is far more draw
// calls than the instanced chunks it replaces. SceneView records whether the extension exists
// (setMultiDraw) before the scenery is built, and builders keep their instanced layout without it.
import * as THREE from "three";
import { atOnce } from "../slices.js";
import { detailLimits, KEEP_M, NEVER } from "./far-detail.js";
import { detailLevel } from "./lod.js";
import { SceneBatch, shareSites } from "./scene-batch.js";
import { letGoOnceSent } from "./sent-arrays.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export { SceneBatch, shareSites };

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
// shape is indexed. The returned views share the source buffers, and a sphere the source asks to be culled by
// (userData.culledBy) in place of the one round all its corners.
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
    view.boundingSphere = g.userData.culledBy ?? null;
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
  view.boundingSphere = geometry.userData.culledBy ?? null;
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

// The same for a shape made to join a batch later: an indexed one gives up its index to an unindexed batch.
export const joinable = (target, geometry) => {
  if (!geometry.getIndex() || target.getIndex()) return conform(target, geometry);
  const flat = geometry.toNonIndexed();
  flat.userData.culledBy = geometry.userData.culledBy;
  return conform(target, flat);
};

// One opaque caster per street fixture. The colour passes need separate
// materials, but a lamp or signal can be culled and drawn whole for depth.
export function shadowGeometry(parts) {
  const places = parts.map((part) => part.getAttribute("position"));
  const position = new Float32Array(places.reduce((n, { count }) => n + count * 3, 0));
  const index = parts.some((part) => part.getIndex()) ? [] : null;
  let first = 0;
  for (const [i, { array, count }] of places.entries()) {
    position.set(array, first * 3);
    const own = parts[i].getIndex();
    for (let k = 0, n = own?.count ?? count; index && k < n; k++) index.push(first + (own ? own.getX(k) : k));
    first += count;
  }
  const geometry = new THREE.BufferGeometry();
  if (index) geometry.setIndex(index);
  return geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
}

// Collects the instances of one material, then builds a BatchedMesh sized exactly for them.
export class BatchBuilder {
  // `measured`: its shapes come with their bounds, which the batch otherwise works out corner by corner.
  constructor(material, { name = "", castShadow = false, receiveShadow = true, measured = false } = {}) {
    this.material = material;
    this.options = { name, castShadow, receiveShadow, measured };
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
    return this.batch ?? atOnce(this.buildSteps());
  }

  // The back yards put hundreds of ground tiles in one batch between frames. Give the
  // caller a chance to pause between preparing, copying and measuring their geometry.
  // Once started, finish this iterator before using the builder again.
  *buildSteps() {
    if (this.batch) return this.batch;
    if (this.empty) return null;
    const sources = [...this.shapes.keys()];
    const views = harmonize(sources);
    if (this.options.measured)
      for (const [i, { boundingBox, boundingSphere }] of sources.entries())
        Object.assign(views[i], { boundingBox, boundingSphere });
    let vertices = 0,
      indices = 0;
    for (const view of views) {
      vertices += view.getAttribute("position").count;
      indices += view.getIndex()?.count ?? 0;
    }
    yield;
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
    yield;
    batch.computeBoundingBox();
    yield;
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
    shareSites(batches);
    return batches;
  }
}

// Per-instance detail by distance. Each object is a point with parts; each part names one batch
// instance and a geometry for every level (null hides it at that level). Levels change where the
// distance crosses `limits[k] = [inward, outward]`: an object farther than `outward` leaves level k
// for k + 1, and comes back once it is nearer than `inward`, so detail does not flicker. In photo
// mode the closest level reaches the last limit.
//
// A lighter graphics preset (far-detail.js) brings the last limit of a `kind` closer and draws `far` at
// the last level instead of the part's own shape. Photo mode keeps the builder's limits and shapes.
export class BatchLOD extends THREE.Object3D {
  //
  // `fixed`: its batches take no shapes after a preset's cheapest, so the page lets its copy of them go once those are
  // in. (The first preset that asks for them still finds the copy.)
  constructor(limits, { projected = false, kind = "", fixed = false } = {}) {
    super();
    this.fixed = fixed;
    this.projected = projected;
    this.kind = kind;
    this.isLOD = true; // SceneView updates it once a frame from the viewing camera (addScenery)
    this.autoUpdate = false;
    this.baseLimits = limits.map((pair) => [...pair]);
    this.preset = null;
    this.cheap = false; // the last level draws the preset's shapes now
    this.objects = [];
    this.setDetailScale(1);
    this.last = new THREE.Vector3(Infinity, Infinity, Infinity);
  }

  setDetailScale(scale) {
    this.detailScale = scale;
    this.limits = detailLimits(this.baseLimits, scale);
    this.lastPhoto = null; // force an update even when the camera has not moved
  }

  // Take this kind's distances from a preset's table, or give up the last preset's (null).
  setFarDetail(table) {
    this.preset = table?.[this.kind] ?? null;
    if (this.preset && !this.prepared) {
      this.prepared = true;
      this.prepareFar();
    }
    this.lastPhoto = null;
  }

  // Counts objects by level. Scenery that only a preset simplifies has no levels to report.
  levelCounts() {
    if (this.baseLimits[0]?.[0] === Infinity) return [];
    const counts = Array(this.limits.length + 1).fill(0);
    for (const object of this.objects) if (!object.hidden) counts[object.level]++;
    return counts;
  }

  // x, z in Three's ground plane. `parts`: [{ batch, id, levels: [geometry | null, ...], far? }], or
  // { builder, id, levels } once the builder has built its batch. `far(batch, shape)` makes the part's
  // cheapest shape from the one of its last level, the first time a preset asks: a geometry, the corners
  // to draw of that shape's own vertices, or null for nothing. `radius` is how far the object reaches from
  // its point, `y` up (a chunk of street): its distance is to the nearest edge.
  addObject(x, z, parts, radius = 0, y = 0) {
    for (const part of parts) {
      part.batch ??= part.builder.batch;
      delete part.builder;
      const geometries = part.batch.userData.geometryIds;
      part.ids = part.levels.map((g) => (g ? geometries.get(g) : -1));
      part.farId = part.ids.at(-1);
    }
    this.lastPhoto = null;
    return this.objects.push({ x, y, z, parts, radius, level: 0, hidden: false }) - 1;
  }

  // Add every part's cheapest shape to its batch, once for all objects that share one.
  prepareFar() {
    const joining = new Map(); // batch -> its new shapes and the parts that draw each
    for (const { parts } of this.objects)
      for (const part of parts) {
        if (!part.far) continue;
        const { batch } = part,
          own = part.ids.at(-1);
        const shape = part.far(batch, own);
        if (!shape) {
          part.farId = -1;
          continue;
        }
        if (!joining.has(batch)) joining.set(batch, new Map());
        const shapes = joining.get(batch);
        const key = shape.isBufferGeometry ? shape : own;
        if (!shapes.has(key)) shapes.set(key, { shape, own, parts: [] });
        shapes.get(key).parts.push(part);
      }
    for (const [batch, shapes] of joining) {
      const items = [...shapes.values()];
      const ids = batch.addShapes(
        items.map(({ shape, own }) =>
          shape.isBufferGeometry ? joinable(batch.geometry, shape) : { shape: own, corners: shape },
        ),
      );
      items.forEach(({ own, parts }, i) => {
        batch.boundAs(ids[i], own);
        for (const part of parts) part.farId = ids[i];
      });
    }
    for (const { parts } of this.objects)
      for (const { batch, ids, farId, far } of parts) {
        if (!far) continue;
        batch.farKind = this.kind;
        const shapes = batch._geometryInfo.length;
        if (!(batch.farOf?.length >= shapes)) {
          for (const table of ["farOf", "plainOf"])
            batch[table] = Int32Array.from({ length: shapes }, (_, shape) => batch[table]?.[shape] ?? shape);
        }
        // (`plainOf`: the same, but a shape with none for the far end keeps its own)
        for (const id of ids)
          if (id >= 0) {
            batch.farOf[id] = farId;
            batch.plainOf[id] = farId < 0 ? id : farId;
          }
      }
    if (this.fixed)
      for (const batch of new Set(this.objects.flatMap(({ parts }) => parts.map((p) => p.batch)))) batch.letGo();
  }

  // Hide an object at every level (a parked car pulling out), or bring it back.
  setHidden(index, hidden) {
    const object = this.objects[index];
    if (!object || object.hidden === hidden) return;
    object.hidden = hidden;
    this.apply(object);
  }

  apply(object) {
    const far = this.cheap && object.level === this.limits.length;
    for (const { batch, id, ids, farId } of object.parts) {
      const geometry = far ? farId : ids[Math.min(object.level, ids.length - 1)];
      const visible = !object.hidden && geometry >= 0;
      if (visible && batch.getGeometryIdAt(id) !== geometry) batch.setGeometryIdAt(id, geometry);
      if (batch.getVisibleAt(id) !== visible) batch.setVisibleAt(id, visible);
    }
  }

  update(camera, photoMode = false, projection = 1) {
    const p = camera.position;
    const cheap = !!this.preset && !photoMode;
    const scale = this.projected ? projection : 1;
    const lens = cheap ? projection : scale;
    // Small camera moves cannot carry an object across a limit's hysteresis band.
    if (this.lastPhoto === photoMode && this.lastLens === lens && p.distanceToSquared(this.last) < 0.25) return;
    this.lastLens = lens;
    this.last.copy(p);
    this.lastPhoto = photoMode;
    // (a switch settles every level afresh, as a load with that preset would, not from the last one's)
    const swapped = cheap !== this.cheap;
    this.cheap = cheap;
    // (a preset's distances are for the standard view whether or not the builder's own follow the lens, and
    // its floor is in real metres)
    const preset = cheap ? this.preset.map((m) => (m * projection) / scale) : null;
    const limits = cheap ? detailLimits(this.baseLimits, this.detailScale, preset, KEEP_M / scale) : this.limits;
    for (const object of this.objects) {
      const dx = object.x - p.x,
        dy = object.y - p.y,
        dz = object.z - p.z;
      let d2 = dx * dx + dz * dz + dy * dy;
      if (object.radius > 0) d2 = Math.max(0, Math.sqrt(d2) - object.radius) ** 2;
      const level = detailLevel(swapped ? 0 : object.level, d2 / (scale * scale), limits, photoMode);
      if (level === object.level && !swapped) continue;
      object.level = level;
      if (!object.hidden) this.apply(object);
    }
  }
}

// The corners of a shape that a far chunk still draws: all but its `near` ranges (geo.js), as { far }.
// A chunk that is `near` as a whole draws nothing in the distance.
const farCorners = (near) => (batch, shape) => {
  if (near === true) return null;
  const { start, count, vertexStart } = batch._geometryInfo[shape];
  return withoutRanges(batch.geometry.getIndex(), near, start, count, vertexStart);
};

function withoutRanges(index, near, start, count, first) {
  const dropped = near.reduce((n, [from, to]) => n + to - from, 0);
  if (dropped >= count) return null;
  const corners = new Uint32Array(count - dropped);
  let n = 0,
    at = 0;
  for (const [from, to] of [...near, [count, count]]) {
    for (; at < from; at++) corners[n++] = index ? index.getX(start + at) - first : at;
    at = to;
  }
  return corners;
}

// One plain mesh as a batch of a single instance, for browsers without multi-draw: a far chunk draws
// another index over the same vertices, or nothing.
class LoneMesh {
  constructor(mesh) {
    this.mesh = mesh;
    this.geometry = mesh.geometry;
    this.indices = [mesh.geometry.getIndex()];
    const { count } = this.indices[0] ?? mesh.geometry.getAttribute("position");
    this._geometryInfo = [{ start: 0, count, vertexStart: 0 }];
    this.userData = { geometryIds: new Map([[mesh.geometry, 0]]) };
    this.shape = 0;
  }
  addShapes(shapes) {
    const size = this.geometry.getAttribute("position").count;
    return shapes.map(({ corners }) => {
      this._geometryInfo.push({ start: 0, count: corners.length, vertexStart: 0 });
      return this.indices.push(new THREE.BufferAttribute(size > 65535 ? corners : new Uint16Array(corners), 1)) - 1;
    });
  }
  boundAs() {}
  letGo() {
    if (!this.geometry.boundingBox) this.geometry.computeBoundingBox(); // (which the scene inspection measures)
    letGoOnceSent(this.geometry, this.indices);
  }
  getGeometryIdAt() {
    return this.shape;
  }
  setGeometryIdAt(_, shape) {
    this.shape = shape;
    this.geometry.setIndex(this.indices[shape]);
  }
  getVisibleAt() {
    return this.mesh.visible;
  }
  setVisibleAt(_, visible) {
    this.mesh.visible = visible;
  }
}

const IDENTITY = new THREE.Matrix4();

// Merge a group's static, world-space child meshes (the road layers and building walls of every
// chunk, say) into one BatchedMesh per material and render state. Each source mesh becomes one
// instance, so the chunk is still the culling unit, but a material costs one draw per pass instead
// of one per chunk in view. Only plain meshes qualify: one material, an identity transform that
// never updates, no children and no per-object render hooks; anything else stays as it was. The
// sources' geometry is copied into the batch and released. Returns the group.
//
// A chunk with parts too fine to see from afar (geometry.userData.near, see geo.js) or with a coarser index
// of its own (userData.far, as BatchLOD.addObject takes it) also joins a BatchLOD of this `kind`, so a
// lighter preset can thin it. Add the group with SceneView.addScenery to register that.
//
// Nothing may read or change what it is given after this: the page lets its copy go once it is drawn.
export function batchStaticMeshes(group, kind = "trim") {
  const chunks = new BatchLOD([NEVER], { kind, fixed: true });
  const thin = (batch, id, geometry) => {
    const { near, far = near && farCorners(near) } = geometry.userData;
    if (!far) return false;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere;
    const part = { batch, id, levels: [geometry, geometry], far };
    chunks.addObject(center.x, center.z, [part], radius, center.y);
    delete part.levels; // (a batch releases its sources, so nothing may hold on to one)
    return true;
  };
  const alone = (mesh) => {
    const lone = new LoneMesh(mesh);
    // (a kind of its own may change its attributes, as the signals' lamps do)
    if (!thin(lone, 0, mesh.geometry) && mesh.constructor === THREE.Mesh) lone.letGo();
  };
  const register = () => {
    chunks.name = "Far chunks";
    chunks.matrixAutoUpdate = false;
    if (chunks.objects.length) group.add(chunks);
    return group;
  };
  if (!multiDraw) {
    for (const mesh of group.children) if (mesh.isMesh && !mesh.isInstancedMesh) alone(mesh);
    return register();
  }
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
  for (const [key, meshes] of sets) {
    sets.delete(key); // (so that its meshes can go as soon as they are in the batch, before the next is built)
    if (meshes.length < 2) {
      alone(meshes[0]);
      continue;
    }
    const [first] = meshes;
    const builder = new BatchBuilder(first.material, {
      name: first.name || `${group.name || "Static"} batch`,
      castShadow: first.castShadow,
      receiveShadow: first.receiveShadow,
      measured: true,
    });
    for (const { geometry } of meshes) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      builder.add(geometry, IDENTITY);
    }
    const batch = builder.build();
    shareSites([batch]);
    batch.renderOrder = first.renderOrder;
    batch.layers.mask = first.layers.mask;
    batch.frustumCulled = first.frustumCulled;
    batch.userData.sources = meshes.length;
    const thinned = meshes.map((mesh, id) => thin(batch, id, mesh.geometry));
    if (!thinned.includes(true)) batch.letGo();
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
  return register();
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
