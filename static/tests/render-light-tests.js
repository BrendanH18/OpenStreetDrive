// WebGL checks for lighting, shadows, sky and fog (run from render-tests.js on the live renderer):
// each draws a tiny fixture scene into a render target and reads back pixels, so the patched shader
// chunks and the analytic night lights are compiled and shown to do what they claim.
import * as THREE from "three";
import { snowable } from "../js/render/weather.js";
import { addEgoEffects } from "../js/render/ego-effects.js";
import { buildBusLanes } from "../js/render/bus-lanes.js";
import { asphaltMaterial } from "../js/render/roads.js";
import { reflection } from "../js/render/reflection.js";
import { retireActor } from "../js/render/actor-resources.js";
import { BEAM, beamCones, nightLights } from "../js/render/night-lights.js";
import { LAYER, grassGeometry, groundLayer, setSkyUniforms, skyMaterial } from "../js/render/scene.js";
import { atmosphereFor } from "../js/render/atmosphere.js";
import { TONE_GLSL, toneMap } from "../js/render/tone.js";

const SIZE = 64;

// Draw a scene and return a reader of linear pixels at normalized (0..1) screen positions.
function shoot(renderer, scene, camera, width = SIZE, height = SIZE, type = THREE.UnsignedByteType) {
  const target = new THREE.WebGLRenderTarget(width, height, { type });
  const previous = renderer.getRenderTarget();
  const Pixels = type === THREE.FloatType ? Float32Array : Uint8Array;
  const pixels = new Pixels(width * height * 4);
  try {
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
  } finally {
    renderer.setRenderTarget(previous);
    target.dispose();
  }
  return (u, v) => {
    const i = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * 4;
    return [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
  };
}
const level = ([r, g, b]) => (r + g + b) / 3;

// An orthographic camera looking straight down on ±half metres around the origin; world x maps to u.
function topDown(half) {
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 200);
  camera.position.set(0, 100, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

function saveNightLights() {
  const saved = Object.fromEntries(
    Object.entries(nightLights).map(([k, u]) => [
      k,
      u.value?.slice ? u.value.slice() : (u.value?.clone?.() ?? u.value),
    ]),
  );
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      const u = nightLights[k];
      if (u.value?.set && v?.length !== undefined) u.value.set(v);
      else if (u.value?.copy) u.value.copy(v);
      else u.value = v;
    }
  };
}

function checkNightLights(check, renderer) {
  const restore = saveNightLights();
  const scene = new THREE.Scene();
  const material = snowable(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), "asphalt");
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), material);
  scene.add(ground);
  const camera = topDown(30);
  const at = (x) => 0.5 + x / 60; // world x to u along the centre line
  try {
    nightLights.nightLampCount.value = 0;
    nightLights.nightBeamCount.value = 0;
    const dark = shoot(renderer, scene, camera);
    nightLights.nightLampCount.value = 1;
    nightLights.nightLamps.value.set([0, 8, 0, 36]);
    nightLights.nightLampAims.value.set([1, 0, 27, 0]);
    const lit = shoot(renderer, scene, camera);
    check("an analytic lamp lights the road under it in WebGL", level(lit(0.5, 0.5)) > level(dark(0.5, 0.5)) + 20);
    check("lamp light falls off with distance", level(lit(at(18), 0.5)) < level(lit(0.5, 0.5)) * 0.6);
    check(
      "a lamp throws more light toward the street than behind it",
      level(lit(at(7), 0.5)) > level(lit(at(-7), 0.5)),
    );
    nightLights.nightLampCount.value = 0;
    nightLights.nightBeamCount.value = 1;
    nightLights.nightBeams.value.set([0, 0.72, 0, BEAM.low.intensity]);
    nightLights.nightBeamAims.value.set([1, 0, BEAM.low.range, 0]);
    const beam = shoot(renderer, scene, camera);
    check(
      "a headlight beam lights the road ahead of a car and not behind it",
      level(beam(at(4), 0.5)) > level(beam(at(-4), 0.5)) + 15,
    );
  } finally {
    restore();
    ground.geometry.dispose();
    material.dispose();
  }
}

