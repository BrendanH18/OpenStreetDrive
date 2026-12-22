// What a graphics preset leaves out of the distance. High and Ultra have no row, so they draw every
// shape as its builder made it. Low swaps the last level of each kind of scenery for a cheaper shape
// and brings the switch to it closer. SceneView.setQuality hands the row to every registered LOD, and
// a still from photo mode ignores it (SceneView.prepareFrame).
//
// People, cyclists, animals, signals, signs, road markings, crossings and the cars' lamps have no
// entry here: they look the same on every preset.
import * as THREE from "three";

// No preset changes anything nearer than this to the camera, whatever the user's own detail scale and
// the size of the window make of the distances below.
export const KEEP_M = 40;

// [inward, outward] metres at the standard view, as for BatchLOD: past `outward` the cheaper shape
// draws, and the detailed one comes back inside `inward`. A static chunk measures from its near edge.
export const FAR_DETAIL = {
  low: {
    parked: [110, 130], // a parked car: a hull, a greenhouse and flat wheels (from where its lamps stop anyway)
    traffic: [60, 70], // a moving car's body and wheels: the parked cars' middle level
    tree: [110, 125], // a street tree: fewer, larger leaf cards and a plainer trunk
    lamp: [80, 95], // a street light's pole and head (its lens keeps its area)
    trim: [120, 135], // a chunk's railings, gutters, curb faces and other parts a pixel or two wide
    bank: [80, 95], // a snowbank: every third step along the kerb and across it
    ground: [85, 100], // mulch rings, fallen leaves and potholes, whose far side is a fraction of a pixel deep
    fronts: [48, 56], // the railings, brackets and other fine woodwork of the houses (near-trim.js): none past it
    yard: [80, 92], // fences, walls and plants (yards.js): none past it
    yardGround: [110, 125], // beds, paving and parking lots: plain lawn past it
    lotCars: [85, 95], // the cars parked in those lots: none past it
    backdrop: [0, 0], // the filler houses and trees past the map, never near the road
    farShadows: true, // the far sun cascade draws every caster's cheapest shape
  },
};
export const farDetail = (quality) => (Object.hasOwn(FAR_DETAIL, quality) ? FAR_DETAIL[quality] : null);

// The limit of scenery that only a preset simplifies.
export const NEVER = [Infinity, Infinity];

// A builder's switch distances under the user's scale and, for the last one, a preset's own: whichever
// is closer, but never inside `keep` metres, where the cheaper shape would show.
export function detailLimits(base, scale = 1, preset = null, keep = KEEP_M) {
  const limits = base.map(([inward, outward]) => [inward * scale, outward * scale]);
  if (!preset || !limits.length) return limits;
  const [inward, outward] = limits.at(-1);
  const [near, far] = preset;
  // (the floor keeps the same share of hysteresis, so nothing flickers at 40 m either)
  const floor = near > 0 ? keep * (far / near) : keep;
  limits[limits.length - 1] = [
    Math.max(keep, Math.min(inward, near * scale)),
    Math.max(floor, Math.min(outward, far * scale)),
  ];
  return limits;
}

// Meshes and batches drawn with one of two geometries, for scenery without a level per object: the
// backdrop, and the far trees where there is no multi-draw. `far` makes the cheaper geometry the first time
// a preset asks for it. `around` is the sphere of a mesh the camera can come near to: it swaps by the distance to
// the sphere's edge, under the same limits as a BatchLOD. A mesh without one swaps at once, and so does a batch.
export class MeshSwap extends THREE.Object3D {
  constructor(kind) {
    super();
    this.kind = kind;
    this.isLOD = true; // SceneView updates it once a frame (addScenery)
    this.autoUpdate = false;
    this.meshes = [];
    this.batches = [];
    this.row = null;
    this.cheap = false;
    this.detailScale = 1;
  }

  swap(mesh, far, around = null) {
    this.meshes.push({ mesh, far, around, near: mesh.geometry, swapped: false });
    this.moves ||= !!around;
  }

  // The same for every instance of a SceneBatch. `shapes`: [[id, far], ...] for the ones with a cheaper shape.
  swapBatch(batch, shapes) {
    if (shapes.length) this.batches.push({ batch, shapes, other: null });
  }

  setDetailScale(scale) {
    this.detailScale = scale;
  }

  setFarDetail(table) {
    this.row = table?.[this.kind] ?? null;
  }

  levelCounts() {
    return []; // (its meshes are no objects of their own)
  }

