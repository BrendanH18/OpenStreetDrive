// What cars are made of: paint under a clear coat, glass with a cabin behind it, one material for every
// other solid part, and the rear lamps. Three.js's own lighting does the work; the additions here are
// what a moving car needs from it.
//
// Shapes carry two numbers per vertex in `uv` (there are no textures): how open the spot is to the sky,
// and, for parts, what they are made of (`FINISH`) or, on a rear lamp, whether only the brakes light it.

import * as THREE from "three";
import { lighting } from "./atmosphere.js";
import { snowable } from "./weather.js";
import { shareActorResources } from "./actor-resources.js";
import { FINISH, partNumbers } from "./car-parts.js";

export { FINISH, packCabin } from "./car-parts.js";

// The weather on every car: a film of water, road dirt, and winter's dried salt (syncCarLights sets it).
const film = { value: new THREE.Vector3(0, 0.1, 0) };
const FILMS = { rain: [1, 0.3, 0], snow: [0.35, 0.36, 1], fog: [0.35, 0.14, 0] };
export function setCarFilm(weather) {
  film.value.set(...(FILMS[weather] ?? [0, 0.1, 0]));
}

const CAR_VERTEX = {
  pars: "varying vec3 vCarAt;\nvarying vec2 vCarUv;",
  main: "vCarAt = position;\nvCarUv = uv;",
};
// What a panel mirrors below the horizon is the road, as bright as the light that falls on the car makes it,
// and just above it the houses and trees along it: a soft ragged line that slides along the car.
const STREET = `#include <lights_fragment_maps>
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  {
    vec3 carRay = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
    vec2 carPlace = ( ( vec4( - vViewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xz * 0.09;
    float carBearing = atan( carRay.z, carRay.x );
    float carSkyline = 0.15 + 0.05 * sin( carBearing * 5.0 + carPlace.x ) + 0.035 * sin( carBearing * 13.0 - carPlace.y * 1.7 );
    float carStreet = mix( 0.42, 0.72, smoothstep( -0.3, 0.02, carRay.y ) );
    float carSky = smoothstep( carSkyline - 0.05, carSkyline + 0.07, carRay.y );
    carStreet = mix( carStreet, 1.0, carSky );
    vec3 carRoad = 0.14 * ( 1.0 - carSky ) * ( irradiance + iblIrradiance );
    radiance = radiance * carStreet + carRoad;
    #ifdef USE_CLEARCOAT
      clearcoatRadiance = clearcoatRadiance * carStreet + carRoad;
    #endif
  }
  #endif`;
const SHADE = `#include <aomap_fragment>
  reflectedLight.indirectDiffuse *= vCarUv.x;
  reflectedLight.indirectSpecular *= vCarUv.x;
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= vCarUv.x;
  #endif`;
const HASH = `float carHash( vec3 p ) {
    p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
    p += dot( p, p.yxz + 33.33 );
    return fract( ( p.x + p.y ) * p.z );
  }
  float carNoise( vec3 p ) {
    vec3 i = floor( p ), f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( mix( carHash( i ), carHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( carHash( i + vec3( 0, 1, 0 ) ), carHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( carHash( i + vec3( 0, 0, 1 ) ), carHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( carHash( i + vec3( 0, 1, 1 ) ), carHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
  }`;

