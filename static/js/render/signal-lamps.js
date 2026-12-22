import * as THREE from "three";
import { glowTexture } from "./textures.js";

const signalAttributes = `
  attribute vec3 signalColor;
  attribute float signalStrength;
  varying vec3 vSignalColor;
`;

export function signalLensMaterial({ texturedFace = false, colorLens = false, texture = null, ...surface }) {
  const material = new THREE.MeshStandardMaterial({
    ...surface,
    map: texturedFace ? texture : null,
    emissiveMap: texture,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `${signalAttributes}
      varying float vSignalStrength;
      ${shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vSignalColor = signalColor;
        vSignalStrength = signalStrength;`,
      )}`;
    shader.fragmentShader = `
      varying vec3 vSignalColor;
      varying float vSignalStrength;
      ${shader.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        `totalEmissiveRadiance = vSignalColor * vSignalStrength;
        #include <emissivemap_fragment>`,
      )}`;
    if (colorLens) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (vSignalStrength > 1.0) diffuseColor.rgb = vSignalColor;`,
      );
    }
    if (texturedFace) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (vSignalStrength < 0.0) discard;`,
      );
    }
  };
  material.customProgramCacheKey = () =>
    colorLens ? "colored-signal-lens" : texturedFace ? "pedestrian-signal-face" : "signal-arrow";
  return material;
}

// Fog mixes its own colour into what it hides, so a glow, which adds light, adds a disc of that colour. The disc
// shows where a far signal or car is. All white, it would hide which signal is lit and make a tail lamp pass for a
// headlamp, so it takes the lamp's hue round a pale core, which keeps it bright for eyes that see little red or
// green. FOG_DISC is the fog's share of a pixel, lampFogHue its tint where the glow is `a` strong.
const LAMP_FOG_PARS = `
vec3 lampFogHue( vec3 lamp, float a ) {
	vec3 hue = lamp / max( 0.001, max( lamp.r, max( lamp.g, lamp.b ) ) );
	return mix( hue, vec3( 1.0 ), 0.75 * smoothstep( 0.3, 0.7, a ) );
}`;
const FOG_DISC = `
#ifdef USE_FOG
	vec3 disc = fogColor * fogFactor;
#else
	vec3 disc = vec3( 0.0 );
#endif`;

