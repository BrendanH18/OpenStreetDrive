// Photo mode's lens (ui/photo-mode.js): how much of the picture is sharp, and where. A lens with an opening
// sees the street from everywhere across its glass at once, so this draws the frame from many points on it,
// each turned to hold the plane in focus still, and averages them. What is in focus stays sharp and the rest
// spreads by as much as it would in a camera; nothing is blurred after the fact, so it works at every graphics
// quality. The first picture is the plain one and the rest settle over it while the view stands still.
import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

const LIVE_VIEWS = 48; // points on the lens a live picture settles to, one a frame,
const SAVED_VIEWS = 96; // and those a saved one takes
// Focal lengths are given as on 35 mm film, whose frame is 24 mm tall. The film here is a sheet three times
// that size, which is what makes the background of a whole car fall away.
const SHEET = 3;

const focalLength = (fov) => 12 / Math.tan((fov * Math.PI) / 360);
// The radius of the opening, in metres, at a field of view and an f-number (0: a pinhole).
export const openingRadius = (fov, stop) => (stop > 0 ? (SHEET * focalLength(fov)) / 1000 / (2 * stop) : 0);

// Point `i` on a disc of radius 1, spread evenly however many are taken. The first is the centre.
export function lensPoint(i) {
  if (i === 0) return [0, 0];
  const halton = (n, base) => {
    let f = 1,
      out = 0;
    for (let k = n; k > 0; k = Math.floor(k / base)) {
      f /= base;
      out += f * (k % base);
    }
    return out;
  };
  const r = Math.sqrt(halton(i, 2)),
    turn = 2 * Math.PI * halton(i, 3);
  return [r * Math.cos(turn), r * Math.sin(turn)];
}

const QUAD = "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
// Light adds up before the picture's own curve is applied, and a lamp is far brighter than the white it is
// drawn as: undo both going in, and do both again coming out, so one view alone comes back unchanged.
const GATHER = `
  uniform sampler2D shot; varying vec2 at;
  void main() {
    vec3 c = pow(texture2D(shot, at).rgb, vec3(2.2));
    gl_FragColor = vec4(c / (1.0 - 0.85 * max(c.r, max(c.g, c.b))), 1.0);
  }`;
const DEVELOP = `
  uniform sampler2D sum; uniform float views; varying vec2 at;
  void main() {
    vec3 c = texture2D(sum, at).rgb / views;
    gl_FragColor = vec4(pow(c / (1.0 + 0.85 * max(c.r, max(c.g, c.b))), vec3(1.0 / 2.2)), 1.0);
  }`;
const DEPTH = `
  uniform sampler2D depth; varying vec2 at;
  void main() {
    float d = min(texture2D(depth, vec2(0.5)).x, 0.99999994);
    vec4 p = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0));
    gl_FragColor = p - p.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
  }`;

const pass = (fragmentShader, uniforms, more = {}) =>
  new THREE.ShaderMaterial({
    vertexShader: QUAD,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    ...more,
  });

export class PhotoLens {
  constructor(view) {
    this.view = view; // render/scene.js SceneView
    this.stop = 0; // the f-number, or 0 for everything sharp
    this.focus = 10; // metres ahead of the camera that are sharp
    this.count = 0;
  }

  get on() {
    return this.stop > 0;
  }

  // Something in the scene changed: the live picture starts again.
  restart() {
    this.count = 0;
  }

  // Starts again if the view, its size or its look is not the one being gathered.
  follow() {
    const { camera, renderer, look } = this.view;
    const { width, height } = renderer.domElement;
    const pose = [...camera.position.toArray(), ...camera.quaternion.toArray(), camera.fov, camera.aspect];
    const key = [...pose, this.focus].map((v) => v.toFixed(4));
    const now = [...key, width, height, this.stop, ...Object.values(look ?? {})].join();
    if (now !== this.key) this.count = 0;
    this.key = now;
  }

  // One live frame. While nothing moves it adds a view to the picture, and once that has settled it rests.
  draw(dt) {
    if (!this.on) return this.view.render(dt, true);
    this.follow();
    if (this.count >= LIVE_VIEWS) return undefined;
    this.add(dt);
    return this.develop();
  }

  // The whole picture at once, left on the canvas to be read before the browser clears it. It goes on from
  // what the live picture has gathered, and that rests on it afterwards.
  expose(views = SAVED_VIEWS) {
    this.follow();
    while (this.count < views) this.add(0);
    this.develop();
  }

