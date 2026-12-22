// What a frame draws, gathered once. Three walks the whole scene graph for each thing it does: the
// world matrices before every render, what each camera sees, and the casters of every shadow map. Most
// of the graph is never drawn: the groups and bones of the actors, and the parts whose batch draws them
// (traffic-cars.js) and which stay only as animation targets. A frame in the rain made nine such walks.
//
// FrameScene walks the graph once: it brings the world matrices up to date and lists the objects that
// some camera could draw. Until `exit` the scene's children are that list, so every later walk visits
// only those. Nothing may add to the scene or remove from it in between.
//
// The batches it meets are culled for each pass as that pass begins (batch-lists.js).
import * as THREE from "three";
import { FrameLists } from "./batch-lists.js";

const placeThree = THREE.Object3D.prototype.updateMatrixWorld;
const NO_CHILDREN = Object.freeze([]);

// Actors whose matrices are already up to date: a car or bicycle is placed as it joins its batch
// (feature-views.js updateVehicles), so the walk below need not place it again.
export const posed = new Set();

// Actors no camera or shadow map can show this frame (reach.js). They are placed when they next can be.
export const unseen = new Set();

const drawable = (object) =>
  object.isMesh || object.isLight || object.isSprite || object.isLine || object.isPoints || false;

export class FrameScene {
  constructor() {
    this.list = [];
    this.parents = []; // drawn objects with children of their own, each followed by those children
    this.lists = new FrameLists();
    this.roaming = []; // batches of moving things, which only the lists can cull whole
    this.scene = null;
    this.roots = null;
  }

  enter(scene) {
    if (this.scene || !scene?.children) return;
    this.list.length = 0;
    this.parents.length = 0;
    const moved = this.place(scene, false);
    for (const root of scene.children)
      if (unseen.has(root)) root.matrixWorldNeedsUpdate = true;
      else this.visit(root, moved, !posed.has(root));
    posed.clear();
    this.scene = scene;
    this.roots = scene.children;
    scene.children = this.list;
    for (let i = 0; i < this.parents.length; i += 2) this.parents[i].children = NO_CHILDREN;
    this.lists.open(scene);
  }

  exit() {
    if (!this.scene) return;
    this.lists.close();
    for (const batch of this.roaming) {
      batch.frustumCulled = false;
      batch.wholeCull = true;
    }
    this.roaming.length = 0;
    for (let i = 0; i < this.parents.length; i += 2) this.parents[i].children = this.parents[i + 1];
    this.scene.children = this.roots;
    this.scene = this.roots = null;
    this.list.length = 0;
    this.parents.length = 0;
  }

  // Note a batch, or a light that casts shadows, for the frame's lists.
  note(object) {
    if (object.isLight) {
      if (object.castShadow) this.lists.lights.push(object);
      return;
    }
    if (!object.listFor) return;
    this.lists.batches.push(object);
    // Three asks a batch that is never culled whole for its draw in every pass, and a list with nothing
    // in it still sets one up. Have it ask the batch, which knows (SceneBatch.intersectsFrustum).
    if (!object.frustumCulled) {
      object.frustumCulled = true;
      object.wholeCull = false;
      this.roaming.push(object);
    }
  }

  // Object3D.updateMatrixWorld for one object, without its children. Returns whether they must follow.
  place(object, moved) {
    if (object.matrixAutoUpdate) object.updateMatrix();
    if (!object.matrixWorldNeedsUpdate && !moved) return false;
    if (object.matrixWorldAutoUpdate) {
      if (object.parent === null) object.matrixWorld.copy(object.matrix);
      else object.matrixWorld.multiplyMatrices(object.parent.matrixWorld, object.matrix);
    }
    object.matrixWorldNeedsUpdate = false;
    return true;
  }

  // `placing`: false under an object that has placed its descendants itself.
  visit(object, moved, placing) {
    if (!object.visible) {
      // (nothing draws it, so it is placed when it shows again, wherever its parent has gone meanwhile)
      if (moved && placing) object.matrixWorldNeedsUpdate = true;
      return;
    }
    const { children } = object;
    if (placing) {
      if (object.updateMatrixWorld === placeThree) moved = this.place(object, moved);
      else {
        object.updateMatrixWorld(moved); // (a skinned mesh, a camera, or a group with a rule of its own)
        placing = false;
      }
    }
    // A level of detail that each camera picks, or a group with a render order for all it holds, needs
    // Three's own walk.
    if ((object.isLOD && object.autoUpdate) || (object.isGroup && object.renderOrder !== 0)) {
      if (placing) for (const child of children) child.updateMatrixWorld(moved);
      this.list.push(object);
      return;
    }
    if (object.layers.mask !== 0 && drawable(object)) {
      this.list.push(object);
      if (object.isLight || object.isBatchedMesh) this.note(object);
      if (children.length) this.parents.push(object, children);
    }
    for (let i = 0; i < children.length; i++) this.visit(children[i], moved, placing);
  }
}
