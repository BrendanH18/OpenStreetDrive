// The one material every person is drawn with. The vertex colour's alpha says what a surface is made of
// (person-shape.js KIND), so skin, wool, denim, rainwear and reflective tape differ in one draw. Folds,
// quilting and knitting are bumps worked out from where the cloth lies on the body, so they stay with it as
// it moves; they fade out a few metres away.
//
// After dark people take the street lamps and the headlights of traffic as the walls do (night-lights.js
// facadeLit) and the driven car's own beams through its two spot lights. Reflective tape sends light back.
import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { lighting } from "./atmosphere.js";
import { BEAM, facadeLit } from "./night-lights.js";

const PARS = `
varying vec3 vBind;
uniform float personNight;
uniform float personDamp;
float personHash( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
float personNoise( vec3 p ) {
	vec3 i = floor( p ), f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	vec4 low = vec4( personHash( i ), personHash( i + vec3( 1, 0, 0 ) ), personHash( i + vec3( 0, 1, 0 ) ), personHash( i + vec3( 1, 1, 0 ) ) );
	vec4 high = vec4( personHash( i + vec3( 0, 0, 1 ) ), personHash( i + vec3( 1, 0, 1 ) ), personHash( i + vec3( 0, 1, 1 ) ), personHash( i + vec3( 1, 1, 1 ) ) );
	vec4 a = mix( low, high, f.z );
	return mix( mix( a.x, a.y, f.x ), mix( a.z, a.w, f.x ), f.y );
}
// Bands along \`at\`, \`every\` metres, that blur to their average when they are finer than the pixels.
float personBand( float at, float every, float share ) {
	float w = max( fwidth( at ) / every, 1e-4 );
	float d = abs( fract( at / every ) - 0.5 ) * 2.0;
	return mix( 1.0 - smoothstep( share - w, share + w, d ), share, smoothstep( 0.4, 1.2, w ) );
}
vec3 personBump( vec3 at, vec3 n, float h ) {
	vec3 sx = dFdx( at ), sy = dFdy( at );
	vec3 r1 = cross( sy, n ), r2 = cross( n, sx );
	float det = dot( sx, r1 );
	return normalize( abs( det ) * n - sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 ) );
}
`;

