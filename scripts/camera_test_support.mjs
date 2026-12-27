// Build a SceneView with the real camera rigs and no renderer for Node camera checks.
import * as THREE from "three";
import { ChaseCamera } from "../static/js/render/chase-camera.js";
import { CinematicCamera } from "../static/js/render/cinematic-camera.js";
import { OrbitCamera } from "../static/js/render/orbit-camera.js";
import { SceneView } from "../static/js/render/scene.js";

export function cameraView(camera) {
  return Object.assign(Object.create(SceneView.prototype), {
    camera,
    camPos: new THREE.Vector3(),
    camLook: new THREE.Vector3(),
    orbit: new OrbitCamera(),
    cinematic: new CinematicCamera(),
    chase: new ChaseCamera(),
    sky: new THREE.Object3D(),
    followShadow() {},
  });
}