// Slice two fields of round drops with the car's skin. The larger drops stretch down steep panels
// and stay round on the roof. Turn the lattice away from the panel axes so a flat hood never sees
// rows of drops. The centres and slopes live in car space, across seams and through a replay seek.
const RAIN = `uniform vec3 uCarFilm;
  vec3 carDrops( vec3 at, vec3 scale ) {
    const mat3 turn = mat3( 0.8, 0.48, 0.36, 0.0, 0.6, -0.8, -0.6, 0.64, 0.48 );
    vec3 p = turn * ( at * scale );
    vec3 h = fract( floor( p ) * vec3( 0.1031, 0.1030, 0.0973 ) );
    h += dot( h, h.yxz + 33.33 );
    vec3 centre = 0.26 + 0.48 * fract( ( h.xxy + h.yxx ) * h.zyx );
    vec3 d = fract( p ) - centre;
    float cap = 1.0 - smoothstep( 0.015, 0.0625, dot( d, d ) );
    return ( d * turn ) * ( scale / scale.x ) * cap;
  }
  vec3 carRainNormal( vec3 n, vec3 at ) {
    if ( uCarFilm.x < 0.5 ) return n;
    vec3 dx = dFdx( at ), dy = dFdy( at );
    vec3 sx = dFdx( -vViewPosition ), sy = dFdy( -vViewPosition );
    float range = length( vViewPosition );
    if ( range >= 10.0 ) return n;
    // Fade each size as it shrinks to a pixel, including on a pane viewed nearly edge on.
    vec3 area = cross( sx, sy );
    float pixel = sqrt( length( area ) );
    if ( pixel >= 0.015 ) return n;
    vec3 slope = carDrops( at, vec3( 27.0, 9.0, 27.0 ) ) * ( 1.0 - smoothstep( 0.004, 0.015, pixel ) );
    if ( pixel < 0.006 ) slope += carDrops( at, vec3( 70.0 ) ) * ( 1.0 - smoothstep( 0.001, 0.006, pixel ) );
    if ( dot( slope, slope ) == 0.0 ) return n;
    // Project the slope onto the triangle itself. The smooth shading normal can turn away at a
    // rounded edge, where using it for the projection would send the highlight off the panel.
    vec3 bump = cross( sy * dot( slope, dx ) - sx * dot( slope, dy ), area ) / max( 1e-18, dot( area, area ) );
    return normalize( n + 1.5 * bump * ( 1.0 - smoothstep( 5.0, 10.0, range ) ) );
  }`;
const RAIN_NORMAL = [
  "fragmentShader",
  "clearcoat_normal_fragment_maps",
  `@
    #ifdef USE_CLEARCOAT
      clearcoatNormal = carRainNormal( clearcoatNormal, vCarAt );
    #else
      normal = carRainNormal( normal, vCarAt );
    #endif`,
];

function patch(material, key, uniforms, edits) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    for (const [stage, chunk, code] of edits)
      shader[stage] = shader[stage].replace(`#include <${chunk}>`, code.replace("@", `#include <${chunk}>`));
  };
  material.customProgramCacheKey = () => key;
  return material;
}

// Clear coat over a base with metal flake in it. The flake shows from a few metres, on all but pale colours,
// and is gone before it could shimmer; dirt climbs from the sills with the weather and takes the shine with
// it. A car's own colour goes on first, so that dirt and snow lie on it untinted, and black paint keeps a
// little grey to shade.
const PAINT_EDITS = [
  ["vertexShader", "common", `@\n${CAR_VERTEX.pars}`],
  ["vertexShader", "begin_vertex", `@\n${CAR_VERTEX.main}`],
  ["fragmentShader", "common", `@\n${CAR_VERTEX.pars}\nuniform float uCarNight;\n${HASH}\n${RAIN}`],
  RAIN_NORMAL,
  ["fragmentShader", "color_fragment", ""],
  [
    "fragmentShader",
    "map_fragment",
    `#include <color_fragment>
    @
    float carInk = max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) );
    diffuseColor.rgb += vec3( 0.014, 0.0145, 0.016 ) * ( 1.0 - smoothstep( 0.0, 0.09, carInk ) );
    float carFar = length( vViewPosition );
    float carFlake = ( 1.0 - smoothstep( 0.8, 4.0, carFar ) ) * ( 1.0 - smoothstep( 0.35, 0.75, carInk ) );
    if ( carFlake > 0.0 ) diffuseColor.rgb *= 1.0 + 0.14 * carFlake * ( carHash( floor( vCarAt * 420.0 ) ) - 0.5 );
    float carLow = 1.0 - smoothstep( 0.2, 0.42 + 0.55 * uCarFilm.y, vCarAt.y );
    float carDirt = uCarFilm.y * carLow;
    if ( carDirt > 0.01 && carFar < 60.0 ) carDirt *= 0.55 + 0.9 * carNoise( vCarAt * vec3( 2.2, 9.0, 2.2 ) );
    carDirt = clamp( carDirt * 1.5 + 0.12 * uCarFilm.z, 0.0, 0.9 );
    diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.10, 0.088, 0.074 ), vec3( 0.42, 0.42, 0.41 ), uCarFilm.z ), carDirt );`,
  ],
  ["fragmentShader", "roughnessmap_fragment", "@\nroughnessFactor = mix( roughnessFactor, 0.85, carDirt );"],
  ["fragmentShader", "metalnessmap_fragment", "@\nmetalnessFactor *= 1.0 - carDirt;"],
  ["fragmentShader", "lights_physical_fragment", "@\nmaterial.clearcoat *= 1.0 - 0.92 * carDirt;"],
  ["fragmentShader", "lights_fragment_maps", STREET],
  // From the driver's own seat the hood is a metre off, and a street lamp's broad sheen on its base coat
  // slid across it as a pale patch. Up close after dark the lacquer's sharp glint stands for the lamp.
  [
    "fragmentShader",
    "aomap_fragment",
    `${SHADE}
    reflectedLight.directSpecular *= 1.0 - 0.96 * uCarNight * ( 1.0 - smoothstep( 1.8, 4.0, carFar ) );`,
  ],
];

