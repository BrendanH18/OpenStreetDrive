// What the driver's mirrors show: the road behind, drawn from the car's own tail and door by a camera of
// their own. The two mirrors take turns: one small pass every other frame (every third on Low), and none at all
// from any other view. The passes reuse the frame's shadow maps.
//
// A mirror is a few hundred pixels across, so a pass has a triangle budget (scripts/test_shader_precompile_browser.py):
//   - it draws nothing past MIRROR.reach metres, each instance of a batch by itself, and thickens the haze enough
//     that a house end comes and goes at that range as part of it;
//   - it leaves out what a mirror has no pixels for (UNSEEN_PAST), and anything a few pixels across.
// Every road user behind, their lamps, the lane lines, curbs, house fronts and trees stay.
//
// Where the scene is drawn into a target of its own (High and Ultra: post.js) so is the mirror. On Low it
// goes to the canvas first and is copied off it, before the frame clears it: that way every material is
// drawn with the very programs the frame uses, and looking in a mirror compiles nothing.

import * as THREE from "three";
import { MIRROR_SKIP_LAYER, mirrorFar, reflection } from "./reflection.js";
import { cullForPass, restoreCulled } from "./pass-culling.js";

export const MIRROR = Object.freeze({
  reach: 240, // metres
  haze: 0.0036, // the least fog density in a mirror: half of a thing's own colour is left at the reach
  smallest: 3, // pixels across: anything that would look smaller is left out
  every: 4, // frames between one mirror's pictures, on High and Ultra
  everyLow: 6,
  centre: Object.freeze({ width: 512, height: 134, across: 38 }), // pixels, degrees
  left: Object.freeze({ width: 264, height: 160, across: 34 }),
});

// Clutter the size of a hand or lying flat, most of it drawn as one mesh for the whole map: the groups and meshes
// that go by these names, and how near a mirror still has pixels for one, in metres to its edge (half that on Low).
export const UNSEEN_PAST = Object.freeze({
  "Under the trees": 0, // mulch rings and fallen leaves
  "Garden walks": 0,
  potholes: 0,
  puddles: 0,
  "Chimney smoke": 0,
  "Near trim": 45, // the railings and other fine woodwork of the house fronts, a square of the map in each mesh
});

// Low has a cheaper shape for the far end of a street (far-detail.js). Its mirrors draw the houses, trees and
// street furniture that way at any distance, but not the vehicles, nor the ground. What has no shape at all for the
// far end (a curb's face, a hedge) keeps its own.
const VEHICLES = ["parked", "traffic", "lotCars"];
function plainer(batch) {
  const asEver = VEHICLES.includes(batch.farKind) || batch.layers.mask === 1 << MIRROR_SKIP_LAYER;
  return asEver ? null : (batch.plainOf ?? batch.farOf ?? null);
}

const DARK = new THREE.Color(0x0b0e13);

// A mirror's glass shows its picture the other way round, a little darker, and duller toward its edge.
function glassMaterial(map) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, drawn: { value: 0 }, dark: { value: DARK } },
    vertexShader:
      "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    // (no tone mapping or colour conversion: the picture is already in the form its target keeps)
    fragmentShader: `
      uniform sampler2D map;
      uniform float drawn;
      uniform vec3 dark;
      varying vec2 vUv;
      void main() {
        vec3 seen = texture2D(map, vec2(1.0 - vUv.x, vUv.y)).rgb * vec3(0.86, 0.9, 0.92);
        vec2 edge = smoothstep(vec2(0.0), vec2(0.03, 0.08), min(vUv, 1.0 - vUv));
        gl_FragColor = vec4(mix(dark, seen * mix(0.55, 1.0, edge.x * edge.y), drawn), 1.0);
      }`,
  });
}

