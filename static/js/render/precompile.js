// The shader programs a frame draws with, compiled before it (SceneView.precompile).
//
// Three's compile() prepares each material in a scene for the render target current at the time,
// with that scene's fog and lights. A frame draws more than that:
//   - on High and Ultra the main pass and the wet-road mirror draw into a render target, where Three
//     leaves out tone mapping and the sRGB conversion (the display pass applies both), so every
//     material needs a different program from the canvas's;
//   - each shadow-casting object draws its shadow with a depth material Three picks from its own
//     material (side, cut-out map, alpha test), or with its customDepthMaterial, with no fog;
//   - Ultra's depth prepass draws with one override material and the cut-outs' depth materials;
//   - bloom, grading, SMAA and ambient occlusion each draw a full-screen pass of their own.
// compileFrame compiles each of these the way the frame will draw it, so a program the frame asks
// for already exists. Three shares programs between materials whose parameters match, which is how
// the stand-in depth materials here supply the programs of the shadow pass's own.
//
// Three picks a shared depth material's program only when the kind of object changes between draws,
// so which variants a shadow pass links depends on its draw order. Every caster's variant is compiled
// instead: a few small programs more than the first frame uses, none it lacks.
//
// While the street is built, compileObjects compiles each piece as it is finished, so the graphics card's compiler
// works beside the page and not after it. What is hidden when a drive starts, or may join it later, comes after the
// first frame, one program at a time (compileRest): the first picture does not wait for what it does not show.
import * as THREE from "three";
import { breathe } from "../slices.js";
import { passMaterials, prepassRole } from "./post.js";

// WebGLShadowMap's side for a material without a shadowSide of its own.
const SHADOW_SIDE = {
  [THREE.FrontSide]: THREE.BackSide,
  [THREE.BackSide]: THREE.FrontSide,
  [THREE.DoubleSide]: THREE.DoubleSide,
};

// What Three's shadow pass copies from an object's material onto the depth material it draws with
// (WebGLShadowMap getDepthMaterial). The depth program follows from these and the object.
export function shadowLook(material) {
  return {
    side: material.shadowSide ?? SHADOW_SIDE[material.side],
    alphaMap: material.alphaMap,
    alphaTest: material.alphaToCoverage === true ? 0.5 : material.alphaTest,
    map: material.map,
    clipShadows: material.clipShadows,
    clippingPlanes: material.clippingPlanes,
    clipIntersection: material.clipIntersection,
    displacementMap: material.displacementMap,
    displacementScale: material.displacementScale,
    displacementBias: material.displacementBias,
  };
}

const LOOK = Object.keys(shadowLook(new THREE.MeshBasicMaterial()));
const lookKey = (look) =>
  LOOK.map((name) => {
    const value = look[name];
    return value?.isTexture ? `t${value.id}` : Array.isArray(value) ? `p${value.length}` : String(value);
  }).join("|");

// A stand-in for `object` drawn with `material`. Three reads the object's kind (batched, instanced,
// skinned), its instance colours and its geometry when it chooses a program, so the stand-in
// inherits all of them from the object and differs only in its material and in having no children.
function standIn(object, material) {
  const proxy = Object.create(object);
  proxy.material = material;
  proxy.children = [];
  return proxy;
}

const drawable = (object) =>
  !!object.material && (object.isMesh || object.isPoints || object.isLine || object.isSprite);

// Everything drawable in `root`: what a frame would show of it now, and what is hidden or stands in something that is.
// `userData.drawsSoon` marks what each frame shows or hides for itself just before it draws (a lit signal's glow, the
// trim of the houses close by): it counts as shown.
export function drawnIn(root) {
  const shown = [],
    hidden = [];
  const walk = (object, seen) => {
    const visible = seen && (object.visible || object.userData?.drawsSoon === true);
    if (drawable(object)) (visible ? shown : hidden).push(object);
    for (const child of object.children) walk(child, visible);
  };
  walk(root, true);
  return { shown, hidden };
}

