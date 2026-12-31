// Check cascaded sun shadows, physical sky and aerial perspective.
import assert from "node:assert/strict";
import { test } from "./named_checks.mjs";
import "./three_test_hooks.mjs";

globalThis.window ??= { devicePixelRatio: 1, addEventListener() {} };

const THREE = await import("three");
const scene = await import("../static/js/render/scene.js");
const { airMass, atmosphereFor, lighting, MOON_DIR, skyScatter } = await import("../static/js/render/atmosphere.js");
const { buildBackdrop } = await import("../static/js/render/backdrop.js");
const {
  CASCADE_MAP,
  CASCADE_SHADOW,
  CASCADES_PATCHED,
  EXPOSURE_ADAPT_S,
  FAINT_KEY,
  FOG_PATCHED,
  LIGHT_LOOPS_PATCHED,
  SceneView,
  SUN_CASCADES,
  skyMaterial,
} = scene;

const chunks = THREE.ShaderChunk;

test("the directional-light and fog chunks are patched once, with Three's own code kept for other scenes", () => {
  assert.equal(CASCADES_PATCHED, true);
  assert.equal(FOG_PATCHED, true);
  assert.equal(chunks.lights_fragment_begin.split("sunCascadeShadow()").length, 2);
  assert.equal(chunks.shadowmap_pars_fragment.split(CASCADE_SHADOW).length, 2);
  // a scene without exactly three shadowed directional lights keeps the ordinary per-light shadow
  assert.match(
    chunks.lights_fragment_begin,
    /#else\s*directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \]/,
  );
  // the helper cascades add no light of their own
  assert.match(chunks.lights_fragment_begin, /NUM_DIR_LIGHT_SHADOWS != 3 \|\| UNROLLED_LOOP_INDEX == 0/);
  assert.match(chunks.fog_fragment, /fogHeightScale\( fogDensity \)/);
  assert.match(chunks.fog_fragment, /defined\( FOG_LIT \) && NUM_DIR_LIGHTS > 0/);
  assert.equal(chunks.lights_pars_begin.startsWith("#define FOG_LIT"), true);
  assert.match(chunks.fog_vertex, /vFogRay = /);
  assert.match(chunks.fog_pars_fragment, /varying vec3 vFogRay;/);
});

