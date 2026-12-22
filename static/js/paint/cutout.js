// The mip chain of an alpha-tested picture (leaves, needles, the yards' atlas), worked out from its pixels alone,
// so the page's paint worker can build it too (render/paint-ahead.js). render/textures.js levelsTexture makes the
// texture from it.

// Three's shadow pass tests alpha-to-coverage materials at 0.5, so the leaves use the same cutoff.
export const LEAF_CUTOFF = 0.5;

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearByByte = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const toSRGB = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
// The sRGB byte of a linear value from 0 to 1, without a power for every texel: the lowest byte of its 4096th,
// then up past each value where the rounding turns.
const byteOf = (c) => Math.round(toSRGB(c) * 255);
const lowestByte = Uint8Array.from({ length: 4097 }, (_, i) => byteOf(i / 4096));
const turns = Float64Array.from({ length: 256 }, (_, byte) => {
  // (the first value of the next byte, to the last bit of a double)
  let low = 0,
    high = 2;
  for (let k = 0; k < 64; k++) {
    const mid = (low + high) / 2;
    if (byteOf(mid) > byte) high = mid;
    else low = mid;
  }
  return high;
});
const srgbByte = (c) => {
  let byte = lowestByte[Math.floor(c * 4096)];
  while (c >= turns[byte]) byte++;
  return byte;
};

// Mip levels for an alpha-tested texture, built by hand because the GPU's own chain fails it in two
// ways. Transparent canvas texels are black, so filtering darkens every leaf edge and whole distant
// crowns. And box-filtered alpha drops below the alpha-test cutoff as levels shrink, so foliage
// thins out and sparkles with distance. Here colour is averaged with alpha weights and pushed back
// into transparent texels from the coarser levels, and each level's alpha is rescaled so the same
// share of texels passes the cutoff as at full size (alpha-coverage-preserving mipmaps).
// `image`: { data, width, height } (RGBA bytes); the levels, from the full size down: [{ data, width, height }].
export function cutoutLevels(image, cutoff) {
  const pyramid = [];
  let w = image.width,
    h = image.height;
  let rgb = new Float32Array(w * h * 3),
    alpha = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = image.data[i * 4 + 3] / 255;
    alpha[i] = a;
    for (let k = 0; k < 3; k++) rgb[i * 3 + k] = linearByByte[image.data[i * 4 + k]] * a; // premultiplied
  }
  pyramid.push({ w, h, rgb, alpha });
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1),
      nh = Math.max(1, h >> 1);
    const nrgb = new Float32Array(nw * nh * 3),
      nalpha = new Float32Array(nw * nh);
    // (an even level halves: each texel is a quarter of four, summed in single precision as below)
    const halves = w === nw * 2 && h === nh * 2;
    const quarter = (from, i, step) =>
      Math.fround(
        Math.fround(Math.fround(from[i] * 0.25 + from[i + step] * 0.25) + from[i + w * step] * 0.25) +
          from[i + (w + 1) * step] * 0.25,
      );
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        const o = y * nw + x;
        if (halves) {
          const i = y * 2 * w + x * 2;
          nalpha[o] = quarter(alpha, i, 1);
          for (let k = 0; k < 3; k++) nrgb[o * 3 + k] = quarter(rgb, i * 3 + k, 3);
          continue;
        }
        // The mip dimensions round down. Area weighting includes the last row and column
        // when either dimension is odd, and gives the surviving axis full weight for 1D tiles.
        const left = (x * w) / nw,
          right = ((x + 1) * w) / nw,
          top = (y * h) / nh,
          bottom = ((y + 1) * h) / nh;
        const area = (right - left) * (bottom - top);
        for (let sy = Math.floor(top); sy < Math.ceil(bottom); sy++)
          for (let sx = Math.floor(left); sx < Math.ceil(right); sx++) {
            const weight =
              ((Math.min(sx + 1, right) - Math.max(sx, left)) * (Math.min(sy + 1, bottom) - Math.max(sy, top))) / area;
            const i = sy * w + sx;
            nalpha[o] += alpha[i] * weight;
            for (let k = 0; k < 3; k++) nrgb[o * 3 + k] += rgb[i * 3 + k] * weight;
          }
      }
    w = nw;
    h = nh;
    rgb = nrgb;
    alpha = nalpha;
    pyramid.push({ w, h, rgb, alpha });
  }
  const coverage = (a, s) => {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] * s >= cutoff) n++;
    return n / a.length;
  };
  const target = coverage(pyramid[0].alpha, 1);
  // straight (unpremultiplied) colour, falling back to the coarser level where a texel is empty
  let coarser = null;
  const levels = new Array(pyramid.length);
  for (let l = pyramid.length - 1; l >= 0; l--) {
    const { w: lw, h: lh, rgb: lrgb, alpha: la } = pyramid[l];
    const color = new Float32Array(lw * lh * 3);
    for (let y = 0; y < lh; y++)
      for (let x = 0; x < lw; x++) {
        const i = y * lw + x;
        const c = coarser ? (Math.floor((y * coarser.h) / lh) * coarser.w + Math.floor((x * coarser.w) / lw)) * 3 : -1;
        for (let k = 0; k < 3; k++)
          color[i * 3 + k] = la[i] > 1e-3 ? lrgb[i * 3 + k] / la[i] : c >= 0 ? coarser.color[c + k] : 0;
      }
    coarser = { w: lw, h: lh, color };
    let hi = 1;
    const unscaled = l > 0 ? coverage(la, 1) : target;
    if (unscaled !== target) {
      let lo = unscaled > target ? 0 : 1;
      hi = unscaled > target ? 1 : 16;
      for (let it = 0; it < 18; it++) {
        const mid = (lo + hi) / 2;
        if (coverage(la, mid) < target) lo = mid;
        else hi = mid;
      }
      if (target - coverage(la, lo) < coverage(la, hi) - target) hi = lo; // the nearer of the two
    }
    const data = new Uint8Array(lw * lh * 4);
    for (let i = 0; i < lw * lh; i++) {
      for (let k = 0; k < 3; k++) data[i * 4 + k] = srgbByte(Math.min(1, color[i * 3 + k]));
      data[i * 4 + 3] = Math.round(Math.min(1, la[i] * hi) * 255);
    }
    levels[l] = { data, width: lw, height: lh };
  }
  return levels;
}
