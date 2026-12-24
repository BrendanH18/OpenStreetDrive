// What one drive adds to the street (its traffic, people, parked cars and whatever its features draw), kept
// apart from the street itself, so that the next drive on the same street can take the last one's place.
import { retireActors } from "./actor-resources.js";

export class DriveStage {
  constructor(view) {
    const { scene } = view;
    const objects = new Set();
    Object.assign(this, { view, objects });
    // (what leaves by itself, a car that drove off, is no longer the drive's to take away)
    this.gone = ({ child }) => objects.delete(child);
    scene.addEventListener?.("childremoved", this.gone);
    // The same scene to look at and to take from, but what is added is remembered.
    this.scene = Object.create(scene, {
      add: {
        value: (...added) => {
          scene.add(...added);
          for (const object of added) objects.add(object);
          return this.scene;
        },
      },
    });
  }

  addScenery(object) {
    this.view.addScenery(object);
    this.objects.add(object);
  }

  // What was added to the scene itself since it had `before` children is the drive's too.
  adopt(before) {
    const added = this.view.scene.children.slice(before);
    for (const object of added) this.objects.add(object);
    return added;
  }

  // Takes everything off the street. The function returned frees what it held on the graphics card, but for what
  // the street has in use by then: call it once the next drive is there, so that what both draw with stays.
  clear() {
    const { view, objects } = this;
    view.scene.removeEventListener?.("childremoved", this.gone);
    const roots = [...objects];
    const samples = view.later; // Precompiled meshes live outside the scene.
    objects.clear();
    for (const root of roots) root.removeFromParent();
    return () => {
      if (samples && samples !== view.later) roots.push(samples);
      retireActors(roots, view.later ? [view.scene, view.later] : [view.scene]);
    };
  }
}