  update(camera, photoMode = false, projection = 1) {
    const cheap = !!this.row && !photoMode;
    const switched = cheap !== this.cheap;
    if (!switched && !(cheap && this.moves)) return;
    this.cheap = cheap;
    const [[inward, outward]] = detailLimits([NEVER], this.detailScale, this.row, KEEP_M / projection);
    for (const item of this.meshes) {
      const { mesh, around } = item;
      const swapped =
        cheap &&
        (!around ||
          camera.position.distanceTo(around.center) - around.radius > (item.swapped ? inward : outward) * projection);
      if (swapped === item.swapped) continue;
      item.swapped = swapped;
      if (swapped) item.cheap ??= item.far(item.near);
      mesh.geometry = swapped ? item.cheap : item.near;
    }
    if (!switched) return;
    for (const item of this.batches) {
      const { batch, shapes } = item;
      if (!item.other) {
        const ids = batch.addShapes(shapes.map(([, far]) => far()));
        item.other = new Map(); // each shape's stand-in, both ways
        for (const [i, [own]] of shapes.entries()) {
          batch.boundAs(ids[i], own);
          item.other.set(own, ids[i]).set(ids[i], own);
        }
      }
      for (let i = 0; i < batch.instanceCount; i++) {
        const shape = item.other.get(batch.getGeometryIdAt(i));
        if (shape !== undefined) batch.setGeometryIdAt(i, shape);
      }
    }
  }
}

// Flat things drawn as one ground mesh for the whole map, `corners` each and the first of those at its
// middle. A lighter preset draws only the ones near the camera, by an index it rebuilds every few metres.
const STEP_M = 4;
const EYE_M = 3; // the chase camera's height, which the distances in the table are for
export class NearGround extends THREE.Object3D {
  constructor(mesh, corners) {
    super();
    this.isLOD = true; // SceneView updates it once a frame (addScenery)
    this.autoUpdate = false;
    this.geometry = mesh.geometry;
    this.corners = corners;
    this.own = mesh.geometry.getIndex();
    this.row = null;
    this.detailScale = 1;
    this.shown = null; // which of them are drawn now, while a preset thins them
    this.last = new THREE.Vector3();
    mesh.add(this);
  }

  setDetailScale(scale) {
    this.detailScale = scale;
    this.stale = true;
  }

  setFarDetail(table) {
    this.row = table?.ground ?? null;
    this.stale = true;
  }

  levelCounts() {
    return [];
  }

  update(camera, photoMode = false, projection = 1) {
    if (!this.row || photoMode) {
      if (!this.shown) return;
      this.shown = null;
      this.geometry.setIndex(this.own);
      this.geometry.setDrawRange(0, Infinity);
      return;
    }
    const p = camera.position;
    if (this.shown && !this.stale && this.size === projection && p.distanceTo(this.last) < STEP_M) return;
    this.stale = false;
    this.size = projection;
    this.last.copy(p);
    // (from higher up they cover more of the picture: twice as far from four times the height)
    const reach = projection * Math.max(1, Math.sqrt(p.y / EYE_M));
    const [[inward, outward]] = detailLimits([NEVER], this.detailScale, this.row, (KEEP_M + STEP_M) / reach);
    const position = this.geometry.getAttribute("position"),
      at = (corner) => this.own?.getX(corner) ?? corner;
    const count = (this.own ?? position).count / this.corners;
    this.shown ??= new Uint8Array(count);
    let drawn = 0;
    for (let i = 0; i < count; i++) {
      const middle = at(i * this.corners);
      const d = Math.hypot(position.getX(middle) - p.x, position.getZ(middle) - p.z) / reach;
      this.shown[i] = d < (this.shown[i] ? outward : inward) ? 1 : 0;
      drawn += this.shown[i];
    }
    const size = drawn * this.corners;
    if (!(this.index?.count >= size)) {
      const room = THREE.MathUtils.ceilPowerOfTwo(Math.max(size, 1024));
      this.index = new THREE.BufferAttribute(
        position.count > 65535 ? new Uint32Array(room) : new Uint16Array(room),
        1,
      ).setUsage(THREE.DynamicDrawUsage);
    }
    let n = 0;
    for (let i = 0; i < count; i++)
      if (this.shown[i]) for (let k = 0; k < this.corners; k++) this.index.array[n++] = at(i * this.corners + k);
    this.index.clearUpdateRanges();
    this.index.addUpdateRange(0, size);
    this.index.needsUpdate = true;
    if (this.geometry.getIndex() !== this.index) this.geometry.setIndex(this.index);
    this.geometry.setDrawRange(0, size);
  }
}
