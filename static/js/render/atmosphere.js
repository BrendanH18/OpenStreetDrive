// Sun/moon lighting and sky colors for the selected city in late September local time, defaulting
// to Vancouver (~49.27 N). Weather overlays cloud/fog; `lighting` holds shared shader uniforms.

import * as THREE from "three";
import { smoothstep as smooth } from "../paint/noise.js";
import { sunAngles, nightLevel } from "../sim/speed-zones.js";
import { azimuthOf, solarAngles } from "../sim/solar.js";

export const lighting = {
  night: { value: 0 }, // 0 in daylight, 1 once it is dark enough that street lights are on
  lamps: { value: 1 }, // how much of its light a street lamp gives: it comes up as the last daylight goes
  wet: { value: 0 }, // 0 dry, 1 soaked: puddles, shine
  time: { value: 0 }, // seconds, for anything animated in a shader (wind in the trees)
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  mist: { value: 0 }, // 0 in clear air, 1 in thick fog: how strongly lamps and headlights show halos and beams
  clouds: { value: 0 }, // cover of a broken cloud deck whose shadows drift over the ground (0 for none)
  dew: { value: 0 }, // 0 to 1: dew on the grass of a dry early morning
  late: { value: 0 }, // 0 in the evening, 1 in the small hours: people have gone to bed
  closed: { value: 0 }, // 0 while the shops are open, 1 once they have closed for the night
};

// How late it is for the people in the buildings: 0 until 23:00, all the way by 01:30, and
// waking up again from 05:00 to 06:30. Shops close from 21:00 to 22:00 and open from 07:00 to 08:00.
export function lateness(hour) {
  if (!Number.isFinite(hour)) return { late: 0, closed: 0 };
  const h = ((hour % 24) + 24) % 24;
  const t = h < 12 ? h + 24 : h; // hours since noon, past midnight counting on
  const late = smooth(23, 25.5, t) * (1 - smooth(29, 30.5, t));
  const closed = smooth(21, 22, t) * (1 - smooth(31, 32, t));
  return { late, closed };
}

// Materials that glow after dark (lamp heads, light pools): their emissive intensity (or opacity)
// follows `lighting.night` between a day and a night value.
const nightMaterials = new Map();
const nightObjects = new Set(); // WeakRefs (showsAtNight)
export function glowsAtNight(material, day, night, prop = "emissiveIntensity") {
  let properties = nightMaterials.get(material);
  if (!properties) {
    properties = new Map();
    nightMaterials.set(material, properties);
    const release = () => {
      material.removeEventListener("dispose", release);
      nightMaterials.delete(material);
    };
    material.addEventListener("dispose", release);
  }
  properties.set(prop, { day, night });
  material[prop] = day + (night - day) * lighting.night.value;
  return material;
}
export function updateNightMaterials() {
  const k = lighting.night.value;
  for (const [material, properties] of nightMaterials)
    for (const [prop, { day, night }] of properties) material[prop] = day + (night - day) * k;
  for (const ref of nightObjects) {
    const object = ref.deref();
    if (object) object.visible = k > 0;
    else nightObjects.delete(ref);
  }
}
// Objects drawn only after dark (home-lights.js): shown while `lighting.night` is above zero, so
// by day they cost no draw. (Three's compile reaches hidden meshes, so they compile with the rest.)
export function showsAtNight(object) {
  nightObjects.add(new WeakRef(object));
  object.visible = lighting.night.value > 0;
}

export function addLanterns(group, heads, name) {
  if (heads.empty) return;
  const glass = glowsAtNight(
    new THREE.MeshStandardMaterial({ color: 0xf2ead8, emissive: 0xffd9a0, roughness: 0.3 }),
    0,
    2.2,
  );
  const mesh = new THREE.Mesh(heads.toGeometry(), glass);
  mesh.name = name;
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
}

// Sun direction in Three.js coordinates (x east, y up, z south) and its elevation (rad). (A location
// with a `day` of the year, from a sun glare challenge's clock, has the sun of that date: sim/sun-glare.js)
export function sunPosition(hour, location = null) {
  if (!Number.isFinite(hour)) hour = 15.5;
  const angles = Number.isFinite(location?.day) ? solarAngles(hour, location) : sunAngles(hour, location);
  const el = angles.elevation,
    az = azimuthOf(angles);
  const east = Math.sin(az) * Math.cos(el),
    north = Math.cos(az) * Math.cos(el);
  return { dir: new THREE.Vector3(east, Math.sin(el), -north).normalize(), elevation: el, azimuth: az };
}