// A glow drawn as a sprite of its own, its fog tinted the same way.
export function glowSprite(options = {}) {
  const material = new THREE.SpriteMaterial({
    map: glowTexture(),
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    ...options,
  });
  material.onBeforeCompile = tintSpriteFog;
  return new THREE.Sprite(material);
}
function tintSpriteFog(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>${LAMP_FOG_PARS}`)
    .replace(
      "#include <fog_fragment>",
      `#include <fog_fragment>${FOG_DISC}
gl_FragColor.rgb += disc * ( lampFogHue( diffuse, diffuseColor.a ) - 1.0 );`,
    );
}

// Light added to pale fog hardly shows, least of all to eyes that see little red or green. Where fog hides much of a
// lamp, its glow covers part of the fog with the lamp's own deep colour. Red, a dark colour, is a solid disc: darker
// than the fog by day and lighter after dark. Amber and green keep a bright core and by day wear a rim, as if the
// lamp's housing showed round them. Low blends in the display's colours, the others in light before the tone curve.
const LAMP_THROUGH_FOG = `
gl_FragColor = vec4( gl_FragColor.rgb * gl_FragColor.a, 0.0 );
#ifdef USE_FOG
	vec3 hue = vSignalColor / max( 0.001, max( vSignalColor.r, max( vSignalColor.g, vSignalColor.b ) ) );
	float vivid = smoothstep( 0.7, 0.9, 1.0 - min( hue.r, min( hue.g, hue.b ) ) );
	float redness = smoothstep( 0.7, 0.9, hue.r - max( hue.g, hue.b ) );
	float deep = mix( 0.58, 0.7, hue.r );
	float pale = dot( fogColor, vec3( 0.2126, 0.7152, 0.0722 ) );
	#ifdef TONE_MAPPING
		float day = smoothstep( 0.4, 0.7, pale );
		vec3 solid = mix( vec3( 1.0, 0.22, 0.16 ), vec3( 0.85, 0.04, 0.03 ), day );
		vec3 rim = pow( hue, vec3( 0.4545 ) ) * deep;
	#else
		float day = smoothstep( 0.16, 0.45, pale );
		vec3 solid = pale * mix( vec3( 10.0, 0.8, 0.5 ), vec3( 1.0, 0.03, 0.02 ), day );
		vec3 rim = pale * hue * deep * deep;
	#endif
	float a = diffuseColor.a;
	float covers = mix( 0.85 * vivid * day * smoothstep( 0.05, 0.2, a ) * ( 1.0 - smoothstep( 0.35, 0.6, a ) ),
		smoothstep( 0.05, 0.5, a ), redness );
	covers *= clamp( vSignalStrength, 0.0, 1.0 ) * smoothstep( 0.25, 0.55, fogFactor );
	gl_FragColor = vec4( mix( gl_FragColor.rgb, mix( rim, solid, redness ), covers ), covers );
#endif`;

// Glows drawn as camera-facing quads. `signalStrength` is how far on each is: 0 leaves the screen. It scales the
// colour on the display, after Low's tone curve, which would lift a faint glow drawn as a dim colour. Round a wide
// glow (head-glare.js) the fog's disc would be a ghost: a glow whose strength is negative only dims.
export function signalGlowMaterial() {
  const material = new THREE.MeshBasicMaterial({
    map: glowTexture(),
    // (light added to what is behind it, but for the share it covers, the shader's alpha: LAMP_THROUGH_FOG)
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `${signalAttributes}
      varying float vSignalStrength;
      ${shader.vertexShader.replace(
        "#include <project_vertex>",
        `// Place each quad in camera space so it faces the main and reflection cameras.
        vec4 mvPosition = modelViewMatrix * instanceMatrix[3];
        mvPosition.xy += position.xy * length(instanceMatrix[0].xyz);
        gl_Position = signalStrength != 0.0 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
        vSignalColor = signalColor;
        vSignalStrength = signalStrength;`,
      )}`;
    shader.fragmentShader = `
      varying vec3 vSignalColor;
      varying float vSignalStrength;
      ${LAMP_FOG_PARS}
      ${shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
        diffuseColor.rgb *= vSignalColor;`,
        )
        .replace(
          "#include <fog_fragment>",
          `#include <fog_fragment>${FOG_DISC}
        gl_FragColor.rgb = ( gl_FragColor.rgb - disc ) * abs( vSignalStrength )
          + disc * lampFogHue( vSignalColor, diffuseColor.a ) * step( 0.0, vSignalStrength );
        ${LAMP_THROUGH_FOG}`,
        )}`;
  };
  return material;
}

export class SignalBatch {
  constructor(name, geometry, material) {
    this.name = name;
    this.geometry = geometry;
    this.material = material;
    this.instances = [];
  }

  add(matrix, color, strength) {
    return this.instances.push({ matrix, color, strength }) - 1;
  }

  mount(group, receiveShadow = true) {
    const count = this.instances.length;
    if (!count) {
      this.geometry.dispose();
      this.material.dispose();
      return;
    }
    const colors = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.strengths = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute("signalColor", colors);
    this.geometry.setAttribute("signalStrength", this.strengths);
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, count);
    const tint = new THREE.Color();
    this.instances.forEach(({ matrix, color, strength }, index) => {
      mesh.setMatrixAt(index, matrix);
      tint.setHex(color);
      colors.setXYZ(index, tint.r, tint.g, tint.b);
      this.strengths.setX(index, strength);
    });
    this.instances.length = 0;
    mesh.name = this.name;
    mesh.receiveShadow = receiveShadow;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  }

  // Upload only the lamps that changed since the last draw: one range grows to cover every index
  // touched before the next upload (Three clears the ranges once it has uploaded them).
  setStrength(index, strength) {
    const strengths = this.strengths;
    if (!strengths || !(index >= 0 && index < strengths.count) || strengths.getX(index) === Math.fround(strength))
      return false;
    strengths.setX(index, strength);
    const [range] = strengths.updateRanges;
    if (!range) strengths.addUpdateRange(index, 1);
    else {
      const end = Math.max(range.start + range.count, index + 1);
      range.start = Math.min(range.start, index);
      range.count = end - range.start;
    }
    strengths.needsUpdate = true;
    return true;
  }
}
