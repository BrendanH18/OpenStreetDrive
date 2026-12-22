import * as THREE from "three";
import { conform, harmonize, multiDrawAvailable, SceneBatch, splitGroups } from "./batching.js";
import { LAMP_SIGNATURE, LAMP_VARYING } from "./car-finish.js";
import { signalGlowMaterial } from "./signal-lamps.js";

// Keep batches spatial so reflection, shadow and main cameras can still cull distant traffic.
const BATCH_CELL = 120;
// A multi-draw batch whose material no car has used for this many frames is released.
export const IDLE_FLUSHES = 1800;
// A rebuilt multi-draw batch keeps this much room for its shapes, so shapes that join it later (a
// body style first seen, or back after a while) are added in place rather than rebuilding it.
const ROOM = 1.5;
// Past this distance from the camera a batched car leaves out its plates and brightwork, as
// distant parked cars do (a few pixels each, but every instance is vertex work and culling).
export const TRAFFIC_DETAIL_M = 150;
const DETAIL_PARTS = new Set(["plates", "brightwork"]);
// A bicycle past the same distance leaves out its spokes and hubs, cranks and mudguards (a few pixels
// at most), and its rider stops casting a shadow of their own.
const BIKE_DETAIL_PARTS = new Set(["hub-and-spokes", "mudguards-and-rack"]);
const bikeDetail = (part) => BIKE_DETAIL_PARTS.has(part.name) || part.parent?.name === "crankset";

// Swap a moving car's body, windows, trim and wheels for the shapes of a parked car's middle level (on a
// lighter preset, past FAR_DETAIL's `traffic`), or put its own back. Its lamps and their glows stay as they
// are at every distance. The animated meshes keep their poses, so the batches and the shadows follow.
export function setFarBody(car, far) {
  const { farShapes, body, wheels } = car.userData;
  if (!farShapes || !!car.userData.farBody === far) return;
  car.userData.farBody = far;
  const shapes = farShapes();
  const swap = (mesh, shape) => {
    if (!mesh || !shape) return;
    mesh.userData.ownShape ??= mesh.geometry;
    mesh.geometry = far ? shape : mesh.userData.ownShape;
  };
  for (const part of body.children) swap(part, shapes[part.name]);
  for (const { wheel } of wheels) swap(wheel, shapes.wheels);
}

export class TrafficCarBatches {
  // `farRange()`: [inward, outward] metres at which a lighter preset gives a car its cheaper body
  // (SceneView.farRange), or null.
  constructor(scene, { multiDraw = multiDrawAvailable(), camera = null, farRange = null } = {}) {
    this.scene = scene;
    this.camera = camera;
    this.farRange = farRange;
    this.buckets = new Map();
    this.multi = multiDraw ? new MultiDrawTraffic(scene, camera) : null;
    this.brakes = new BrakeGlows(scene, camera);
  }

  // A bicycle's rigid parts (frame, wheels, bars, saddle, lamps, cranks, fittings, the rider's helmet)
  // join the same batches; the rider's skinned body keeps its own draw.
  addBike(bike) {
    if (this.multi) return this.multi.addBike(bike);
    const { x, z } = bike.position;
    const cell = `${Math.floor(x / BATCH_CELL)},${Math.floor(z / BATCH_CELL)}`;
    bike.updateMatrixWorld();
    for (const part of bikeParts(bike))
      if (!part.material.transparent && !part.material.userData.batchTint) this.addPart(cell, part);
  }

  // Only the glows of a vehicle's brakes and headlamps, for one whose other parts keep their own draws (a
  // bus, a car a feature keeps beside the fleet): the glows still join the fleet's one instanced draw.
  addGlows(car) {
    this.brakes.add(car);
  }

  // Give a car the body its distance asks for: one of the fleet's, or one that keeps its own draws.
  thin(car) {
    if (!this.camera || !this.farRange || !car.userData.farShapes) return;
    const range = (this.range ??= { now: this.farRange() }).now; // (one for every car until the flush)
    const limit = range?.[car.userData.farBody ? 0 : 1];
    setFarBody(car, !!range && car.position.distanceToSquared(this.camera.position) > limit ** 2);
  }

