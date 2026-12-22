// Analytic night lighting. The street lamps nearest the camera and the headlights of nearby road
// vehicles are evaluated per pixel, with the material's own BRDF, in every weather surface (road,
// sidewalk, curb, paint, grass, roofs, leaves and car paint: weather.js `snowable`). They replace
// the flat additive decals that used to wash out wet asphalt and lane markings, and they give rain
// and snow a glow where they cross a beam (weather-particles.js). citylights.js chooses the lamps
// and fades them in and out; HeadlightBeams below collects the headlights each frame.
// Building walls, their trim and porches, hedges and tree trunks (`facadeLit`) take the nearest
// few lamps only, as many as the quality preset allows (FACADE_LAMPS), and see each one further
// than its pool on the ground reaches, so the houses along a residential street read at night.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { lighting } from "./atmosphere.js";

export const LAMP_SLOTS = 20;
export const BEAM_SLOTS = 8;
// Lamps on the facades: the nearest of the analytic set, per quality preset (Low takes half of
// High's), with room for lamps fading out. A facade sees a lamp FACADE_REACH times as far as the
// ground under it does: a wall across the street from a lamp still catches some of its light.
export const FACADE_LAMPS = { low: 4, high: 8, ultra: 10 };
export const FACADE_SLOTS = 12;
export const FACADE_REACH = 1.5;
// The least roughness a facade lamp's highlight takes (the wall shader's glass is 0.12).
export const FACADE_ROUGHNESS = 0.3;
export const facadeLamps = { quality: "high", wanted: FACADE_LAMPS.high, held: 12 };
const aboveLow = new Set(); // WeakRefs (drawnAboveLow)
// The quality preset's facade lamps (SceneView.setQuality), and the most it holds while some fade out.
export function setNightQuality(quality) {
  facadeLamps.quality = Object.hasOwn(FACADE_LAMPS, quality) ? quality : "high";
  const wanted = FACADE_LAMPS[facadeLamps.quality];
  facadeLamps.wanted = wanted;
  facadeLamps.held = Math.min(FACADE_SLOTS, Math.ceil(wanted * 1.5));
  for (const ref of aboveLow) {
    const object = ref.deref();
    if (object) object.visible = facadeLamps.quality !== "low";
    else aboveLow.delete(ref);
  }
  return facadeLamps;
}
// Night details Low leaves out to keep a phone's frame light (home-lights.js: the window spill).
export function drawnAboveLow(object) {
  aboveLow.add(new WeakRef(object));
  object.visible = facadeLamps.quality !== "low";
  return object;
}
export const LAMP_COLOR = 0xffe4bf; // 4000 K LED, a touch warm
// Low and high beam: intensity at full darkness and reach (m). A beam meets the road at a grazing
// angle, so the road (any upward-facing surface) takes at least GRAZE of the light it would take
// head-on. Soften only the foreground pool. Beyond 22 m the driving surface
// receives the full original beam.
export const BEAM = { low: { intensity: 300, range: 70 }, high: { intensity: 700, range: 125 } };
export const GRAZE = 0.5;
// How far the ground's grain may turn from a beam (the cosine to the lamp) before it starts to darken, and where
// it takes none of it.
const GRAIN = { lit: 0.02, dark: -0.25 };
// The driven car's two real spot lights (cars.js addHeadlights): their cone and penumbra (rad, as Three
// takes them) and where they aim, `ahead` metres on at the height of `aim` (low and high beam), from a
// lamp at the beam's own height. A material that takes them (EGO_SPOTLIGHTS) takes that car's beam only
// as far as their cone falls off.
export const EGO_SPOT = Object.freeze({ angle: 0.42, penumbra: 0.55, ahead: 20, aim: { low: -0.6, high: 0.2 } });
const glslFloat = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
// Rain, snow and spray in a beam glow less than they would at the road's floor.
const BEAM_AIR = 0.25;
const BEAM_SEEN_M = 90; // headlights further than this from the camera light nothing near it
const BEAM_FADE_M = 20;

