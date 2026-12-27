// Fog and a material's own patch can share a fragment shader, so each needs distinct names.
export const shaderNoise = (prefix) => `
float ${prefix}Hash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
float ${prefix}Noise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( ${prefix}Hash( i ), ${prefix}Hash( i + vec2( 1.0, 0.0 ) ), f.x ),
              mix( ${prefix}Hash( i + vec2( 0.0, 1.0 ) ), ${prefix}Hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}`;
