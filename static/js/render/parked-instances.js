// Parked cars for browsers without multi-draw. Each style has one set of
// fixed-capacity instance buffers per spatial cell. Pack active cars at the
// front so leaving a level actually stops submitting its vertices.
import * as THREE from "three";
import { BatchLOD } from "./batching.js";
import { freezeScenery, SHADOW_ONLY_LAYER } from "./lod.js";
import { PARKED_LIMITS } from "./parked-batch.js";

const CELL_M = 720;
const FAR = 4; // the slots of a lighter preset's shapes, which stand in for level 3 (far-detail.js)

// Keep one pending range even if an invisible mesh goes many frames between
// uploads. The first upload always sends the whole buffer.
function changed(attribute, slot, count) {
  const start = slot * attribute.itemSize,
    n = count * attribute.itemSize;
  const pending = attribute.updateRanges[0];
  if (pending) {
    const end = Math.max(pending.start + pending.count, start + n);
    pending.start = Math.min(start, pending.start);
    pending.count = end - pending.start;
  } else attribute.addUpdateRange(start, n);
  attribute.needsUpdate = true;
}

// Parts with identical membership share a mapping between cars and slots.
// The source transforms (one per body or wheel) never change, even on a seek.
class Slots extends THREE.Group {
  constructor(capacity, levels) {
    super();
    this.levels = levels;
    this.slots = new Int32Array(capacity).fill(-1);
    this.cars = [];
    this.parts = [];
    this.visible = false;
  }

  part(geometry, material, matrices, colors = null) {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    // The distant set covers almost the whole cell. Keep its bounds fixed.
    // Smaller sets are tightly bounded over their current members below.
    this.wide = this.levels.includes(3) || this.levels.includes(FAR);
    if (this.wide) {
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.computeBoundingSphere();
    }
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (colors) {
      mesh.setColorAt(0, colors[0]);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.visible = false;
    this.parts.push({ mesh, matrices, colors, per: matrices.length / this.slots.length });
    this.add(mesh);
    return mesh;
  }

  select(index, level) {
    let slot = this.slots[index];
    const active = this.levels.includes(level);
    const present = slot >= 0;
    if (active === present) return;
    if (active) {
      slot = this.cars.length;
      this.cars.push(index);
    } else {
      this.slots[index] = -1;
      // Fill the vacated position with the former tail, without shifting
      // any neighbours. Removing the last member changes only draw counts.
      index = this.cars.pop();
    }
    this.visible = this.cars.length > 0;
    const write = slot < this.cars.length;
    if (write) {
      this.slots[index] = slot;
      this.cars[slot] = index;
    }
    for (const { mesh, matrices, colors, per } of this.parts) {
      mesh.count = this.cars.length * per;
      mesh.visible = this.visible;
      // Three computes this once, lazily, from the new active prefix. This
      // also catches a replay adding a car outside the old frozen bounds.
      if (!this.wide) mesh.boundingSphere = null;
      if (!write) continue;
      for (let j = 0; j < per; j++) mesh.setMatrixAt(slot * per + j, matrices[index * per + j]);
      changed(mesh.instanceMatrix, slot * per, per);
      if (colors) {
        mesh.setColorAt(slot, colors[index]);
        changed(mesh.instanceColor, slot, 1);
      }
    }
  }
}

// Reuse multi-draw's hysteresis, projection, photo mode, hidden flag and
// counts verbatim. Only the way a level reaches the GPU differs.
class ParkedCarLOD extends BatchLOD {
  constructor(cars, kit, style) {
    super(PARKED_LIMITS, { projected: true, kind: "parked" });
    const { near, shell, distant, far, wheels, tire } = kit.style(style);
    const materials = kit.materials;
    const mats = cars.map((c) => new THREE.Matrix4().makeRotationY(c.psi).setPosition(c.x, 0, -c.y));
    const colors = cars.map((c) => new THREE.Color(c.color));
    const front = Math.max(...kit.wheelOffsets.map(([x]) => x));
    const wheelMats = [];
    cars.forEach((car, i) => {
      const steer = kit.steerOf(car);
      for (const [x, z] of kit.wheelOffsets) {
        const local = new THREE.Matrix4().makeTranslation(x, tire, z);
        if (steer && x === front) local.multiply(new THREE.Matrix4().makeRotationY(steer));
        wheelMats.push(mats[i].clone().multiply(local));
      }
    });
    const body = (shape, levels) => {
      const slots = new Slots(cars.length, levels);
      for (const part of ["paint", "glass", "trim", "chrome", "plate", "head", "tail"])
        if (shape[part]) slots.part(shape[part], materials[part], mats, part === "paint" ? colors : null);
      return slots;
    };
    const wheelMaterial = [materials.tire, materials.rim];
    this.full = body(near, [0, 1]);
    this.shell = body(shell, [2]);
    this.distant = body(distant, [3]);
    this.spokes = new Slots(cars.length, [0]);
    this.spokes.part(wheels, wheelMaterial, wheelMats);
    this.plain = new Slots(cars.length, [1]);
    this.plain.part(shell.wheels, wheelMaterial, wheelMats);
    const shade = new Slots(cars.length, [0, 1, 2]);
    const shadowPart = (slots, shape, name) => {
      const shadow = slots.part(shape.shadow, materials.trim, mats);
      shadow.name = name;
      shadow.castShadow = true;
      shadow.receiveShadow = false;
      shadow.layers.set(SHADOW_ONLY_LAYER);
    };
    shadowPart(shade, shell, "Parked car shadow");
    shadowPart(this.distant, distant, "Distant parked car shadow");
    this.discs = new Slots(cars.length, [2, 3]);
    this.discs.part(distant.wheels, wheelMaterial, wheelMats);
    this.sets = [this.full, this.shell, this.distant, this.spokes, this.plain, this.discs, shade];
    this.add(...this.sets);
    this.objects = cars.map((car, index) => ({ x: car.x, y: 0, z: -car.y, level: 0, hidden: false, index }));
    for (const object of this.objects) this.apply(object);
    this.prepareFar = () => {
      const shapes = far();
      const slots = new Slots(cars.length, [FAR]);
      for (const part of ["paint", "glass", "trim", "rim"])
        slots.part(shapes[part], materials[part], mats, part === "paint" ? colors : null);
      shadowPart(slots, shapes, "Far parked car shadow");
      this.sets.push(slots);
      this.add(slots);
      freezeScenery(this);
    };
  }

  apply({ index, level, hidden }) {
    const shown = this.cheap && level === this.limits.length ? FAR : level;
    for (const slots of this.sets) slots.select(index, hidden ? -1 : shown);
  }
}

export function buildInstancedParkedCars(cars, kit) {
  const group = new THREE.Group();
  group.name = "Parked cars";
  const instances = (group.userData.instances = new WeakMap());
  group.userData.count = cars.length;
  const chunks = new Map();
  for (const car of cars) {
    const style = kit.styleOf(car);
    const key = `${Math.floor(car.x / CELL_M)},${Math.floor(car.y / CELL_M)}|${style}`;
    if (!chunks.has(key)) chunks.set(key, { style, list: [] });
    chunks.get(key).list.push(car);
  }
  for (const { style, list } of chunks.values()) {
    const lod = new ParkedCarLOD(list, kit, style);
    list.forEach((car, index) => instances.set(car, { lod, index }));
    group.add(freezeScenery(lod));
  }
  return group;
}
