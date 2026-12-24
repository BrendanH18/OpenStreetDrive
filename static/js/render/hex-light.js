// A colour's red, green and blue as light, and colours mixed as light: THREE.Color's arithmetic, for what is built
// where there is no Three.js (car-parts.js, person-shape.js).

const toLight = (c) => (c < 0.04045 ? c * 0.0773993808 : (c * 0.9478672986 + 0.0521327014) ** 2.4);
const toByte = (c) => {
  const s = c < 0.0031308 ? c * 12.92 : 1.055 * c ** 0.41666 - 0.055;
  return Math.round(Math.max(0, Math.min(255, s * 255)));
};

export const lightOf = (hex) => [
  toLight(((hex >> 16) & 255) / 255),
  toLight(((hex >> 8) & 255) / 255),
  toLight((hex & 255) / 255),
];

export const mixLight = (a, b, t) => a.map((c, i) => c + (b[i] - c) * t);

// `a` some of the way to `b`, as a hex colour again.
export function mixHex(a, b, t) {
  const [red, green, blue] = mixLight(lightOf(a), lightOf(b), t).map(toByte);
  return red * 65536 + green * 256 + blue;
}
