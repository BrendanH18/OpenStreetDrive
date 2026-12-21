// What cars are made of: paint under a clear coat, glass with a cabin behind it, one material for every
// other solid part, and the rear lamps. Three.js's own lighting does the work; the additions here are
// what a moving car needs from it.
//
// Shapes carry two numbers per vertex in `uv` (there are no textures): how open the spot is to the sky,
// and, for parts, what they are made of (`FINISH`) or, on a rear lamp, whether only the brakes light it.

import * as THREE from "three";
import { snowable } from "./weather.js";
import { shareActorResources } from "./actor-resources.js";

// The second number of a part's `uv`: matte plastic and rubber, a glossy black panel or lens, a painted alloy, bright metal.
export const FINISH = Object.freeze({ matte: 0, satin: 0.25, gloss: 0.5, alloy: 0.72, metal: 1 });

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
// What a panel mirrors below the horizon is the street, darker than the sky the environment map holds
// there, and just above it the houses and trees along it: a soft ragged line that slides along the car.
const STREET = `#include <lights_fragment_maps>
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  {
    vec3 carRay = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
    vec2 carPlace = ( ( vec4( - vViewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xz * 0.09;
    float carBearing = atan( carRay.z, carRay.x );
    float carSkyline = 0.15 + 0.05 * sin( carBearing * 5.0 + carPlace.x ) + 0.035 * sin( carBearing * 13.0 - carPlace.y * 1.7 );
    float carStreet = mix( 0.34, 0.58, smoothstep( -0.3, 0.02, carRay.y ) );
    carStreet = mix( carStreet, 1.0, smoothstep( carSkyline - 0.05, carSkyline + 0.07, carRay.y ) );
    radiance *= carStreet;
    #ifdef USE_CLEARCOAT
      clearcoatRadiance *= carStreet;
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

function patch(material, key, uniforms, edits) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    for (const [stage, chunk, code] of edits)
      shader[stage] = shader[stage].replace(`#include <${chunk}>`, code.replace("@", `#include <${chunk}>`));
  };
  material.customProgramCacheKey = () => key;
  return material;
}

// Clear coat over a base with metal flake in it. The flake shows from a few metres and is gone before it
// could shimmer; dirt climbs from the sills with the weather and takes the shine with it.
const PAINT_EDITS = [
  ["vertexShader", "common", `@\n${CAR_VERTEX.pars}`],
  ["vertexShader", "begin_vertex", `@\n${CAR_VERTEX.main}`],
  ["fragmentShader", "common", `@\n${CAR_VERTEX.pars}\nuniform vec3 uCarFilm;\n${HASH}`],
  [
    "fragmentShader",
    "map_fragment",
    `@
    float carFar = length( vViewPosition );
    float carFlake = 1.0 - smoothstep( 0.8, 4.0, carFar );
    if ( carFlake > 0.0 ) diffuseColor.rgb *= 1.0 + 0.24 * carFlake * ( carHash( floor( vCarAt * 420.0 ) ) - 0.5 );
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
  ["fragmentShader", "aomap_fragment", SHADE],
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
    { uCarFilm: film },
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
// it. `uv` holds the cabin in millimetres, two numbers to each: the belt and roof, and the two seat rows.
export const packCabin = (a, b) => Math.round(a * 1000 + 1000) * 8192 + Math.round(b * 1000 + 1000);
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
  ["fragmentShader", "lights_fragment_maps", STREET],
];

// The garage's cars have a real cabin. Their glass lets most of it through, and its reflections stay as
// strong as a solid pane's.
const CLEAR_EDITS = [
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
export const LAMP_SIGNATURE = `
  float lampLevel = totalEmissiveRadiance.r;
  float lampBrake = smoothstep( 0.36, 0.75, lampLevel );
  totalEmissiveRadiance *= mix( mix( 2.3, 1.0, lampBrake ), lampBrake, step( 0.5, vCarUv.y ) );`;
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
    {},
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
    {},
    CLEAR_EDITS,
  ),
};
shareActorResources(Object.values(carMaterials));

// Give a part its vertex colour, its shading and its finish.
export function finished(geometry, color, finish = FINISH.matte, shade = null) {
  const g = geometry,
    n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const colors = new Float32Array(n * 3),
    uv = new Float32Array(n * 2);
  const old = g.getAttribute("uv");
  for (let i = 0; i < n; i++) {
    colors.set([c.r, c.g, c.b], i * 3);
    uv.set([shade ?? (g.userData.shaded ? old.getX(i) : 1), finish], i * 2);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}