export function carPaint(hex) {
  const material = patch(
    new THREE.MeshPhysicalMaterial({
      color: hex,
      metalness: 0.38,
      roughness: 0.36,
      clearcoat: 1,
      clearcoatRoughness: 0.035,
      envMapIntensity: 1.15,
    }),
    "car-paint",
    { uCarFilm: film, uCarNight: lighting.night },
    PAINT_EDITS,
  );
  return snowable(material, "car");
}

// Every other solid part of every car: plastic, rubber, lamp housings, chrome, rims and unlit lenses, by
// vertex colour and FINISH. One material, so a fleet draws them together.
const partMaterial = () =>
  patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 }), "car-part", {}, [
    ["vertexShader", "common", `@\n${CAR_VERTEX.pars}`],
    ["vertexShader", "begin_vertex", `@\n${CAR_VERTEX.main}`],
    ["fragmentShader", "common", `@\n${CAR_VERTEX.pars}`],
    [
      "fragmentShader",
      "roughnessmap_fragment",
      `@
        roughnessFactor = vCarUv.y < 0.5 ? mix( 0.8, 0.07, vCarUv.y * 2.0 ) : mix( 0.07, 0.26, vCarUv.y * 2.0 - 1.0 );`,
    ],
    ["fragmentShader", "metalnessmap_fragment", "@\nmetalnessFactor = smoothstep( 0.6, 0.9, vCarUv.y );"],
    ["fragmentShader", "lights_fragment_maps", STREET],
    ["fragmentShader", "aomap_fragment", SHADE],
  ]);