// At a partially covered pixel the interpolated values can extend past the
// cone. Feed those values to the real fragment shader. An 8-bit target
// would hide a NaN before the wet-road filter could spread it.
function checkBeamEdges(check, renderer) {
  if (!renderer.extensions.has("EXT_color_buffer_float")) return;
  const cone = beamCones({ x: 0, y: 1, z: 0.5 });
  cone.geometry.dispose();
  cone.geometry = new THREE.PlaneGeometry(2, 2);
  cone.visible = true;
  cone.material.blending = THREE.NoBlending;
  cone.material.uniforms.beamStrength.value = 1;
  cone.material.vertexShader = `
    varying float vFacing, vAlong, vHeight;
    void main() {
      vFacing = 0.24 + 0.5 * position.x;
      vAlong = 0.76 + 0.5 * position.y;
      vHeight = 1.0;
      gl_Position = vec4(position, 1.0);
    }`;
  try {
    const read = shoot(renderer, new THREE.Scene().add(cone), topDown(1), 2, 2, THREE.FloatType);
    check(
      "a headlight cone fades to finite black at the side and far edges of a wet reflection",
      level(read(0.75, 0.25)) > 0 && level(read(0.25, 0.25)) === 0 && level(read(0.75, 0.75)) === 0,
    );
  } finally {
    cone.geometry.dispose();
    cone.material.dispose();
  }
}

function checkCascades(check, renderer) {
  const scene = new THREE.Scene();
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 120).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0xffffff }),
  );
  ground.receiveShadow = true;
  scene.add(ground);
  const box = new THREE.BoxGeometry(2, 4, 2).translate(0, 2, 0);
  const occluder = new THREE.MeshLambertMaterial({ color: 0x000000 });
  for (const x of [0, 30]) {
    const m = new THREE.Mesh(box, occluder);
    m.position.x = x;
    m.castShadow = true;
    scene.add(m);
  }
  // three cascades, as SceneView builds them: the first carries the light
  const toLight = new THREE.Vector3(1, 1, 0).normalize();
  const lights = [6, 15, 40].map((half, i) => {
    const light = new THREE.DirectionalLight(0xffffff, i === 0 ? 3 : 0);
    light.castShadow = true;
    Object.assign(light.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 200 });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.mapSize.set(512, 512);
    light.shadow.bias = -0.0005;
    light.position.copy(toLight).multiplyScalar(80);
    scene.add(light, light.target);
    return light;
  });
  const camera = topDown(40);
  const at = (x) => 0.5 + x / 80;
  try {
    const read = shoot(renderer, scene, camera);
    const lit = level(read(at(4), 0.5));
    check("cascaded sun light is drawn once, not three times", lit > 120 && lit < 250);
    check("the near cascade shades the ground beside a nearby post", level(read(at(-3), 0.5)) < lit * 0.4);
    check("the far cascade shades the ground where only it reaches", level(read(at(27), 0.5)) < lit * 0.4);
    check("ground clear of shadow stays lit in the far cascade", level(read(at(34), 0.5)) > lit * 0.8);
  } finally {
    for (const light of lights) light.shadow.dispose();
    box.dispose();
    occluder.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
  }
}

function checkSky(check, renderer) {
  const material = skyMaterial();
  material.depthTest = false;
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), material));
  const look = (a, dir) => {
    setSkyUniforms(material.uniforms, a);
    const camera = new THREE.PerspectiveCamera(10, 1, 0.1, 200);
    if (Math.abs(dir.y) > 0.9) camera.up.set(0, 0, -1);
    camera.lookAt(dir);
    camera.updateMatrixWorld();
    return shoot(renderer, scene, camera)(0.5, 0.5);
  };
  try {
    const noon = atmosphereFor(13, "dry");
    const s = noon.sun.dir;
    const side = new THREE.Vector3(-s.z, 0.06, s.x).normalize();
    const zenith = look(noon, new THREE.Vector3(0.001, 1, 0)),
      horizon = look(noon, side);
    check(
      "the clear sky is deepest blue overhead and whiter at the horizon",
      zenith[2] / Math.max(1, zenith[0]) > horizon[2] / Math.max(1, horizon[0]),
    );
    const dusk = atmosphereFor(19, "dry");
    const d = dusk.sun.dir;
    const toward = look(dusk, new THREE.Vector3(d.x, 0.08, d.z).normalize()),
      away = look(dusk, new THREE.Vector3(-d.x, 0.08, -d.z).normalize());
    check(
      "a low sun brightens and warms its own side of the sky",
      level(toward) > level(away) && toward[0] >= toward[2],
    );
    checkNightSky(check, renderer, scene, material.uniforms);
  } finally {
    material.dispose();
  }
}

