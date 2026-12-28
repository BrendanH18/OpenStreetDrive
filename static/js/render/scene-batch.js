// The BatchedMesh every batch in the scene is (batching.js builds the scenery's, traffic-cars.js the
// fleet's). Three sends a multi-draw one entry per visible instance. A driver without native multi-draw
// issues every entry as a draw of its own (as we expect of ANGLE's Metal and Direct3D backends): a
// street of 800 parked cars and 1,100 trees is then thousands of draws behind a few dozen calls.
// SceneBatch sends one instanced entry per visible shape instead, so the cost follows the shapes, not
// the instances.
//
// Per camera it lists the instances in view, sorts them into runs of one shape, and writes the
// indirect texture as [where each entry's run starts, ...][instance ids, run after run]. The
// patched shader chunk below reads entry gl_DrawID's start and steps along the run by gl_InstanceID.
// The instanced entries need the small patch to Three's renderer described in vendor/three/README.md.
//
// In a frame, the lists of every batch are made and sent together before each pass (batch-lists.js), and
// a batch reads its own from `batchingIdStart` on. Drawn any other way it writes them to its own texture.
import * as THREE from "three";
import { markListRows, openLists } from "./batch-lists.js";
import { usesSceneFog } from "./pass-culling.js";
import { letGoOnceSent } from "./sent-arrays.js";

const THREE_INDEX = /float getIndirectIndex\( const in int i \) \{[^}]*\}/;
export const RUN_INDEX = `uniform int batchingIdStart;
	float getIndirectIndex( const in int i ) {
		int size = textureSize( batchingIdTexture, 0 ).x;
		int entry = batchingIdStart + i;
		int at = int( texelFetch( batchingIdTexture, ivec2( entry % size, entry / size ), 0 ).r ) + gl_InstanceID;
		return float( texelFetch( batchingIdTexture, ivec2( at % size, at / size ), 0 ).r );
	}`;

function patchIndex() {
  const chunk = THREE.ShaderChunk.batching_pars_vertex;
  if (chunk.includes(RUN_INDEX)) return true;
  if (!THREE_INDEX.test(chunk)) {
    console.warn("scene-batch: batching chunk changed; drawing each instance on its own");
    return false;
  }
  THREE.ShaderChunk.batching_pars_vertex = chunk.replace(THREE_INDEX, RUN_INDEX);
  return true;
}
export const RUNS_PATCHED = patchIndex();

// One row of the indirect texture holds a whole list on every bundled map, so a list is one upload.
const INDIRECT_WIDTH = 2048;
// A batch of at least this many unmoving instances is culled by ground cell first.
export const SITE_MIN = 256;
const SITE_CELL_M = 64;

const NO_ENTRIES = new Int32Array(0);

const clip = new THREE.Matrix4(),
  frustumOf = new THREE.Frustum(),
  sphere = new THREE.Sphere(),
  whole = new Float64Array(4),
  planes = new Float64Array(24);

// A pass can list its instances through a view of its own, `camera.instanceCamera`: one whose far plane is nearer.
// It holds for what the scene's fog hides by then, or for everything when that view says so (`everyMaterial`).
const cullingCamera = (camera, material) => {
  const nearer = camera.instanceCamera;
  return nearer && (nearer.everyMaterial || usesSceneFog(material)) ? nearer : camera;
};

function setPlanes(camera, matrixWorld) {
  clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(matrixWorld);
  frustumOf.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth);
  for (let p = 0; p < 6; p++) {
    const { normal, constant } = frustumOf.planes[p];
    planes[p * 4] = normal.x;
    planes[p * 4 + 1] = normal.y;
    planes[p * 4 + 2] = normal.z;
    planes[p * 4 + 3] = constant;
  }
}

// Whether a sphere (x, y, z, radius at `k` of `bounds`) reaches inside every plane.
function inView(bounds, k) {
  const x = bounds[k],
    y = bounds[k + 1],
    z = bounds[k + 2],
    outside = -bounds[k + 3];
  for (let p = 0; p < 24; p += 4)
    if (planes[p] * x + planes[p + 1] * y + planes[p + 2] * z + planes[p + 3] < outside) return false;
  return true;
}

