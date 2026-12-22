// The pictures on Settings > World, painted with the sky the street itself uses (render/atmosphere.js):
// a day as one strip of sky, and the same street in each weather at the hour chosen. 2D canvases only.

import { atmosphereFor, sunPosition } from "../render/atmosphere.js";

const css = (color, alpha = 1) => {
  const [r, g, b] = [color.r, color.g, color.b].map((v) => {
    const c = Math.max(0, Math.min(1, v));
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  });
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

// Fits a canvas to its place on the page (at most twice its size in pixels) and returns what to draw with.
function surface(canvas) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height) return null;
  // (larger text enlarges the whole sheet)
  const zoom = canvas.getBoundingClientRect().width / width || 1;
  const scale = Math.min(2, (globalThis.devicePixelRatio || 1) * zoom);
  const w = Math.round(width * scale),
    h = Math.round(height * scale);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

// Rooflines along the horizon, the same every time: [width, height, pitched] in units of the strip's height.
const HOUSES = [
  [0.34, 0.13, true],
  [0.2, 0.09, false],
  [0.4, 0.17, true],
  [0.26, 0.24, false],
  [0.3, 0.12, true],
  [0.16, 0.3, false],
  [0.36, 0.15, true],
  [0.24, 0.1, false],
];
function houses(ctx, width, base, unit, fill, lit) {
  let x = -0.1 * unit;
  for (let i = 0; x < width; i++) {
    const [w, tall, pitched] = HOUSES[i % HOUSES.length];
    const wide = w * unit,
      top = base - tall * unit;
    ctx.fillStyle = fill(Math.max(0, Math.min(width, x + wide / 2)));
    ctx.beginPath();
    ctx.moveTo(x, base + 1);
    ctx.lineTo(x, top);
    if (pitched) ctx.lineTo(x + wide / 2, top - 0.08 * unit);
    ctx.lineTo(x + wide, top);
    ctx.lineTo(x + wide, base + 1);
    ctx.fill();
    const glow = lit(Math.max(0, Math.min(width, x + wide / 2)));
    if (glow > 0.05) {
      ctx.fillStyle = `rgba(255, 206, 128, ${0.85 * glow})`;
      const size = Math.max(1.5, 0.028 * unit);
      for (let k = 0; k < 3; k++)
        if ((i + k) % 2) ctx.fillRect(x + wide * (0.22 + 0.25 * k), top + 0.035 * unit * (1 + (k % 2)), size, size);
    }
    x += wide + 0.03 * unit;
  }
}

// How high the sun stands on the strip: 0 on the horizon, 1 at its highest of the day (and below 0 at night).
export function sunHeight(hour) {
  return sunPosition(hour).elevation / sunPosition(13.2).elevation;
}

const HOURS = 24;
const COLUMNS = 96;
const ROWS = 48;
// A day of sky from midnight to midnight. The caller lays the time's own mark over it (drawTimeMark).
export function paintDay(canvas, weather) {
  const on = surface(canvas);
  if (!on) return false;
  const { ctx, width, height } = on;
  const skies = Array.from({ length: COLUMNS + 1 }, (_, i) => atmosphereFor((i / COLUMNS) * HOURS, weather));
  const step = width / COLUMNS;
  // (painted a pixel to a quarter of an hour, then stretched, so that one hour runs into the next)
  const small = document.createElement("canvas");
  small.width = COLUMNS + 1;
  small.height = ROWS;
  const paint = small.getContext("2d");
  skies.forEach(({ sky }, i) => {
    const down = paint.createLinearGradient(0, 0, 0, ROWS);
    down.addColorStop(0, css(sky.zenith));
    down.addColorStop(1, css(sky.horizon.clone().add(sky.glow.clone().multiplyScalar(0.35))));
    paint.fillStyle = down;
    paint.fillRect(i, 0, 1, ROWS);
  });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0.5, 0, COLUMNS, ROWS, 0, 0, width, height);
  const at = (x) => skies[Math.round((x / width) * COLUMNS)];
  // The sun's path over the day, as a faint line.
  ctx.beginPath();
  for (let i = 0; i <= COLUMNS; i++) {
    const y = markY((i / COLUMNS) * HOURS, height);
    if (i) ctx.lineTo(i * step, y);
    else ctx.moveTo(0, y);
  }
  ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 5]);
  ctx.stroke();
  ctx.setLineDash([]);
  houses(
    ctx,
    width,
    height,
    height,
    (x) => css(at(x).sky.ground.clone().multiplyScalar(0.32)),
    (x) => at(x).night * (1 - 0.6 * at(x).late),
  );
  return true;
}

function markY(hour, height) {
  const up = sunHeight(hour);
  return height * (up > 0 ? 0.74 - 0.54 * up : 0.74 - 0.18 * up);
}

// The hour chosen: a line down the strip with the sun on it, or the moon once the sun has gone.
export function drawTimeMark(canvas, hour) {
  const on = surface(canvas);
  if (!on) return false;
  const { ctx, width, height } = on;
  const x = Math.max(9, Math.min(width - 9, (hour / HOURS) * width));
  const up = sunHeight(hour) > -0.06;
  const y = up ? markY(hour, height) : height * 0.3;
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.fillRect(x - 0.75, 0, 1.5, height);
  ctx.beginPath();
  ctx.arc(x, y, 9, 0, 2 * Math.PI);
  ctx.fillStyle = up ? "rgb(255, 214, 120)" : "rgb(226, 233, 246)";
  ctx.strokeStyle = "rgba(6, 12, 20, 0.55)";
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  if (!up) {
    ctx.beginPath();
    ctx.arc(x + 3.5, y - 2, 6.5, 0, 2 * Math.PI);
    ctx.fillStyle = "rgba(90, 104, 134, 0.75)";
    ctx.fill();
  }
  return true;
}