// (kinds as person-shape.js numbers them: 1 a lit screen, 2 eyes, 3 tape, 4 rubber, 5 leather, 6 hair,
// 7 skin, 8 quilted, 9 knitted, 10 denim, 11 striped, 12 checked, 13 plain cloth)
const COLOR = `
float personKind = 13.0;
#if defined( USE_COLOR_ALPHA )
	personKind = floor( vColor.a * 12.75 + 0.5 );
#endif
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	diffuseColor.rgb *= vColor.rgb;
#endif
float personAway = length( vViewPosition );
float personSheen = 1.0;
if ( personKind > 3.5 && ( personKind < 6.5 || personKind > 7.5 ) ) {
	// (a hi-vis vest, a yellow raincoat and other vivid cloth stay as bright)
	float vivid = max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) ) - min( diffuseColor.r, min( diffuseColor.g, diffuseColor.b ) );
	float far = smoothstep( 40.0, 55.0, personAway );
	float damp = mix( 0.6, 1.0, smoothstep( 10.0, 30.0, personAway ) ) + 0.24 * far;
	float keeps = mix( 1.0, personDamp, damp );
	if ( personKind < 4.5 ) keeps = mix( 1.0, keeps, 0.6 );
	diffuseColor.rgb *= mix( mix( keeps, 1.0, smoothstep( 0.5, 0.75, vivid ) ), 1.0, personNight );
	if ( personDamp < 1.0 ) personSheen = mix( 1.0 - 0.8 * far, 1.0, personNight );
}
float personNear = 1.0 - smoothstep( 7.0, 18.0, personAway );
float personFold = 0.0;
if ( personKind > 10.5 && personKind < 12.5 ) {
	float lightCloth = smoothstep( 0.18, 0.32, dot( diffuseColor.rgb, vec3( 0.3, 0.6, 0.1 ) ) );
	vec3 other = mix( mix( diffuseColor.rgb, vec3( 0.72, 0.7, 0.66 ), 0.8 ), diffuseColor.rgb * 0.28, lightCloth );
	if ( personKind < 11.5 ) diffuseColor.rgb = mix( diffuseColor.rgb, other, personBand( vBind.y, 0.085, 0.42 ) );
	else {
		float around = vBind.z + vBind.x * 0.7;
		diffuseColor.rgb *= 1.0 - 0.45 * personBand( vBind.y, 0.09, 0.45 );
		diffuseColor.rgb *= 1.0 - 0.45 * personBand( around, 0.09, 0.45 );
		diffuseColor.rgb = mix( diffuseColor.rgb, other, 0.5 * max( personBand( vBind.y + 0.045, 0.09, 0.08 ), personBand( around + 0.045, 0.09, 0.08 ) ) );
	}
}
if ( personKind > 9.5 && personKind < 10.5 ) {
	// denim, worn pale down the front of the thigh and over the knee
	float worn = smoothstep( 0.36, 0.6, vBind.y ) * ( 1.0 - smoothstep( 0.72, 0.86, vBind.y ) ) * smoothstep( 0.0, 0.06, vBind.x );
	diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 1.7 + 0.015, 0.55 * worn );
}
if ( personNear > 0.0 ) {
	if ( personKind > 7.5 || ( personKind > 3.5 && personKind < 4.5 ) ) {
		float fold = personNoise( vec3( vBind.x * 13.0, vBind.y * 6.0 + vBind.x * 4.0, vBind.z * 13.0 ) );
		float crease = personNoise( vec3( vBind.x * 31.0 + 7.0, vBind.y * 17.0, vBind.z * 31.0 ) );
		personFold = 0.011 * fold + 0.0035 * crease;
		diffuseColor.rgb *= 1.0 + 0.14 * personNear * ( fold - 0.5 ) + 0.08 * personNear * ( crease - 0.5 );
		if ( personKind > 7.5 && personKind < 8.5 ) {
			float quilt = abs( sin( vBind.y * 41.9 ) );
			personFold = 0.4 * personFold + 0.0085 * sqrt( quilt );
			diffuseColor.rgb *= 1.0 - 0.3 * personNear * ( 1.0 - smoothstep( 0.0, 0.3, quilt ) );
		}
		if ( personKind > 8.5 && personKind < 9.5 ) {
			float close = 1.0 - smoothstep( 2.0, 5.0, personAway );
			float ribs = sin( ( vBind.z + vBind.x ) * 420.0 );
			personFold += 0.0006 * close * ribs;
			diffuseColor.rgb *= 1.0 + 0.09 * close * ribs;
		}
	} else if ( personKind > 5.5 && personKind < 6.5 ) {
		float strands = personNoise( vec3( vBind.x * 110.0, vBind.y * 14.0, vBind.z * 110.0 ) );
		personFold = 0.0022 * strands;
		diffuseColor.rgb *= 1.0 + 0.5 * personNear * ( strands - 0.5 );
	}
}
`;

const ROUGHNESS = `
#include <roughnessmap_fragment>
if ( personKind < 1.5 ) roughnessFactor = 0.4;
else if ( personKind < 2.5 ) roughnessFactor = 0.12;
else if ( personKind < 3.5 ) roughnessFactor = 0.5;
else if ( personKind < 4.5 ) roughnessFactor = 0.36;
else if ( personKind < 5.5 ) roughnessFactor = 0.5;
else if ( personKind < 6.5 ) roughnessFactor = 0.56;
else if ( personKind < 7.5 ) roughnessFactor = 0.6;
else if ( personKind < 8.5 ) roughnessFactor = 0.62;
`;

const NORMAL = `
#include <normal_fragment_maps>
if ( personFold > 0.0 ) normal = personBump( - vViewPosition, normal, personFold * personNear );
`;

