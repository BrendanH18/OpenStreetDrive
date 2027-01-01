import assert, { assertFields } from "./safe_assert.mjs";
import { getEventListeners } from "node:events";
import "./three_test_hooks.mjs";

const THREE = await import("three");
const { atmosphereFor, glowsAtNight, lighting, sunPosition, updateNightMaterials } = await import(
  "../static/js/render/atmosphere.js"
);
const { buildBackdrop, tintBackdrop } = await import("../static/js/render/backdrop.js");
const { CinematicCamera, CINEMATIC_SHOTS } = await import("../static/js/render/cinematic-camera.js");
const { Minimap } = await import("../static/js/render/minimap.js");
const { OrbitCamera } = await import("../static/js/render/orbit-camera.js");
const { Overlays } = await import("../static/js/render/overlays.js");
const { PerceptionView } = await import("../static/js/render/perception.js");
const { World } = await import("../static/js/sim/world.js");
const { load } = await import("./drive_lab_maps.mjs");
const { PostFX } = await import("../static/js/render/post.js");
const { GroundReflection, reflection, wetReflective } = await import("../static/js/render/reflection.js");
const { SceneView, SUN_CASCADES } = await import("../static/js/render/scene.js");
const { setMaxAnisotropy, withMacroVariation } = await import("../static/js/render/textures.js");
const { snowable, WeatherView } = await import("../static/js/render/weather.js");
const { POWDER } = await import("../static/js/render/weather-particles.js");
const { SNOW_WAKES } = await import("../static/js/render/tire-spray.js");

class Context {
  calls = [];
  save() {}
  restore() {}
  fillText() {}
  fillRect() {}
  beginPath() {}
  rect() {}
  clip() {}
  moveTo() {}
  lineTo() {}
  stroke() {}
  closePath() {}
  translate() {}
  rotate() {}
  scale() {}
  setTransform() {}
  strokeText() {}
  setLineDash() {}
  drawImage() {}
  // (the fill rule comes last, after a path when there is one)
  fill(...args) {
    this.calls.push(args.at(-1));
  }
  arc(x, y) {
    assert.equal(Number.isFinite(x) && Number.isFinite(y), true);
  }
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
  putImageData() {}
  createLinearGradient() {
    return { addColorStop() {} };
  }
  createRadialGradient() {
    return { addColorStop() {} };
  }
}
class Canvas extends EventTarget {
  width = 200;
  height = 150;
  ctx = new Context();
  getContext() {
    return this.ctx;
  }
  getBoundingClientRect() {
    return { width: 100, height: 75, left: 10, top: 20 };
  }
}
globalThis.document = { createElement: () => new Canvas() };
globalThis.Image = class {};
globalThis.Path2D = Context;

const ego = { x: 0, y: 0, psi: 0, v: 6 };
const orbit = new OrbitCamera();
const azimuth = orbit.azimuth;
orbit.rotate(NaN, 10);
assert.equal(orbit.azimuth, azimuth);
assert.equal(orbit.elevation < 0.34, true);
const elevation = orbit.elevation;
orbit.rotate(10, Infinity);
assert.equal(orbit.elevation, elevation);
assert.equal(orbit.azimuth !== azimuth, true);
orbit.setDistance(1, { length: NaN });
assert.equal(orbit.distance, 4.2);
orbit.setDistance(1, { length: -4 });
assert.equal(orbit.distance, 4.2);
assert.equal(orbit.pose(ego, NaN).z, orbit.pose(ego).z);