// What Three makes of the lighting for a scene's lights (WebGLProgram replaceLightNums and unrollLoops), and of that
// what its #if lines leave.
function lightingFor({ point = 0, pointShadows = 0, spot = 0, spotShadows = 0, spotMaps = 0 }) {
  const numbers = {
    NUM_POINT_LIGHT_SHADOWS: pointShadows,
    NUM_POINT_LIGHTS: point,
    NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS: 0,
    NUM_SPOT_LIGHT_SHADOWS: spotShadows,
    NUM_SPOT_LIGHT_MAPS: spotMaps,
    NUM_SPOT_LIGHTS: spot,
  };
  let text = chunks.lights_fragment_begin.replace(/\bNUM_\w+/g, (name) => numbers[name] ?? 0);
  text = text.replace(
    /#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*\{([\s\S]+?)\}\s+#pragma unroll_loop_end/g,
    (_all, from, to, body) =>
      Array.from({ length: to - from }, (_, n) =>
        body.replace(/\[\s*i\s*\]/g, `[ ${n} ]`).replace(/UNROLLED_LOOP_INDEX/g, String(n)),
      ).join(""),
  );
  const names = ["RE_Direct", "USE_SHADOWMAP", "SHADOWMAP_TYPE_PCF"];
  const open = [];
  const kept = [];
  const holds = (test) =>
    Function(
      `return ${test.replace(/defined\s*\(\s*(\w+)\s*\)/g, (_all, name) => names.includes(name)).replace(/\b[A-Z]\w+/g, "0")};`,
    )();
  for (const line of text.split("\n")) {
    const [, word, rest] = line.match(/^\s*#(if|ifdef|ifndef|elif|else|endif)\b(.*)$/) ?? [];
    if (word === "if") open.push({ on: !!holds(rest) });
    else if (word === "ifdef") open.push({ on: names.includes(rest.trim()) });
    else if (word === "ifndef") open.push({ on: !names.includes(rest.trim()) });
    else if (word === "elif" || word === "else") {
      const at = open.at(-1);
      at.done ||= at.on;
      at.on = !at.done && (word === "else" || !!holds(rest));
    } else if (word === "endif") open.pop();
    else if (open.every(({ on }) => on)) kept.push(line);
  }
  assert.equal(open.length, 0, "every #if is closed");
  return kept.join("\n");
}
const count = (text, pattern) => text.match(pattern)?.length ?? 0;

test("the street lamps and headlamps are lit in a loop, one copy of the lighting for each kind", () => {
  assert.equal(LIGHT_LOOPS_PATCHED, true);
  // Kitsilano in rain: six lamps, and two headlamps of which the first has a shadow
  const wet = lightingFor({ point: 6, spot: 2, spotShadows: 1 });
  assert.equal(count(wet, /RE_Direct\(/g), 2);
  assert.match(wet, /for \( int i = 0; i < 6; i \+\+ \) \{\s*getPointLightInfo\( pointLights\[ i \]/);
  assert.match(wet, /for \( int i = 0; i < 2; i \+\+ \) \{\s*getSpotLightInfo\( spotLights\[ i \]/);
  assert.equal(count(wet, /if \( ! directLight\.visible \) continue;/g), 2, "a light that adds nothing is passed over");
  // the shadow is the first headlamp's, and picked by a constant
  assert.match(
    wet,
    /if \( i == 0 && receiveShadow \) \{[^}]*getShadow\( spotShadowMap\[ 0 \][^}]*vSpotLightCoord\[ 0 \] \);\s*\}/,
  );
  assert.doesNotMatch(wet, /ShadowMap\[ i \]/);
  // without shadows there is none to look up
  assert.doesNotMatch(lightingFor({ point: 6, spot: 2 }), /getShadow\(/);
});

test("lights that need a texture each keep Three's written-out loop", () => {
  const points = lightingFor({ point: 3, pointShadows: 1 });
  assert.equal(count(points, /RE_Direct\(/g), 3);
  assert.match(points, /pointShadowMap\[ 0 \]/);
  const spots = lightingFor({ spot: 2, spotShadows: 2 });
  assert.equal(count(spots, /RE_Direct\(/g), 2);
  assert.match(spots, /spotShadowMap\[ 1 \]/);
  const pictures = lightingFor({ spot: 2, spotMaps: 2 });
  assert.equal(count(pictures, /RE_Direct\(/g), 2);
  assert.match(pictures, /vSpotLightCoord\[ 1 \]/);
});

test("the cascade shader blends each cascade into the next and fades the last one out", () => {
  // finest first; the leftover weight after the far cascade is unshadowed light
  assert.match(CASCADE_SHADOW, /return shadow \+ rest - w;/);
  assert.match(CASCADE_SHADOW, /smoothstep\( 0\.0, 0\.18, sunCascadeEdge\( vDirectionalShadowCoord\[ 2 \] \) \)/);
});

test("three nested cascades reach from crisp near the car to 220 m and beyond", () => {
  assert.equal(SUN_CASCADES.length, 3);
  const [near, mid, far] = SUN_CASCADES;
  assert.equal(near.ahead - near.half <= -10 && near.ahead + near.half >= 20, true);
  assert.equal(mid.ahead + mid.half >= 75, true);
  assert.equal(far.ahead + far.half >= 220, true);
  assert.deepEqual(
    SUN_CASCADES.map((c) => c.every),
    [1, 2, 4],
  );
  // the near cascade's texels are far finer than the old single ±70 m map's at 2048
  assert.equal((2 * near.half) / CASCADE_MAP.high < 140 / 2048 / 3, true);
  assert.deepEqual(CASCADE_MAP, { low: 1024, high: 2048, ultra: 2048 });
});

function cascadeView(atmosphere = atmosphereFor(15.5, "dry")) {
  const view = Object.assign(Object.create(SceneView.prototype), {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(58, 1.6, 0.3, 6000),
    keyDir: atmosphere.key.dir.clone(),
    shadowCenter: new THREE.Vector3(),
    shadowSnap: new THREE.Vector3(),
    shadowLook: new THREE.Vector3(),
    shadowFrame: 0,
    atmosphere,
    look: { exposure: 0, contrast: 0, saturation: 0, vignette: 0 },
  });
  view.cascades = SUN_CASCADES.map(() => {
    const light = new THREE.DirectionalLight();
    light.shadow.mapSize.set(2048, 2048);
    return light;
  });
  view.sun = view.cascades[0];
  view._basis = view.lightBasis();
  return view;
}

test("each cascade sits ahead of the car along the camera's view, snapped to its own texels", () => {
  const view = cascadeView();
  view.camera.position.set(100, 3, -50);
  view.camera.lookAt(140, 1, -50); // looking east
  view.camera.updateMatrixWorld();
  view.tuneShadows();
  view.followShadow(108, 50);
  const { right, up } = view._basis;
  view.cascades.forEach((light, i) => {
    const cascade = SUN_CASCADES[i];
    const target = light.target.position;
    const texel = (2 * cascade.half) / 2048;
    for (const axis of [right, up]) {
      const steps = target.dot(axis) / texel;
      assert.equal(Math.abs(Math.round(steps) - steps) < 1e-6, true);
    }
    // the centre's ground position is within a texel or two of (car + ahead) once projected
    const toLight = light.position.clone().sub(target);
    assert.equal(Math.abs(toLight.length() - 400) < 1e-6, true);
    const ground = target.clone().addScaledVector(view.keyDir, -target.y / view.keyDir.y);
    assert.equal(Math.abs(ground.x - (108 + cascade.ahead)) < 0.02 + (2 * texel) / view.keyDir.y, true);
    assert.equal(Math.abs(ground.z + 50) < 0.02 + (2 * texel) / view.keyDir.y, true);
  });
});

test("an overhead camera centres every cascade on the car", () => {
  const view = cascadeView();
  view.camera.position.set(0, 130, 0);
  view.camera.up.set(0, 0, -1);
  view.camera.lookAt(0, 0, 0);
  view.camera.updateMatrixWorld();
  view.followShadow(0, 0);
  for (const light of view.cascades) {
    const t = light.target.position;
    const ground = t.clone().addScaledVector(view.keyDir, -t.y / view.keyDir.y);
    assert.equal(Math.hypot(ground.x, ground.z) < 0.5, true);
  }
});

test("cascades refresh on their own cadence and at once after a jump, a resize or a turn of the sun", () => {
  const view = cascadeView();
  view.camera.updateMatrixWorld();
  view.tuneShadows();
  view.followShadow(0, 0);
  const counts = [0, 0, 0];
  const frame = () => {
    view.scheduleShadows();
    view.cascades.forEach((light, i) => {
      if (light.shadow.needsUpdate) counts[i]++;
      light.shadow.needsUpdate = false;
      assert.equal(light.shadow.autoUpdate, false);
    });
  };
  frame();
  assert.deepEqual(counts, [1, 1, 1]);
  counts.fill(0);
  // Only the near cascade is due on frames 12 and 16.
  for (let i = 1; i < 12; i++) frame();
  assert.deepEqual(counts, [11, 6, 3]);
  view.followShadow(0.5, 0);
  frame();
  assert.deepEqual(counts, [12, 6, 3]);
  for (let i = 13; i < 16; i++) frame();
  assert.deepEqual(counts, [15, 8, 4]);
  view.followShadow(500, 0);
  frame();
  assert.deepEqual(counts, [16, 9, 5]);
});

test("penumbra width and normal offset follow each cascade's texel size, softer under cloud", () => {
  const dry = cascadeView(atmosphereFor(15.5, "dry"));
  dry.tuneShadows();
  const rain = cascadeView(atmosphereFor(15.5, "rain"));
  rain.tuneShadows();
  const biases = dry.cascades.map((light) => light.shadow.normalBias);
  assert.equal(biases[0] < biases[1] && biases[1] < biases[2], true);
  for (const [i, light] of dry.cascades.entries()) {
    const texel = (2 * SUN_CASCADES[i].half) / 2048;
    assert.equal(Math.abs(light.shadow.normalBias - 0.6 * texel) < 1e-12, true);
    assert.equal(light.shadow.radius >= 2 && light.shadow.radius <= 8, true);
    assert.equal(rain.cascades[i].shadow.radius >= light.shadow.radius, true);
  }
  assert.equal(dry.sun.shadow.intensity, 1);
  assert.equal(rain.sun.shadow.intensity < 0.7, true);
});

test("quality presets size every cascade and Ultra no longer allocates a 4096 map", () => {
  const view = cascadeView();
  let released = 0;
  for (const light of view.cascades) {
    light.shadow.map = new THREE.WebGLRenderTarget(2, 2);
    light.shadow.map.addEventListener("dispose", () => released++);
  }
  Object.assign(view, {
    renderer: {
      getPixelRatio: () => 1,
      setPixelRatio() {},
      getSize: (out) => out.set(4, 4),
      setSize() {},
      getDrawingBufferSize: (out) => out.set(4, 4),
      getContextAttributes: () => ({ antialias: true }),
      toneMappingExposure: 1,
    },
    post: {
      setAO() {},
      setBloom() {},
      setGrade() {},
      setOcclusion() {},
      setSize() {},
      dispose() {},
      sceneRT: { samples: 0 },
    },
    reflection: { setSamples() {}, setSize() {} },
    rendererSize: new THREE.Vector2(),
    drawingBufferSize: new THREE.Vector2(),
    applyCoverage() {},
    resize() {},
  });
  view.setQuality("ultra");
  assert.equal(released, 0);
  assert.equal(
    view.cascades.every((light) => light.shadow.mapSize.x === 2048),
    true,
  );
  view.setQuality("low");
  assert.equal(released, 3);
  assert.equal(
    view.cascades.every((light) => light.shadow.mapSize.x === 1024 && light.userData.stale),
    true,
  );
});

test("air mass grows from 1 overhead to about 38 at the horizon", () => {
  assert.equal(Math.abs(airMass(1) - 1) < 0.01, true);
  assert.equal(Math.abs(airMass(0) - 38) < 1, true);
  assert.equal(airMass(0.5) > airMass(0.9) && airMass(0.1) > airMass(0.5), true);
  assert.equal(Number.isFinite(airMass(NaN)) && Number.isFinite(airMass(-1)), true);
});

test("single scattering makes the zenith blue, the horizon whiter and the low sun's side red", () => {
  const noon = new THREE.Vector3(0.2, 0.9, 0.3).normalize();
  const zenith = skyScatter(new THREE.Vector3(0, 1, 0), noon);
  const horizon = skyScatter(new THREE.Vector3(-0.3, 0.02, 1).normalize(), noon);
  assert.equal(zenith.b > zenith.g && zenith.g > zenith.r, true);
  assert.equal(horizon.r / horizon.b > zenith.r / zenith.b, true);
  const low = new THREE.Vector3(1, 0.03, 0).normalize();
  const towardSun = skyScatter(new THREE.Vector3(1, 0.05, 0).normalize(), low);
  const awayFromSun = skyScatter(new THREE.Vector3(-1, 0.05, 0).normalize(), low);
  assert.equal(towardSun.r / towardSun.b > 1, true);
  assert.equal(towardSun.r + towardSun.g + towardSun.b > awayFromSun.r + awayFromSun.g + awayFromSun.b, true);
  // more haze brightens the aureole around the sun
  const near = new THREE.Vector3(0.25, 0.92, 0.3).normalize();
  assert.equal(skyScatter(near, noon, 3).r > skyScatter(near, noon, 1).r, true);
});

test("the scattering sky takes over in clear daylight and gives way to cloud and night", () => {
  const noon = atmosphereFor(13, "dry");
  assert.equal(noon.scatter.physical > 0.99, true);
  assert.equal(atmosphereFor(13, "rain").scatter.physical, 0);
  assert.equal(atmosphereFor(13, "fog").scatter.physical, 0);
  assert.equal(atmosphereFor(23, "dry").scatter.physical, 0);
  assert.equal(noon.scatter.twilight, 0);
  // twilight shows the Belt of Venus only while the sun is just below the horizon, in clear air
  const dusk = [18.5, 19, 19.25, 19.5, 19.75, 20, 20.25].map((h) => atmosphereFor(h, "dry"));
  assert.equal(
    dusk.some((a) => a.scatter.twilight > 0.5 && a.elevationDeg < 0),
    true,
  );
  assert.equal(atmosphereFor(19.5, "rain").scatter.twilight, 0);
  // a clear night glows faintly over the city; overcast already reflects the glow in its greys
  assert.equal(atmosphereFor(1, "dry").scatter.cityGlow.r > 0, true);
  assert.equal(noon.scatter.cityGlow.r, 0);
  assert.equal(atmosphereFor(1, "rain").scatter.cityGlow.r, 0);
  // the haze band at the horizon deepens as the fog thickens
  const height = (w) => atmosphereFor(13, w).scatter.hazeHeight;
  assert.equal(height("fog") > height("rain") && height("rain") > height("dry"), true);
  assert.equal(
    atmosphereFor(13, "dry").moon.dir.equals(MOON_DIR) && atmosphereFor(23, "dry").key.dir.equals(MOON_DIR),
    true,
  );
});

test("the fog colour is the sky's horizon, so the ground fades into the sky behind it", () => {
  for (const [hour, weather] of [
    [13, "dry"],
    [7, "dry"],
    [19.6, "dry"],
    [13, "rain"],
    [2, "snow"],
  ]) {
    const a = atmosphereFor(hour, weather);
    assert.equal(
      [a.fogColor.r, a.fogColor.g, a.fogColor.b].every((v) => Number.isFinite(v) && v >= 0),
      true,
    );
  }
  const rain = atmosphereFor(13, "rain");
  assert.equal(rain.fogColor.equals(rain.sky.horizon), true);
  const dry = atmosphereFor(13, "dry");
  const level = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  assert.equal(Math.abs(level(dry.fogColor) - level(dry.sky.horizon)) < 0.02, true);
});

test("mist, which shows halos and beams, is thickest in fog and faint in clear air", () => {
  const mist = (w) => atmosphereFor(23, w).mist;
  assert.equal(mist("fog") > mist("rain") && mist("rain") > mist("snow") && mist("snow") > mist("dry"), true);
  assert.equal(mist("constructor"), mist("dry"));
});

test("setAtmosphere hands the sky its scattering, moon and haze, and the shared mist uniform", () => {
  const view = cascadeView();
  view.sky = new THREE.Mesh(new THREE.BufferGeometry(), skyMaterial());
  Object.assign(view, {
    hemi: new THREE.HemisphereLight(),
    backdrop: buildBackdrop(new THREE.Vector3()),
    environmentScene: new THREE.Scene(),
    environmentSun: new THREE.Vector3(),
    environmentGenerator: { fromScene: () => new THREE.WebGLRenderTarget(1, 1) },
    renderer: { toneMappingExposure: 1 },
    post: null,
  });
  view.scene.fog = new THREE.FogExp2();
  view.scene.background = new THREE.Color();
  const fog = atmosphereFor(6.5, "fog");
  view.setAtmosphere(fog);
  const u = view.sky.material.uniforms;
  assert.equal(u.haze.value, fog.scatter.haze);
  assert.equal(u.hazeHeight.value, fog.scatter.hazeHeight);
  assert.equal(u.fogTint.value.equals(fog.fogColor), true);
  assert.equal(u.moonDir.value.equals(MOON_DIR), true);
  assert.equal(lighting.mist.value, fog.mist);
  assert.equal(lighting.clouds.value, 0, "a closed deck casts no drifting shadows");
  assert.match(view.sky.material.fragmentShader, /scatterSky\(up, sunDir\)/);
  // a tiny step of the clock keeps the cascades; the sun moving redraws them all
  for (const light of view.cascades) light.userData.stale = false;
  view.setAtmosphere(atmosphereFor(6.50001, "fog"));
  assert.equal(
    view.cascades.some((light) => light.userData.stale),
    false,
  );
  view.setAtmosphere(atmosphereFor(9, "fog"));
  view.setAtmosphere(atmosphereFor(9, "dry"));
  assert.equal(lighting.clouds.value, atmosphereFor(9, "dry").clouds.cover);
  assert.equal(
    view.cascades.every((light) => light.userData.stale),
    true,
  );
  view.environmentTarget.dispose();
});

test("a key light too faint to show shadows draws no shadow passes until it brightens", () => {
  const view = cascadeView(atmosphereFor(23, "rain"));
  view.sun.intensity = FAINT_KEY / 2;
  view.tuneShadows();
  assert.equal(view.shadowsFaint, true);
  assert.equal(
    view.cascades.every((light) => light.shadow.intensity === 0),
    true,
  );
  // a map never drawn is drawn once, so the shader always samples a real map
  view.scheduleShadows();
  assert.equal(
    view.cascades.every((light) => light.shadow.needsUpdate),
    true,
  );
  for (const light of view.cascades) {
    light.shadow.needsUpdate = false;
    light.shadow.map = new THREE.WebGLRenderTarget(1, 1);
  }
  for (let i = 0; i < 8; i++) view.scheduleShadows();
  assert.equal(
    view.cascades.some((light) => light.shadow.needsUpdate),
    false,
  );
  view.sun.intensity = 1;
  view.tuneShadows(false);
  view.scheduleShadows();
  assert.equal(
    view.cascades.every((light) => light.shadow.needsUpdate && light.shadow.intensity > 0),
    true,
    "every cascade is redrawn as the light returns",
  );
  for (const light of view.cascades) light.shadow.map.dispose();
});

test("the exposure adapts to a change of light over about a second", () => {
  const view = cascadeView(atmosphereFor(13, "dry"));
  const renderer = { toneMappingExposure: 0 };
  Object.assign(view, { renderer, post: null });
  view.exposure = 1;
  view.atmosphere = { ...view.atmosphere, exposure: 1.3 };
  view.adaptExposure(EXPOSURE_ADAPT_S);
  assert.equal(view.exposure > 1.15 && view.exposure < 1.25, true);
  assert.equal(renderer.toneMappingExposure, view.exposure);
  for (let i = 0; i < 60; i++) view.adaptExposure(0.1);
  assert.equal(view.exposure, 1.3);
  view.look.exposure = 1;
  view.applyLook();
  assert.equal(renderer.toneMappingExposure, 2.6, "photo-mode stops still apply on top");
  view.exposure = NaN;
  view.adaptExposure(0.1);
  view.applyLook();
  assert.equal(renderer.toneMappingExposure, 2.6, "a missing exposure falls back to the atmosphere's");
});

test("a dry morning is hazier, and snow brightens the light from below", () => {
  assert.equal(atmosphereFor(7, "dry").fogDensity > 1.5 * atmosphereFor(13, "dry").fogDensity, true);
  assert.equal(atmosphereFor(7, "dry").mist > atmosphereFor(13, "dry").mist, true);
  assert.equal(atmosphereFor(7, "rain").fogDensity, atmosphereFor(13, "rain").fogDensity);
  const level = (c) => c.r + c.g + c.b;
  assert.equal(level(atmosphereFor(13, "snow").hemi.ground) > 1.5 * level(atmosphereFor(13, "rain").hemi.ground), true);
});