// Sky keyframes by sun elevation (degrees). glow is the warm band on the horizon toward the sun.
const KEYS = [
  { el: -14, zenith: 0x0a1228, horizon: 0x1b2338, ground: 0x0c0f16, glow: 0x000000, sun: 0x000000 },
  { el: -6, zenith: 0x18305f, horizon: 0x42587f, ground: 0x1a2029, glow: 0x7c4636, sun: 0x000000 },
  { el: -1.5, zenith: 0x2b528e, horizon: 0x8c99b2, ground: 0x394049, glow: 0xff8246, sun: 0xff5a1e },
  { el: 3, zenith: 0x3a62a6, horizon: 0xe8b996, ground: 0x5d5a4e, glow: 0xff9a4d, sun: 0xff9448 },
  { el: 10, zenith: 0x3d70b8, horizon: 0xe3cfb4, ground: 0x7c826f, glow: 0x7a4a24, sun: 0xffb873 },
  { el: 25, zenith: 0x3b78c8, horizon: 0xc9dbea, ground: 0x8d9a86, glow: 0x000000, sun: 0xffe8cb },
  { el: 90, zenith: 0x3674ca, horizon: 0xc4d8ea, ground: 0x8d9a86, glow: 0x000000, sun: 0xfff2e0 },
];

// Skylight and exposure by sun elevation (degrees), the light a street has where no sun, lamp or
// headlight reaches it. `sky` falls on what faces up and `ground` comes back up from the pavement and
// lawns, both as the brightness of a white surface. They fall off through dusk by about a third for every
// four degrees, as a real sky's light does in stops once an eye (`exposure`) has adapted to part of it, and
// stop at the glow of a lit city, so shade keeps its shape and its colour at every hour.
const FILL = [
  { el: -14, sky: [0.05, 0.06, 0.085], ground: [0.048, 0.048, 0.051], exposure: 1.54 },
  { el: -6, sky: [0.051, 0.067, 0.102], ground: [0.048, 0.05, 0.057], exposure: 1.48 },
  { el: -1.5, sky: [0.056, 0.075, 0.114], ground: [0.051, 0.052, 0.058], exposure: 1.4 },
  { el: 3, sky: [0.072, 0.088, 0.124], ground: [0.076, 0.066, 0.058], exposure: 1.34 },
  { el: 10, sky: [0.098, 0.111, 0.138], ground: [0.108, 0.094, 0.073], exposure: 1.28 },
  { el: 25, sky: [0.1, 0.113, 0.134], ground: [0.114, 0.107, 0.083], exposure: 1.17 },
  { el: 90, sky: [0.1, 0.113, 0.134], ground: [0.114, 0.107, 0.083], exposure: 1.14 },
];
function fillAt(elDeg) {
  const i = Math.max(
    0,
    FILL.findLastIndex((k, j) => j < FILL.length - 1 && elDeg > k.el),
  );
  const a = FILL[i],
    b = FILL[i + 1];
  const t = Math.max(0, Math.min(1, (elDeg - a.el) / (b.el - a.el)));
  const mix = (x, y) => new THREE.Color().fromArray(x).lerp(new THREE.Color().fromArray(y), t);
  return {
    sky: mix(a.sky, b.sky),
    ground: mix(a.ground, b.ground),
    exposure: a.exposure + (b.exposure - a.exposure) * t,
  };
}

// How the weather changes the sky: cloud cover hides the sun and greys the sky; fog closes in.
// `deck` is how much of the visible sky the drawn cloud layer covers (fog hides it entirely).
// `haze` scales the aerosol (Mie) scattering of the clear-sky model; `mist` is how much the air
// shows light beams and halos.
const WEATHER = {
  dry: { cloud: 0, deck: 0.38, fog: 0.0009, overcast: null, wet: 0, haze: 1, mist: 0.12 },
  rain: {
    cloud: 1,
    deck: 0.96,
    fog: 0.0065,
    overcast: { zenith: 0x5f6a76, horizon: 0x98a2ab, ground: 0x5d655c },
    wet: 1,
    haze: 2.5,
    mist: 0.6,
  },
  fog: {
    cloud: 1,
    deck: 0,
    fog: 0.022,
    overcast: { zenith: 0xaab2b9, horizon: 0xc4c9cd, ground: 0x9aa09a },
    wet: 0.4,
    haze: 4,
    mist: 1,
  },
  snow: {
    cloud: 0.9,
    deck: 0.9,
    fog: 0.007,
    overcast: { zenith: 0x8f9cab, horizon: 0xd3dae1, ground: 0xc9cfd6 },
    wet: 0,
    haze: 2,
    mist: 0.45,
  },
};