const director = new CinematicCamera();
const reverse = director.pose({ ...ego, v: -6 });
assert.equal(reverse.position[0] < 0, true);
assert.equal(director.pose({ ...ego, x: -70 }, 2).shot, "trackside");
assert.equal(director.pose({ ...ego, x: -70 }, 2).shot, "bumper");
director.reset();
director.pose(ego);
director.pose(ego, NaN);
director.pose(ego, Infinity);
director.pose(ego, -1);
assert.equal(director.elapsed, 0);
assert.equal(
  director.pose({ ...ego, x: 70, psi: Math.PI }, 4).shot,
  "bumper",
  "a turn after the pass cannot extend the shot",
);
director.reset();
assert.equal(director.pose({ ...ego, v: Infinity }).position[0], 18);
assert.equal(Object.isFrozen(CINEMATIC_SHOTS), true);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 6000);
let projectionUpdates = 0;
const originalUpdate = camera.updateProjectionMatrix.bind(camera);
camera.updateProjectionMatrix = () => {
  projectionUpdates++;
  originalUpdate();
};
const view = Object.assign(Object.create(SceneView.prototype), {
  camera,
  scene,
  frameId: 0,
  camPos: new THREE.Vector3(),
  camLook: new THREE.Vector3(),
  orbit,
  cinematic: director,
  sky: new THREE.Object3D(),
  sceneryLODs: new Set(),
  look: { exposure: 0, contrast: 0, saturation: 0, vignette: 0 },
  applyLook() {},
  followShadow() {},
});
view.setCamera("chase");
view.updateCamera(ego, 0);
const back = camera.position.x;
view.updateCamera({ ...ego, x: 10 }, -10);
assert.equal(camera.position.x, back + 10, "negative frame time cannot extrapolate the camera past its car");
view.updateCamera({ ...ego, x: 10 }, NaN);
assert.equal(camera.position.x, back + 10);
assert.equal(projectionUpdates, 0, "steady camera field of view reuses the projection");
view.setCamera("hood");
view.updateCamera(ego, 0); // (cut to while time stands still)
view.updateCamera({ ...ego, ax: Infinity, latAccel: NaN }, 0.1);
assert.equal(Number.isFinite(camera.quaternion.x), true);
assertFields(view, { cameraPitch: 0, cameraRoll: 0 });
assert.equal(projectionUpdates, 1);
view.updateCamera(ego, 0.1);
assert.equal(projectionUpdates, 1);
const changes = view.setLook(JSON.parse('{"__proto__":1,"constructor":2,"exposure":1.2}'));
assert.equal(Object.hasOwn(changes, "constructor"), false);
assert.equal(Object.getPrototypeOf(view.look) === Object.prototype, true);
assert.equal(changes.exposure, 1.2);

const canvas = new Canvas();
const clear = new EventTarget();
const picks = [];
let clears = 0;
const empty = new Map();
const map = {
  extent: [0, 0, 100, 100],
  pack: {},
  edges: empty,
  intersections: empty,
  parks: [
    {
      closed: true,
      kind: "park",
      rings: [
        [
          [0, 0],
          [4, 0],
          [4, 4],
        ],
        [
          [1, 1],
          [1, 2],
          [2, 2],
        ],
      ],
    },
  ],
};
const mini = new Minimap(canvas, map, (point) => picks.push(point.join(",")), {
  clearButton: clear,
  onClearRoute: () => clears++,
});
assert.equal(mini.roads.ctx.calls.includes("evenodd"), true);
assert.equal(mini.pick(25, 0), true);
assert.equal(picks.at(-1), "0,100");
const planned = {
  pts: [
    [0, 0],
    [50, 50],
  ],
};
mini.draw({ route: planned, ego, destination: [NaN, 0], npcs: [{ x: NaN, y: 0 }] });
assert.equal(clear.hidden, false);
// The minimap sizes its canvas from its CSS size and the pixel ratio (HiDPI), not the other way round.
const path = mini.routePath;
const roadsWidth = mini.roads.width;
globalThis.devicePixelRatio = 2;
mini.draw({ route: planned });
assert.equal(mini.routePath === path, false, "resize invalidates projected route pixels");
assert.equal(mini.roads.width > roadsWidth, true);
delete globalThis.devicePixelRatio;
const size = mini.logicalSize();
mini.logical = [mini.logical[0], 0];
mini.draw({ route: planned });
assert.equal(clear.hidden, true);
assert.equal(mini.pick(0, 0), false);
mini.logical = size;
mini.draw({ route: planned });
const click = Object.assign(new Event("click"), { clientX: 60, clientY: 57.5 });
canvas.dispatchEvent(click);
assert.equal(picks.at(-1), "50,50");
clear.dispatchEvent(new Event("click"));
assert.equal(clears, 1);
mini.dispose();
for (const target of [canvas, clear]) assert.equal(getEventListeners(target, "click").length, 0);
canvas.dispatchEvent(click);
clear.dispatchEvent(new Event("click"));
assert.equal(picks.length, 2);
assert.equal(clears, 1);
assert.equal(mini.roads.width, 0);
const invalid = new Minimap(new Canvas(), { ...map, extent: [0, 0, 0, 10] }, () => assert.fail("invalid extent"));
assert.equal(invalid.pick(100, 75), false);
invalid.dispose();

const marker = new Overlays(scene);
marker.setRoute({
  pts: [
    [0, 0],
    [5, 0],
  ],
  endPoint: () => [NaN, 2],
});
assert.equal(marker.marker.visible, false);
assert.equal(marker.routeMesh.material.forceSinglePass, true);
marker.setRoute({
  pts: [
    [0, 0],
    [5, 0],
  ],
  endPoint: () => [5, 0],
});
marker.tick(1);
const pin = marker.marker.children.find((part) => part.isSprite);
assert.deepEqual(pin.center.toArray(), [0.5, 0], "the pin tip stays at the route endpoint");
assert.equal(pin.material.transparent, true, "transparent pin texels leave the road visible");
assert.equal(pin.scale.y <= 2 && pin.material.depthTest && !pin.material.depthWrite, true);
const pulse = marker.ring.scale.x;
marker.tick(Infinity);
assert.equal(marker.ring.scale.x, pulse);