// The display transform the materials and the display pass share, beside its JavaScript twin.
function checkTone(check, renderer) {
  const color = { value: new THREE.Color() };
  const material = new THREE.ShaderMaterial({
    uniforms: { color, toneMappingExposure: { value: 1.3 } },
    toneMapped: false,
    vertexShader: "void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: `uniform vec3 color; uniform float toneMappingExposure;
      ${TONE_GLSL}
      void main() { gl_FragColor = vec4( CustomToneMapping( color ), 1.0 ); }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene().add(quad);
  try {
    const off = [
      [0, 0, 0],
      [0.01, 0.012, 0.02],
      [0.18, 0.18, 0.18],
      [0.05, 0.1, 0.9],
      [12, 0.6, 0.3],
      [900, 700, 500],
    ].map((rgb) => {
      color.value.setRGB(...rgb);
      const drawn = shoot(renderer, scene, topDown(1), 2, 2)(0.5, 0.5);
      return Math.max(...toneMap(rgb, 1.3).map((v, i) => Math.abs(v * 255 - drawn[i])));
    });
    check(`the display transform draws what tone.js works out (${off.map((v) => v.toFixed(1))})`, Math.max(...off) < 2);
  } finally {
    quad.geometry.dispose();
    material.dispose();
  }
}

// The live street as the player sees it after sunset, away from every lamp (the caller's frames switch none
// on): the share of its ground half under 10 of 255, which was more than half with the old film curve.
export function checkDarkStreet(check, view) {
  const before = view.atmosphere,
    exposure = view.exposure;
  const canvas = view.renderer.domElement;
  const copy = document.createElement("canvas");
  copy.width = 240;
  copy.height = 150;
  const g = copy.getContext("2d", { willReadFrequently: true });
  try {
    const middles = [19.4, 23].map((hour) => {
      const a = atmosphereFor(hour, "dry");
      view.exposure = a.exposure;
      view.setAtmosphere(a);
      view.render(0);
      g.drawImage(canvas, 0, 0, copy.width, copy.height);
      const px = g.getImageData(0, 68, copy.width, copy.height - 68).data;
      const lumas = [];
      for (let i = 0; i < px.length; i += 4) lumas.push(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]);
      lumas.sort((x, y) => x - y);
      const black = lumas.findIndex((v) => v >= 10) / lumas.length;
      check(
        `an unlit street keeps its shape at ${hour} h (${(black * 100).toFixed(1)}% black)`,
        black >= 0 && black < 0.12,
      );
      return lumas[lumas.length >> 1];
    });
    check(`night is darker than dusk (${middles.map(Math.round)})`, middles[1] < middles[0]);
  } finally {
    view.exposure = exposure;
    view.setAtmosphere(before);
  }
}

// Where the sky shader (scene.js skyMaterial) draws the first shooting star and the first airliner, and
// when: its own hash and paths, so the checks know where to look.
const MILKY_WAY_POLE = [0.5393, 0.4903, -0.6849];
function skyHash(x, y) {
  const q = [x, y, x].map((v) => (v * 0.1031) % 1);
  const add = q[0] * (q[1] + 33.33) + q[1] * (q[2] + 33.33) + q[2] * (q[0] + 33.33);
  return ((q[0] + q[1] + 2 * add) * (q[2] + add)) % 1;
}
function firstMeteor() {
  let slot = 0;
  while (skyHash(slot, 3) >= 0.5) slot++;
  const az = 6.2832 * skyHash(slot, 5);
  const from = new THREE.Vector3(Math.cos(az), 0.45 + 0.5 * skyHash(slot, 7), Math.sin(az)).normalize();
  const way = new THREE.Vector3(skyHash(slot, 11) - 0.5, -0.45, skyHash(slot, 13) - 0.5);
  way.addScaledVector(from, -from.dot(way)).normalize();
  return { time: slot * 20 + 0.4, dir: from.addScaledVector(way, 0.17).normalize() };
}
function firstAirliner() {
  const course = 6.2832 * skyHash(0, 17),
    abeam = skyHash(0, 19) - 0.5;
  const ahead = new THREE.Vector3(Math.cos(course), 0, Math.sin(course));
  const dir = new THREE.Vector3(-ahead.z, 0, ahead.x).multiplyScalar(abeam * 1.4);
  // (half way over, in the middle of a flash)
  const time = 36 * 1.3 + 0.03;
  dir.addScaledVector(ahead, (time / 95 - 0.5) * 4);
  dir.y = 0.6;
  return { time, dir: dir.normalize() };
}

// What moves or glows in a clear night sky: the Milky Way, a shooting star and an airliner's lights.
function checkNightSky(check, renderer, scene, uniforms) {
  setSkyUniforms(uniforms, atmosphereFor(1, "dry"));
  const camera = new THREE.PerspectiveCamera(10, 1, 0.1, 200);
  // the mean level and the brightest pixel of a square of sky `fov` degrees across
  const patch = (dir, fov, time) => {
    uniforms.cloudTime.value = time;
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.lookAt(dir);
    camera.updateMatrixWorld();
    const read = shoot(renderer, scene, camera);
    let sum = 0,
      peak = 0;
    for (let i = 0; i < SIZE; i++)
      for (let j = 0; j < SIZE; j++) {
        const v = level(read((i + 0.5) / SIZE, (j + 0.5) / SIZE));
        sum += v;
        peak = Math.max(peak, v);
      }
    return { mean: sum / SIZE ** 2, peak };
  };
  const clouds = uniforms.cloudCover.value,
    cirrus = uniforms.cirrusCover.value,
    moon = uniforms.moonDir.value.clone();
  uniforms.cloudCover.value = uniforms.cirrusCover.value = 0;
  uniforms.moonDir.value.set(0, -1, 0);
  const pole = new THREE.Vector3(...MILKY_WAY_POLE);
  // two places the same height up the sky, one in the band and one well off it
  const inBand = new THREE.Vector3()
    .crossVectors(pole, new THREE.Vector3(0, 1, 0))
    .cross(pole)
    .normalize();
  if (inBand.y < 0) inBand.negate();
  const off = inBand.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const band = patch(inBand, 25, 5),
    dark = patch(off, 25, 5);
  check("the Milky Way crosses a clear night sky", band.mean > dark.mean + 0.5);
  const meteor = firstMeteor();
  const streak = patch(meteor.dir, 6, meteor.time),
    gone = patch(meteor.dir, 6, meteor.time + 3);
  check("a shooting star crosses it now and then", streak.peak > gone.peak + 25);
  const plane = firstAirliner();
  const lights = patch(plane.dir, 3, plane.time),
    after = patch(plane.dir, 3, plane.time + 15);
  check("an airliner's lights cross it", lights.peak > after.peak + 25);
  uniforms.cloudCover.value = clouds;
  uniforms.cirrusCover.value = cirrus;
  uniforms.moonDir.value.copy(moon);
}

// A street laid on the grass base, seen from a chase camera at places across a map. `geometry`: the base.
export function hiddenStreet(renderer, geometry) {
  const scene = new THREE.Scene();
  const grass = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0x00ff00 }));
  grass.rotation.x = -Math.PI / 2;
  const street = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400, 70, 70).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xff0000 }),
  );
  scene.add(groundLayer(grass, LAYER.grass), groundLayer(street, LAYER.asphalt));
  const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 6000);
  camera.layers.enableAll();
  let hidden = 0;
  for (const x of [-600, -247, 93, 412])
    for (const z of [-500, -93, 220, 560])
      for (const [dx, dz] of [
        [20, 0],
        [0, -20],
      ]) {
        camera.position.set(x, 3, z);
        camera.lookAt(x + dx, 0, z + dz);
        camera.updateMatrixWorld();
        const read = shoot(renderer, scene, camera);
        // (the lower part of the picture, all of it street)
        for (let u = 0.05; u < 1; u += 0.1) for (const v of [0.05, 0.2, 0.35]) if (read(u, v)[1] > 60) hidden++;
      }
  geometry.dispose();
  for (const mesh of [street, grass]) mesh.material.dispose();
  street.geometry.dispose();
  return hidden;
}

