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
import * as THREE from "three";
import { usesSceneFog } from "./pass-culling.js";

const THREE_INDEX = /float getIndirectIndex\( const in int i \) \{[^}]*\}/;
export const RUN_INDEX = `float getIndirectIndex( const in int i ) {
		int size = textureSize( batchingIdTexture, 0 ).x;
		int at = int( texelFetch( batchingIdTexture, ivec2( i % size, i / size ), 0 ).r ) + gl_InstanceID;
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

const clip = new THREE.Matrix4(),
  frustumOf = new THREE.Frustum(),
  sphere = new THREE.Sphere(),
  planes = new Float64Array(24);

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
      let low = [Infinity, Infinity, Infinity],
        high = [-Infinity, -Infinity, -Infinity];
      for (const i of list) {
        this.order[at++] = i;
        this.cellOf[i] = cell;
        const c = bounds.subarray(i * 4, i * 4 + 3);
        low = low.map((v, k) => Math.min(v, c[k]));
        high = high.map((v, k) => Math.max(v, c[k]));
      }
      low.forEach((v, k) => {
        this.cells[cell * 4 + k] = (v + high[k]) / 2;
      });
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

// Give each large unmoving batch a site, shared by the batches whose instances have the same poses. A
// site counts ids from zero, so a batch with a deleted instance goes without and tests each on its own.
export function shareSites(batches) {
  const groups = [];
  for (const batch of batches) {
    if (!batch || batch.instanceCount < SITE_MIN || batch.instanceCount !== batch._instanceInfo.length) continue;
    const poses = batch._matricesTexture.image.data;
    const group = groups.find(
      ([first]) =>
        first.instanceCount === batch.instanceCount &&
        first._matricesTexture.image.data.length === poses.length &&
        first._matricesTexture.image.data.every((v, i) => v === poses[i]),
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
    this.setGeometrySize(this._maxVertexCount + vertices, this._maxIndexCount + indices);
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
    this._multiDrawInstances = new Int32Array(n); // how many instances each entry draws
    this.drawnInstances = 0;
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
    const frustum = camera.instanceCamera && usesSceneFog(material) ? camera.instanceCamera : camera;
    super.onBeforeRender(renderer, scene, frustum, geometry, material, group);
  }

  _updateDrawParameters(camera, geometry, material, drawFormat = "multiDraw") {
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
    let seen = this.seen,
      n = 0;
    if (this.perObjectFrustumCulled) {
      setPlanes(camera, this.matrixWorld);
      // (a transparent batch blends in instance order, which cells would change)
      if (this.site && !material.transparent) {
        n = this.site.cull();
        seen = this.site.seen;
      } else n = this.cull();
    } else for (let i = 0; i < this._instanceInfo.length; i++) if (this.shapeOf[i] >= 0) seen[n++] = i;
    if (material.transparent) this.runsInOrder(seen, n, bytes);
    else this.runsByShape(seen, n, bytes, camera.farShapes ? this.farOf : null);
    this._multiDrawBytesPerElement = bytes;
    this._mergedDrawCount = 0;
    this._visibilityChanged = false;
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
    const ids = this._indirectTexture.image.data;
    let entry = 0,
      at = entries;
    for (let shape = 0; entry < entries; shape++) {
      if (tally[shape] === 0) continue;
      this.setEntry(entry, shapes[shape], bytes, tally[shape], at);
      next[shape] = at;
      at += tally[shape];
      entry++;
    }
    for (let k = 0; k < n; k++) {
      let shape = shapeOf[seen[k]];
      if (farOf !== null && shape >= 0) shape = farOf[shape];
      if (shape >= 0) ids[next[shape]++] = seen[k];
    }
    this.finish(entries, drawn);
  }

  // An entry for each stretch of neighbouring instances that draw the same shape.
  runsInOrder(seen, n, bytes) {
    const { shapeOf } = this;
    const shapes = this._geometryInfo;
    const ids = this._indirectTexture.image.data;
    let entries = 0;
    for (let k = 0; k < n; k++) if (k === 0 || shapeOf[seen[k]] !== shapeOf[seen[k - 1]]) entries++;
    let entry = -1;
    for (let k = 0; k < n; k++) {
      if (k === 0 || shapeOf[seen[k]] !== shapeOf[seen[k - 1]])
        this.setEntry(++entry, shapes[shapeOf[seen[k]]], bytes, 0, entries + k);
      this._multiDrawInstances[entry]++;
      ids[entries + k] = seen[k];
    }
    this.finish(entries, n);
  }

  // Three's own list (an entry per instance), in the layout the shader reads.
  spread() {
    const ids = this._indirectTexture.image.data;
    const n = this._multiDrawCount;
    ids.copyWithin(n, 0, n);
    for (let i = 0; i < n; i++) ids[i] = n + i;
    this._multiDrawInstances.fill(1, 0, n);
    this.finish(n, n);
  }

  setEntry(entry, shape, bytes, instances, start) {
    this._multiDrawStarts[entry] = shape.start * bytes;
    this._multiDrawCounts[entry] = shape.count;
    this._multiDrawInstances[entry] = instances;
    this._indirectTexture.image.data[entry] = start;
  }

  finish(entries, drawn) {
    this._multiDrawCount = entries;
    this.drawnInstances = drawn;
    if (!entries) return; // (nothing is drawn, so nothing is read)
    // Send only the texels in use. Three counts a range four to a texel whatever the format, and
    // a range must stay within a row.
    const texture = this._indirectTexture;
    const { width } = texture.image;
    texture.clearUpdateRanges();
    for (let at = 0; at < entries + drawn; at += width)
      texture.addUpdateRange(at * 4, Math.min(width, entries + drawn - at) * 4);
    texture.needsUpdate = true;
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