// The city's light on low cloud at night: slate overhead and a little warmer over the rooftops (a clear
// night keeps the faint glow scatter.cityGlow gives), and on a drawn cloud deck under it.
const CITY_CLOUD = { zenith: 0x232c3e, horizon: 0x3d3d47, ground: 0x181b22 };
const DECK_GLOW = 0.5;

const col = (hex) => new THREE.Color(hex);

// Clear-sky single scattering, mirrored from the sky shader (scene.js) so that the fog the ground
// fades into matches the sky behind it. Directions are unit vectors in Three.js axes (y up).
const BETA_R = [5.8e-6, 13.5e-6, 33.1e-6]; // Rayleigh scattering of air at sea level, per metre
const BETA_M = 8e-6; // Mie scattering of clear-day haze, per metre
const LUMA = [0.2126, 0.7152, 0.0722];
// Relative air mass along a direction (Kasten and Young): 1 at the zenith, about 38 at the horizon.
export function airMass(cosZenith) {
  const c = Math.max(0, Math.min(1, Number.isFinite(cosZenith) ? cosZenith : 0));
  const z = (Math.acos(c) * 180) / Math.PI;
  return 1 / (c + 0.50572 * Math.max(96.07995 - z, 1e-3) ** -1.6364);
}
export function skyScatter(d, s, haze = 1, out = new THREE.Color()) {
  const betaM = BETA_M * haze;
  const c = d.x * s.x + d.y * s.y + d.z * s.z;
  const phaseR = 0.0596831 * (1 + c * c);
  const phaseM = (0.0795775 * 0.4224) / (1.5776 - 1.52 * c) ** 1.5;
  const view = airMass(d.y),
    sun = airMass(s.y);
  const [r, g, b] = BETA_R.map((betaR) => {
    const tau = betaR * 8000 + betaM * 1200;
    return ((Math.exp(-tau * sun) * (betaR * phaseR + betaM * phaseM)) / (betaR + betaM)) * (1 - Math.exp(-tau * view));
  });
  return out.setRGB(r, g, b);
}
const luma = (c) => c.r * LUMA[0] + c.g * LUMA[1] + c.b * LUMA[2];

// The colour of the horizon a quarter-turn from the sun: the keyframed brightness with the hue of
// the scattering model, as the sky shader draws it there.
function scatteredHorizon(horizon, sunDir, haze, weight) {
  const flat = Math.hypot(sunDir.x, sunDir.z) || 1;
  const side = new THREE.Vector3(-sunDir.z / flat, 0.02, sunDir.x / flat).normalize();
  const lit = skyScatter(side, sunDir, haze);
  const level = luma(horizon);
  const hue = horizon
    .clone()
    .multiplyScalar(1 / Math.max(level, 1e-5))
    .lerp(lit.multiplyScalar(1 / Math.max(luma(lit), 1e-9)), 0.6);
  return horizon.clone().lerp(hue.multiplyScalar(level), weight);
}

function keyed(elDeg) {
  let i = 0;
  while (i < KEYS.length - 2 && elDeg > KEYS[i + 1].el) i++;
  const a = KEYS[i],
    b = KEYS[i + 1];
  const t = Math.max(0, Math.min(1, (elDeg - a.el) / (b.el - a.el)));
  const out = {};
  for (const k of ["zenith", "horizon", "ground", "glow", "sun"]) out[k] = col(a[k]).lerp(col(b[k]), t);
  return out;
}

// The moon stands high in the south-east (the sky shader draws it where its light comes from).
export const MOON_DIR = new THREE.Vector3(0.35, 0.72, 0.6).normalize();

// The hemisphere light for a sun elevation and weather (FILL): colours on one intensity.
function skylight({ sky, ground }, day, cloud, weather) {
  // a closed deck scatters by day what the sun would have thrown, and evens the colour out; at night it
  // sends the city's light back down, a little warmer
  const grey = (c, warm) => {
    const level = luma(c);
    return c.lerp(new THREE.Color(level * (1 + warm), level, level * (1.12 - warm)), 0.6 * cloud);
  };
  const lift = 1 + cloud * (0.55 * day + 0.12 * (1 - day));
  grey(sky, 0).multiplyScalar(lift);
  grey(ground, 0.04).multiplyScalar(lift);
  // (snow on the ground throws back a cool, bright light from below)
  if (weather === "snow") ground.lerp(sky.clone().multiplyScalar(1.7), 0.7);
  const intensity = Math.PI * Math.max(sky.r, sky.g, sky.b);
  const share = Math.PI / intensity;
  return { sky: sky.multiplyScalar(share), ground: ground.multiplyScalar(share), intensity };
}