// Places for drops and flakes, spread evenly without a random stream.
const spread = (i, k) => (i * k + 0.37 * (i % 7)) % 1;

// One street in one weather at one hour.
export function paintWeather(canvas, weather, hour) {
  const on = surface(canvas);
  if (!on) return false;
  const { ctx, width, height } = on;
  const air = atmosphereFor(hour, weather);
  const { sky, day, night } = air;
  const base = height * 0.6;
  const down = ctx.createLinearGradient(0, 0, 0, base);
  down.addColorStop(0, css(sky.zenith));
  down.addColorStop(1, css(sky.horizon.clone().add(sky.glow.clone().multiplyScalar(0.3))));
  ctx.fillStyle = down;
  ctx.fillRect(0, 0, width, height);
  // The sun or the moon where the sky is clear, and the cloud where it is not.
  if (weather === "dry") {
    const x = width * 0.74,
      y = height * (sunHeight(hour) > 0 ? 0.42 - 0.22 * sunHeight(hour) : 0.2);
    const r = height * 0.075;
    if (sunHeight(hour) > -0.05 || night > 0.5) {
      const glow = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 4);
      glow.addColorStop(0, `rgba(255, 236, 190, ${0.55 * day})`);
      glow.addColorStop(1, "rgba(255, 236, 190, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, base);
      ctx.fillStyle = night > 0.5 ? "rgb(222, 230, 245)" : "rgb(255, 240, 205)";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fill();
    }
  } else if (weather !== "fog") {
    for (const [cx, cy, r] of [
      [0.16, 0.1, 0.2],
      [0.42, 0.04, 0.26],
      [0.7, 0.1, 0.22],
      [0.95, 0.04, 0.24],
    ]) {
      ctx.fillStyle = css(air.clouds.shade, 0.5);
      ctx.beginPath();
      ctx.ellipse(cx * width, cy * height, r * width, r * height * 0.8, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  const snowy = weather === "snow";
  const light = 0.05 + 0.95 * day;
  const wall = sky.ground.clone().multiplyScalar(snowy ? 0.42 : 0.4);
  houses(
    ctx,
    width,
    base,
    height * 1.15,
    () => css(wall),
    () => night,
  );
  // Verge, then the road running away to the middle of the picture.
  const verge = sky.ground.clone();
  if (snowy) verge.setRGB(0.72 * light, 0.77 * light, 0.84 * light);
  else verge.multiply({ r: 0.62, g: 0.86, b: 0.5 });
  ctx.fillStyle = css(verge);
  ctx.fillRect(0, base, width, height - base);
  const road = ctx.createLinearGradient(0, base, 0, height);
  const grey = { dry: 0.12, rain: 0.045, fog: 0.09, snow: 0.34 }[weather] * light + 0.012;
  const far = weather === "rain" ? sky.horizon.clone().multiplyScalar(0.55) : null;
  road.addColorStop(0, far ? css(far) : css({ r: grey, g: grey, b: grey * 1.05 }));
  road.addColorStop(1, css({ r: grey, g: grey, b: grey * 1.08 }));
  ctx.fillStyle = road;
  ctx.beginPath();
  ctx.moveTo(width * 0.46, base);
  ctx.lineTo(width * 0.54, base);
  ctx.lineTo(width * 0.94, height);
  ctx.lineTo(width * 0.06, height);
  ctx.fill();
  ctx.fillStyle = `rgba(255, 214, 102, ${snowy ? 0.25 : 0.35 + 0.5 * light})`;
  for (const [from, to] of [
    [0.1, 0.24],
    [0.38, 0.6],
    [0.78, 1],
  ]) {
    const y0 = base + from * (height - base),
      y1 = base + to * (height - base);
    ctx.beginPath();
    ctx.moveTo(width * (0.5 - 0.006 * from), y0);
    ctx.lineTo(width * (0.5 + 0.006 * from), y0);
    ctx.lineTo(width * (0.5 + 0.012 * to), y1);
    ctx.lineTo(width * (0.5 - 0.012 * to), y1);
    ctx.fill();
  }
  if (weather === "rain") {
    ctx.strokeStyle = "rgba(214, 228, 244, 0.55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 42; i++) {
      const x = spread(i, 0.618) * width * 1.1,
        y = spread(i, 0.414) * height;
      ctx.moveTo(x, y);
      ctx.lineTo(x - height * 0.035, y + height * 0.12);
    }
    ctx.stroke();
  } else if (snowy) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    for (let i = 0; i < 46; i++) {
      ctx.beginPath();
      ctx.arc(spread(i, 0.618) * width, spread(i, 0.414) * height, 0.7 + (i % 3) * 0.45, 0, 2 * Math.PI);
      ctx.fill();
    }
  } else if (weather === "fog") {
    const bank = ctx.createLinearGradient(0, 0, 0, height);
    bank.addColorStop(0, css(sky.horizon, 0.35));
    bank.addColorStop(0.55, css(sky.horizon, 0.86));
    bank.addColorStop(1, css(sky.horizon, 0.12));
    ctx.fillStyle = bank;
    ctx.fillRect(0, 0, width, height);
  }
  return true;
}