  add(car) {
    this.brakes.add(car);
    this.thin(car);
    if (this.multi) return this.multi.add(car);
    const { x, z } = car.position;
    const cell = `${Math.floor(x / BATCH_CELL)},${Math.floor(z / BATCH_CELL)}`;
    const { body, wheels, tail } = car.userData;
    car.updateMatrixWorld();
    for (const part of body.children)
      if (part.isMesh && part.material !== tail && !part.material.transparent) this.addPart(cell, part);
    for (const { wheel } of wheels) this.addPart(cell, wheel);
    for (const arm of car.userData.wipers ?? []) this.addPart(cell, arm);
  }

  addPart(cell, part) {
    // Keep the source mesh as the animation target. Its visibility still belongs to the animator.
    part.layers.enable(0);
    const materialId = Array.isArray(part.material) ? part.material[0].id : part.material.id;
    const key = `${cell}:${part.geometry.id}:${materialId}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { present: false, parts: [], batch: null };
      this.buckets.set(key, bucket);
    }
    bucket.present = true;
    for (let object = part; object; object = object.parent) {
      if (!object.visible) return;
    }
    bucket.parts.push(part);
  }

  flush() {
    this.range = null;
    this.brakes.flush();
    if (this.multi) return this.multi.flush();
    for (const [key, bucket] of this.buckets) {
      const { parts } = bucket;
      const count = parts.length;
      if (!bucket.present) {
        this.retire(bucket.batch);
        this.buckets.delete(key);
        continue;
      }
      // A lone part keeps its tight culling. Keep the buffer when lamps blink off and back on.
      if (count < 2) {
        if (bucket.batch) {
          bucket.batch.count = 0;
          bucket.batch.visible = false;
        }
      } else {
        const first = parts[0];
        if (!bucket.batch || bucket.batch.instanceMatrix.count < count) {
          this.retire(bucket.batch);
          const capacity = Math.max(count, (bucket.batch?.instanceMatrix.count ?? 0) * 2);
          const batch = new THREE.InstancedMesh(first.geometry, first.material, capacity);
          batch.name = "moving-traffic-batch";
          batch.castShadow = first.castShadow;
          batch.receiveShadow = first.receiveShadow;
          batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          this.scene.add(batch);
          bucket.batch = batch;
        }
        const { batch } = bucket;
        batch.count = count;
        batch.visible = true;
        for (let i = 0; i < count; i++) {
          const part = parts[i];
          batch.setMatrixAt(i, part.matrixWorld);
          part.layers.disable(0);
        }
        batch.instanceMatrix.clearUpdateRanges();
        batch.instanceMatrix.addUpdateRange(0, count * 16);
        batch.instanceMatrix.needsUpdate = true;
        batch.computeBoundingSphere();
      }
      bucket.present = false;
      parts.length = 0;
    }
  }

  retire(batch) {
    if (!batch) return;
    batch.removeFromParent();
    // The source car factory owns the shared geometry and materials.
    batch.dispose();
  }
}

// Every batched car's brake glows (two additive sprites at its rear lamps) drawn as one instanced
// draw of camera-facing quads, the way the signal glows are: additive light adds up in any order,
// so one draw for the fleet looks the same as a sprite per lamp. Each glow's strength carries its
// sprite's opacity. The sprites stay the animation targets (syncCar sets their opacity and
// visibility) and leave every camera's layers while the batch draws them.
// Lit headlamps' glare (head-glare.js) shares the draw. A headlamp shines ahead, so its glare fades out as
// the camera moves round behind the nose. (Seen in a mirror, a vehicle behind has the camera in front of it.)
export const BRAKE_GLOW_ORDER = 5;
const GLOW_OPACITY = 0.9; // signalGlowMaterial's own
export class BrakeGlows {
  constructor(scene, camera = null) {
    this.scene = scene;
    this.camera = camera;
    this.sprites = [];
    this.masks = new WeakMap();
    this.mesh = null;
    this.matrix = new THREE.Matrix4();
    this.position = new THREE.Vector3();
    this.axis = new THREE.Vector3();
    this.sight = new THREE.Vector3();
  }

  add(car) {
    const { brake, glare } = car.userData;
    for (const sprite of glare ?? []) if (sprite.material.opacity > 0.02) this.sprites.push(sprite);
    if (!Array.isArray(brake) || !brake.length) return; // (a truck's brake lamps are a material: their glows are with its glare)
    // (marked, so a check can tell the cars whose glows the batch draws)
    car.userData.brakesBatched = true;
    for (const sprite of brake) {
      const mask = this.masks.get(sprite);
      if (mask !== undefined) {
        sprite.layers.mask = mask;
        this.masks.delete(sprite);
      }
      let shown = sprite.isSprite;
      for (let object = sprite; shown && object; object = object.parent) shown = object.visible;
      if (!shown) continue;
      this.sprites.push(sprite);
    }
  }

  prepare(count) {
    if (this.mesh && count <= this.mesh.instanceMatrix.count) return this.mesh;
    const capacity = Math.max(16, count * 2, (this.mesh?.instanceMatrix.count ?? 0) * 2);
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute(
      "signalColor",
      new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    geometry.setAttribute(
      "signalStrength",
      new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1).setUsage(THREE.DynamicDrawUsage),
    );
    const mesh = new THREE.InstancedMesh(geometry, this.mesh?.material ?? signalGlowMaterial(), capacity);
    mesh.name = "moving traffic brake glows";
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.renderOrder = BRAKE_GLOW_ORDER;
    mesh.frustumCulled = false; // (the quads face the camera wherever the cars are)
    mesh.count = 0;
    if (this.mesh) {
      this.mesh.removeFromParent();
      this.mesh.geometry.dispose();
      this.mesh.dispose();
    }
    this.scene.add(mesh);
    this.mesh = mesh;
    return mesh;
  }

  flush() {
    const count = this.sprites.length;
    if (!count && !this.mesh) return;
    const rebuilt = !this.mesh || count > this.mesh.instanceMatrix.count;
    const mesh = this.prepare(count);
    const colors = mesh.geometry.getAttribute("signalColor"),
      strengths = mesh.geometry.getAttribute("signalStrength");
    const matrices = mesh.instanceMatrix.array,
      tints = colors.array,
      f = Math.fround;
    // (only what moved or changed brightness since the last frame is uploaded)
    let moved = rebuilt || count !== mesh.count,
      tinted = moved;
    for (let i = 0; i < count; i++) {
      const sprite = this.sprites[i];
      sprite.updateWorldMatrix(true, false);
      this.position.setFromMatrixPosition(sprite.matrixWorld);
      const size = sprite.scale.x * this.axis.setFromMatrixColumn(sprite.parent.matrixWorld, 0).length();
      const e = this.matrix.makeScale(size, size, size).setPosition(this.position).elements;
      for (let k = 0; k < 16 && !moved; k++) moved = matrices[i * 16 + k] !== f(e[k]);
      mesh.setMatrixAt(i, this.matrix);
      const { color, opacity, userData } = sprite.material;
      let strength = opacity / GLOW_OPACITY;
      if (userData.beam) {
        const { sight, axis, camera } = this;
        if (camera) sight.copy(camera.position).sub(this.position).normalize();
        const ahead = camera ? sight.dot(axis.normalize()) : 1;
        strength *= -Math.max(0, Math.min(1, ahead * 3)); // (negative: it only dims in fog)
      }
      const c = i * 3;
      tinted ||=
        strengths.getX(i) !== f(strength) ||
        tints[c] !== f(color.r) ||
        tints[c + 1] !== f(color.g) ||
        tints[c + 2] !== f(color.b);
      strengths.setX(i, strength);
      colors.setXYZ(i, color.r, color.g, color.b);
      this.masks.set(sprite, sprite.layers.mask);
      sprite.layers.mask = 0;
    }
    mesh.count = count;
    mesh.visible = count > 0;
    if (count && moved) {
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, count * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (count && tinted) {
      for (const attribute of [colors, strengths]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
    this.sprites.length = 0;
  }
}

// The meshes of a bicycle the batches can draw: every plain mesh under it but the rider's skinned body,
// its contact shadow (which joins the decal batches on its own) and the rear lamp, which blinks by
// swapping its material every frame and so keeps its own draw.
function bikeParts(bike) {
  const parts = [];
  const { blob, rear } = bike.userData;
  bike.traverse((object) => {
    if (object.isMesh && !object.isSkinnedMesh && !object.isInstancedMesh && object !== blob && object !== rear)
      parts.push(object);
  });
  return parts;
}

// With multi-draw, every ordinary car's opaque parts that share a material draw together, whatever
// the body style or where the car is: one BatchedMesh per material (and shadow setting) holds each
// part's shape, and each frame places one instance per visible part at that part's animated pose.
// BatchedMesh culls every instance against each camera, so the batch itself is never culled whole.
// Wheels split into tire and rim shapes. Rear lamps share one batch too: each car's glow (its
// lamps' emissive intensity, which follows its brakes and lights) rides in its instance colour's
// alpha. Each car's contact-shadow decal joins a batch of decals of its size (they are ground
// shading drawn in one render order, so their order among themselves does not matter). Car paint
// and bicycle frames, one material per colour, share a white material per finish with the colour per
// instance; bicycles' rigid parts and the driven car's wipers join like any part. Other transparent
// parts keep their own draws (brake glows have BrakeGlows above).
class MultiDrawTraffic {
  constructor(scene, camera = null) {
    this.scene = scene;
    this.camera = camera;
    this.entries = new Map();
    this.pieces = new WeakMap();
    this.glow = new THREE.Vector4();
    this.flushes = 0;
    this.shapes = new Map(); // canonical decal planes by size
    this.masks = new WeakMap(); // batched part -> its own layer mask
  }

  add(car) {
    const { body, wheels, tail } = car.userData;
    car.updateMatrixWorld();
    const far = !!this.camera && car.position.distanceToSquared(this.camera.position) > TRAFFIC_DETAIL_M ** 2;
    for (const part of body.children) {
      if (!part.isMesh || part.material.transparent) continue;
      // (the plates' draw also holds the unlit lamps' lenses, so a lighter preset's far body keeps it)
      if ((far && DETAIL_PARTS.has(part.name)) || (car.userData.farBody && part.name === "brightwork")) {
        this.restore(part);
        this.hide(part); // drawn by neither the batch nor itself this frame
        continue;
      }
      if (part.material === tail) this.addTail(part, tail);
      else if (part.material.userData.batchTint) this.addTinted(part);
      else this.addPart(part, part.material, part.geometry);
    }
    for (const { wheel } of wheels) {
      const materials = [wheel.material].flat();
      if (materials.length === 1) {
        this.addPart(wheel, materials[0], wheel.geometry);
        continue;
      }
      let pieces = this.pieces.get(wheel.geometry);
      if (!pieces) {
        pieces = splitGroups(wheel.geometry);
        this.pieces.set(wheel.geometry, pieces);
      }
      wheel.geometry.groups.forEach((group, k) => this.addPart(wheel, materials[group.materialIndex ?? k], pieces[k]));
    }
    // (the driven car's wiper blades sweep on their own mounts, outside the body's own parts)
    for (const arm of car.userData.wipers ?? []) this.addPart(arm, arm.material, arm.geometry);
    // The soft contact shadow under each car: one transparent decal, the same for a body style. Past
    // the detail distance it is a smudge a few pixels across under a car of a dozen, and is left out.
    this.addBlob(car.userData.blob, far);
  }

  addBlob(blob, far) {
    if (!blob?.isMesh) return;
    if (far) {
      this.restore(blob);
      this.hide(blob);
      return;
    }
    this.addPart(blob, blob.material, this.canonical(blob.geometry), `blob:${blob.material.id}:${blob.renderOrder}`);
  }

  addBike(bike) {
    bike.updateMatrixWorld();
    const far = !!this.camera && bike.position.distanceToSquared(this.camera.position) > TRAFFIC_DETAIL_M ** 2;
    const { rider } = bike.userData;
    if (rider) rider.traverse((o) => o.isSkinnedMesh && (o.castShadow = !far));
    for (const part of bikeParts(bike)) {
      if (part.material.transparent) continue;
      if (far && bikeDetail(part)) {
        this.restore(part);
        this.hide(part); // drawn by neither the batch nor itself this frame
        continue;
      }
      if (part.material.userData.batchTint) this.addTinted(part);
      else this.addPart(part, part.material, part.geometry);
    }
    this.addBlob(bike.userData.blob, far);
  }

  // Parts whose material says `batchTint` (car paint and bicycle frames, one material per colour)
  // share one white material per tint and carry their colour in the instance colour.
  addTinted(part) {
    this.restore(part);
    const source = part.material;
    const key = `tint:${source.userData.batchTint}:${source.type}:${part.castShadow}`;
    if (!this.entries.has(key)) {
      const material = source.clone();
      material.color.set(0xffffff);
      // (a clone leaves the shader hooks behind: keep the source's, so snow and the analytic night
      // lights reach the batch through the same uniforms)
      material.onBeforeCompile = source.onBeforeCompile;
      material.customProgramCacheKey = source.customProgramCacheKey;
      // (and no surface of its own: the weather wets the sources, whose darkened colours become the
      // instance colours, and the batch takes their wet finish in flush, instead of being darkened twice)
      material.userData = { batchTinted: source.userData.batchTint };
      const entry = this.entry(key, material, part);
      entry.owned = true;
      entry.colors = [];
    }
    if (this.addPart(part, null, part.geometry, key)) this.entries.get(key).colors.push(source.color);
  }

  // Cars build their own contact-shadow plane; planes of the same size share one batch shape.
  canonical(geometry) {
    if (!geometry.parameters) return geometry;
    const key = `${geometry.type}:${JSON.stringify(geometry.parameters)}`;
    let shape = this.shapes.get(key);
    if (!shape) {
      shape = geometry;
      this.shapes.set(key, shape);
    }
    return shape;
  }

  // Rear lamps batch by colour and glow colour; the glow strength is per instance.
  addTail(part, tail) {
    this.restore(part); // (its own layers, before a new batch copies them)
    const key = `tail:${tail.color.getHex()}:${tail.emissive.getHex()}:${!!tail.userData.lampSignature}:${part.castShadow}`;
    if (!this.entries.has(key)) {
      const entry = this.entry(key, lampGlowMaterial(tail), part);
      entry.owned = true;
      entry.glows = [];
    }
    if (this.addPart(part, null, part.geometry, key)) this.entries.get(key).glows.push(tail.emissiveIntensity);
  }

  entry(key, material, part) {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        material,
        castShadow: part.castShadow,
        receiveShadow: part.receiveShadow,
        parts: [],
        shapes: [],
        batch: null,
        idle: 0,
        owned: false,
        renderOrder: part.renderOrder,
        layers: part.layers.mask, // (the contact shadows skip the wet-road mirror)
        seen: new Map(), // shape -> the flush that last drew it
      };
      this.entries.set(key, entry);
    }
    return entry;
  }

  // A batched part leaves every camera's layers until it is added again: its own mask is kept.
  hide(part) {
    if (!this.masks.has(part)) this.masks.set(part, part.layers.mask);
    part.layers.mask = 0;
  }

  restore(part) {
    const mask = this.masks.get(part);
    if (mask === undefined) return;
    part.layers.mask = mask;
    this.masks.delete(part);
  }

  addPart(part, material, geometry, key = `${material.id}:${part.castShadow}`) {
    // Keep the source mesh as the animation target. Its visibility still belongs to the animator.
    this.restore(part);
    for (let object = part; object; object = object.parent) if (!object.visible) return false;
    const entry = this.entry(key, material, part);
    entry.name ??= `moving traffic ${part.name || "wheels"}`;
    entry.parts.push(part);
    entry.shapes.push(geometry);
    entry.seen.set(geometry, this.flushes);
    return true;
  }

  // Room for the shapes this material has drawn lately and `count` instances. A shape the batch
  // lacks joins it in place while the batch has room for it (only that shape's range uploads). An
  // outgrown batch is rebuilt with half as much room again, leaving out shapes no car has drawn for
  // IDLE_FLUSHES frames: a long drive past many body styles neither rebuilds the batch each time a
  // style comes back into view nor grows it without bound.
  prepare(entry, count) {
    const { batch } = entry;
    if (batch && count <= batch.maxInstanceCount && entry.shapes.every((shape) => this.fit(batch, shape))) return batch;
    for (const [shape, flush] of entry.seen) if (this.flushes - flush > IDLE_FLUSHES) entry.seen.delete(shape);
    const shapes = [...entry.seen.keys()];
    const views = harmonize(shapes);
    let vertices = 0,
      indices = 0;
    for (const view of views) {
      vertices += view.getAttribute("position").count;
      indices += view.getIndex()?.count ?? 0;
    }
    const capacity = Math.max(16, count * 2, entry.batch?.maxInstanceCount ?? 0);
    const room = { vertices: Math.ceil(vertices * ROOM), indices: Math.max(1, Math.ceil(indices * ROOM)) };
    const next = new SceneBatch(capacity, room.vertices, room.indices, entry.material);
    next.name = entry.name ?? "moving-traffic-batch";
    next.renderOrder = entry.renderOrder;
    next.layers.mask = entry.layers;
    next.castShadow = entry.castShadow;
    next.receiveShadow = entry.receiveShadow;
    next.sortObjects = false;
    next.frustumCulled = false; // its instances move; each is culled on its own
    next.userData.geometryIds = new Map(shapes.map((shape, i) => [shape, next.addGeometry(views[i])]));
    // (its first upload sends whole buffers; the ranges each shape marked would otherwise stay and
    // make the first shape added in place upload all of them again)
    for (const attribute of Object.values(next.geometry.attributes)) attribute.clearUpdateRanges();
    next.geometry.index?.clearUpdateRanges();
    next.userData.room = room;
    next.userData.used = { vertices, indices };
    const first = next.userData.geometryIds.values().next().value;
    for (let i = 0; i < capacity; i++) next.setVisibleAt(next.addInstance(first), false);
    next.userData.shown = 0;
    this.retire(entry.batch);
    this.scene.add(next);
    entry.batch = next;
    return next;
  }

  // Add `shape` to the batch in its spare room. False when the batch has no room left for it (or the
  // shape lacks one of its attributes).
  fit(batch, shape) {
    const ids = batch.userData.geometryIds;
    if (ids.has(shape)) return true;
    const view = conform(batch.geometry, shape);
    if (!view) return false;
    const { room, used } = batch.userData;
    const vertices = view.getAttribute("position").count,
      indices = view.getIndex()?.count ?? 0;
    if (used.vertices + vertices > room.vertices || used.indices + indices > room.indices) return false;
    ids.set(shape, batch.addGeometry(view)); // (which marks only the shape's own range for upload)
    used.vertices += vertices;
    used.indices += indices;
    return true;
  }

  flush() {
    this.flushes++;
    for (const [key, entry] of this.entries) {
      const { parts, shapes } = entry;
      const count = parts.length;
      if (!count) {
        if (entry.batch?.userData.shown) {
          for (let i = 0; i < entry.batch.userData.shown; i++) entry.batch.setVisibleAt(i, false);
          entry.batch.userData.shown = 0;
          entry.batch.visible = false; // (until a car draws with it again, no camera visits it)
        }
        if (++entry.idle > IDLE_FLUSHES) {
          this.retire(entry.batch);
          if (entry.owned) entry.material.dispose();
          this.entries.delete(key);
        }
        continue;
      }
      entry.idle = 0;
      if (entry.colors) {
        const finish = parts[0].material;
        entry.material.roughness = finish.roughness;
        entry.material.metalness = finish.metalness;
        entry.material.envMapIntensity = finish.envMapIntensity;
      }
      const batch = this.prepare(entry, count);
      const ids = batch.userData.geometryIds;
      batch.visible = true;
      for (let i = 0; i < count; i++) {
        const geometry = ids.get(shapes[i]);
        if (batch.getGeometryIdAt(i) !== geometry) batch.setGeometryIdAt(i, geometry);
        setMatrixIfChanged(batch, i, parts[i].matrixWorld);
        if (entry.glows) setColorIfChanged(batch, i, this.glow.set(1, 1, 1, entry.glows[i]));
        else if (entry.colors)
          setColorIfChanged(batch, i, this.glow.set(entry.colors[i].r, entry.colors[i].g, entry.colors[i].b, 1));
        if (!batch.getVisibleAt(i)) batch.setVisibleAt(i, true);
        this.hide(parts[i]);
      }
      for (let i = count; i < batch.userData.shown; i++) batch.setVisibleAt(i, false);
      batch.userData.shown = count;
      parts.length = 0;
      shapes.length = 0;
      if (entry.glows) entry.glows.length = 0;
      if (entry.colors) entry.colors.length = 0;
    }
  }

  retire(batch) {
    if (!batch) return;
    batch.removeFromParent();
    // The source car factory owns the materials; the batch owns its copied geometry.
    batch.dispose();
  }
}

// An instance's matrix is uploaded with the whole matrix texture, so write it only when it moved: a
// fleet waiting at a light (and every parked bicycle) then uploads no matrices that frame.
export function setMatrixIfChanged(batch, index, matrix) {
  const data = batch._matricesTexture?.image.data;
  const e = matrix.elements,
    k = index * 16;
  if (data) {
    let same = true;
    for (let i = 0; i < 16 && same; i++) same = data[k + i] === Math.fround(e[i]);
    if (same) return false;
  }
  batch.setMatrixAt(index, matrix);
  return true;
}

// An instance colour is uploaded with the whole colour texture, so set it only when it differs: a
// steady fleet (lamps neither braking nor switching) then uploads no colours at all. (The texture holds
// 32-bit floats, so compare in that precision.)
export function setColorIfChanged(batch, index, rgba) {
  const data = batch._colorsTexture?.image.data;
  const k = index * 4;
  const f = Math.fround;
  if (
    data &&
    data[k] === f(rgba.x) &&
    data[k + 1] === f(rgba.y) &&
    data[k + 2] === f(rgba.z) &&
    data[k + 3] === f(rgba.w)
  )
    return false;
  batch.setColorAt(index, rgba);
  return true;
}

// A rear-lamp material whose glow strength comes from each batched instance: the instance colour's
// alpha scales the emissive light (the colour itself stays white, so the lamp's own colour holds).
export function lampGlowMaterial(tail) {
  const material = tail.clone();
  material.emissiveIntensity = 1;
  // (a car's lamps mark which parts only the brakes light: car-finish.js)
  const signature = !!tail.userData.lampSignature;
  const pars = `varying float vLampGlow;\n${signature ? LAMP_VARYING.pars : ""}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${pars}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${signature ? LAMP_VARYING.main : ""}`)
      .replace(
        "#include <color_vertex>",
        `#include <color_vertex>
        #ifdef USE_BATCHING_COLOR
          vLampGlow = getBatchingColor( getIndirectIndex( gl_DrawID ) ).a;
        #else
          vLampGlow = 1.0;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${pars}`)
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLampGlow;\n${signature ? LAMP_SIGNATURE : ""}`,
      );
  };
  material.customProgramCacheKey = () => (signature ? "batched-lamp-signature" : "batched-lamp-glow");
  return material;
}