const eyes = new PerceptionView(scene);
const sightWorld = new World(load("kitsilano"), { parked: 0, pedestrians: 0 });
Object.assign(sightWorld.ego, { x: 12, y: 18, psi: 0 });
sightWorld.visibility.rangeAt = () => 20;
sightWorld.visibility.canSee = (observer, x) => x <= observer.x + 4;
eyes.setEnabled(true);
eyes.update(sightWorld, 0, null);
const fan = eyes.footprint.geometry;
const vertices = fan.attributes.position;
const bearings = vertices.count - 1;
const sectors = Array.from({ length: bearings }, (_, i) => [0, i + 1, ((i + 1) % bearings) + 1]);
assert.deepEqual(Array.from(fan.index.array), sectors.flat(), "each neighboring pair encloses one triangle");
assert.equal(vertices.getX(1) > 3.8 && vertices.getX(1) <= 4, true, "the forward edge respects the obstruction");
assert.equal(vertices.getX(1 + (vertices.count - 1) / 2), -20, "the opposite edge reaches the weather limit");
assert.deepEqual([eyes.footprint.position.x, eyes.footprint.position.z], [12, -18]);
assert.equal(eyes.update(sightWorld, 240, null), null);
eyes.update(sightWorld, 250, null);
assert.equal(eyes.footprint.geometry.attributes.position, vertices, "the footprint reuses its GPU buffer");
const candidates = [
  {
    id: "a",
    eligible: true,
    trace: [
      [0, 0],
      [5, 0],
    ],
  },
];
marker.setCandidates(candidates, "a");
const chosen = marker.candidateMeshes[0];
marker.setCandidates(candidates, "a");
assert.equal(marker.candidateMeshes[0] === chosen, true);
marker.setCandidates(candidates, "b");
assert.equal(marker.candidateMeshes[0] === chosen, false);
marker.showCandidates = false;
marker.setCandidates(candidates, "b");
assert.equal(marker.candidateMeshes.length, 0);

const mock = new THREE.MeshStandardMaterial();
glowsAtNight(mock, 0, 2);
glowsAtNight(mock, 1, 3);
glowsAtNight(mock, 0.25, 1, "opacity");
lighting.night.value = 0.5;
updateNightMaterials();
assertFields(mock, { emissiveIntensity: 2, opacity: 0.625 });
mock.dispose();
lighting.night.value = 1;
updateNightMaterials();
assert.equal(mock.emissiveIntensity, 2, "disposed materials leave the night-light registry");
assert.equal(atmosphereFor(NaN).hour, 15.5);
assert.deepEqual(sunPosition(Infinity).dir.toArray(), sunPosition(15.5).dir.toArray());
const backdrop = buildBackdrop(new THREE.Vector3());
tintBackdrop(backdrop, atmosphereFor(15.5, "snow"));
assert.equal(backdrop.material.uniforms.snowCover.value, 1);
assert.equal(backdrop.material.uniforms.visible.value < 1, true);
tintBackdrop(backdrop, { ...atmosphereFor(15.5), weather: "constructor" });
assert.equal(backdrop.material.uniforms.visible.value, 1);

