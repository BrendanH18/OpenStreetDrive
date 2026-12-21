// The yards' picture atlas (render/yard-kit.js): every plant, fence and wall picture of the pieces, in greys their
// shapes tint. Plain pixels, so it needs no canvas, no Three.js and no document: a worker paints it while the page
// fetches the map (paint/pictures.js, render/paint-worker.js), or the yards paint it in steps.

export const CELL = 128,
  ATLAS = 512;
// [column, row, columns] of each picture, rows counted from the bottom.
export const PICTURES = {
  plain: [0, 0, 1],
  wood: [1, 0, 1],
  stone: [2, 0, 2],
  brick: [0, 1, 2],
  leafy: [2, 1, 1],
  blades: [3, 1, 1],
  sprig: [0, 2, 1],
  bloom: [1, 2, 1],
  spike: [2, 2, 1],
  broad: [3, 2, 1],
  pickets: [0, 3, 1],
  bars: [1, 3, 1],
  link: [2, 3, 1],
  daisy: [3, 3, 1],
};

export const hash = (x, y, seed) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const noise = (x, y, seed) => {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = smooth(0, 1, x - i),
    v = smooth(0, 1, y - j);
  const a = hash(i, j, seed) * (1 - u) + hash(i + 1, j, seed) * u;
  const b = hash(i, j + 1, seed) * (1 - u) + hash(i + 1, j + 1, seed) * u;
  return a * (1 - v) + b * v;
};
// A repeatable sequence for laying out leaves and petals.
function sequence(seed) {
  let n = 0;
  return () => hash(++n, seed, 977);
}