// Calls `compile` with nothing in the scene but the lights that are on and `coming`, lights it will have by the
// first frame. Every lit program counts them, so Three looks for them at each compile, and a street is a lot to look
// through. (The scene has to be the frame's own: Three keeps what it wires materials to by scene.)
function withLightsOnly(scene, coming, compile) {
  const { children } = scene;
  const lights = [];
  scene.traverseVisible((object) => object.isLight && lights.push(object));
  scene.children = lights.concat(coming);
  try {
    return compile();
  } finally {
    scene.children = children;
  }
}

function compileStandIns(renderer, standIns, camera, scene) {
  if (!standIns.length) return [];
  const group = new THREE.Group();
  group.children = standIns;
  return renderer.compile(group, camera, scene);
}

const casts = (object) => object.castShadow && !!object.material && (object.isMesh || object.isLine || object.isPoints);

// Every shadow caster drawn with the depth material its shadow pass will use. The stand-in depth
// materials are kept (`cache`), so their programs stay in Three's cache until the next precompile.
function compileShadows(renderer, objects, scene, camera, cache) {
  const plain = [];
  const custom = new Map(); // a caster's own depth material -> look key -> { look, standIns }
  for (const object of objects) {
    if (!casts(object)) continue;
    const own = object.customDepthMaterial;
    const depths = [];
    for (const material of [object.material].flat()) {
      if (!material) continue;
      const look = shadowLook(material);
      const key = lookKey(look);
      if (own) {
        let looks = custom.get(own);
        if (!looks) custom.set(own, (looks = new Map()));
        if (!looks.has(key)) looks.set(key, { look, standIns: [] });
        looks.get(key).standIns.push(standIn(object, own));
        continue;
      }
      let depth = cache.get(key);
      if (!depth) {
        depth = Object.assign(new THREE.MeshDepthMaterial(), look);
        depth.name = "Precompiled shadow depth";
        cache.set(key, depth);
      }
      if (!depths.includes(depth)) depths.push(depth);
    }
    if (depths.length) plain.push(standIn(object, depths.length === 1 ? depths[0] : depths));
  }
  const compiled = [...compileStandIns(renderer, plain, camera, scene)];
  // A customDepthMaterial takes the caster's look for each shadow draw. Lend it each look in turn,
  // then give back its own settings (Ultra's prepass draws with them on the first frame).
  for (const [material, looks] of custom) {
    const own = {};
    for (const name of LOOK) own[name] = material[name];
    try {
      for (const { look, standIns } of looks.values()) {
        Object.assign(material, look);
        compiled.push(...compileStandIns(renderer, standIns, camera, scene));
      }
    } finally {
      Object.assign(material, own);
    }
  }
  return compiled;
}

// Ultra's depth prepass (PostFX.depthPrepass): opaque surfaces with the one override material,
// cut-outs with their depth material, each as it stands and with each look a shadow pass lends it.
function compilePrepass(renderer, objects, scene, camera, post) {
  const depth = [];
  const cutouts = new Map();
  for (const object of objects) {
    const role = prepassRole(object);
    if (role === "depth") depth.push(standIn(object, post.prepassMaterial));
    else if (role === "cutout") {
      const material = object.customDepthMaterial;
      if (!cutouts.has(material)) cutouts.set(material, { standIns: [], looks: new Map() });
      const entry = cutouts.get(material);
      entry.standIns.push(standIn(object, material));
      if (casts(object))
        for (const source of [object.material].flat()) {
          const look = shadowLook(source);
          entry.looks.set(lookKey(look), look);
        }
    }
  }
  const compiled = [...compileStandIns(renderer, depth, camera, scene)];
  for (const [material, { standIns, looks }] of cutouts) {
    compiled.push(...compileStandIns(renderer, standIns, camera, scene));
    const own = {};
    for (const name of LOOK) own[name] = material[name];
    try {
      for (const look of looks.values()) {
        Object.assign(material, look);
        compiled.push(...compileStandIns(renderer, standIns, camera, scene));
      }
    } finally {
      Object.assign(material, own);
    }
  }
  return compiled;
}