const weatherScene = new THREE.Scene();
const weatherCamera = new THREE.PerspectiveCamera();
const parent = new THREE.Group();
parent.add(weatherCamera);
parent.position.set(100, 90, -100);
const weather = new WeatherView({ scene: weatherScene, camera: weatherCamera });
const inherited = snowable(new THREE.MeshStandardMaterial(), "constructor");
const basic = new THREE.MeshBasicMaterial();
basic.userData.surface = "asphalt";
const plainGeo = new THREE.BoxGeometry();
weatherScene.add(new THREE.Mesh(plainGeo, [undefined, inherited, basic]));
weather.apply("rain");
assert.equal(Number.isFinite(inherited.color.r), true);
assert.equal(inherited.userData.snow.value, 0);
assert.equal(Object.hasOwn(basic, "roughness"), false);
assert.equal(Object.hasOwn(basic, "envMapIntensity"), false);
const rain = weather.rain.mesh.geometry.getAttribute("dropSeed");
const rainUniforms = weather.rain.mesh.material.uniforms;
assert.deepEqual(rainUniforms.weatherCamera.value.toArray(), [100, 90, -100]);
const rainVersion = rain.version;
weather.update(0);
weather.update(NaN);
weather.update(-1);
assert.equal(rain.version, rainVersion);
assert.equal(rainUniforms.weatherTime.value, 0);
parent.position.x += 80;
weather.update(0.1);
assert.equal(rain.version, rainVersion);
assert.equal(rainUniforms.weatherCamera.value.x, 180);
assert.equal(rainUniforms.weatherTime.value, 0.1);
assert.deepEqual(rainUniforms.weatherMotion.value.toArray(), [0, 0, 0], "a cut is not motion");
parent.position.x += 1;
weather.update(0.1);
assert.ok(
  rainUniforms.weatherMotion.value.x > 1 && rainUniforms.weatherMotion.value.x <= 10,
  "driving slants the rain",
);
assert.equal(rainUniforms.weatherShelter.value, 0);
weather.view.mirrors = { active: true };
weather.update(0.1);
assert.ok(rainUniforms.weatherShelter.value > 0.5, "no rain falls inside the cabin");
weather.view.mirrors = { active: false };
weather.update(0.1);
assert.equal(rainUniforms.weatherShelter.value, 0);
const spray = weather.spray;
const carPose = { x: 100, y: 20, psi: 0, v: 10, spec: { track: 1.5, wheelbase: 2.5 } };
const sprayCamera = new THREE.PerspectiveCamera(58, 2, 0.3, 100);
sprayCamera.position.set(90, 2, -20);
sprayCamera.lookAt(110, 0, -20);
spray.begin(sprayCamera, 0.25);
spray.add({ ...carPose, v: 0 });
spray.add({ ...carPose, v: 3 });
spray.add({ ...carPose, x: 200 });
spray.add(carPose);
spray.add({ ...carPose, v: -3 });
spray.end();
assert.equal(spray.count, 1);
assert.deepEqual(Array.from(spray.vehicles.slice(0, 5)), [100, -20, 0.75, 10, 1]);
assert.equal(spray.phase.value, 0.5);
assert.equal(spray.mesh.visible, true);
assert.equal(spray.mesh.geometry.instanceCount, 20);
assert.equal(spray.mesh.material.depthTest, true);
assert.equal(spray.mesh.material.depthWrite, false);
// Both rear tires get a continuous fan and a longer wake, even in the last vehicle slot.
const spraySeeds = spray.mesh.geometry.getAttribute("spraySeed");
assert.equal(spraySeeds.count, 24 * 20);
for (let tire = 0; tire < 48; tire++) {
  const first = tire * 10;
  for (let i = first; i < first + 10; i++) {
    assert.equal(spraySeeds.getW(i), Math.floor(tire / 2));
    assert.equal(spraySeeds.getY(i), tire % 2 === 0 ? -1 : 1);
  }
  for (const [start, count] of [
    [first, 4],
    [first + 4, 6],
  ]) {
    const phases = Array.from({ length: count }, (_, i) => spraySeeds.getX(start + i));
    assert.equal(new Set(phases.map((p) => Math.floor(p * count))).size, count, "one start in each phase");
  }
}
spray.begin(sprayCamera, 0.375);
assert.equal(spray.phase.value, 0.75);
spray.begin(sprayCamera, 0.25);
assert.equal(spray.phase.value, 0.5, "seeking back restores the spray");
spray.add({ ...carPose, x: 75 }); // close, but behind the camera
assert.equal(spray.count, 0);
for (let x = 110; x < 134; x++) spray.add({ ...carPose, x });
spray.add(carPose); // visited last, but closest to the camera
assert.equal(spray.count, 24);
assert.equal(spray.vehicles[23 * 8], carPose.x);
spray.end();
assert.equal(spray.mesh.geometry.instanceCount, spraySeeds.count);
spray.begin(sprayCamera, 0.25);
spray.end();
assert.equal(spray.mesh.visible, false);
assert.equal(spray.mesh.geometry.instanceCount, 0);
assert.equal(spraySeeds.version, 0);
weather.apply("dry");
assert.equal(weather.spray === null, true);
assert.equal(weatherScene.getObjectByName("tire-spray") === undefined, true);
weather.apply("snow");
// Powder behind the cars is part of the flakes' own draw: more instances, no other mesh.
assert.equal(weather.spray.mesh === weather.snow.mesh, true);
assert.equal(weatherScene.children.filter((o) => o.name === "snow" || o.name === "tire-spray").length, 1);
weather.spray.begin(sprayCamera, 0.25);
weather.spray.add(carPose);
weather.spray.end();
assert.equal(weather.snow.mesh.geometry.instanceCount, weather.snow.count + POWDER);
assert.ok(weather.snow.mesh.geometry.getAttribute("flakeSeed").count >= weather.snow.count + POWDER * SNOW_WAKES);
weather.spray.begin(sprayCamera, 0.25);
weather.spray.end();
assert.equal(weather.snow.mesh.geometry.instanceCount, weather.snow.count, "no car, no powder");
const snow = weather.snow.mesh.geometry.getAttribute("flakeSeed");
const snowUniforms = weather.snow.uniforms;
const snowVersion = snow.version;
weather.update(Infinity);
assert.equal(snowUniforms.weatherTime.value, 0);
weather.update(0.1);
assert.equal(snow.version, snowVersion);
assert.equal(snowUniforms.weatherTime.value, 0.1);