// The headlights' light on the road is evaluated here; cars.js then draws no flat light decal.
export const analyticHeadlights = { enabled: true };

export const nightLights = {
  nightLampCount: { value: 0 },
  // world x, height, world z (Three axes), intensity (already faded)
  nightLamps: { value: new Float32Array(LAMP_SLOTS * 4) },
  // street-ward throw direction x, z; reach (m); warmth (-1 to 1)
  nightLampAims: { value: new Float32Array(LAMP_SLOTS * 4) },
  nightLampColor: { value: new THREE.Color(LAMP_COLOR) },
  nightEgoBeam: { value: -1 },
  nightBeamCount: { value: 0 },
  // lamp position x, height, z; intensity
  nightBeams: { value: new Float32Array(BEAM_SLOTS * 4) },
  // heading x, z; reach (m); 1 for high beam
  nightBeamAims: { value: new Float32Array(BEAM_SLOTS * 4) },
  nightBeamColor: { value: new THREE.Color(0xfff1dc) },
  nightFacadeCount: { value: 0 },
  // as nightLamps and nightLampAims, for the facade lamps (intensity already faded by their own weight)
  nightFacadeLamps: { value: new Float32Array(FACADE_SLOTS * 4) },
  nightFacadeAims: { value: new Float32Array(FACADE_SLOTS * 4) },
};

// Uniform declarations and the light shapes, for a fragment or vertex shader.
export const NIGHT_LIGHT_PARS = `
uniform int nightLampCount;
uniform vec4 nightLamps[ ${LAMP_SLOTS} ];
uniform vec4 nightLampAims[ ${LAMP_SLOTS} ];
uniform vec3 nightLampColor;
uniform int nightBeamCount;
#ifdef EGO_SPOTLIGHTS
  uniform int nightEgoBeam;
#endif
uniform vec4 nightBeams[ ${BEAM_SLOTS} ];
uniform vec4 nightBeamAims[ ${BEAM_SLOTS} ];
uniform vec3 nightBeamColor;
#ifdef NIGHT_FACADE
  uniform int nightFacadeCount;
  uniform vec4 nightFacadeLamps[ ${FACADE_SLOTS} ];
  uniform vec4 nightFacadeAims[ ${FACADE_SLOTS} ];
#endif
// A lamp's colour temperature, from the warmth in its aim's w (-1 cool to 1 warm).
vec3 nightWarmth( float w ) { return vec3( 1.0 + 0.05 * w, 1.0, 1.0 - 0.08 * w ); }
// Three's own windowed inverse-square falloff, so a lamp lit this way matches a real light.
float nightFalloff( float d, float reach, float decay ) {
	float x = d / reach;
	float w = clamp( 1.0 - x * x * x * x, 0.0, 1.0 );
	return w * w / max( pow( d, decay ), 0.01 );
}
// A cobra or LED head throws its light down and out over the street, little behind or sideways.
float nightLampShape( vec3 toward, vec2 aim ) {
	float flatLen = length( toward.xz );
	float outward = flatLen > 1e-3 ? dot( toward.xz, aim ) / flatLen : 0.0;
	return smoothstep( -0.1, 0.5, - toward.y ) * ( 0.72 + 0.28 * outward );
}
// The same head seen from a wall: it still lights a facade at a shallow angle below it, but
// nothing above the head (a full cut-off fixture), so the upper storeys stay darker.
float nightFacadeShape( vec3 toward, vec2 aim ) {
	float flatLen = length( toward.xz );
	float outward = flatLen > 1e-3 ? dot( toward.xz, aim ) / flatLen : 0.0;
	return smoothstep( -0.03, 0.3, - toward.y ) * ( 0.72 + 0.28 * outward );
}
// A dipped beam spreads wide and stays below the horizon; a high beam reaches up and further.
float nightBeamShape( vec3 toward, vec4 aim ) {
	float flatLen = length( toward.xz );
	float along = flatLen > 1e-3 ? dot( toward.xz, aim.xy ) / flatLen : 0.0;
	float spread = smoothstep( mix( 0.8, 0.86, aim.w ), mix( 0.97, 0.985, aim.w ), along );
	float cut = 1.0 - smoothstep( mix( -0.03, 0.0, aim.w ), mix( 0.035, 0.2, aim.w ), toward.y );
	return spread * cut;
}
// The light reaching a point in the air from every lamp and beam (for rain, snow and spray).
vec3 nightAirLight( vec3 p, vec3 eye ) {
	vec3 sum = vec3( 0.0 );
	vec3 view = normalize( p - eye );
	for ( int i = 0; i < ${LAMP_SLOTS}; i ++ ) {
		if ( i >= nightLampCount ) break;
		vec4 lamp = nightLamps[ i ];
		vec3 L = p - lamp.xyz;
		float d = length( L );
		float reach = nightLampAims[ i ].z * 1.2;
		if ( d >= reach ) continue;
		vec3 toward = L / max( d, 1e-3 );
		// drops between the eye and a lamp glitter most (forward scattering)
		float forward = 0.35 + 1.6 * pow( max( dot( view, - toward ), 0.0 ), 6.0 );
		sum += nightLampColor * nightWarmth( nightLampAims[ i ].w ) * lamp.w * nightFalloff( d, reach, 1.6 ) * nightLampShape( toward, nightLampAims[ i ].xy ) * forward;
	}
	for ( int i = 0; i < ${BEAM_SLOTS}; i ++ ) {
		if ( i >= nightBeamCount ) break;
		vec4 beam = nightBeams[ i ];
		vec4 aim = nightBeamAims[ i ];
		vec3 L = p - beam.xyz;
		float d = length( L );
		if ( d >= aim.z ) continue;
		vec3 toward = L / max( d, 1e-3 );
		float forward = 0.35 + 1.6 * pow( max( dot( view, - toward ), 0.0 ), 6.0 );
		sum += nightBeamColor * ( ${BEAM_AIR} * beam.w * nightFalloff( d, aim.z, 1.4 ) * nightBeamShape( toward, aim ) * forward );
	}
	return sum;
}
`;