// The windows of street and parked cars are one opaque draw. The shader follows the line of sight into
// the cabin to its seats and dashboard, or out by the far window, so they read as glass with a car behind
// it. `uv` holds the cabin (car-parts.js packCabin).
const CABIN_EDITS = [
  ["vertexShader", "common", "@\nvarying vec3 vCarAt;\nvarying vec3 vCarEye;\nvarying vec4 vCabin;"],
  [
    "vertexShader",
    "project_vertex",
    `@
    mat4 carWorld = modelMatrix;
    #ifdef USE_BATCHING
      carWorld = modelMatrix * batchingMatrix;
    #endif
    #ifdef USE_INSTANCING
      carWorld = modelMatrix * instanceMatrix;
    #endif
    vCarAt = position;
    vCarEye = transpose( mat3( carWorld ) ) * ( cameraPosition - carWorld[ 3 ].xyz );
    vCabin = vec4( floor( uv.x / 8192.0 ), mod( uv.x, 8192.0 ), floor( uv.y / 8192.0 ), mod( uv.y, 8192.0 ) ) * 0.001 - 1.0;`,
  ],
  [
    "fragmentShader",
    "common",
    `@
    varying vec3 vCarAt;
    varying vec3 vCarEye;
    varying vec4 vCabin;
    ${RAIN}
    bool inBox( vec3 p, vec3 q, vec3 low, vec3 high, float reach ) {
      vec3 a = ( low - p ) * q, b = ( high - p ) * q;
      vec3 near = min( a, b ), far = max( a, b );
      float enter = max( max( near.x, near.y ), near.z );
      return enter < min( min( far.x, far.y ), far.z ) && enter > 0.0 && enter < reach;
    }`,
  ],
  [
    "fragmentShader",
    "map_fragment",
    `@
    {
      float belt = vCabin.x, roof = vCabin.y;
      vec3 ray = normalize( vCarAt - vCarEye );
      vec3 inv = 1.0 / ( ray + vec3( 1e-5 ) );
      float across = ( sign( ray.z ) * 0.74 - vCarAt.z ) * inv.z;
      float along = ( ( ray.x > 0.0 ? vCabin.z + 1.25 : vCabin.w - 0.75 ) - vCarAt.x ) * inv.x;
      float upDown = ( ( ray.y > 0.0 ? roof - 0.06 : belt - 0.04 ) - vCarAt.y ) * inv.y;
      float reach = min( max( across, 0.0 ), max( along, 0.0 ) );
      // out by another window: the street beyond, through two panes
      vec3 cabin = reach < upDown ? vec3( 0.135, 0.155, 0.165 ) : ray.y > 0.0 ? vec3( 0.05 ) : vec3( 0.017, 0.018, 0.02 );
      float hit = min( reach, max( upDown, 0.0 ) );
      if ( length( vViewPosition ) < 70.0 ) {
        // (mirrored about the middle of the car, one seat stands for the pair)
        vec3 p = vCarAt, q = inv;
        bool seat = false;
        for ( int side = 0; side < 2; side ++ ) {
          float f = vCabin.z, r = vCabin.w;
          seat = seat || inBox( p, q, vec3( f - 0.09, belt - 0.4, 0.15 ), vec3( f + 0.05, belt + 0.12, 0.58 ), hit )
            || inBox( p, q, vec3( f - 0.12, belt + 0.12, 0.27 ), vec3( f - 0.03, belt + 0.25, 0.46 ), hit )
            || inBox( p, q, vec3( r - 0.12, belt - 0.4, 0.0 ), vec3( r + 0.02, belt + 0.07, 0.62 ), hit )
            || inBox( p, q, vec3( r - 0.14, belt + 0.07, 0.29 ), vec3( r - 0.05, belt + 0.17, 0.46 ), hit );
          p.z = - p.z;
          q.z = - q.z;
        }
        if ( seat ) cabin = vec3( 0.036, 0.038, 0.042 );
        else if ( inBox( vCarAt, inv, vec3( vCabin.z + 0.62, belt - 0.4, -0.7 ), vec3( vCabin.z + 1.0, belt + 0.03, 0.7 ), hit ) ) cabin = vec3( 0.024 );
      }
      diffuseColor.rgb = cabin;
    }`,
  ],
  RAIN_NORMAL,
  ["fragmentShader", "lights_fragment_maps", STREET],
];