// West 8th at 10.5 s in the crossing drive. This long strip and low camera exposed a green band
// directly above the dash. Keep the mesh, base grid, projection and raster size of that frame.
function checkHoodPavement(check, renderer) {
  const scene = new THREE.Scene();
  const grass = new THREE.Mesh(grassGeometry(7452.86), new THREE.MeshBasicMaterial({ color: 0x00ff00 }));
  grass.rotation.x = -Math.PI / 2;
  const road = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-617.365723, 0, -2.17759),
    new THREE.Vector3(-975.795471, 0, -1.490978),
    new THREE.Vector3(-617.694275, 0, 9.017591),
    new THREE.Vector3(-975.564514, 0, -12.689022),
  ]);
  road.setIndex([0, 1, 2, 0, 3, 1]);
  const street = new THREE.Mesh(road, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
  scene.add(groundLayer(grass, LAYER.grass), groundLayer(street, LAYER.asphalt));
  const camera = new THREE.PerspectiveCamera(64, 800 / 500, 0.3, 6000);
  camera.layers.enableAll();
  camera.position.set(-796.734842, 1.19, -3.439984);
  camera.quaternion.set(-0.013333, 0.696539, 0.012948, 0.717279);
  try {
    const read = shoot(renderer, scene, camera, 800, 500);
    let gaps = 0;
    for (const u of [0.4, 0.5, 0.6]) {
      for (let row = 5; row <= 38; row++) {
        const [r, g] = read(u, row / 100);
        if (r < 160 || g > 60) gaps++;
      }
    }
    check("unbroken asphalt ahead of the hood on West 8th", gaps === 0);
  } finally {
    for (const mesh of [street, grass]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}

// A populated draw range can still be completely invisible when the
// winding faces underground. Read both kinds of mark in opposite directions.
function checkTireMarks(check, renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);
  const camera = topDown(1);
  camera.layers.enableAll();
  const car = new THREE.Group();
  car.userData.body = new THREE.Group();
  scene.add(car);
  addEgoEffects(car);
  const { tracks, skids } = car.userData.egoEffects;
  try {
    tracks.lay([[0, -0.8, 0.5]], 1);
    tracks.lay([[0, 0.8, 0.5]], 1);
    skids.lay([[0, 0.8, -0.5]], 1);
    skids.lay([[0, -0.8, -0.5]], 1);
    const read = shoot(renderer, scene, camera);
    const bare = level(read(0.5, 0.5));
    check(
      "snow and braking tracks face the camera above the road",
      bare > 230 && level(read(0.5, 0.75)) < bare - 40 && level(read(0.5, 0.25)) < bare - 40,
    );
    // Write a second quad after the initial buffer upload. On clearing,
    // reuse the first slot and check the second no longer draws.
    tracks.lay([[0, 0.8, -0.5]], 1);
    const turn = shoot(renderer, scene, camera);
    check("a partial upload extends the tyre trail", level(turn(0.9, 0.5)) < bare - 40);
    tracks.clear();
    skids.clear();
    tracks.lay([[0, -0.6, 0]], 1);
    tracks.lay([[0, 0.6, 0]], 1);
    const clean = shoot(renderer, scene, camera);
    check(
      "a new trail covers only its own strips",
      tracks.mesh.geometry.drawRange.count === 6 &&
        level(clean(0.5, 0.5)) < bare - 40 &&
        level(clean(0.5, 0.75)) === bare &&
        level(clean(0.5, 0.25)) === bare &&
        level(clean(0.9, 0.5)) === bare,
    );
  } finally {
    retireActor(car);
  }
}

// Foreshortened lettering at the Winnipeg review distance. Measure
// separate regions of the eight-metre stencil over the red lane.
function checkLanePaint(check, renderer) {
  const lane = {
    pts: [
      [0, 0],
      [40, 0],
    ],
    cum: [0, 40],
    length: 40,
    edgeRef: { lane_width: 3.5 },
  };
  const group = buildBusLanes({ buslanes: [{ edge: "one", lane: 0 }], lane: () => lane });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const daylight = new THREE.AmbientLight(0xffffff, Math.PI);
  const [red, letters] = group.children;
  const street = groundLayer(new THREE.Mesh(red.geometry, asphaltMaterial()), LAYER.asphalt);
  scene.add(group, daylight, street);
  const camera = new THREE.PerspectiveCamera(58, 1.6, 0.3, 100);
  camera.layers.enableAll();
  const restore = saveNightLights();
  const wet = reflection.strength.value;
  try {
    reflection.strength.value = 0;
    nightLights.nightLampCount.value = 0;
    nightLights.nightBeamCount.value = 0;
    for (const [mode, height, fov] of [
      ["chase", 3.1, 58],
      ["hood", 1.19, 64],
    ]) {
      camera.position.set(0, height, 0);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      camera.lookAt(14, 0, 0);
      camera.updateMatrixWorld();
      const read = shoot(renderer, scene, camera, 800, 500);
      const samples = (from, to) => {
        let ink = 0,
          edge = 0;
        const p = new THREE.Vector3();
        for (let i = 0; i < 24; i++)
          for (let j = 0; j < 64; j++) {
            const row = from + ((to - from) * (i + 0.5)) / 24;
            p.set(24 - (8 * row) / 512, 0, ((j + 0.5) / 64 - 0.5) * 2.7).project(camera);
            const [, green, , alpha] = read((1 + p.x) / 2, (1 + p.y) / 2);
            if (alpha !== 255) return false;
            if (green > 64) ink++;
            if (green > 25 && green < 180) edge++;
          }
        return ink > 85 && ink < 1100 && edge > 30;
      };
      check(
        `the reserved-lane diamond and both words blend over opaque pavement at 20 m in ${mode} view`,
        samples(20, 238) && samples(243, 350) && samples(368, 480),
      );
    }
    // Look straight down on the red lane and its stencil. Both should lose
    // the same light as the lane lines, and the red surface should take snow.
    const above = topDown(8);
    above.layers.enableAll();
    above.position.x = 20;
    const lit = shoot(renderer, scene, above, 256, 256);
    daylight.intensity = 0;
    const dark = shoot(renderer, scene, above, 256, 256);
    daylight.intensity = Math.PI;
    street.material.userData.snow.value = red.material.userData.snow.value = 0.42;
    letters.material.userData.snow.value = 0.35;
    const snow = shoot(renderer, scene, above, 256, 256);
    let bright = 0,
      unlit = 0,
      covered = 0;
    for (let i = 0; i < 256; i++)
      for (let j = 120; j < 136; j++) {
        const u = (i + 0.5) / 256,
          v = (j + 0.5) / 256;
        if (lit(u, v)[1] > 96) bright++;
        if (dark(u, v)[0] > 3) unlit++;
        if (i < 60 && snow(u, v)[1] > lit(u, v)[1] + 12) covered++;
      }
    check("both the red lane and white letters dim when the light goes out", bright > 100 && unlit === 0);
    check("snow lightens the reserved lane", covered > 250);
    let track = 0,
      outside = 0;
    for (let i = 0; i < 56; i++) {
      const u = (i + 0.5) / 256;
      // Two strips at +/-0.23 of the 3.5 m lane width, outside the letters.
      for (const sign of [-1, 1]) {
        track += level(snow(u, 0.5 + (sign * 0.23 * 3.5) / 16));
        outside += level(snow(u, 0.5 + (sign * 1.25) / 16));
      }
    }
    check("the street's two tyre paths continue through the red surface", outside > track * 1.5);

    // Force even the barest patch to full cover. Paint thins out under
    // snow, so that the road's own snow and wheel tracks show. What is left of
    // it, without the alpha mask, should have the snow colour everywhere,
    // including spots where paint has worn through to asphalt: over black
    // and over white, the two pictures give its opacity and its own colour.
    const mask = letters.material.alphaMap;
    letters.material.alphaMap = null;
    letters.material.needsUpdate = true;
    letters.material.userData.snow.value = 1.4;
    const background = scene.background;
    street.visible = red.visible = false;
    const [onBlack, onWhite] = [0x000000, 0xffffff].map((color) => {
      scene.background = new THREE.Color(color);
      return shoot(renderer, scene, above, 256, 256, THREE.FloatType);
    });
    scene.background = background;
    street.visible = red.visible = true;
    letters.material.alphaMap = mask;
    let white = 1,
      thinnest = 1,
      thickest = 0;
    for (let i = 70; i < 186; i++)
      for (let j = 112; j < 144; j++) {
        const [u, v] = [(i + 0.5) / 256, (j + 0.5) / 256];
        const ink = onBlack(u, v)[0],
          opacity = 1 - (onWhite(u, v)[0] - ink);
        thinnest = Math.min(thinnest, opacity);
        thickest = Math.max(thickest, opacity);
        white = Math.min(white, ink / opacity);
      }
    check("paint wear stays beneath a full cover of snow", white * 255 > 225);
    check("snow lies over the paint as it does on the road round it", thinnest > 0 && thickest < 0.4);
  } finally {
    restore();
    reflection.strength.value = wet;
    street.material.dispose();
    for (const mesh of group.children) {
      mesh.geometry.dispose();
      mesh.material.alphaMap?.dispose();
      mesh.material.dispose();
      mesh.dispose?.();
    }
  }
}

function checkFog(check, renderer) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xffffff, 0.02);
  const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const quad = new THREE.PlaneGeometry(30, 30);
  const low = new THREE.Mesh(quad, black),
    high = new THREE.Mesh(quad, black);
  low.position.set(-40, 2, -150);
  high.position.set(40, 70, -150);
  scene.add(low, high);
  const camera = new THREE.PerspectiveCamera(90, 1, 0.5, 1000);
  camera.position.set(0, 2, 0);
  camera.lookAt(0, 20, -150);
  camera.updateMatrixWorld();
  const toPixel = (p) => {
    const v = p.clone().project(camera);
    return [(v.x + 1) / 2, (v.y + 1) / 2];
  };
  // a lit black surface fades into fog that glows toward the light
  const lit = new THREE.Scene();
  lit.fog = new THREE.FogExp2(0x000000, 0.02);
  const dark = new THREE.MeshLambertMaterial({ color: 0x000000 });
  const front = new THREE.Mesh(quad, dark),
    back = new THREE.Mesh(quad, dark);
  front.position.set(0, 2, -120);
  back.position.set(0, 2, 120);
  back.rotation.y = Math.PI;
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(0, 1, -10);
  lit.add(front, back, sun, sun.target);
  try {
    const read = shoot(renderer, scene, camera);
    check(
      "fog thins with height, so a rooftop shows through a fog bank",
      level(read(...toPixel(high.position))) < level(read(...toPixel(low.position))) - 20,
    );
    const view = new THREE.PerspectiveCamera(30, 1, 0.5, 1000);
    view.position.set(0, 2, 0);
    view.lookAt(0, 2, -100);
    view.updateMatrixWorld();
    const ahead = shoot(renderer, lit, view)(0.5, 0.5);
    view.lookAt(0, 2, 100);
    view.updateMatrixWorld();
    const behind = shoot(renderer, lit, view)(0.5, 0.5);
    check("fog toward the sun glows with its light", level(ahead) > level(behind) + 5);
  } finally {
    quad.dispose();
    black.dispose();
    dark.dispose();
  }
}

export function runRenderLightTests(check, renderer) {
  checkTone(check, renderer);
  const gl = renderer.getContext();
  for (let i = 0; i < 10 && gl.getError() !== gl.NO_ERROR; i++) {
    /* drain earlier errors */
  }
  checkNightLights(check, renderer);
  checkBeamEdges(check, renderer);
  checkCascades(check, renderer);
  checkSky(check, renderer);
  checkHoodPavement(check, renderer);
  checkTireMarks(check, renderer);
  checkLanePaint(check, renderer);
  check("the grass base hides none of a street near the camera", hiddenStreet(renderer, grassGeometry(7452)) === 0);
  checkFog(check, renderer);
  check("lighting, shadow, sky and fog fixtures draw without WebGL errors", gl.getError() === gl.NO_ERROR);
  const broken = renderer.info.programs?.filter((p) => p.diagnostics && p.diagnostics.runnable === false) ?? [];
  check("every shader program the renderer built links", broken.length === 0);
}