// Added to a lit material after <lights_fragment_begin>: each lamp and beam becomes a direct light
// for the material's own BRDF (diffuse, and highlights on wet asphalt).
export const NIGHT_LIGHT_FRAGMENT = `
#if defined( RE_Direct )
	#ifdef NIGHT_FACADE
	if ( nightFacadeCount > 0 || nightBeamCount > 0 ) {
	#else
	if ( nightLampCount > 0 || nightBeamCount > 0 ) {
	#endif
		vec3 nightWorld = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
		mat3 nightView = mat3( viewMatrix );
		float nightUp = smoothstep( 0.7, 0.95, ( vec4( geometryNormal, 0.0 ) * viewMatrix ).y );
		#ifdef NIGHT_FACADE
		// Walls, trim, hedges and trunks: the nearest lamps only, seen further on their upright faces
		// (the tops of steps and hedges keep the ground's reach and throw). In glass a lamp across the
		// street is a soft sheen, not a point that blooms.
		#ifdef STANDARD
			PhysicalMaterial nightFacadeMaterial = material;
			nightFacadeMaterial.roughness = max( material.roughness, ${FACADE_ROUGHNESS.toFixed(2)} );
		#endif
		for ( int i = 0; i < ${FACADE_SLOTS}; i ++ ) {
			if ( i >= nightFacadeCount ) break;
			vec4 lamp = nightFacadeLamps[ i ];
			vec4 aim = nightFacadeAims[ i ];
			float reach = aim.z * mix( ${FACADE_REACH.toFixed(2)}, 1.0, nightUp );
			vec3 L = lamp.xyz - nightWorld;
			float d2 = dot( L, L );
			if ( d2 >= reach * reach ) continue;
			float d = sqrt( d2 );
			vec3 toLamp = L / max( d, 1e-3 );
			float shape = mix( nightFacadeShape( - toLamp, aim.xy ), nightLampShape( - toLamp, aim.xy ), nightUp );
			directLight.direction = nightView * toLamp;
			directLight.color = nightLampColor * nightWarmth( aim.w ) * ( lamp.w * nightFalloff( d, reach, 1.8 ) * shape );
			directLight.visible = true;
			#ifdef STANDARD
				RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, nightFacadeMaterial, reflectedLight );
			#else
				RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
			#endif
		}
		#else
		for ( int i = 0; i < ${LAMP_SLOTS}; i ++ ) {
			if ( i >= nightLampCount ) break;
			vec4 lamp = nightLamps[ i ];
			vec4 aim = nightLampAims[ i ];
			vec3 L = lamp.xyz - nightWorld;
			float d2 = dot( L, L );
			if ( d2 >= aim.z * aim.z ) continue;
			float d = sqrt( d2 );
			vec3 toLamp = L / max( d, 1e-3 );
			directLight.direction = nightView * toLamp;
			directLight.color = nightLampColor * nightWarmth( aim.w ) * ( lamp.w * nightFalloff( d, aim.z, 1.8 ) * nightLampShape( - toLamp, aim.xy ) );
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
		#endif
		for ( int i = 0; i < ${BEAM_SLOTS}; i ++ ) {
			if ( i >= nightBeamCount ) break;
			vec4 beam = nightBeams[ i ];
			vec4 aim = nightBeamAims[ i ];
			vec3 L = beam.xyz - nightWorld;
			float d2 = dot( L, L );
			if ( d2 >= aim.z * aim.z ) continue;
			float d = sqrt( d2 );
			vec3 toLamp = L / max( d, 1e-3 );
			float nightShare = 1.0;
			#ifdef EGO_SPOTLIGHTS
				// The driven car's real spot lights light this inside their cone; its beam here takes over
				// as their cone falls off (Three's spot attenuation, EGO_SPOT), so the surface is lit once
				// and keeps the beam the ground beside it takes past the spots' edge.
				if ( i == nightEgoBeam ) {
					vec3 spotAxis = normalize( vec3( aim.x * ${glslFloat(EGO_SPOT.ahead)}, mix( ${glslFloat(EGO_SPOT.aim.low)}, ${glslFloat(EGO_SPOT.aim.high)}, aim.w ) - beam.y, aim.y * ${glslFloat(EGO_SPOT.ahead)} ) );
					nightShare = 1.0 - smoothstep( ${Math.cos(EGO_SPOT.angle).toFixed(6)}, ${Math.cos(EGO_SPOT.angle * (1 - EGO_SPOT.penumbra)).toFixed(6)}, dot( - toLamp, spotAxis ) );
					if ( nightShare <= 0.0 ) continue;
				}
			#endif
			directLight.direction = nightView * toLamp;
			// (a beam skims the road, so the least tilt in its grain decides whether it faces the lamp. Grain that does
			// takes the floor below in full, so on ground that faces the lamp, grain turned a little away from it
			// darkens rather than going black)
			float facing = dot( geometryNormal, directLight.direction );
			float grain = nightUp * smoothstep( 0.0, 0.005, dot( nonPerturbedNormal, directLight.direction ) );
			vec3 beamNormal = normalize( geometryNormal + directLight.direction * ( grain * max( 0.0, ${GRAIN.lit} - facing ) ) );
			float graze = max( dot( beamNormal, directLight.direction ), 1e-3 );
			float lift = mix( 1.0, max( graze, ${GRAZE} ) / graze, nightUp ) * mix( 1.0, smoothstep( ${GRAIN.dark}, ${GRAIN.lit}, facing ), grain );
			float nearPool = 1.0 - smoothstep( 5.0, 22.0, d );
			float pool = nightFalloff( sqrt( d2 + 16.0 * nearPool ), aim.z, 1.6 ) * ( 1.0 - 0.32 * nearPool );
			directLight.color = nightBeamColor * ( beam.w * lift * pool * nightBeamShape( - toLamp, aim ) * nightShare );
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, beamNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
	}
#endif
`;

