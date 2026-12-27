// What every batch draws in each pass of a frame, listed before the pass begins.
//
// A SceneBatch reads the instances to draw from a texture of ids. Listed as each batch came to be drawn,
// a frame sent the GPU more than a hundred small textures, most of them in the middle of a pass, where a
// tile-based GPU has to put the pass aside to take one. FrameLists culls every batch for a camera at once,
// writes all the lists into one texture and sends it before the camera's first draw. A batch with
// nothing in a camera's view is then known early, and costs that camera no draw at all.
//
// frame-scene.js opens the lists for one frame. A batch drawn outside it lists its own (scene-batch.js).
import * as THREE from "three";

// The ids go into a texture the GPU is not still reading for a frame before this one.
const RING = 6;
const WIDTH = 4096;
const FIRST_ROWS = 4;

let open = null;
// The lists of the frame being drawn, or null.
export const openLists = () => open;

// Three counts a range four to a texel whatever the format. Each range must stay within one row.
export function markListRows(texture, used) {
  const { width } = texture.image;
  texture.clearUpdateRanges();
  for (let at = 0; at < used; at += width) texture.addUpdateRange(at * 4, Math.min(width, used - at) * 4);
  texture.needsUpdate = true;
}

const clip = new THREE.Matrix4();

// Three asks the browser for these three settings the first time it sends part of a texture, and the answer waits
// for all the GPU process has yet to do: on the first frame, for every program to compile. Nothing here changes
// them for longer than one upload, so tell Three what they are instead.
function unpackFromTheStart({ state, getContext }) {
  if (!state?.pixelStorei || !getContext) return;
  const gl = getContext();
  state.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  state.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
  state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
}

export class FrameLists {
  constructor() {
    this.batches = [];
    this.lights = [];
    this.ids = new Uint32Array(0);
    this.width = WIDTH;
    this.used = 0;
    this.ring = [];
    this.sends = 0;
    this.serial = 0;
    this.passes = new Map(); // camera -> { id, send, clip }: the lists last made for it
    this.lit = new Map(); // a shadow map's frustum -> its camera
    this.camera = null;
    this.scene = null;
    this.before = null;
  }

  // `batches` and `lights` of `scene` are drawn until `close`.
  open(scene) {
    this.scene = scene;
    this.before = scene.onBeforeRender;
    this.lit.clear();
    this.camera = null;
    // (a camera not used last frame is forgotten: a car's headlamps go with it)
    for (const [camera, pass] of this.passes)
      if (pass.id === 0) this.passes.delete(camera);
      else pass.id = 0;
    // (Three calls this inside each render, once the camera is placed and before anything is drawn)
    scene.onBeforeRender = (renderer, _scene, camera) => this.prepare(renderer, camera);
    open = this;
  }

  close() {
    if (!this.scene) return;
    this.scene.onBeforeRender = this.before;
    this.scene = this.before = this.camera = null;
    this.batches.length = this.lights.length = 0;
    open = null;
  }

  // List every batch for `camera`, and for the shadow maps this render will draw, then send the lists.
  prepare(renderer, camera) {
    this.camera = camera;
    if (camera.isArrayCamera) return;
    this.used = 0;
    this.sends++;
    this.width = Math.min(WIDTH, renderer.capabilities?.maxTextureSize ?? WIDTH);
    const { shadowMap } = renderer;
    if (shadowMap?.enabled && (shadowMap.autoUpdate || shadowMap.needsUpdate))
      for (const light of this.lights) {
        const { shadow } = light;
        if (!shadow || light.isPointLight || !(shadow.autoUpdate || shadow.needsUpdate)) continue;
        if (!light.layers.test(camera.layers) || shadow.getViewportCount() !== 1) continue;
        shadow.updateMatrices(light, camera); // (as the shadow map does before it draws)
        this.lit.set(shadow.getFrustum(0), shadow.camera);
        // (a shadow camera with layers of its own follows those, and any other the viewing camera's)
        const layers = (shadow.camera.layers.mask & ~1) !== 0 ? shadow.camera.layers : camera.layers;
        this.list(shadow.camera, layers, true);
      }
    this.list(camera, camera.layers, false);
    this.send(renderer);
  }

  list(camera, layers, shadow) {
    let pass = this.passes.get(camera);
    if (!pass) this.passes.set(camera, (pass = { id: 0, send: 0, clip: new THREE.Matrix4() }));
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // (the depth prepass and the colour pass look through one camera: the lists still stand)
    if (pass.id === 0 || !pass.clip.equals(clip) || this.sends - pass.send >= RING - 1) {
      pass.id = ++this.serial;
      pass.send = this.sends;
      pass.clip.copy(clip);
    }
    for (const batch of this.batches)
      if (batch.visible && batch.layers.test(layers) && (!shadow || batch.castShadow))
        batch.listFor(camera, pass.id, this, shadow);
  }

  // Room for `count` more ids. Returns the array to write them to, from `used`.
  room(count) {
    const need = this.used + count;
    if (need > this.ids.length) {
      const rows = Math.max(FIRST_ROWS, Math.ceil((need * 1.5) / this.width));
      const grown = new Uint32Array(rows * this.width);
      grown.set(this.ids.subarray(0, this.used));
      this.ids = grown;
    }
    return this.ids;
  }

  // The texture this pass's lists will be in (its size is settled when they are sent).
  get slot() {
    return this.sends % RING;
  }

  send(renderer) {
    unpackFromTheStart(renderer);
    if (this.used) {
      const { slot, ids, width, used } = this;
      let texture = this.ring[slot];
      if (texture?.image.data !== ids) {
        texture?.dispose();
        texture = new THREE.DataTexture(ids, width, ids.length / width, THREE.RedIntegerFormat, THREE.UnsignedIntType);
        texture.name = "Batch lists";
        this.ring[slot] = texture;
      }
      markListRows(texture, used);
      renderer.initTexture?.(texture);
    }
    // What the batches changed since they were last drawn goes now too, rather than between their draws.
    for (const batch of this.batches) batch.sendChanges(renderer);
  }

  // The camera drawing with `frustum`: a shadow map's own, or the one the scene is seen by.
  cameraOf(frustum) {
    return this.lit.get(frustum) ?? this.camera;
  }

  // `view` (a batch's list for `camera`) while it is this frame's, or null.
  current(view, camera) {
    return view !== undefined && view.id !== 0 && view.id === this.passes.get(camera)?.id ? view : null;
  }

  dispose() {
    for (const texture of this.ring) texture?.dispose();
    this.ring.length = 0;
    this.passes.clear();
    this.lit.clear();
  }
}