// A bus's windows, drawn the same way: rows of seats either side of an aisle, riders in some of them, grab
// poles, the far windows and the ceiling's light strips, which glow after dark with the material's
// emissive light (syncCabinLights, actor-motion.js). Lengths are along the bus; `pitch` is seat to seat.
const COACH_EDITS = [
  ["vertexShader", "common", "@\nvarying vec3 vCarAt;\nvarying vec3 vCarEye;"],
  [
    "vertexShader",
    "project_vertex",
    `@
    vCarAt = position;
    vCarEye = transpose( mat3( modelMatrix ) ) * ( cameraPosition - modelMatrix[ 3 ].xyz );`,
  ],
  [
    "fragmentShader",
    "common",
    `@
    varying vec3 vCarAt;
    varying vec3 vCarEye;
    uniform vec4 uCoachEnds; // front, rear, belt, roof
    uniform vec3 uCoachRows; // half width, pitch, how many seats have a rider
    uniform vec3 uCoachSeat;
    vec3 coachGlow;`,
  ],
  [
    "fragmentShader",
    "map_fragment",
    `@
    {
      float belt = uCoachEnds.z, roof = uCoachEnds.w, pitch = uCoachRows.y;
      vec3 ray = normalize( vCarAt - vCarEye );
      vec3 inv = 1.0 / ( ray + vec3( 1e-5 ) );
      float across = max( 0.0, ( sign( ray.z ) * uCoachRows.x - vCarAt.z ) * inv.z );
      float along = max( 0.0, ( ( ray.x > 0.0 ? uCoachEnds.x : uCoachEnds.y ) - vCarAt.x ) * inv.x );
      float upDown = max( 0.0, ( ( ray.y > 0.0 ? roof : belt - 0.95 ) - vCarAt.y ) * inv.y );
      float reach = min( across, min( along, upDown ) );
      vec3 end = vCarAt + ray * reach;
      // the panels, the ceiling with its light strips, and out by the windows on the far side
      vec3 cabin = vec3( 0.03, 0.032, 0.035 );
      coachGlow = vec3( 0.13 );
      if ( reach == upDown ) {
        if ( ray.y > 0.0 ) {
          float strip = 1.0 - smoothstep( 0.08, 0.13, abs( abs( end.z ) - 0.62 ) );
          cabin = mix( vec3( 0.075 ), vec3( 0.16 ), strip );
          coachGlow = mix( vec3( 0.24 ), vec3( 2.4 ), strip );
        } else coachGlow = vec3( 0.05 );
      } else if ( reach == across && end.y > belt && end.y < roof - 0.42 && fract( end.x / 1.42 ) > 0.07 ) {
        cabin = vec3( 0.135, 0.155, 0.165 );
        coachGlow = vec3( 0.022 );
      } else if ( end.y > roof - 0.42 ) coachGlow = vec3( 0.28 );
      if ( length( vViewPosition ) < 90.0 ) {
        // from the far side to the near one: the window seats, the aisle seats with their poles
        for ( int k = 0; k < 4; k ++ ) {
          float plane = ( k == 0 ? 0.86 : k == 1 ? 0.42 : k == 2 ? -0.42 : -0.86 ) * sign( ray.z );
          float t = ( plane - vCarAt.z ) * inv.z;
          if ( t <= 0.0 || t > min( reach, 9.0 ) ) continue;
          vec3 p = vCarAt + ray * t;
          if ( p.x > uCoachEnds.x - 1.3 || p.x < uCoachEnds.y + 0.5 ) continue;
          float row = floor( p.x / pitch ), at = fract( p.x / pitch ) * pitch, up = p.y - belt;
          float rider = step( fract( sin( row * 12.99 + plane * 78.2 ) * 43758.5 ), uCoachRows.z );
          float near = k > 1 ? 1.0 : 0.6;
          vec2 head = vec2( at - 0.22, up - 0.3 );
          if ( rider > 0.5 && ( dot( head, head ) < 0.0115 || ( abs( head.x ) < 0.13 && up < 0.18 && up > -0.42 ) ) ) {
            cabin = vec3( 0.055, 0.045, 0.042 ) * near;
            coachGlow = vec3( 0.085, 0.066, 0.056 ) * near;
          }
          float back = at + up * 0.12;
          if ( ( back < 0.12 && up < 0.2 && up > -0.42 ) || ( at < 0.46 && up < -0.36 && up > -0.46 ) ) {
            cabin = uCoachSeat * near;
            coachGlow = uCoachSeat * 1.9 * near;
          }
          if ( abs( plane ) < 0.5 && abs( fract( p.x / ( pitch * 2.0 ) ) - 0.03 ) < 0.012 ) {
            cabin = vec3( 0.3, 0.22, 0.03 ) * near;
            coachGlow = vec3( 0.42, 0.3, 0.05 ) * near;
          }
        }
      }
      diffuseColor.rgb = cabin;
    }`,
  ],
  ["fragmentShader", "emissivemap_fragment", "@\ntotalEmissiveRadiance *= coachGlow;"],
  ["fragmentShader", "lights_fragment_maps", STREET],
];