// Entry `entry` of a list draws `instances` of `shape`, whose ids start at `start`.
function setEntry(out, entry, shape, bytes, instances, start) {
  out.starts[entry] = shape.start * bytes;
  out.counts[entry] = shape.count;
  out.instances[entry] = instances;
  out.ids[out.at + entry] = start;
}

// Where a batch's unmoving instances stand, in ground cells. Batches whose instances have the same poses
// (a parked car's paint, glass, tires and the rest; a tree's core and crown) share one, so a camera tests
// each pose once rather than once per part: its sphere holds those parts, at every level of detail they
// have shown. A cell wholly outside the view is skipped, and one wholly inside is taken without testing.
export class BatchSite {
  constructor(batches) {
    const [first] = batches;
    const count = first.instanceCount;
    this.bounds = new Float64Array(count * 4).fill(NaN);
    this.seen = new Int32Array(count);
    this.drawn = 0;
    this.last = new Float64Array(24).fill(NaN);
    for (const batch of batches)
      for (let i = 0; i < count; i++) this.include(i, batch.instanceSphere(i, batch.getGeometryIdAt(i)));
    this.layOut(count);
    for (const batch of batches) batch.site = this;
  }

  // Instance ids sorted by cell, each cell with a sphere around its instances' spheres.
  layOut(count) {
    const { bounds } = this;
    const members = new Map();
    const low = [0, 0, 0],
      high = [0, 0, 0];
    for (let i = 0; i < count; i++) {
      const key = `${Math.floor(bounds[i * 4] / SITE_CELL_M)},${Math.floor(bounds[i * 4 + 2] / SITE_CELL_M)}`;
      const list = members.get(key);
      if (list) list.push(i);
      else members.set(key, [i]);
    }
    this.order = new Int32Array(count);
    this.cellOf = new Int32Array(count);
    this.ends = new Int32Array(members.size);
    this.cells = new Float64Array(members.size * 4);
    let at = 0,
      cell = 0;
    for (const list of members.values()) {
      low.fill(Infinity);
      high.fill(-Infinity);
      for (const i of list) {
        this.order[at++] = i;
        this.cellOf[i] = cell;
        for (let k = 0; k < 3; k++) {
          low[k] = Math.min(low[k], bounds[i * 4 + k]);
          high[k] = Math.max(high[k], bounds[i * 4 + k]);
        }
      }
      for (let k = 0; k < 3; k++) this.cells[cell * 4 + k] = (low[k] + high[k]) / 2;
      for (const i of list) this.reach(i, cell);
      this.ends[cell++] = at;
    }
  }

  // Widen a cell's sphere to hold instance `i`'s.
  reach(i, cell = this.cellOf[i]) {
    const { bounds, cells } = this;
    const k = cell * 4,
      j = i * 4;
    const away = Math.hypot(bounds[j] - cells[k], bounds[j + 1] - cells[k + 1], bounds[j + 2] - cells[k + 2]);
    cells[k + 3] = Math.max(cells[k + 3], away + bounds[j + 3]);
  }

  // Widen instance `i`'s sphere to hold another. Returns whether it grew.
  include(i, { center, radius }) {
    const { bounds } = this;
    const k = i * 4;
    if (Number.isNaN(bounds[k + 3])) {
      bounds[k] = center.x;
      bounds[k + 1] = center.y;
      bounds[k + 2] = center.z;
      bounds[k + 3] = radius;
      return true;
    }
    const away = Math.hypot(center.x - bounds[k], center.y - bounds[k + 1], center.z - bounds[k + 2]);
    if (away + radius <= bounds[k + 3] * (1 + 1e-12)) return false;
    bounds[k + 3] = away + radius;
    return true;
  }

  // A part of object `i` shows a shape it may not have shown before.
  widen(i, bound) {
    if (!this.include(i, bound)) return;
    this.reach(i);
    this.last[0] = NaN;
  }

