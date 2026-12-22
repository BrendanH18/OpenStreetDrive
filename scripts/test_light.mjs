// The light of a street and how it reaches the screen (static/js/render/atmosphere.js, tone.js, post.js),
// without a GPU: nothing in the shade is crushed to black at any hour, in any weather, anywhere the maps are;
// evenings only get darker; and the display transform keeps the colour of lamps and paint.
import { registerHooks } from "node:module";
import assert from "./safe_assert.mjs";

const vendor = new URL("../static/vendor/three/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three") return next(new URL("build/three.module.js", vendor).href, context);
    if (specifier.startsWith("three/addons/"))
      return next(new URL(specifier.replace("three/addons/", "examples/jsm/"), vendor).href, context);
    return next(specifier, context);
  },
});
globalThis.window ??= { devicePixelRatio: 1, addEventListener() {} };
globalThis.Image ??= class {};

const THREE = await import("three");
const { atmosphereFor } = await import("../static/js/render/atmosphere.js");
const { TONE, TONE_FUNCTION, TONE_GLSL, TONE_MAPPING, toneMap } = await import("../static/js/render/tone.js");
const { PostFX } = await import("../static/js/render/post.js");

let passed = 0;
function test(_name, run) {
  run();
  passed++;
}
const srgb = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const shown = (rgb, exposure) => luma(toneMap(rgb, exposure).map(srgb));

test("the curve starts in a straight line, only rises and rolls off below white", () => {
  let last = 0;
  for (let x = 0.0005; x < 100; x *= 1.2) {
    const [y] = toneMap([x, x, x]);
    assert.equal(y > last && y < 1, true, `at ${x}`);
    last = y;
  }
  const [dark] = toneMap([0.001, 0.001, 0.001]);
  assert.equal(dark > 0.4 * 0.001, true, "a very dark surface is shown, not clipped");
  assert.equal(Math.abs(toneMap([0.18, 0.18, 0.18])[0] - 0.2) < 0.005, true);
  assert.equal(Math.abs(toneMap([1, 1, 1])[0] - 0.78) < 0.005, true);
  assert.equal(toneMap([1e9, 1e9, 1e9]).every(Number.isFinite), true);
});

test("red lamps stay red and blue paint stays blue, however bright", () => {
  for (const gain of [0.1, 1, 5, 20]) {
    const [r, g, b] = toneMap([gain, 0.05 * gain, 0.03 * gain]);
    assert.equal(r > 2.2 * g && g >= b, true, `red at ${gain}`);
    const paint = toneMap([0.03 * gain, 0.08 * gain, 0.6 * gain]);
    assert.equal(paint[2] > 1.8 * paint[1] && paint[1] > paint[0], true, `blue at ${gain}, not purple`);
  }
});

test("Low's materials and the display pass share one transform", () => {
  assert.equal(TONE_MAPPING, THREE.CustomToneMapping);
  assert.equal(THREE.ShaderChunk.tonemapping_pars_fragment.includes(TONE_GLSL), true);
  assert.equal(TONE_GLSL.includes(String(TONE.A)) && TONE_GLSL.includes(String(TONE.KEEP_HUE)), true);
  const renderer = {
    capabilities: { maxSamples: 4 },
    getDrawingBufferSize: (out) => out.set(64, 40),
  };
  const post = new PostFX(renderer, new THREE.Scene(), new THREE.PerspectiveCamera());
  const shader = post.display.fragmentShader;
  assert.equal(shader.includes(`texel.rgb = ${TONE_FUNCTION}(texel.rgb);`), true);
  // contrast above 1 bends the picture through black instead of cutting it off
  assert.match(shader, /contrast > 1\.0 \? mix\(c, c \* c \* \(3\.0 - 2\.0 \* c\)/);
  // Ultra's occlusion keeps the hour's strength when the preset is picked after dark
  const night = atmosphereFor(23, "dry").occlusion;
  post.setOcclusion(night);
  post.setAO(true);
  assert.equal(night < 0.6 && post.ao.blendIntensity === night, true);
  post.setOcclusion(atmosphereFor(13, "dry").occlusion);
  assert.equal(post.ao.blendIntensity, 1);
  post.dispose();
});

// The corners of the maps' country: [latitude, longitude, summer UTC offset].
const PLACES = {
  Victoria: [48.43, -123.37, -7],
  Saskatoon: [52.13, -106.66, -6],
  Toronto: [43.67, -79.4, -4],
  Halifax: [44.65, -63.58, -3],
};
const WEATHERS = ["dry", "rain", "fog", "snow"];
// Asphalt (about a tenth of the light sent back) lit by the hemisphere light alone, as it is shown (0 to 255).
function shade(a, side = "sky") {
  const light = [a.hemi[side].r, a.hemi[side].g, a.hemi[side].b].map((v) => (0.1 * v * a.hemi.intensity) / Math.PI);
  return shown(light, a.exposure);
}

test("shade is never black, at any hour, in any weather, on any map", () => {
  for (const [place, [latitude, longitude, utcOffset]] of Object.entries(PLACES))
    for (const weather of WEATHERS)
      for (let hour = 0; hour < 24; hour += 0.25) {
        const a = atmosphereFor(hour, weather, { latitude, longitude, utcOffset });
        const at = `${place} ${hour} ${weather}`;
        assert.equal(shade(a) >= 12, true, `${at}: open shade shows at ${shade(a).toFixed(1)}`);
        assert.equal(shade(a, "ground") >= 9, true, `${at}: undersides show at ${shade(a, "ground").toFixed(1)}`);
        assert.equal(a.grade.vignette <= 0.12, true, `${at}: the corners stay clear`);
      }
});

test("an evening only gets darker, without a jump", () => {
  for (const weather of WEATHERS) {
    let last = null;
    for (let hour = 16; hour < 23; hour += 0.1) {
      const a = atmosphereFor(hour, weather);
      const now = shade(a);
      if (last !== null) {
        assert.equal(now <= last + 0.6, true, `${weather} ${hour.toFixed(1)}: ${now} after ${last}`);
        assert.equal(last - now < 4, true, `${weather} ${hour.toFixed(1)}: a jump from ${last} to ${now}`);
      }
      last = now;
    }
  }
});

test("shade is cool, a low sun is warm, and lamps come up as the sky goes dark", () => {
  const golden = atmosphereFor(18.2, "dry"),
    noon = atmosphereFor(13, "dry"),
    dusk = atmosphereFor(19.5, "dry"),
    night = atmosphereFor(23, "dry");
  for (const a of [golden, noon, dusk, night]) assert.equal(a.hemi.sky.b > 1.2 * a.hemi.sky.r, true);
  assert.equal(golden.key.color.r > 1.8 * golden.key.color.b, true, "the key light is gold");
  assert.equal(noon.key.color.r < 1.6 * noon.key.color.b, true);
  assert.equal(dusk.lamps < night.lamps, true);
  assert.equal(night.lamps <= 1 && dusk.lamps >= 0.5, true);
  // under cloud there is no gold sunlight and the fill evens out
  assert.equal(atmosphereFor(18.2, "rain").key.color.b > 0.7, true);
});

console.log(`light: ${passed} checks passed`);