setMaxAnisotropy(NaN);
const material = new THREE.MeshStandardMaterial();
material.onBeforeCompile = function (shader) {
  shader.uniforms.previous = this;
};
material.customProgramCacheKey = () => "prior";
withMacroVariation(material, 0.1, 0.2);
snowable(material, "roof");
const coverage = material.userData.snow;
snowable(material, "grass");
wetReflective(material, 0.6);
const shader = {
  uniforms: {},
  vertexShader: "#include <common>\n#include <defaultnormal_vertex>\n#include <project_vertex>",
  fragmentShader:
    "#include <common>\n#include <map_pars_fragment>\n#include <map_fragment>\n#include <opaque_fragment>",
};
material.onBeforeCompile(shader, null);
assert.equal(shader.uniforms.previous === material, true);
assert.equal(shader.uniforms.uSnow === coverage, true);
assert.equal(shader.uniforms.macroMap.value.anisotropy, 1);
assert.match(shader.vertexShader, /transpose\(mat3\(viewMatrix\)\) \* transformedNormal/);
assert.match(material.customProgramCacheKey(), /wet-0\.6-snow-night-fixed-macro0\.1:0\.2-prior$/);
assert.equal(shader.fragmentShader.match(/uniform float uSnow;/g).length, 1);

const oldTarget = new THREE.WebGLRenderTarget(4, 4);
let active = oldTarget;
let face = 4;
let mip = 2;
let throwInRender = false;
const gl = {
  capabilities: { maxSamples: 2 },
  clearColor: new THREE.Color(0x123456),
  clearAlpha: 0.75,
  getDrawingBufferSize: (v) => v.set(101, 81),
  getRenderTarget: () => active,
  getActiveCubeFace: () => face,
  getActiveMipmapLevel: () => mip,
  autoClear: true,
  getClearColor(out) {
    return out.copy(this.clearColor);
  },
  getClearAlpha() {
    return this.clearAlpha;
  },
  setClearColor(color, alpha) {
    this.clearColor.copy(color);
    this.clearAlpha = alpha;
  },
  setRenderTarget(target, f = 0, m = 0) {
    active = target;
    face = f;
    mip = m;
  },
  clear() {},
  render() {
    assert.equal(reflection.texture.value, null, "mirror cannot sample the texture it is writing");
    if (throwInRender) throw new Error("mirror draw failed");
  },
};
const wet = new GroundReflection(gl, scene, weatherCamera);
lighting.wet.value = 1;
weatherCamera.setViewOffset(800, 600, 100, 80, 350, 350);
assert.equal(wet.render(), true);
assert.equal(wet.mirror.projectionMatrix.elements[8], weatherCamera.projectionMatrix.elements[8]);
assert.equal(active === oldTarget && face === 4 && mip === 2, true);
wet.setSize(111, 222);
assertFields(wet.rt, { width: 28, height: 56 });
assert.equal(reflection.texture.value, null, "resize invalidates the reflection sampler");
assert.equal(wet.render(), true);
wet.setSamples(2);
assert.equal(reflection.texture.value, null);
assert.equal(wet.rt.samples, 2);
assert.equal(wet.render(), true);
const matrix = reflection.matrix.value.elements.join(",");
parent.position.x += 2;
throwInRender = true;
assert.throws(() => wet.render(), /mirror draw failed/);
assert.equal(active === oldTarget && face === 4 && mip === 2, true);
assert.equal(reflection.strength.value, 0);
assert.equal(reflection.texture.value, null);
assert.equal(reflection.matrix.value.elements.join(","), matrix);
let releases = 0;
wet.rt.addEventListener("dispose", () => releases++);
wet.dispose();
wet.dispose();
assert.equal(releases, 1);
assert.equal(wet.render(), false);
wet.setSize(1200, 1000);
assert.equal(wet.rt.width, 28);