  // Draws the frame from the next point on the glass and adds it to the sum.
  add(dt) {
    const { view } = this;
    const { camera, renderer } = view;
    const { position, projectionMatrix: lens, projectionMatrixInverse: back } = camera;
    const [x, y] = lensPoint(this.count);
    const radius = openingRadius(camera.fov, this.stop);
    const kept = (this.kept ??= {
      position: new THREE.Vector3(),
      lens: new THREE.Matrix4(),
      back: new THREE.Matrix4(),
    });
    const side = (this.side ??= new THREE.Vector3());
    camera.updateMatrixWorld();
    kept.position.copy(position);
    kept.lens.copy(lens);
    kept.back.copy(back);
    try {
      position.addScaledVector(side.setFromMatrixColumn(camera.matrixWorld, 0), x * radius);
      position.addScaledVector(side.setFromMatrixColumn(camera.matrixWorld, 1), y * radius);
      const half = Math.tan((camera.fov * Math.PI) / 360) * Math.max(0.2, this.focus);
      lens.elements[8] -= (x * radius) / (half * camera.aspect);
      lens.elements[9] -= (y * radius) / half;
      back.copy(lens).invert();
      view.render(dt, true);
    } finally {
      position.copy(kept.position);
      lens.copy(kept.lens);
      back.copy(kept.back);
      camera.updateMatrixWorld();
    }
    this.size(renderer.domElement.width, renderer.domElement.height);
    renderer.setRenderTarget(null);
    renderer.copyFramebufferToTexture(this.shot);
    this.gather.blending = this.count ? THREE.CustomBlending : THREE.NoBlending;
    this.quad(this.gather, this.sum);
    this.count++;
  }

  // The average so far, on the canvas.
  develop() {
    this.print.uniforms.views.value = Math.max(1, this.count);
    this.quad(this.print, null);
  }

  size(width, height) {
    if (this.shot?.image.width === width && this.shot.image.height === height) return;
    this.release();
    this.shot = new THREE.FramebufferTexture(width, height);
    this.sum = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    const add = { blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor };
    this.gather = pass(GATHER, { shot: { value: this.shot } }, add);
    this.print = pass(DEVELOP, { sum: { value: this.sum.texture }, views: { value: 1 } });
  }

  quad(material, target) {
    const { renderer } = this.view;
    const { autoClear } = renderer;
    this.sheet ??= new FullScreenQuad();
    this.sheet.material = material;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    try {
      this.sheet.render(renderer);
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
    }
  }

  // How far ahead of the camera whatever is at a point of the picture stands, in metres: `u` across it and
  // `v` down it, 0 to 1. Infinity for the sky.
  distanceAt(u, v) {
    const { camera, renderer, scene } = this.view;
    const probe = new THREE.WebGLRenderTarget(1, 1);
    probe.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    const out = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    const plain = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
    const read = pass(DEPTH, { depth: { value: probe.depthTexture } });
    const { overrideMaterial, background } = scene;
    const { autoUpdate } = renderer.shadowMap;
    const { aspect } = camera;
    const swapped = [];
    const texel = new Uint8Array(4);
    const across = 4096,
      down = Math.max(1, Math.round(across / aspect));
    try {
      camera.setViewOffset(across, down, Math.floor(u * (across - 1)), Math.floor(v * (down - 1)), 1, 1);
      // Use the cut-outs' own depth pass even for winter twigs, which skip ambient occlusion.
      scene.traverseVisible((object) => {
        const depth = object.customDepthMaterial;
        if (!depth) return;
        swapped.push([object, object.material, depth.allowOverride]);
        object.material = depth;
        depth.allowOverride = false;
      });
      scene.overrideMaterial = plain;
      scene.background = null;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(probe);
      renderer.clear();
      renderer.render(scene, camera);
      this.quad(read, out);
      renderer.readRenderTargetPixels(out, 0, 0, 1, 1, texel);
    } finally {
      // Several crowns share the same depth material.
      for (const [object, material, allowOverride] of swapped.reverse()) {
        object.customDepthMaterial.allowOverride = allowOverride;
        object.material = material;
      }
      camera.aspect = aspect;
      camera.clearViewOffset();
      Object.assign(scene, { overrideMaterial, background });
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.setRenderTarget(null);
      for (const made of [probe.depthTexture, probe, out, plain, read]) made.dispose();
    }
    const [r, g, b, a] = texel;
    const depth = r / 255 + g / 65025 + b / 16581375 + a / 4228250625;
    const { near, far } = camera;
    return depth >= 0.99999 ? Infinity : (near * far) / (far - depth * (far - near));
  }

  // Lets go of the graphics memory, when photo mode closes.
  release() {
    for (const part of ["shot", "sum", "gather", "print"]) {
      this[part]?.dispose();
      this[part] = null;
    }
    this.count = 0;
  }
}
