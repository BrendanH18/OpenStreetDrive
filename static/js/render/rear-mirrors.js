// What the driver's mirrors show: the road behind, drawn from the car's own tail and door by a camera of
// their own. A mirror is a few hundred pixels across, so its picture is small, covers a narrow view and leaves
// out what lies past MIRROR.reach metres or would be a few pixels across. The two mirrors take turns: one small
// pass every other frame (every third on Low), and none at all from any other view. The passes reuse the frame's
// shadow maps.
//
// Where the scene is drawn into a target of its own (High and Ultra: post.js) so is the mirror. On Low it
// goes to the canvas first and is copied off it, before the frame clears it: that way every material is
// drawn with the very programs the frame uses, and looking in a mirror compiles nothing.

import * as THREE from "three";
import { MIRROR_SKIP_LAYER, reflection } from "./reflection.js";
import { cullForPass, restoreCulled } from "./pass-culling.js";

export const MIRROR = Object.freeze({
  reach: 140, // metres
  smallest: 3, // pixels across: anything that would look smaller is left out
  every: 4, // frames between one mirror's pictures, on High and Ultra
  everyLow: 6,
  centre: Object.freeze({ width: 512, height: 134, across: 38 }), // pixels, degrees
  left: Object.freeze({ width: 264, height: 160, across: 34 }),
});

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
    this.active = false;
    this.turn = 0;
    this.car = null;
    for (const name of ["centre", "left"]) {
      const { width, height, across } = MIRROR[name];
      const down = (2 * Math.atan((Math.tan((across * Math.PI) / 360) * height) / width) * 180) / Math.PI;
      const camera = new THREE.PerspectiveCamera(down, width / height, 0.3, 6000);
      camera.layers.enable(MIRROR_SKIP_LAYER); // (the ground lives there)
      this[name] = { name, camera, material: glassMaterial(null), stale: true };
    }
    this.position = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.viewport = new THREE.Vector4();
    this.canvas = new THREE.Vector2();
    this.culled = [];
    this.masks = [];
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

  // The cameras the mirrors look through, for whoever places what they can see (reach.js).
  eyes() {
    return this.active && this.car ? [this.aim(this.centre), this.aim(this.left)] : [];
  }

  aim(mirror) {
    const { car } = this,
      { camera } = mirror;
    camera.position.copy(car.localToWorld(this.position.set(...mirror.eye)));
    camera.lookAt(car.localToWorld(this.target.set(...mirror.look)));
    camera.updateMatrixWorld();
    return camera;
  }

  // The mirrors whose turn it is this frame: both when they have nothing to show yet.
  due() {
    if (!this.active || !this.car) return [];
    const both = [this.centre, this.left];
    const stale = both.filter((mirror) => mirror.stale);
    if (stale.length) return stale;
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
      placed = scene.matrixWorldAutoUpdate;
    try {
      reflection.strength.value = 0; // (the wet road's picture is the windshield's, not the mirror's)
      renderer.shadowMap.autoUpdate = false;
      if (placed) scene.updateMatrixWorld();
      scene.matrixWorldAutoUpdate = false;
      for (const mirror of due) this.draw(mirror);
    } finally {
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
    const camera = this.aim(mirror);
    const material = mirror.material;
    cullForPass(
      scene,
      {
        position: camera.position,
        forward: camera.getWorldDirection(this.forward),
        distance: MIRROR.reach,
        minAngle: (THREE.MathUtils.degToRad(camera.fov) / height / 2) * MIRROR.smallest,
        layers: camera.layers,
        masks: this.masks,
      },
      this.culled,
    );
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