const post = new PostFX(gl, scene, camera);
assert.equal(post.sceneRT.samples, 2);
assert.equal(post.displayRT.depthBuffer, false);
assert.equal(post.smaa._edgesRT.depthBuffer || post.smaa._weightsRT.depthBuffer, false);
post.setAO(true);
assert.equal(post.depthRT.stencilBuffer, true);
assert.equal(post.sceneRT.samples, 2, "occlusion keeps the colour pass multisampled");
assert.equal(post.ao.depthTexture === post.depthRT.depthTexture, true);
assert.equal(post.blendRT.depthBuffer, false);
let gtaoReleased = 0;
post.ao.gtaoMaterial.addEventListener("dispose", () => gtaoReleased++);
post.ao.blendMaterial.addEventListener("dispose", () => gtaoReleased++);
post.setAO(false);
assert.equal(gtaoReleased, 2);
assert.equal(post.sceneRT.samples, 2);
post.setSize(0, 0);
assert.equal(post.sceneRT.width, 1);
post.setSize(Infinity, 10);
assert.equal(post.sceneRT.width, 1);
post.setSize(103.5, 83.5);
assertFields(post.sceneRT, { width: 103, height: 83 });
assertFields(post.displayRT, { width: 103, height: 83 });
post.renderPasses = () => {
  gl.setRenderTarget(null);
  gl.setClearColor(new THREE.Color(0xffffff), 0);
  gl.autoClear = false;
  throw new Error("post draw failed");
};
assert.throws(() => post.render(), /post draw failed/);
assert.equal(gl.clearColor.getHex(), 0x123456);
assertFields(gl, { clearAlpha: 0.75, autoClear: true });
assert.equal(active === oldTarget && face === 4 && mip === 2, true);
const postReleases = [post.sceneRT, post.displayRT, post.bloom.materialHighPassFilter].map((resource) => {
  let releases = 0;
  resource.addEventListener("dispose", () => releases++);
  return () => releases;
});
post.dispose();
post.dispose();
post.render();
for (const count of postReleases) assert.equal(count(), 1);

// Check quality and resource ownership with the real Three scene graph and a recording renderer.
globalThis.window = { devicePixelRatio: 2.5, innerWidth: 101, innerHeight: 81 };
const rendererSize = new THREE.Vector2();
let dpr = 1;
let resizeCalls = 0;
let pixelRatioCalls = 0;
Object.assign(gl, {
  getPixelRatio: () => dpr,
  setPixelRatio(value) {
    dpr = value;
    pixelRatioCalls++;
  },
  getSize: (out) => out.copy(rendererSize),
  setSize(w, h) {
    resizeCalls++;
    rendererSize.set(w, h);
  },
  getDrawingBufferSize: (out) => out.set(Math.floor(rendererSize.x * dpr) || 1, Math.floor(rendererSize.y * dpr) || 1),
  getContextAttributes: () => ({ antialias: true }),
  toneMappingExposure: 1,
  shadowMap: { autoUpdate: true },
});
const atmosphere = atmosphereFor(23, "rain");
view.applyLook = SceneView.prototype.applyLook;
view.atmosphere = atmosphere;
view.renderer = gl;
view.drawingBufferSize = new THREE.Vector2();
view.rendererSize = new THREE.Vector2();
view.sun = new THREE.DirectionalLight();
view.sun.shadow.mapSize.set(2048, 2048);
view.reflection = new GroundReflection(gl, scene, camera);
view.post = null;
const cover = new THREE.MeshStandardMaterial();
cover.userData.coverageEdges = true;
const sampleMesh = new THREE.Mesh(new THREE.PlaneGeometry(), [cover, undefined]);
scene.add(sampleMesh);
assert.equal(view.setQuality("constructor"), "high", "an unrecognised preset uses high quality");
assert.equal(dpr, 1);
assert.equal(resizeCalls, 1);
assert.equal(view.post.bloom.strength, atmosphere.bloom.strength);
assert.equal(view.post.display.uniforms.tint.value.equals(atmosphere.grade.tint), true);
assert.equal(cover.alphaToCoverage, true);
assert.equal(view.reflection.rt.samples, 2);
const shadowRT = new THREE.WebGLRenderTarget(2, 2);
const shadowPass = new THREE.WebGLRenderTarget(2, 2);
let shadowReleases = 0;
for (const target of [shadowRT, shadowPass]) target.addEventListener("dispose", () => shadowReleases++);
view.sun.shadow.map = shadowRT;
view.sun.shadow.mapPass = shadowPass;
view.setQuality("ultra");
assert.equal(dpr, 2);
assert.equal(view.sun.shadow.mapSize.x, 2048, "Ultra keeps 2048 cascades rather than one 4096 map");
assert.equal(shadowReleases, 0);
assert.equal(view.reflection.resolutionScale, 0.5);
assert.equal(view.reflection.rt.samples, 2, "Ultra multisamples beside its depth prepass");
assert.equal(cover.alphaToCoverage, true);
assert.equal(view.post.ao.width, Math.ceil(view.post.sceneRT.width / 2));
view.setQuality("ultra");
assert.equal(pixelRatioCalls, 1);
assert.equal(resizeCalls, 1);
globalThis.devicePixelRatio = 2;
window.devicePixelRatio = NaN;
view.setQuality("low");
assert.equal(dpr, 1);
assert.equal(view.sun.shadow.mapSize.x, 1024);
assert.equal(shadowReleases, 2);
assert.equal(view.sun.shadow.map === null && view.sun.shadow.mapPass === null, true);
assert.equal(view.post === null, true);
assert.equal(view.reflection.enabled, false);
assert.equal(cover.alphaToCoverage, true);
view.setLook({ exposure: 10000, vignette: 10 });
assert.equal(Number.isFinite(gl.toneMappingExposure), true);
view.setLook({ contrast: -100, saturation: -100 });
view.setQuality("high");
assert.equal(view.post.display.uniforms.vignette.value, 1);
assert.equal(view.post.display.uniforms.saturation.value, 0);
assert.equal(view.post.display.uniforms.contrast.value, 0.5);