// Three reads a program's log and looks up its uniforms the first time it draws with it, a few milliseconds
// each, and each question waits for all that the GPU process was sent before it. Asked in the middle of the first
// frame, they waited for its draws; the programs for the other side of dusk are all first drawn with in one frame, and
// the browser stood still for all of them. This asks ahead: `all` before anything is drawn, then `update` before each
// frame's draws, for `budgetMs`, until none is left.
//
// With KHR_parallel_shader_compile each program can say whether it has linked (isReady). Without it a fence says so,
// put after what a frame sent (`sent`): the programs up to it have linked once it has passed. If nothing was sent since,
// nothing is left to wait for. Where a frame is always still being drawn, a question is asked every PATIENCE_MS all the
// same, unless the drawing is over LAG_MS behind: with the processor drawing, one question can wait half a minute.
const PATIENCE_MS = 3000;
const LAG_MS = 100;

export class ProgramPrimer {
  constructor(renderer) {
    this.renderer = renderer;
    this.done = new WeakSet();
    this.fence = null; // { sync, after: the programs sent so far, frame, at: when }
    this.frame = 0;
    this.asked = 0; // when a question was last asked
  }

  // Three can move a new program into a released one's slot without changing the length or last entry.
  get finished() {
    for (const program of this.renderer.info?.programs ?? []) if (!this.done.has(program)) return false;
    return true;
  }

  // Asks every program, in slices, while nothing is drawn yet: `drawn` says when something is, and then the rest are
  // left to `update`. Whether all have answered, within `limitMs`.
  async all({ limitMs = 10_000, sliceMs = 8, drawn = () => false } = {}) {
    const until = performance.now() + limitMs;
    let linked = null;
    while (!this.finished) {
      if (drawn() || performance.now() >= until) return false;
      // A passed fence covers the following slices too, until a draw or a program it didn't cover.
      const { programs } = this.renderer.info;
      if (linked && (linked.frame !== this.frame || programs.some((program) => !linked.after.has(program))))
        linked = null;
      if (!linked) this.putFence();
      const pending = this.fence,
        before = this.asked;
      if (linked || this.caughtUp(programs)) {
        linked ??= pending;
        this.read(programs, sliceMs);
      }
      if (this.finished) break;
      if (this.asked !== before) await breathe();
      else await new Promise((resolve) => setTimeout(resolve, 4));
    }
    return true;
  }

  // Whether the compiler can be sent more: false while it has not caught up, or there was no time to ask.
  update(budgetMs = 2) {
    if (this.finished) return true;
    const { programs } = this.renderer.info;
    return this.caughtUp(programs) && this.read(programs, budgetMs);
  }

  read(programs, budgetMs) {
    const until = performance.now() + budgetMs;
    for (const program of programs) {
      if (this.done.has(program) || !program.isReady()) continue;
      const now = performance.now();
      if (now >= until) return false;
      this.asked = now;
      program.getUniforms();
      this.done.add(program);
    }
    return true;
  }

  // Call after a frame's draws.
  sent() {
    this.frame++;
    this.putFence();
  }

  putFence() {
    if (this.fence || this.finished || this.tells) return;
    const gl = this.renderer.getContext();
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return; // (the graphics are lost)
    gl.flush();
    this.fence = { sync, after: new WeakSet(this.renderer.info.programs), frame: this.frame, at: performance.now() };
  }

  // Whether the programs can say for themselves that they have linked.
  get tells() {
    return this.renderer.extensions.has("KHR_parallel_shader_compile");
  }

  // Whether a question about the current programs would be answered at once.
  caughtUp(programs) {
    if (this.tells) return true;
    if (!this.fence) return false;
    const gl = this.renderer.getContext(),
      { sync, after, frame, at } = this.fence;
    if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) return false;
    gl.deleteSync(sync);
    this.fence = null;
    for (const program of programs) if (!after.has(program)) return false;
    const now = performance.now();
    return frame === this.frame || (now - at < LAG_MS && now - this.asked > PATIENCE_MS);
  }
}