// Everything the renderer needs for one time of day and weather.
export function atmosphereFor(hour, weather = "dry", location = null) {
  if (!Object.hasOwn(WEATHER, weather)) weather = "dry";
  const W = WEATHER[weather];
  if (!Number.isFinite(hour)) hour = 15.5;
  const sun = sunPosition(hour, location);
  const elDeg = (sun.elevation * 180) / Math.PI;
  const sky = keyed(elDeg);
  const day = smooth(-6, 12, elDeg); // 0 at night, 1 in full daylight
  const night = nightLevel(sun.elevation); // street lights on
  const sunUp = smooth(-1, 6, elDeg);
  // the blue hour: strongest with the sun about four degrees down, when the sky still lights the street
  const blueHour = smooth(-12, -5, elDeg) * (1 - smooth(-3, 4, elDeg));
  if (W.overcast) {
    // an overcast sky is as bright as the daylight behind it, blue as that goes; at night it sends the
    // city's glow back down, bright enough that roofs and trees stand dark against it
    const k = W.cloud;
    const lum = 0.06 + 0.94 * day;
    const dusk = col(0x66799a).multiplyScalar(0.24 * blueHour);
    for (const key of ["zenith", "horizon", "ground"]) {
      const grey = col(W.overcast[key]).multiplyScalar(lum).add(dusk).add(col(CITY_CLOUD[key]).multiplyScalar(night));
      sky[key].lerp(grey, k);
    }
    sky.glow.multiplyScalar(1 - k);
  }
  const cloud = W.cloud;
  // the light the sun gives, reddened and weakened near the horizon and behind cloud
  const sunIntensity = 4.1 * sunUp * (1 - 0.84 * cloud) * (0.72 + 0.28 * smooth(2, 20, elDeg));
  // moonlight: a cool, faint key light from high in the south-east, which shows once the twilight has gone
  const moonUp = 1 - smooth(-12, -4, elDeg);
  const moonDir = MOON_DIR.clone();
  const key =
    sunUp > 0.02
      ? { dir: sun.dir, color: sky.sun.clone().lerp(col(0xfff6ec), 0.8 * cloud), intensity: sunIntensity }
      : { dir: moonDir, color: col(0xa9bdf6), intensity: 0.4 * moonUp * (1 - 0.88 * cloud) };
  // Fair-weather clouds are bright on top and blue-grey underneath; storm decks are a darker grey.
  // At dusk the lit side takes the sun's colour, and at night the deck reflects the city's glow.
  const cloudLum = 0.05 + 0.95 * day + 0.12 * blueHour;
  // After sunset the clouds are still lit from below by the sun behind the horizon: a pink and
  // orange afterglow on the undersides that fades as twilight deepens (strongest on broken cloud).
  const afterglow = smooth(-7, -1.5, elDeg) * (1 - smooth(-1.5, 2.5, elDeg)) * (1 - 0.95 * cloud);
  const clouds = {
    cover: W.deck,
    lit: col(0xffffff)
      .lerp(sky.sun, 0.55 * (1 - smooth(4, 22, elDeg)) * sunUp * (1 - 0.75 * cloud))
      .multiplyScalar(cloudLum * (1 - 0.35 * cloud))
      .add(col(0x37343a).multiplyScalar(night * (0.5 + DECK_GLOW * cloud)))
      .add(col(0xd9785a).multiplyScalar(0.42 * afterglow)),
    shade: sky.zenith
      .clone()
      .lerp(col(0x9aa3ad), 0.55)
      .multiplyScalar(cloudLum * (0.82 - 0.25 * cloud))
      .add(col(0x1e2029).multiplyScalar(night * (0.6 + DECK_GLOW * cloud))),
  };
  // A gentle grade after the display transform (tone.js, post.js). The light itself is warm at the ends
  // of the day and cool at night, so this only leans the same way: a strong tint here would warm the cool
  // shadows of a golden hour too, and Low draws without it.
  const golden = sunUp * (1 - smooth(6, 20, elDeg)) * (1 - cloud);
  const grade = {
    contrast: 1.02 + 0.08 * day * (1 - 0.5 * cloud),
    saturation: 1.06 + 0.06 * golden - 0.04 * cloud - 0.08 * night,
    tint: col(0xffffff)
      .lerp(col(0xffe9d2), 0.3 * golden)
      .lerp(col(0xe4ecff), 0.25 * night),
    vignette: 0.07 + 0.03 * night,
  };
  // The clear-sky scattering model takes over from the keyframes as the sun clears the horizon
  // and gives way to the overcast greys under cloud. Twilight adds the Belt of Venus while the sun
  // is just below the horizon. A clear night sky glows faintly over the city.
  // A dry morning carries a ground haze that burns off by mid-morning.
  const morning = weather === "dry" ? smooth(4.5, 6.5, hour) * (1 - smooth(8.5, 10.5, hour)) : 0;
  const fogDensity = W.fog * (weather === "dry" ? 1 + night * 0.4 + 1.2 * morning : 1);
  const physical = smooth(-3, 4, elDeg) * (1 - cloud);
  const scatter = {
    physical,
    haze: W.haze,
    twilight: smooth(-7, -2, elDeg) * (1 - smooth(1, 6, elDeg)) * (1 - cloud),
    hazeHeight: 0.04 + 60 * fogDensity,
    cityGlow: col(0x3a2a22).multiplyScalar(night * 0.35 * (1 - cloud)),
  };
  // High cirrus over a fair day, lit white by day, gold by a low sun, and pink for a while after
  // sunset, since it is high enough to see the sun after the street has lost it.
  const cirrusGlow = smooth(-9, -3, elDeg) * (1 - smooth(-1, 4, elDeg));
  const cirrus = {
    cover: weather === "dry" ? 0.6 : 0,
    lit: col(0xf4f6fa)
      .lerp(sky.sun, 0.6 * (1 - smooth(3, 18, elDeg)) * sunUp)
      .multiplyScalar(0.06 + 0.94 * day)
      .add(col(0xf08a7a).multiplyScalar(0.7 * cirrusGlow))
      .add(col(0x2a2024).multiplyScalar(night * 0.4)),
  };
  // The evening star, low in the west in the half hour after sunset, about 25 degrees round from
  // the sun and 12 above it; as a morning star before sunrise, on the eastern side.
  const venus = { dir: new THREE.Vector3(0, -1, 0), level: 0 };
  {
    const turn = (hour > 12 ? -1 : 1) * 0.44;
    const flat = new THREE.Vector3(sun.dir.x, 0, sun.dir.z).normalize();
    const c = Math.cos(turn),
      sn = Math.sin(turn);
    const across = new THREE.Vector3(flat.x * c - flat.z * sn, 0, flat.x * sn + flat.z * c);
    const el = sun.elevation + (12 * Math.PI) / 180;
    venus.dir.set(across.x * Math.cos(el), Math.sin(el), across.z * Math.cos(el)).normalize();
    venus.level = smooth(-3, -6, elDeg) * (1 - smooth(-12, -16, elDeg)) * (1 - cloud) * smooth(0, 3, el * 57.3);
  }
  const fill = fillAt(elDeg);
  return {
    hour,
    weather,
    scatter,
    cirrus,
    venus,
    // shafts of light from a low sun through broken cloud
    sunRays: sunUp * (1 - smooth(4, 16, elDeg)) * (1 - cloud) * Math.min(1, W.deck / 0.3),
    moon: { dir: moonDir.clone() },
    mist: W.mist + 0.2 * morning,
    // dew on the lawns of a clear early morning, gone once the sun has been up a while
    dew: weather === "dry" ? smooth(4, 6, hour) * (1 - smooth(8, 10, hour)) : 0,
    ...lateness(hour),
    sun,
    elevationDeg: elDeg,
    day,
    night,
    cloud,
    clouds,
    grade,
    sky,
    fogDensity,
    fogColor: scatteredHorizon(sky.horizon, sun.dir, W.haze, physical),
    key,
    sunGlow: sunUp * (1 - cloud),
    stars: (1 - smooth(-10, -3, elDeg)) * (1 - cloud),
    hemi: skylight(fill, day, cloud, weather),
    // (at dusk the lamps are lit but the sky still lights the street, so they stand out less)
    lamps: 0.5 + 0.38 * (1 - smooth(-12, -3, elDeg)),
    // The sky's own light and its reflections (the environment map): as bright as the sky after sunset,
    // and held back by day, when the sun is what shapes the street.
    env: 0.42 + 0.58 * (1 - day) + 0.3 * cloud * day,
    exposure: fill.exposure - 0.08 * cloud * day,
    wet: W.wet,
    occlusion: 1 - 0.5 * night, // how much Ultra's ambient occlusion darkens (post.js)
    // Keep the bloom around a lamp, clear of the adjoining signal and the road markings.
    bloom: { strength: 0.1 + 0.12 * night, threshold: 1.35 + 0.3 * day },
  };
}

// (the time presets and their parser live with the world clock, for the headless sim)
export { TIME_PRESETS, parseHour } from "../sim/world-clock.js";