const lod = new THREE.LOD();
const scenery = new THREE.Group();
scenery.add(lod);
let lodCalls = 0;
let chosenCamera = false;
lod.update = (activeCamera) => {
  lodCalls++;
  chosenCamera = activeCamera === camera;
};
view.addScenery(scenery);
view.addScenery(scenery);
assert.equal(view.sceneryLODs.size, 1);
const frameStages = [];
// Every pass draws from the frame's own flat list (frame-scene.js), and the scene comes back whole.
const actor = new THREE.Group();
const actorBody = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
const actorLamp = new THREE.Mesh(actorBody.geometry, actorBody.material);
view.scene.add(actor.add(actorBody.add(actorLamp)));
const sceneRoots = view.scene.children;
const sceneWhole = () =>
  view.scene.children === sceneRoots &&
  view.scene.matrixWorldAutoUpdate === true &&
  actorBody.children.length === 1 &&
  actorBody.children[0] === actorLamp;
view.reflection.render = () => {
  frameStages.push("mirror");
  return true;
};
view.post.render = () => {
  frameStages.push("main");
  assert.equal(gl.shadowMap.autoUpdate, false);
  const list = view.scene.children;
  assert.equal(list.includes(actorBody) && list.includes(actorLamp) && !list.includes(actor), true);
  assert.equal(actorBody.children.length === 0 && view.scene.matrixWorldAutoUpdate === false, true);
};
view.sky.material = { uniforms: { cloudTime: { value: 0 } } };
const skyTime = lighting.time.value;
view.render(Infinity);
assert.equal(lighting.time.value, skyTime);
assert.equal(lodCalls, 1);
assert.equal(chosenCamera, true);
assert.equal(frameStages.join(","), "mirror,main");
assert.equal(gl.shadowMap.autoUpdate, true);
assert.equal(sceneWhole(), true, "the scene is put back after a frame");
scenery.removeFromParent();
view.render(0.125);
assert.equal(lodCalls, 1);
assert.equal(view.sceneryLODs.size, 0);
assert.equal(view.sky.material.uniforms.cloudTime.value, skyTime + 0.125);
assert.equal(view.frameId, 2);
const passes = frameStages.length;
assert.equal(passes, 4);
view.prepareFrame(0.25);
assert.equal(view.frameId, 2, "preparing a still does not advance the frame counter");
assert.equal(frameStages.length, passes, "preparing a still submits no GPU work");
assert.equal(view.sky.material.uniforms.cloudTime.value, skyTime + 0.375);
view.post.render = () => {
  throw new Error("composite failed");
};
assert.throws(() => view.render(0), /composite failed/);
assert.equal(gl.shadowMap.autoUpdate, true);
assert.equal(sceneWhole(), true, "the scene is put back after a frame that fails");
actor.removeFromParent();

