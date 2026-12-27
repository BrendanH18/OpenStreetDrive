// Noise and the arithmetic of pixels, shared by the textures (render/textures.js) and the pictures a worker
// paints ahead of them (paint/pictures.js, render/paint-worker.js). It needs no Three.js, no canvas and no
// document, so the worker can load it, and gives the same numbers wherever it runs.

export function hash(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// The tree and yard atlases mix their seed differently from the tiled surfaces.
export function atlasHash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function atlasSequence(seed) {
  let n = 0;
  return () => atlasHash(++n, seed, 977);
}

// Tileable value noise; x, y in cells, wraps every `period` cells (across) and `periodY` (down).
export function valueNoise(x, y, period, seed, periodY = period) {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  const xf = x - xi,
    yf = y - yi;
  const u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf);
  const w = (a) => ((a % period) + period) % period;
  const wy = (a) => ((a % periodY) + periodY) % periodY;
  const a = hash(w(xi), wy(yi), seed),
    b = hash(w(xi + 1), wy(yi), seed);
  const c = hash(w(xi), wy(yi + 1), seed),
    d = hash(w(xi + 1), wy(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Fractal noise in [0, 1] at pixel (px, py) of an N-pixel tile, `period` cells across at the base octave.
export function fbm(px, py, N, period, octaves, seed) {
  let sum = 0,
    amp = 0.5,
    norm = 0,
    f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise((px / N) * period * f, (py / N) * period * f, period * f, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

// valueNoise over the pixels of an N-pixel tile, `across` by `down` cells. The cells and weights repeat
// along every row and column and the corners from cell to cell, so each is worked out once; the sums
// are valueNoise's own, so every value is too. `column` and `row` say where pixel p samples (its
// own place unless a tile stretches its noise).
const place = (p) => p;
export function tileValues(N, across, down, seed, column = place, row = place) {
  const corners = new Float64Array(across * down);
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) corners[y * across + x] = hash(x, y, seed);
  const axis = (cells, stride, at) => {
    const near = new Int32Array(N),
      far = new Int32Array(N),
      weight = new Float64Array(N);
    for (let p = 0; p < N; p++) {
      const c = (at(p) / N) * cells,
        cell = Math.floor(c),
        f = c - cell;
      near[p] = (((cell % cells) + cells) % cells) * stride;
      far[p] = ((((cell + 1) % cells) + cells) % cells) * stride;
      weight[p] = f * f * (3 - 2 * f);
    }
    return { near, far, weight };
  };
  const { near: left, far: right, weight: us } = axis(across, 1, column);
  const { near: top, far: bottom, weight: vs } = axis(down, across, row);
  return (px, py) => {
    const a = corners[top[py] + left[px]],
      b = corners[top[py] + right[px]],
      c = corners[bottom[py] + left[px]],
      d = corners[bottom[py] + right[px]],
      u = us[px],
      v = vs[py];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

// fbm over the pixels of a tile, from tileValues (each octave doubles the cells, which is exact).
export function tileNoise(N, period, octaves, seed, column, row) {
  const layers = Array.from({ length: octaves }, (_, o) =>
    tileValues(N, period * 2 ** o, period * 2 ** o, seed + o * 31, column, row),
  );
  let norm = 0;
  for (let o = 0; o < octaves; o++) norm += 0.5 ** (o + 1);
  return (px, py) => {
    let sum = 0,
      amp = 0.5;
    for (let o = 0; o < octaves; o++) {
      sum += amp * layers[o](px, py);
      amp *= 0.5;
    }
    return sum / norm;
  };
}

export const clamp255 = (v) => Math.max(0, Math.min(255, v));
export const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Every pixel of a size × size picture from fn(px, py) -> [r, g, b] or [r, g, b, a] (0..255), as a canvas's
// ImageData holds them (clamped and rounded): render/textures.js puts them on a canvas.
export function paintPixels(size, fn) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const i = (y * size + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  return data;
}

// Tangent-space normals (OpenGL convention: +y runs up the texture) as RGBA bytes in upload order
// (row 0 at v = 0) from a height field in canvas rows. `scale` converts a height unit into pixels
// (pixels per meter for heights in meters), so slopes come out physically right.
export function normalMapData(height, width, rows, scale = 1) {
  if (!(width > 0 && rows > 0) || height?.length !== width * rows) throw new Error("normalMapData: size mismatch");
  const k = Number.isFinite(scale) ? scale : 1;
  const out = new Uint8Array(width * rows * 4);
  for (let r = 0; r < rows; r++) {
    const y = rows - 1 - r; // upload row r is canvas row y
    const here = y * width,
      above = ((y + rows - 1) % rows) * width,
      below = ((y + 1) % rows) * width;
    let i = r * width * 4;
    for (let x = 0; x < width; x++, i += 4) {
      const du = (height[here + (x + 1 === width ? 0 : x + 1)] - height[here + (x ? x - 1 : width - 1)]) * 0.5 * k;
      const dv = (height[above + x] - height[below + x]) * 0.5 * k; // canvas y runs down, v runs up
      out[i + 3] = 255;
      if (du === 0 && dv === 0) {
        out[i] = out[i + 1] = 128; // (level, as most of a wall is)
        out[i + 2] = 255;
        continue;
      }
      const l = Math.sqrt(du * du + dv * dv + 1) || 1;
      out[i] = Math.round((-du / l) * 127.5 + 127.5);
      out[i + 1] = Math.round((-dv / l) * 127.5 + 127.5);
      out[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
    }
  }
  return out;
}