export class RearMirrors {
  constructor(view) {
    this.view = view;
    this.active = false; // whether they keep their pictures up to date
    this.shown = false; // whether the driver can see them
    this.turn = 0;
    this.car = null;
    for (const name of ["centre", "left"]) {
      const { width, height, across } = MIRROR[name];
      const down = (2 * Math.atan((Math.tan((across * Math.PI) / 360) * height) / width) * 180) / Math.PI;
      const camera = new THREE.PerspectiveCamera(down, width / height, 0.3, 6000);
      camera.layers.enable(MIRROR_SKIP_LAYER); // (the ground lives there)
      // (the same view with the reach for its far plane: it lists the instances, the camera draws them)
      const bounds = camera.clone();
      bounds.everyMaterial = true;
      this[name] = { name, camera, bounds, material: glassMaterial(null), stale: true };
    }
    this.reach = MIRROR.reach;
    this.haze = MIRROR.haze;
    this.unseen = new WeakMap(); // object -> how near a mirror shows it, in metres
    this.box = new THREE.Box3();
    this.camera = null; // whose turn it is
    this.position = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.viewport = new THREE.Vector4();
    this.canvas = new THREE.Vector2();
    this.culled = [];
    this.masks = [];
    // (the sea is one mesh too, and stays only by the shore: surroundings.js)
    this.omit = (object) => !this.shows(object) || object.userData.within?.(this.camera.position, this.reach) === false;
  }

  get materials() {
    return [this.centre.material, this.left.material];
  }

  // Where each mirror looks from on this car, in its own frame: the middle one through the rear glass, so
  // from the tail; the door's from beside the front window, past the car's own flank.
  fit(mesh, { d }) {
    this.car = mesh;
    const { spec, height } = mesh.userData;
    Object.assign(this.centre, {
      eye: [-(spec.rearOverhang ?? 0.9) - 0.05, height * 0.82, 0],
      look: [-30, height * 0.82 - 1.3, 0],
      stale: true,
    });
    const x = d.cowl - 0.35,
      y = d.shoulder(x) + 0.08,
      z = -(d.half + 0.14);
    Object.assign(this.left, { eye: [x, y, z], look: [x - 30, y - 1.3, z - 5.8], stale: true });
  }

  // The views the mirrors have, as far as they reach, for whoever places what they can see (reach.js).
  eyes() {
    if (!this.active || !this.car) return [];
    return [this.centre, this.left].map((mirror) => {
      this.aim(mirror);
      return mirror.bounds;
    });
  }

  aim(mirror) {
    const { car } = this,
      { camera } = mirror;
    camera.position.copy(car.localToWorld(this.position.set(...mirror.eye)));
    camera.lookAt(car.localToWorld(this.target.set(...mirror.look)));
    camera.updateMatrixWorld();
    const { bounds } = mirror;
    bounds.farShapes = this.view.farTable ? plainer : null;
    camera.matrixWorld.decompose(bounds.position, bounds.quaternion, bounds.scale);
    const reach = mirrorFar(this.view.scene?.fog?.density, this.reach);
    if (bounds.far !== reach) {
      bounds.far = reach;
      bounds.updateProjectionMatrix();
    }
    bounds.updateMatrixWorld();
    return camera;
  }