  // The ids in view of the current planes, in `seen`; returns how many. The parts of the same objects
  // draw one after another with the same camera, so the last answer usually stands.
  cull() {
    const { last, seen, bounds, order, ends, cells } = this;
    let same = true;
    for (let p = 0; p < 24 && same; p++) same = last[p] === planes[p];
    if (same) return this.drawn;
    last.set(planes);
    let n = 0;
    for (let c = 0, at = 0; c < ends.length; c++) {
      const end = ends[c];
      const x = cells[c * 4],
        y = cells[c * 4 + 1],
        z = cells[c * 4 + 2],
        radius = cells[c * 4 + 3];
      let outside = false,
        inside = true;
      for (let p = 0; p < 24 && !outside; p += 4) {
        const d = planes[p] * x + planes[p + 1] * y + planes[p + 2] * z + planes[p + 3];
        outside = d < -radius;
        if (d < radius) inside = false;
      }
      if (outside) at = end;
      else if (inside) while (at < end) seen[n++] = order[at++];
      else
        for (; at < end; at++) {
          const i = order[at];
          if (inView(bounds, i * 4)) seen[n++] = i;
        }
    }
    this.drawn = n;
    return n;
  }
}

function samePoses(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Give each large unmoving batch a site, shared by the batches whose instances have the same poses. A
// site counts ids from zero, so a batch with a deleted instance goes without and tests each on its own.
export function shareSites(batches) {
  const groups = [];
  for (const batch of batches) {
    if (!batch || batch.instanceCount < SITE_MIN || batch.instanceCount !== batch._instanceInfo.length) continue;
    const poses = batch._matricesTexture.image.data;
    const group = groups.find(
      ([first]) => first.instanceCount === batch.instanceCount && samePoses(first._matricesTexture.image.data, poses),
    );
    if (group) group.push(batch);
    else groups.push([batch]);
  }
  return groups.map((group) => new BatchSite(group));
}

export class SceneBatch extends THREE.BatchedMesh {
  constructor(maxInstances, maxVertices, maxIndices, material) {
    super(maxInstances, maxVertices, maxIndices, material);
    this.sortObjects = false;
    this.wholeCull = true; // false while its own sphere cannot stand for its instances (frame-scene.js)
    this.site = null;
    // A preset's cheapest shape for each shape (or -1 to draw nothing), for a camera marked `farShapes`:
    // the far sun cascade on Low (far-detail.js). Null when no preset has asked for it.
    this.farOf = null;
    this.allocate();
  }

  // Let shapes join a finished batch, growing its buffers once for all of them. Each is a geometry that
  // conforms to the batch's, or { shape, corners }: other triangles over the vertices `shape` already has,
  // counted from its first one, which cost only their indices. Returns their ids.
  addShapes(shapes) {
    let vertices = 0,
      indices = 0;
    for (const item of shapes) {
      if (!item.corners) vertices += item.getAttribute("position").count;
      indices += item.corners?.length ?? item.getIndex()?.count ?? 0;
    }
    // A distant wall skips triangles but uses the very same vertices. Growing the entire
    // batch here would copy every vertex attribute just to append to the index.
    const old = this.geometry;
    if (old.index && shapes.every((item) => item.corners)) {
      const previous = old.index.array;
      const array = new previous.constructor(this._maxIndexCount + indices);
      array.set(previous);
      const geometry = new THREE.BufferGeometry();
      geometry.setIndex(new THREE.BufferAttribute(array, 1));
      // Fresh attributes have their own upload state, just as with setGeometrySize.
      for (const [name, { array, itemSize, normalized }] of Object.entries(old.attributes))
        geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize, normalized));
      old.dispose(); // (including GPU bindings if switching from High to Low after a draw)
      this.geometry = geometry;
      this._maxIndexCount = array.length;
      this._visibilityChanged = true;
    } else {
      this.setGeometrySize(this._maxVertexCount + vertices, this._maxIndexCount + indices);
    }
    const site = this.site;
    const ids = shapes.map((item) =>
      item.corners ? this.addCorners(item.shape, item.corners) : this.addGeometry(item),
    );
    this.site = site; // (nothing draws the new shapes yet, so the shared spheres still hold)
    // (the grown buffers upload whole, so the ranges each shape marked would only send them again)
    for (const attribute of Object.values(this.geometry.attributes)) attribute.clearUpdateRanges();
    this.geometry.index?.clearUpdateRanges();
    return ids;
  }

  // Nothing joins this batch again, so the page need not keep its shapes once they are drawn.
  letGo() {
    // (Three works out a shape's bounds from its corners the first time an instance draws it)
    for (let shape = 0; shape < this._geometryInfo.length; shape++) this.getBoundingSphereAt(shape, sphere);
    letGoOnceSent(this.geometry);
  }

  addCorners(shape, corners) {
    const source = this._geometryInfo[shape],
      index = this.geometry.getIndex(),
      start = this._nextIndexStart,
      count = corners.length;
    for (let i = 0; i < count; i++) index.setX(start + i, source.vertexStart + corners[i]);
    index.needsUpdate = true;
    this._nextIndexStart += count;
    this._geometryCount++;
    return (
      this._geometryInfo.push({
        ...source,
        indexStart: start,
        indexCount: count,
        reservedIndexCount: count,
        start,
        count,
      }) - 1
    );
  }

  // Give `shape` the sphere of the shape it stands in for (widened if it reaches outside), so an
  // instance is culled the same whichever of the two it draws.
  boundAs(shape, other) {
    const own = this.getBoundingSphereAt(shape, new THREE.Sphere()),
      bound = this.getBoundingSphereAt(other, new THREE.Sphere());
    bound.radius = Math.max(bound.radius, bound.center.distanceTo(own.center) + own.radius);
    this._geometryInfo[shape].boundingSphere = bound;
  }

  allocate() {
    const n = this.maxInstanceCount;
    this.shapeOf = new Int32Array(n).fill(-1); // what each instance draws, or -1 while it draws nothing
    this.seen = new Int32Array(n);
    // Each instance's sphere in the batch's own space, worked out when its matrix or shape changes
    // rather than again for every camera. (Allocated by the first cull: a batch with a site needs none.)
    this.bounds = null;
    this.bounded = new Uint8Array(n);
    this.tally = new Int32Array(0);
    this.next = new Int32Array(0);
    this.kept = 0; // how many instances the last cull kept
    // Where a list is written: the entries, the ids from `at` on, and how many of each there are.
    this.out = { starts: null, counts: null, instances: null, ids: null, at: 0, entries: 0, drawn: 0 };
    this._multiDrawInstances = new Int32Array(n); // how many instances each entry draws
    this.drawnInstances = 0;
    this.batchingIdStart = 0; // where its list starts in the texture of ids (Three sends it with the texture)
    this.views = new WeakMap(); // camera -> its list for that camera (batch-lists.js)
    this.own = null; // its own arrays and texture, while it draws from a frame's lists
    this.sent = [0, 0]; // the versions of its poses and colours that FrameLists has sent
  }

  // Room for an entry and an id for every instance. (Three calls this from its constructor.)
  _initIndirectTexture() {
    const texels = Math.max(1, this._maxInstanceCount * 2);
    const width = Math.min(INDIRECT_WIDTH, texels),
      height = Math.ceil(texels / width);
    const data = new Uint32Array(width * height);
    this._indirectTexture = new THREE.DataTexture(data, width, height, THREE.RedIntegerFormat, THREE.UnsignedIntType);
  }

  // A mirror's oblique projection clips at the road, but loses the normal far plane. Use the same view
  // with a fog-limited frustum for the instance list only. Three still draws with the real camera, and
  // onBeforeShadow builds a separate list for the light.
  onBeforeRender(renderer, scene, camera, geometry, material, group) {
    if (this.lend(camera, material)) return;
    const frustum = cullingCamera(camera, material);
    super.onBeforeRender(renderer, scene, frustum, geometry, material, group);
  }

  onBeforeShadow(renderer, object, camera, shadowCamera, geometry, depthMaterial, group) {
    if (this.lend(shadowCamera, depthMaterial)) return;
    super.onBeforeShadow(renderer, object, camera, shadowCamera, geometry, depthMaterial, group);
  }

  onAfterRender() {
    this.giveBack();
  }

  onAfterShadow() {
    this.giveBack();
  }

  // The cheapest shapes, when `camera` draws them: `farShapes` is true, or gives the shapes for a batch.
  farFor({ farShapes }) {
    if (typeof farShapes === "function") return farShapes(this);
    return farShapes ? this.farOf : null;
  }

  // Whether a camera sees any of it: known already when the frame has listed it for that camera.
  intersectsFrustum(frustum) {
    const lists = openLists();
    if (lists) {
      const camera = lists.cameraOf(frustum);
      const view = lists.current(this.views.get(camera), camera);
      if (view) return view.entries > 0;
    }
    // (a batch whose instances move is culled only one by one: its sphere is out of date)
    return this.wholeCull === false || super.intersectsFrustum(frustum);
  }

  // Draw from the list a frame made for `camera`, until giveBack. False when it made none that fits.
  lend(camera, material) {
    const lists = openLists();
    const view = lists?.current(this.views.get(camera), camera);
    if (!view || view.ordered !== material.transparent || material.wireframe || this.sortObjects) return false;
    this.own ??= {
      starts: this._multiDrawStarts,
      counts: this._multiDrawCounts,
      instances: this._multiDrawInstances,
      ids: this._indirectTexture,
    };
    this._multiDrawStarts = view.starts;
    this._multiDrawCounts = view.counts;
    this._multiDrawInstances = view.instances;
    this._indirectTexture = lists.ring[view.slot];
    this._multiDrawBytesPerElement = view.bytes;
    this._multiDrawCount = view.entries;
    this._mergedDrawCount = 0;
    this.drawnInstances = view.drawn;
    this.batchingIdStart = view.at;
    return true;
  }

  giveBack() {
    const { own } = this;
    if (!own) return;
    this._multiDrawStarts = own.starts;
    this._multiDrawCounts = own.counts;
    this._multiDrawInstances = own.instances;
    this._indirectTexture = own.ids;
    this.batchingIdStart = 0;
    this.own = null;
  }

  // List what `camera` draws of it into the frame's ids, as pass `id`.
  listFor(camera, id, lists, shadow) {
    const { material } = this;
    if (!RUNS_PATCHED || this.sortObjects || Array.isArray(material) || material.wireframe) return;
    let view = this.views.get(camera);
    if (!view) {
      view = { id: 0, slot: 0, at: 0, entries: 0, drawn: 0, bytes: 0, ordered: false };
      view.starts = view.counts = view.instances = NO_ENTRIES;
      this.views.set(camera, view);
    }
    if (view.id === id) return;
    view.id = id;
    view.slot = lists.slot;
    view.ordered = !shadow && material.transparent; // (a shadow map's own material never blends)
    view.entries = view.drawn = 0;
    const eye = shadow ? camera : cullingCamera(camera, material);
    setPlanes(eye, this.matrixWorld);
    if (this.frustumCulled && this.wholeCull !== false) {
      if (this.boundingSphere === null) this.computeBoundingSphere();
      const { center, radius } = this.boundingSphere;
      whole[0] = center.x;
      whole[1] = center.y;
      whole[2] = center.z;
      whole[3] = radius;
      if (!inView(whole, 0)) return;
    }
    const seen = this.inPlanes(view.ordered);
    if (!this.kept) return;
    const room = view.ordered ? this.kept : Math.min(this.kept, this._geometryInfo.length);
    if (view.starts.length < room) {
      view.starts = new Int32Array(room);
      view.counts = new Int32Array(room);
      view.instances = new Int32Array(room);
    }
    const { index } = this.geometry;
    const out = this.out;
    out.starts = view.starts;
    out.counts = view.counts;
    out.instances = view.instances;
    out.ids = lists.room(this.kept * 2);
    out.at = lists.used;
    view.at = lists.used;
    view.bytes = index === null ? 1 : index.array.BYTES_PER_ELEMENT;
    if (view.ordered) this.runsInOrder(seen, this.kept, view.bytes);
    else this.runsByShape(seen, this.kept, view.bytes, this.farFor(eye));
    view.entries = out.entries;
    view.drawn = out.drawn;
    if (out.entries) lists.used += out.entries + out.drawn;
    this.listed = true;
  }

  // Send the poses and colours that changed, for a batch some camera has in view.
  sendChanges(renderer) {
    if (!this.listed) return;
    this.listed = false;
    const poses = this._matricesTexture,
      colors = this._colorsTexture;
    if (poses.version !== this.sent[0]) {
      this.sent[0] = poses.version;
      renderer.initTexture?.(poses);
    }
    if (colors !== null && colors.version !== this.sent[1]) {
      this.sent[1] = colors.version;
      renderer.initTexture?.(colors);
    }
  }

  _updateDrawParameters(camera, geometry, material, drawFormat = "multiDraw") {
    this.giveBack();
    if (!RUNS_PATCHED) {
      this._multiDrawInstances = null;
      super._updateDrawParameters(camera, geometry, material, drawFormat);
      this.drawnInstances = this._multiDrawCount;
      return;
    }
    if (this.sortObjects || camera.isArrayCamera || material.wireframe) {
      // (none of which the app uses)
      this._visibilityChanged = true; // (or Three may keep its last list, which spread() has rearranged)
      super._updateDrawParameters(camera, geometry, material, drawFormat);
      this.spread();
      return;
    }
    const index = geometry.getIndex(),
      bytes = index === null ? 1 : index.array.BYTES_PER_ELEMENT;
    setPlanes(camera, this.matrixWorld);
    const seen = this.inPlanes(material.transparent);
    this.ownOut();
    if (material.transparent) this.runsInOrder(seen, this.kept, bytes);
    else this.runsByShape(seen, this.kept, bytes, this.farFor(camera));
    this.finish();
    this._multiDrawBytesPerElement = bytes;
    this._mergedDrawCount = 0;
    this._visibilityChanged = false;
  }

  // The ids inside the current planes; `kept` says how many. (A transparent batch blends in instance
  // order, which a site's cells would change.)
  inPlanes(ordered) {
    if (!this.perObjectFrustumCulled) {
      let n = 0;
      for (let i = 0; i < this._instanceInfo.length; i++) if (this.shapeOf[i] >= 0) this.seen[n++] = i;
      this.kept = n;
      return this.seen;
    }
    if (this.site && !ordered) {
      this.kept = this.site.cull();
      return this.site.seen;
    }
    this.kept = this.cull();
    return this.seen;
  }

  // The runs below go to the batch's own arrays and texture.
  ownOut() {
    const { out } = this;
    out.starts = this._multiDrawStarts;
    out.counts = this._multiDrawCounts;
    out.instances = this._multiDrawInstances;
    out.ids = this._indirectTexture.image.data;
    out.at = 0;
  }

  // Every shown instance in view, in order.
  cull() {
    this.bounds ??= new Float64Array(this.maxInstanceCount * 4);
    const { shapeOf, bounds, bounded, seen } = this;
    let n = 0;
    for (let i = 0, l = this._instanceInfo.length; i < l; i++) {
      const shape = shapeOf[i];
      if (shape < 0) continue;
      if (bounded[i] === 0) this.boundInstance(i, shape);
      if (inView(bounds, i * 4)) seen[n++] = i;
    }
    return n;
  }

  // One entry per shape in view, in the order the shapes joined. Opaque instances look the same in
  // any order. `farOf` swaps each shape for a preset's cheapest one.
  runsByShape(seen, n, bytes, farOf = null) {
    const { shapeOf } = this;
    const shapes = this._geometryInfo;
    if (this.tally.length < shapes.length) {
      this.tally = new Int32Array(shapes.length);
      this.next = new Int32Array(shapes.length);
    }
    const { tally, next } = this;
    tally.fill(0);
    let entries = 0,
      drawn = 0;
    for (let k = 0; k < n; k++) {
      let shape = shapeOf[seen[k]];
      if (farOf !== null && shape >= 0) shape = farOf[shape];
      if (shape < 0) continue;
      if (tally[shape]++ === 0) entries++;
      drawn++;
    }
    const { out } = this,
      { ids } = out;
    let entry = 0,
      at = out.at + entries;
    for (let shape = 0; entry < entries; shape++) {
      if (tally[shape] === 0) continue;
      setEntry(out, entry, shapes[shape], bytes, tally[shape], at);
      next[shape] = at;
      at += tally[shape];
      entry++;
    }
    for (let k = 0; k < n; k++) {
      let shape = shapeOf[seen[k]];
      if (farOf !== null && shape >= 0) shape = farOf[shape];
      if (shape >= 0) ids[next[shape]++] = seen[k];
    }
    out.entries = entries;
    out.drawn = drawn;
  }

  // An entry for each stretch of neighbouring instances that draw the same shape.
  runsInOrder(seen, n, bytes) {
    const { shapeOf, out } = this;
    const shapes = this._geometryInfo;
    const { ids } = out;
    let entries = 0;
    for (let k = 0; k < n; k++) if (k === 0 || shapeOf[seen[k]] !== shapeOf[seen[k - 1]]) entries++;
    const first = out.at + entries;
    let entry = -1;
    for (let k = 0; k < n; k++) {
      if (k === 0 || shapeOf[seen[k]] !== shapeOf[seen[k - 1]])
        setEntry(out, ++entry, shapes[shapeOf[seen[k]]], bytes, 0, first + k);
      out.instances[entry]++;
      ids[first + k] = seen[k];
    }
    out.entries = entries;
    out.drawn = n;
  }

  // Three's own list (an entry per instance), in the layout the shader reads.
  spread() {
    const ids = this._indirectTexture.image.data;
    const n = this._multiDrawCount;
    ids.copyWithin(n, 0, n);
    for (let i = 0; i < n; i++) ids[i] = n + i;
    this._multiDrawInstances.fill(1, 0, n);
    this.out.entries = this.out.drawn = n;
    this.finish();
  }

  // Take up a list written to the batch's own arrays and texture.
  finish() {
    const { entries, drawn } = this.out;
    this._multiDrawCount = entries;
    this.drawnInstances = drawn;
    if (!entries) return; // (nothing is drawn, so nothing is read)
    markListRows(this._indirectTexture, entries + drawn);
  }

  // Instance `i`'s sphere in the batch's space while it draws `shape` (reused: copy it to keep it).
  instanceSphere(i, shape) {
    this.getMatrixAt(i, clip);
    return this.getBoundingSphereAt(shape, sphere).applyMatrix4(clip);
  }

  boundInstance(i, shape) {
    const { center, radius } = this.instanceSphere(i, shape);
    this.bounds[i * 4] = center.x;
    this.bounds[i * 4 + 1] = center.y;
    this.bounds[i * 4 + 2] = center.z;
    this.bounds[i * 4 + 3] = radius;
    this.bounded[i] = 1;
  }

  // Keep shapeOf in step with Three's record of instance `i`.
  track(i) {
    const { visible, active, geometryIndex } = this._instanceInfo[i];
    this.shapeOf[i] = visible && active ? geometryIndex : -1;
  }

  copy(source) {
    super.copy(source);
    this.site = null;
    this.allocate();
    for (let i = 0; i < this._instanceInfo.length; i++) this.track(i);
    return this;
  }

  addInstance(shape) {
    const i = super.addInstance(shape);
    this.site = null; // (its poses are no longer the ones laid out)
    this.bounded[i] = 0;
    this.track(i);
    return i;
  }

  deleteInstance(i) {
    super.deleteInstance(i);
    this.track(i);
    return this;
  }

  setMatrixAt(i, matrix) {
    this.site = null;
    this.bounded[i] = 0;
    return super.setMatrixAt(i, matrix);
  }

  setGeometryIdAt(i, shape) {
    super.setGeometryIdAt(i, shape);
    this.bounded[i] = 0;
    this.site?.widen(i, this.instanceSphere(i, shape));
    this.track(i);
    return this;
  }

  setVisibleAt(i, visible) {
    super.setVisibleAt(i, visible);
    this.track(i);
    return this;
  }

  setGeometryAt(shape, geometry) {
    this.bounded.fill(0); // (any instance may draw it)
    this.site = null;
    return super.setGeometryAt(shape, geometry);
  }

  setInstanceCount(count) {
    super.setInstanceCount(count);
    this.site = null;
    this.allocate();
    for (let i = 0; i < this._instanceInfo.length; i++) this.track(i);
  }
}