let quadGeometry = null;
// The attributes of Three's full-screen triangle (FullScreenQuad): a position and a uv.
function fullScreenQuad(material) {
  if (!quadGeometry) {
    quadGeometry = new THREE.BufferGeometry();
    quadGeometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
    quadGeometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  }
  return new THREE.Mesh(quadGeometry, material);
}

// Meshes of what may join the scene in mid-drive (a feature view's `warm`, the route's overlays), for
// a view's `later`. The group is hidden and never in the scene: nothing of it is drawn or sent to the GPU, and
// a compile counts none of its lights. Keep it for as long as the drive lasts, because Three deletes a program with
// the last material that uses it.
export function laterGroup(samples) {
  const group = new THREE.Group();
  group.name = "Compiled for later";
  group.visible = false;
  for (const sample of samples) group.add(sample);
  return group;
}

// Compile the programs `objects` are drawn with in every pass but the full-screen ones: the scene for its main target,
// Ultra's prepass and the shadow casters' depth materials. `offscreen` is any small render target: what matters to a
// program is only whether a pass draws into a target or onto the canvas. `coming` are lights the scene does not have
// yet. Returns the materials compiled. Restores the render target, the scene, its fog and environment, and every
// material it lends a look to.
export function compileObjects(
  { renderer, scene, camera, post },
  { offscreen, depthMaterials = new Map(), coming = [] },
  objects,
) {
  const compiled = new Set();
  const add = (materials) => {
    for (const material of materials) compiled.add(material);
  };
  if (!objects.length) return compiled;
  const target = renderer.getRenderTarget(),
    face = renderer.getActiveCubeFace(),
    mip = renderer.getActiveMipmapLevel();
  const { fog, environment } = scene;
  try {
    withLightsOnly(scene, coming, () => {
      // (the wet-road mirror draws the same materials into a target of its own, with post-processing)
      renderer.setRenderTarget(post ? offscreen : null);
      const standIns = objects.map((object) => standIn(object, object.material));
      add(compileStandIns(renderer, standIns, camera, scene));
      renderer.setRenderTarget(offscreen);
      if (post?.ao) add(compilePrepass(renderer, objects, scene, camera, post));
      if (!renderer.shadowMap.enabled) return;
      // (shadow passes draw outside any scene: no fog, no environment)
      scene.fog = null;
      scene.environment = null;
      add(compileShadows(renderer, objects, scene, camera, depthMaterials));
    });
  } finally {
    scene.fog = fog;
    scene.environment = environment;
    renderer.setRenderTarget(target, face, mip);
  }
  return compiled;
}

// The full-screen passes, each for the target it draws into.
export function compilePasses({ renderer, camera, post }, { offscreen }) {
  const compiled = new Set();
  if (!post) return compiled;
  const target = renderer.getRenderTarget(),
    face = renderer.getActiveCubeFace(),
    mip = renderer.getActiveMipmapLevel();
  try {
    for (const { material, screen } of passMaterials(post)) {
      renderer.setRenderTarget(screen ? null : offscreen);
      for (const done of renderer.compile(fullScreenQuad(material), camera)) compiled.add(done);
    }
  } finally {
    renderer.setRenderTarget(target, face, mip);
  }
  return compiled;
}

// Compile every program the view's next frame draws with: what the scene shows, and the full-screen passes.
export function compileFrame(view, targets) {
  const compiled = compileObjects(view, targets, drawnIn(view.scene).shown);
  for (const material of compilePasses(view, targets)) compiled.add(material);
  return compiled;
}

// Then the rest, an object at a time: what the scene has hidden now, and `later` (laterGroup).
export function* compileRest(view, targets) {
  const { scene, later } = view;
  const { hidden } = drawnIn(scene);
  for (const object of later ? hidden.concat(drawnIn(later).hidden) : hidden) {
    let root = object;
    while (root.parent) root = root.parent;
    if (root !== scene && root !== later) continue; // (it has gone since)
    compileObjects(view, targets, [object]);
    yield;
  }
}
