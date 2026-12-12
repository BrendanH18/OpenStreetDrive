// A short, soft contact sits directly under each shoe in all weathers.
// Keep it narrow enough to sit inside a sun shadow and faint enough to
// combine with ambient occlusion. Raised and distant feet fade away.
import * as THREE from "three";
import { skipInMirror } from "./reflection.js";
import { blobTexture } from "./textures.js";
import { SOLE } from "./walk-cycle.js";

const sole = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const scale = new THREE.Vector3();
const RANGE = 36;

export class FootContacts {
  constructor(scene) {
    this.scene = scene;
    this.count = 0;
  }

  begin() {
    this.count = 0;
  }

  grow() {
    const prev = this.mesh;
    const geometry = prev?.geometry ?? new THREE.PlaneGeometry(0.42, 0.19).rotateX(-Math.PI / 2);
    const material =
      prev?.material ??
      new THREE.MeshBasicMaterial({
        map: blobTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.44,
      });
    const mesh = new THREE.InstancedMesh(geometry, material, prev ? this.count * 2 : 32);
    if (prev) {
      mesh.instanceMatrix.array.set(prev.instanceMatrix.array);
      prev.removeFromParent();
      prev.dispose();
    }
    mesh.name = "Pedestrian contact";
    mesh.renderOrder = 2;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh = skipInMirror(mesh);
    this.scene.add(mesh);
  }

  add(person, distanceSquared) {
    if (distanceSquared >= RANGE * RANGE || person.rotation.x !== 0) return;
    const fade = Math.min(1, (RANGE - Math.sqrt(distanceSquared)) / 8);
    for (const { ankle } of person.userData.legs) {
      // localToWorld updates this bone and its parents before the scene's render traversal.
      ankle.localToWorld(sole.set(0.05, -SOLE, 0));
      const size = fade * Math.max(0, person.scale.y - 8 * Math.max(0, sole.y));
      if (size < 0.04) continue;
      if (!this.mesh || this.count === this.mesh.instanceMatrix.count) this.grow();
      sole.y = 0.016;
      matrix.compose(sole, person.quaternion, scale.set(size, 1, size));
      this.mesh.setMatrixAt(this.count++, matrix);
    }
  }

  flush() {
    if (!this.mesh) return;
    this.mesh.visible = this.count > 0;
    this.mesh.count = this.count;
    if (this.count) {
      this.mesh.computeBoundingSphere();
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