// The atlas as plain pixels, greys that the shapes tint, so it needs no canvas. In steps (slices.js).
export function* atlasSteps() {
  const data = new Uint8ClampedArray(ATLAS * ATLAS * 4);
  const at = (name) => PICTURES[name];
  const put = (px, py, red, green, blue, a) => {
    const i = (py * ATLAS + px) * 4;
    const k = a / 255;
    data[i] = data[i] * (1 - k) + red * k;
    data[i + 1] = data[i + 1] * (1 - k) + green * k;
    data[i + 2] = data[i + 2] * (1 - k) + blue * k;
    data[i + 3] = Math.max(data[i + 3], a);
  };
  const solid = (name, fn) => {
    const [col, row, cols] = at(name);
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL * cols; x++) {
        const v = fn(x, y);
        if (typeof v === "number") put(col * CELL + x, row * CELL + y, v, v, v, 255);
        else put(col * CELL + x, row * CELL + y, v[0], v[1], v[2], 255);
      }
  };
  // An ellipse (a leaf or petal) with a vein of shade, kept inside its own picture.
  const leaf = (name, cx, cy, angle, long, wide, color, shade = 0.25) => {
    const [col, row] = at(name);
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const r = Math.ceil(long + 1);
    for (let y = Math.max(1, Math.floor(cy - r)); y <= Math.min(CELL - 2, cy + r); y++)
      for (let x = Math.max(1, Math.floor(cx - r)); x <= Math.min(CELL - 2, cx + r); x++) {
        const u = ((x - cx) * c + (y - cy) * s) / long,
          v = ((y - cy) * c - (x - cx) * s) / wide;
        // (pointed at both ends)
        if (Math.abs(u) >= 1 || Math.abs(v) >= 1) continue;
        const a = smooth(0, 0.28, 1 - Math.abs(u) ** 2.2 - Math.abs(v) ** 1.6);
        if (a <= 0) continue;
        const k = 1 - shade * Math.max(0, v) - 0.12 * (1 - smooth(0, 0.3, Math.abs(v)));
        put(col * CELL + x, row * CELL + y, color[0] * k, color[1] * k, color[2] * k, a * 255);
      }
  };

  solid("plain", (x, y) => 236 + 12 * (noise(x / 9, y / 9, 1) - 0.5) + 8 * (hash(x, y, 2) - 0.5));
  yield;
  solid("wood", (x, y) => 222 + 22 * (noise(x / 40, y / 2.6, 3) - 0.5) + 12 * (noise(x / 9, y / 1.4, 4) - 0.5));
  yield;
  // rubble: each pixel belongs to the nearest of a jittered grid of stones, dark in the joints
  solid("stone", (x, y) => {
    const gx = x / 32,
      gy = y / 25.6;
    let first = 9,
      second = 9,
      tone = 0;
    for (let j = Math.floor(gy) - 1; j <= Math.floor(gy) + 1; j++)
      for (let i = Math.floor(gx) - 1; i <= Math.floor(gx) + 1; i++) {
        const wi = ((i % 8) + 8) % 8;
        const dx = i + 0.5 + (hash(wi, j, 5) - 0.5) * 0.7 + (j & 1) * 0.4 - gx,
          dy = (j + 0.5 + (hash(wi, j, 6) - 0.5) * 0.45 - gy) * 1.25;
        const d = Math.max(Math.abs(dx), Math.abs(dy)) * 0.6 + Math.hypot(dx, dy) * 0.4;
        if (d < first) {
          second = first;
          first = d;
          tone = hash(wi, j, 7);
        } else if (d < second) second = d;
      }
    const joint = smooth(0.02, 0.13, second - first);
    return (92 + joint * (112 + 46 * tone)) * (0.94 + 0.12 * noise(x / 4, y / 4, 8));
  });
  yield;
  solid("brick", (x, y) => {
    const course = Math.floor(y / 16),
      along = x + (course & 1) * 13;
    const inX = ((along % 25.6) + 25.6) % 25.6,
      inY = y % 16;
    const joint = Math.min(smooth(0.6, 2, inX), smooth(0.6, 2, inY));
    const tone = hash(Math.floor(along / 25.6), course, 9);
    const v = 190 + 52 * tone + 14 * (hash(x, y, 10) - 0.5);
    return 214 * (1 - joint) + v * joint;
  });
  yield;
  solid("leafy", (x, y) => {
    const clump = noise(x / 13, y / 13, 11),
      leaves = noise(x / 4.2, y / 4.2, 12);
    const v = 108 + 88 * clump + 74 * smooth(0.4, 0.8, leaves);
    return [v, v + 6, v - 8];
  });
  yield;
  {
    const next = sequence(21);
    for (let k = 0; k < 34; k++) {
      const lean = (k / 33 - 0.5) * 1.9 + (next() - 0.5) * 0.3;
      const tall = 78 + 42 * next() * (1 - Math.abs(lean) * 0.35);
      const shade = 150 + 95 * next();
      for (let t = 0; t <= 1; t += 0.035) {
        const bend = lean * (t * 0.45 + t * t * 0.55);
        const x = 64 + (k / 33 - 0.5) * 22 + Math.sin(bend) * tall * t,
          y = 2 + Math.cos(bend) * tall * t;
        const v = shade * (0.5 + 0.5 * t);
        leaf("blades", x, y, Math.PI / 2 - bend, 5.5, 2.9 - 1.9 * t, [v, v, v * 0.94], 0);
      }
    }
  }
  yield;
  {
    const next = sequence(22);
    for (let k = 0; k < 74; k++) {
      const a = next() * Math.PI * 2,
        r = 54 * Math.sqrt(next());
      const x = 64 + Math.cos(a) * r,
        y = 60 + Math.sin(a) * r;
      const v = 118 + 60 * (k / 74) + 62 * next() * (0.5 + y / 160);
      leaf("sprig", x, y, a + (next() - 0.5) * 1.3, 12 + 5 * next(), 5.4 + 2 * next(), [v, v + 8, v - 10]);
    }
  }
  yield;
  {
    const next = sequence(23);
    for (let k = 0; k < 15; k++) {
      const lean = (next() - 0.5) * 2.5;
      const long = 36 + 14 * next();
      const v = 150 + 90 * next();
      const x = 64 + Math.sin(lean) * long * 0.85,
        y = 14 + Math.cos(lean) * long * 0.95;
      leaf("broad", x, y, Math.PI / 2 - lean, long, 14 + 5 * next(), [v, v + 4, v - 12], 0.4);
    }
  }
  // Blossoms: five petals round a darker eye, or a ring of thin ones round a yellow one.
  const flowers = (name, count, seed, petals, size, eye) => {
    const next = sequence(seed);
    for (let k = 0; k < count; k++) {
      const a = k * 2.4,
        r = 50 * Math.sqrt((k + 0.6) / count);
      const x = 64 + Math.cos(a) * r + (next() - 0.5) * 8,
        y = 64 + Math.sin(a) * r + (next() - 0.5) * 8;
      const big = size * (0.8 + 0.4 * next()),
        turn = next() * 6;
      const v = 214 + 40 * next();
      for (let p = 0; p < petals; p++) {
        const b = turn + (p / petals) * Math.PI * 2;
        leaf(
          name,
          x + Math.cos(b) * big * 0.6,
          y + Math.sin(b) * big * 0.6,
          b,
          big * 0.72,
          big * (1.9 / petals + 0.12),
          [v, v, v],
          0.1,
        );
      }
      leaf(name, x, y, 0, big * 0.34, big * 0.34, eye, 0);
    }
  };
  yield;
  flowers("bloom", 17, 24, 5, 12.5, [196, 176, 120]);
  yield;
  flowers("daisy", 13, 25, 9, 14, [96, 62, 30]);
  yield;
  {
    const next = sequence(26);
    for (let k = 0; k < 11; k++) {
      const lean = (k / 10 - 0.5) * 1.1 + (next() - 0.5) * 0.12;
      const tall = 92 + 26 * next();
      for (let t = 0.02; t < 1; t += 0.024) {
        const x = 64 + (k / 10 - 0.5) * 40 + Math.sin(lean) * tall * t,
          y = 2 + Math.cos(lean) * tall * t;
        if (t < 0.46) leaf("spike", x, y, Math.PI / 2 - lean, 4, 1.5, [104, 112, 96], 0);
        else {
          const v = 168 + 82 * next();
          const side = (next() - 0.5) * 9 * (1.25 - t);
          leaf("spike", x + side, y, next() * 3, 4.6, 3.4, [v, v, v], 0.1);
        }
      }
    }
  }
  yield;
  // Fence pictures are 1 m wide and repeat across it.
  const openwork = (name, fn) => {
    const [col, row] = at(name);
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const [v, a] = fn(x, y);
        if (a > 0) put(col * CELL + x, row * CELL + y, v, v, v, a * 255);
      }
  };
  openwork("pickets", (x, y) => {
    const along = (x % 16) - 7.5,
      off = Math.abs(along);
    const tip = 127 - off * 1.5;
    const a = Math.min(smooth(6, 5, off), smooth(tip, tip - 1.5, y), y < 5 ? 0 : 1);
    return [(off > 4.2 ? 206 : 240) + 10 * (hash(x >> 4, 1, 27) - 0.5) - (y < 22 ? (22 - y) * 1.6 : 0), a];
  });
  openwork("bars", (x, y) => {
    const along = (x % 16) - 7.5,
      off = Math.abs(along);
    const bar = y < 112 ? smooth(2.3, 1.3, off) : 0;
    const spear = y >= 106 ? smooth(1, 0.7, off / 4.2 + Math.abs(y - 115) / 11) : 0;
    const collar = Math.abs(y - 92) < 2.2 || Math.abs(y - 16) < 2.2 ? 1 : 0;
    return [along < 0 ? 246 : 206, Math.max(bar, spear, collar)];
  });
  yield;
  openwork("link", (x, y) => {
    const a = Math.abs(((((x + y) % 16) + 16) % 16) - 8),
      b = Math.abs(((((x - y) % 16) + 16) % 16) - 8);
    return [a > b ? 244 : 210, y < 4 ? 0 : smooth(6.3, 7.1, Math.max(a, b))];
  });
  return { data, width: ATLAS, height: ATLAS };
}