const high = view.post;
high.render = PostFX.prototype.render;
const order = [];
gl.render = () => order.push("scene");
gl.toneMappingExposure = 0.84;
high.renderBloom = () => {
  order.push("bloom");
  return high.bloom.renderTargetsHorizontal[0].texture;
};
high.displayQuad.render = () => {
  assert.equal(gl.getRenderTarget(), high.displayRT);
  order.push("display");
};
high.smaa.render = (_renderer, _write, read) => {
  assert.equal(read, high.displayRT);
  order.push("smaa");
};
high.display.uniforms.seed.value = 63;
high.render();
assert.equal(high.display.uniforms.seed.value, 0);
assert.equal(order.join(","), "scene,bloom,display,smaa");
assert.equal(high.display.uniforms.tDiffuse.value, high.sceneRT.texture);
assert.equal(high.display.uniforms.tBloom.value === high.bloom.renderTargetsHorizontal[0].texture, true);
assert.equal(high.display.uniforms.toneMappingExposure.value, 0.84);
high.setAO(true);
high.ao.render = () => order.push("ao");
gl.render = () => order.push(gl.getRenderTarget() === high.depthRT ? "prepass" : "scene");
order.length = 0;
high.render();
assert.equal(order.join(","), "prepass,scene,ao,bloom,display,smaa");
assert.equal(high.display.uniforms.tDiffuse.value, high.blendRT.texture);
high.dispose();

// Probe refreshes are keyed by weather and meaningful motion of the sun.
const atmosphereView = Object.assign(Object.create(SceneView.prototype), {
  renderer: {},
  scene: new THREE.Scene(),
  sky: {
    material: {
      uniforms: Object.fromEntries(
        ["zenith", "horizon", "groundColor", "glowColor", "sunColor", "cloudLit", "cloudShade"]
          .map((key) => [key, { value: new THREE.Color() }])
          .concat([
            ["sunDir", { value: new THREE.Vector3() }],
            ...["sunGlow", "stars", "cloudCover"].map((key) => [key, { value: 0 }]),
          ]),
      ),
    },
  },
  hemi: new THREE.HemisphereLight(),
  sun: new THREE.DirectionalLight(),
  keyDir: new THREE.Vector3(),
  backdrop,
  environmentScene: new THREE.Scene(),
  environmentSun: new THREE.Vector3(),
  shadowCenter: new THREE.Vector3(),
  shadowSnap: new THREE.Vector3(),
  look: { exposure: 0, contrast: 0, saturation: 0, vignette: 0 },
});
atmosphereView.scene.background = new THREE.Color();
atmosphereView.scene.fog = new THREE.FogExp2();
let probes = 0;
let drops = 0;
atmosphereView.environmentGenerator = {
  fromScene(input) {
    assert.equal(input === atmosphereView.environmentScene, true);
    probes++;
    const target = new THREE.WebGLRenderTarget(4, 4);
    target.addEventListener("dispose", () => drops++);
    return target;
  },
};
const dry = atmosphereFor(15.5, "dry");
atmosphereView.environmentSun.copy(dry.sun.dir);
atmosphereView.environmentWeather = dry.weather;
atmosphereView.setAtmosphere(dry);
assert.equal(probes, 1, "a matching key cannot hide a missing probe");
atmosphereView.setAtmosphere(atmosphereFor(15.5001, "dry"));
assert.equal(probes, 1, "sub-degree sun motion retains the probe");
atmosphereView.setAtmosphere(atmosphereFor(15.5, "rain"));
assert.equal(probes, 2);
assert.equal(drops, 1, "replacement releases only the previous probe");
assert.equal(atmosphereView.scene.environment === atmosphereView.environmentTarget.texture, true);
assert.equal(atmosphereView.scene.fog.color.equals(atmosphereView.scene.background), true);
assert.equal(atmosphereView.scene.environmentIntensity, atmosphereView.atmosphere.env);
const keyDir = atmosphereView.keyDir.clone();
atmosphereView.followShadow(120, -97);
const toLight = atmosphereView.sun.position.clone().sub(atmosphereView.sun.target.position);
assert.equal(Math.abs(toLight.length() - 400) < 1e-8, true);
assert.equal(keyDir.dot(toLight.normalize()) > 0.999999, true);
const { right, up } = atmosphereView._basis;
const texel = (2 * SUN_CASCADES[0].half) / atmosphereView.sun.shadow.mapSize.x;
for (const axis of [right, up]) {
  const steps = atmosphereView.sun.target.position.dot(axis) / texel;
  assert.equal(Math.abs(Math.round(steps) - steps) < 1e-8, true);
}
assert.equal(backdrop.renderOrder < 0, true);
assert.equal(backdrop.geometry.getAttribute("position").getY(0), -30);
assert.equal(backdrop.geometry.getAttribute("position").getY(1), 0, "the ridge tapers at the start of its arc");
assert.equal(dry.sky.sun.equals(atmosphereFor(15.5, "rain").sky.sun), true);
atmosphereView.environmentTarget.dispose();