  // Whether the mirror being drawn has pixels for `object`, by its own name or that of a group it is in.
  shows(object) {
    const near = this.nearOf(object);
    if (!object.geometry || near === 0 || near === Infinity) return near > 0;
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    this.box.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld);
    return this.box.distanceToPoint(this.camera.position) < (this.view.farTable ? near / 2 : near);
  }

  nearOf(object) {
    let near = this.unseen.get(object);
    if (near === undefined) {
      near = UNSEEN_PAST[object.name] ?? (object.parent ? this.nearOf(object.parent) : Infinity);
      this.unseen.set(object, near);
    }
    return near;
  }

  // The mirrors whose turn it is this frame: one at most, unless a glass in view has nothing to show yet.
  due() {
    if (!this.active || !this.car) return [];
    const both = [this.centre, this.left];
    const blank = this.shown ? both.filter((mirror) => !mirror.material.uniforms.drawn.value) : [];
    if (blank.length) return blank;
    const stale = both.find((mirror) => mirror.stale);
    if (stale) return [stale];
    const every = (this.view.post ? MIRROR.every : MIRROR.everyLow) / 2;
    const turn = this.turn++;
    return turn % every ? [] : [both[(turn / every) % 2]];
  }

  // Draw what is due. Call with the frame's objects placed, before its own passes.
  render() {
    const due = this.due();
    if (!due.length) return false;
    const { renderer, scene, cascades } = this.view;
    // (the first frame of all has no shadow maps to reuse yet)
    if (cascades?.some((light) => light.shadow.needsUpdate && !light.shadow.map)) return false;
    const wet = reflection.strength.value,
      shadows = renderer.shadowMap.autoUpdate,
      target = renderer.getRenderTarget(),
      placed = scene.matrixWorldAutoUpdate,
      { fog } = scene,
      haze = fog?.density;
    try {
      reflection.strength.value = 0; // (the wet road's picture is the windshield's, not the mirror's)
      renderer.shadowMap.autoUpdate = false;
      if (placed) scene.updateMatrixWorld();
      scene.matrixWorldAutoUpdate = false;
      if (fog) fog.density = Math.max(haze, this.haze);
      for (const mirror of due) this.draw(mirror);
    } finally {
      if (fog) fog.density = haze;
      reflection.strength.value = wet;
      renderer.shadowMap.autoUpdate = shadows;
      scene.matrixWorldAutoUpdate = placed;
      renderer.setRenderTarget(target);
    }
    return true;
  }

  draw(mirror) {
    const { renderer, scene, post } = this.view;
    const { width, height } = MIRROR[mirror.name];
    const camera = (this.camera = this.aim(mirror));
    const material = mirror.material;
    cullForPass(
      scene,
      {
        position: camera.position,
        forward: camera.getWorldDirection(this.forward),
        distance: mirror.bounds.far,
        minAngle: (THREE.MathUtils.degToRad(camera.fov) / height / 2) * MIRROR.smallest,
        layers: camera.layers,
        masks: this.masks,
        omit: this.omit,
      },
      this.culled,
    );
    camera.instanceCamera = mirror.bounds;
    try {
      if (post) {
        const map = this.targetFor(mirror, width, height, post.sceneRT?.samples ?? 0);
        renderer.setRenderTarget(map);
        renderer.render(scene, camera);
        material.uniforms.map.value = map.texture;
      } else {
        const ratio = renderer.getPixelRatio();
        const canvas = renderer.getDrawingBufferSize(this.canvas);
        const [w, h] = [Math.min(width, canvas.x), Math.min(height, canvas.y)];
        renderer.getViewport(this.viewport);
        if (mirror.copy?.image.width !== w || mirror.copy.image.height !== h) {
          mirror.copy?.dispose();
          mirror.copy = new THREE.FramebufferTexture(w, h);
          mirror.copy.minFilter = mirror.copy.magFilter = THREE.LinearFilter;
        }
        renderer.setRenderTarget(null);
        renderer.setViewport(0, 0, w / ratio, h / ratio);
        try {
          renderer.render(scene, camera);
          renderer.copyFramebufferToTexture(mirror.copy);
        } finally {
          renderer.setViewport(this.viewport);
        }
        material.uniforms.map.value = mirror.copy;
      }
      material.uniforms.drawn.value = 1;
      mirror.stale = false;
    } finally {
      camera.instanceCamera = null;
      restoreCulled(this.culled, this.masks);
    }
  }

  // The same kind of target as the scene's own, so the same programs draw into it.
  targetFor(mirror, width, height, samples) {
    if (mirror.target?.samples !== samples) {
      mirror.target?.dispose();
      mirror.target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples });
    }
    return mirror.target;
  }

  // Another quality preset draws another way: start its pictures again.
  reset() {
    for (const mirror of [this.centre, this.left]) {
      mirror.stale = true;
      mirror.material.uniforms.drawn.value = 0;
      mirror.material.uniforms.map.value = null;
      mirror.copy?.dispose();
      mirror.copy = null;
    }
  }

  dispose() {
    for (const mirror of [this.centre, this.left]) {
      mirror.target?.dispose();
      mirror.copy?.dispose();
      mirror.material.dispose();
    }
  }
}