// `open`: a doorway, with no pane in it.
export function coachGlass(
  { front, rear, belt, roof, half = 1.18, pitch = 0.78, riders = 0.3, seat, light },
  open = false,
) {
  return patch(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      // (syncCabinLights drives a doorway harder than the glass; both show the same light)
      emissive: new THREE.Color(light ?? 0x000000).multiplyScalar(open ? 0.56 : 1),
      emissiveIntensity: 0,
      metalness: 0,
      roughness: open ? 1 : 0.05,
      specularIntensity: open ? 0 : 1,
      ior: 1.7,
      envMapIntensity: open ? 0 : 1.4,
    }),
    "coach-glass",
    {
      uCoachEnds: { value: new THREE.Vector4(front, rear, belt, roof) },
      uCoachRows: { value: new THREE.Vector3(half, pitch, riders) },
      uCoachSeat: { value: new THREE.Color(seat) },
    },
    COACH_EDITS,
  );
}

// The garage's cars have a real cabin. Their glass lets most of it through, and its reflections stay as
// strong as a solid pane's.
const CLEAR_EDITS = [
  ["vertexShader", "common", "@\nvarying vec3 vCarAt;"],
  ["vertexShader", "begin_vertex", "@\nvCarAt = position;"],
  ["fragmentShader", "common", `@\nvarying vec3 vCarAt;\n${RAIN}`],
  RAIN_NORMAL,
  ["fragmentShader", "lights_fragment_maps", STREET],
  [
    "fragmentShader",
    "opaque_fragment",
    `float carShine = clamp( max( totalSpecular.r, max( totalSpecular.g, totalSpecular.b ) ), 0.0, 1.0 );
    float carPane = diffuseColor.a;
    diffuseColor.a = 1.0 - ( 1.0 - carPane ) * ( 1.0 - carShine );
    outgoingLight = ( totalDiffuse * carPane + totalSpecular ) / max( diffuseColor.a, 0.001 );
    @`,
  ],
];

// Rear lamps: the running signature stays lit, and the parts marked for the brakes stay dark until the
// lamps are driven harder than at night. `level` is the emissive strength either path works out.
// Braking, a lit part is a strip a few centimetres tall, under a pixel 45 m away: it burns twice as hot to
// carry that far. It keeps its deep red, which stands out more by day than a paler, lighter core.
export const LAMP_SIGNATURE = `
  float lampLevel = totalEmissiveRadiance.r;
  float lampBrake = smoothstep( 0.36, 0.75, lampLevel );
  totalEmissiveRadiance *= mix( mix( 2.3, 1.0, lampBrake ), lampBrake, step( 0.5, vCarUv.y ) );
  totalEmissiveRadiance *= 1.0 + lampBrake;`;
export const LAMP_VARYING = CAR_VERTEX;
export function rearLamp() {
  const material = patch(
    new THREE.MeshStandardMaterial({
      color: 0x5a0808,
      emissive: 0xff1a0a,
      emissiveIntensity: 0.3,
      roughness: 0.12,
      metalness: 0.1,
    }),
    "car-rear-lamp",
    {},
    [
      ["vertexShader", "common", `@\n${CAR_VERTEX.pars}`],
      ["vertexShader", "begin_vertex", `@\n${CAR_VERTEX.main}`],
      ["fragmentShader", "common", `@\n${CAR_VERTEX.pars}`],
      ["fragmentShader", "emissivemap_fragment", `@\n${LAMP_SIGNATURE}`],
    ],
  );
  material.userData.lampSignature = true;
  return material;
}

export const carMaterials = {
  part: partMaterial(),
  glass: patch(
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.04, ior: 1.7, envMapIntensity: 1.5 }),
    "car-cabin-glass",
    { uCarFilm: film },
    CABIN_EDITS,
  ),
  clearGlass: patch(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a1013,
      metalness: 0,
      roughness: 0.04,
      ior: 1.9,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      envMapIntensity: 1.5,
    }),
    "car-clear-glass",
    { uCarFilm: film },
    CLEAR_EDITS,
  ),
};
shareActorResources(Object.values(carMaterials));

// Give a part its vertex colour, its shading and its finish.
export function finished(geometry, color, finish = FINISH.matte, shade = null) {
  const shades = geometry.userData.shaded ? geometry.getAttribute("uv").array : null;
  const numbers = partNumbers(
    geometry.attributes.position.count,
    new THREE.Color(color).toArray(),
    finish,
    shade,
    shades,
  );
  geometry.setAttribute("color", new THREE.BufferAttribute(numbers.color, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(numbers.uv, 2));
  return geometry;
}