const LIGHT = `
#include <lights_fragment_end>
reflectedLight.directSpecular *= personSheen;
reflectedLight.indirectSpecular *= personSheen;
if ( personKind < 1.5 ) totalEmissiveRadiance += diffuseColor.rgb * mix( 0.2, 0.8, personNight );
`;

// The driven car's dipped beams throw their brightest light just under their cut-off, so that someone a long
// way down the road is lit nearly as well as the road close by: legs and coat, and the face only dimly. The
// spot lights that stand for them fall away evenly and leave a person 45 m ahead, where the simulation says a
// driver sees them (sim/visibility.js), as dark as the street. This is the difference, from about 12 m on.
// Its strength is measured, not judged by eye (scripts/people_shots.py --measure): more where rain, fog or
// falling snow takes some of it away. By day a beam adds nothing to see by, and would only lift a dark coat
// toward the snow or the fog behind it.
const BEAMS = { dry: 1.2, rain: 2.4, fog: 5, snow: 3.6 };
const personBeam = { value: BEAMS.dry };
// Damp cloth is darker. By day that is what shows a person against a wet street or pale fog, so this too is
// measured: how much of its colour cloth keeps down the road (close by it is less damp; past 40 m it is
// more so, and mirrors less of the pale sky).
const DAMP = { rain: 0.3, fog: 0.34 };
const personDamp = { value: 1 };
export function setPersonWeather(weather) {
  personBeam.value = BEAMS[weather] ?? BEAMS.dry;
  personDamp.value = DAMP[weather] ?? 1;
}
const BEAM_PARS = `
#ifdef EGO_SPOTLIGHTS
uniform float personBeamGain;
vec3 personBeam( vec3 at, vec3 n ) {
	if ( nightEgoBeam < 0 ) return vec3( 0.0 );
	vec4 lamp = nightBeams[ nightEgoBeam ], aim = nightBeamAims[ nightEgoBeam ];
	vec3 away = ( ( vec4( at, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz - lamp.xyz;
	float d = length( away );
	away /= max( d, 1e-3 );
	float reach = smoothstep( 12.0, 34.0, d ) * ( 1.0 - smoothstep( 0.75, 1.1, d / aim.z ) );
	float facing = 0.4 + 0.6 * saturate( - dot( n, mat3( viewMatrix ) * away ) );
	return nightBeamColor * ( personNight * personBeamGain * lamp.w / ${BEAM.low.intensity.toFixed(1)} * reach * facing * nightBeamShape( away, aim ) );
}
#endif
`;

// A little skylight wraps round faces, hands and clothes, more after dark, so the side away from a lamp
// still reads. It follows the scene's own light and fades into the fog with everything else.
const OPAQUE = `
#ifdef EGO_SPOTLIGHTS
	outgoingLight += diffuseColor.rgb * personBeam( geometryPosition, geometryNormal ) * ( personKind > 2.5 && personKind < 3.5 ? 5.0 : 1.0 );
#endif
#if NUM_HEMI_LIGHTS > 0
	float personEdge = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
	vec3 personWrap = hemisphereLights[ 0 ].skyColor * mix( 0.025, 0.1, personNight );
	outgoingLight += diffuseColor.rgb * personWrap * ( 0.7 + personEdge * personEdge );
#endif
if ( personKind > 2.5 && personKind < 3.5 ) outgoingLight += reflectedLight.directDiffuse * 5.0 * personNight;
#include <opaque_fragment>
`;

export const personMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
personMaterial.name = "person";
personMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.personNight = lighting.night;
  shader.uniforms.personBeamGain = personBeam;
  shader.uniforms.personDamp = personDamp;
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vBind;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBind = position;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${PARS}${BEAM_PARS}`)
    .replace("#include <color_fragment>", COLOR)
    .replace("#include <roughnessmap_fragment>", ROUGHNESS)
    .replace("#include <normal_fragment_maps>", NORMAL)
    .replace("#include <lights_fragment_end>", LIGHT)
    .replace("#include <opaque_fragment>", OPAQUE);
};
facadeLit(personMaterial);
shareActorResources([personMaterial]);