// Three's lights_fragment_begin with its point-light loop switched off: in materials lit by the
// lamps analytically, the few real point lights at the nearest lamps would light them twice.
export function withoutPointLights(chunk) {
  const guard = "#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )";
  return chunk.includes(guard) ? chunk.replace(guard, `${guard} && 0`) : chunk;
}

// Light a building wall, its trim and porch, a hedge or a tree trunk with the facade lamps
// (NIGHT_FACADE above): the nearest FACADE_LAMPS of the street lamps, seen further on upright
// faces, and the headlights of nearby traffic. On a weather surface (weather.js snowable) or a
// material that injects the night lights itself it only switches them to the facade lamps; on any
// other lit material it adds them, in place of the real point lights. By day the counts are zero
// and the loops are skipped. Call it once, where the material is made.
export function facadeLit(material) {
  if (material.userData.facadeLit) return material;
  material.userData.facadeLit = true;
  // (the driven car's own beams light it through its two real spot lights, which withoutPointLights
  // leaves on: EGO_SPOTLIGHTS takes that car's analytic beam only past their cone, where it would
  // otherwise light it a second time)
  material.defines = { ...material.defines, NIGHT_FACADE: "", EGO_SPOTLIGHTS: "" };
  const prev = material.onBeforeCompile;
  // (Three's own key is the hook's source, which would then be this one's for every material: key
  // such a material by its old hook. A material's own key stays, since the define above already
  // gives it a program of its own.)
  if (material.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey) {
    const key = `facade-lit-${prev.toString()}`;
    material.customProgramCacheKey = () => key;
  }
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    if (!shader.fragmentShader.includes("nightLampColor")) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${NIGHT_LIGHT_PARS}`)
        .replace(
          "#include <lights_fragment_begin>",
          `${withoutPointLights(THREE.ShaderChunk.lights_fragment_begin)}\n${NIGHT_LIGHT_FRAGMENT}`,
        );
    }
    Object.assign(shader.uniforms, nightLights);
  };
  material.needsUpdate = true;
  return material;
}

// Fill the beam slots from the headlights of nearby road vehicles, nearest the camera first (the
// driven car's own real spots light paint, walls and people). Call begin, add for each
// vehicle (the driven car too), then end.
export class HeadlightBeams {
  constructor(uniforms = nightLights) {
    this.uniforms = uniforms;
    this.egoBeam = uniforms.nightEgoBeam ?? { value: -1 };
    this.count = 0;
    this.on = 0;
    this.camera = new THREE.Vector3();
    this.distances = new Float32Array(BEAM_SLOTS);
  }

  begin(camera, lightsOn) {
    this.on = Number.isFinite(lightsOn) ? Math.max(0, Math.min(1, lightsOn)) : 0;
    this.count = 0;
    this.egoBeam.value = -1;
    camera?.getWorldPosition(this.camera);
  }

  add = (pose, ego = false) => {
    if (this.on <= 0.02 || !pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return;
    const psi = Number.isFinite(pose.psi) ? pose.psi : 0;
    const length = pose.spec?.length > 0 ? pose.spec.length : 4.5;
    // the lamps sit at the front of the car, a little above the bumper
    const nose = length - (pose.spec?.rearOverhang ?? 0.9);
    const x = pose.x + Math.cos(psi) * nose,
      z = -(pose.y + Math.sin(psi) * nose);
    const distance = Math.hypot(x - this.camera.x, z - this.camera.z);
    if (distance >= BEAM_SEEN_M) return;
    let slot = this.count;
    if (slot === BEAM_SLOTS) {
      slot = 0;
      for (let j = 1; j < BEAM_SLOTS; j++) if (this.distances[j] > this.distances[slot]) slot = j;
      if (distance >= this.distances[slot]) return;
    } else this.count++;
    if (ego) this.egoBeam.value = slot;
    else if (slot === this.egoBeam.value) this.egoBeam.value = -1;
    this.distances[slot] = distance;
    const beam = pose.highBeam ? BEAM.high : BEAM.low;
    const fade = Math.min(1, (BEAM_SEEN_M - distance) / BEAM_FADE_M);
    const p = this.uniforms.nightBeams.value,
      a = this.uniforms.nightBeamAims.value,
      i = slot * 4;
    p[i] = x;
    p[i + 1] = 0.72;
    p[i + 2] = z;
    p[i + 3] = beam.intensity * this.on * fade;
    a[i] = Math.cos(psi);
    a[i + 1] = -Math.sin(psi);
    a[i + 2] = beam.range;
    a[i + 3] = pose.highBeam ? 1 : 0;
  };

  end() {
    this.uniforms.nightBeamCount.value = this.count;
  }
}

// The driven car's headlight beams seen in the air: two open cones from its lamp lenses, drawn
// additively and faded toward their silhouettes, their far ends and the ground, so they read as
// light in mist, rain or snow at night and vanish in clear air. One draw.
export const CONE = { length: 24, radius: 4.2, tilt: -0.045 };
export function beamCones(lamp) {
  const cones = [-lamp.z, lamp.z].map((z) =>
    new THREE.ConeGeometry(CONE.radius, CONE.length, 20, 6, true)
      .translate(0, -CONE.length / 2, 0)
      .rotateZ(Math.PI / 2 + CONE.tilt)
      .translate(lamp.x, lamp.y, z),
  );
  const geometry = mergeGeometries(cones, false);
  for (const cone of cones) cone.dispose();
  const material = new THREE.ShaderMaterial({
    uniforms: { beamStrength: { value: 0 }, beamColor: nightLights.nightBeamColor },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying float vAlong;
      varying float vFacing;
      varying float vHeight;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vFacing = abs(dot(n, normalize(-mv.xyz)));
        vAlong = 1.0 - uv.y;
        vHeight = (modelMatrix * vec4(position, 1.0)).y;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float beamStrength;
      uniform vec3 beamColor;
      varying float vAlong;
      varying float vFacing;
      varying float vHeight;
      void main() {
        // MSAA can extrapolate past a cone edge. A negative pow base
        // leaves NaNs that spread through the wet road's reflection.
        float remaining = max(1.0 - vAlong, 0.0);
        float body = pow(max(vFacing, 0.0), 1.6) * smoothstep(0.0, 0.06, vAlong) * remaining * remaining;
        float glow = body * smoothstep(0.0, 0.5, vHeight) * beamStrength;
        gl_FragColor = vec4(beamColor * glow, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "headlight-beams";
  mesh.renderOrder = 6;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = false;
  return mesh;
}

// Show the driven car's beams as bright as the air shows them (lighting.mist), at night or with
// the lights on in poor weather; high beams reach further and shine brighter.
export function syncBeamCones(mesh, lightsOn, highBeam = false) {
  const u = mesh?.userData;
  if (!u?.body || !u.headlampPosition) return null;
  if (!u.beamCones) {
    u.beamCones = beamCones(u.headlampPosition);
    u.body.add(u.beamCones);
  }
  const on = Number.isFinite(lightsOn) ? Math.max(0, Math.min(1, lightsOn)) : 0;
  const strength = on * lighting.mist.value * (0.15 + 0.85 * lighting.night.value) * (highBeam ? 0.16 : 0.1);
  const cones = u.beamCones;
  cones.visible = strength > 0.002;
  cones.material.uniforms.beamStrength.value = strength;
  // a high beam reaches further and climbs a little higher
  const lamp = u.headlampPosition;
  cones.scale.set(highBeam ? 1.7 : 1, highBeam ? 1.15 : 1, 1);
  cones.position.set(lamp.x * (1 - cones.scale.x), lamp.y * (1 - cones.scale.y), 0);
  return cones;
}
