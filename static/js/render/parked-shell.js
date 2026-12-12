// Take a few sections from the full car's side and plan outlines. These meshes are
// small enough to draw in the mirror and shadow passes too. The axles, end panels,
// wheel cut-outs, windshield, roof and pickup bed stay at the same stations.
import { buildLoft, outlineSpan, sectionRing } from "./car-loft.js";

function stations(xs, min, max) {
  const sorted = xs.filter((x) => x >= min && x <= max).sort((a, b) => a - b);
  return sorted.filter((x, i) => !i || x - sorted[i - 1] > 0.001);
}

function section(x, bottom, top, half, inset, far) {
  const t = Math.max(bottom + 0.004, top);
  const width = half - inset;
  const corner = Math.min(0.1, (t - bottom) * 0.35);
  const shoulder = t - Math.min(0.025, corner / 2);
  const pts = far
    ? [
        [half, bottom],
        [width, t],
        [-width, t],
        [-half, bottom],
      ]
    : [
        [half, bottom],
        [half, t - corner],
        [width, shoulder],
        [0, t],
        [-width, shoulder],
        [-half, t - corner],
        [-half, bottom],
      ];
  return { x, pts };
}

export function parkedShell(st, profile, far) {
  const { min, max, poly, half, glassPoly, glassHalf, glassRing, roof, header } = profile;
  const bodyX = [min + 0.018, st.xr + 0.08, st.glass[0][0], st.glass[1][0], max - 0.018];
  if (!far) bodyX.push(min + 0.18, max - 0.16, max - 0.45);
  if (st.name === "pickup") bodyX.push(st.glass[0][0] - 0.08);
  for (const axle of [0, st.spec.wheelbase]) {
    for (const fraction of far ? [-1.02, 0, 1.02] : [-1.02, -0.9, -0.54, 0, 0.54, 0.9, 1.02]) {
      bodyX.push(axle + fraction * (st.tire + 0.07));
    }
  }
  const body = stations(bodyX, min, max).map((x) => {
    const [low, high] = outlineSpan(poly, x);
    return section(x, low, high, half(x), far ? 0.04 : 0.106, far);
  });
  const xs = glassPoly.map(([x]) => x);
  const glassX = stations([...xs, ...header], Math.min(...xs), Math.max(...xs));
  const roofSections = [];
  const glass = glassX.map((x) => {
    const [low, high] = outlineSpan(glassPoly, x);
    // Sample the same sloped glass as the full car. Keep the bottom corners,
    // both eaves and the crown. The middle distance also rounds the shoulders.
    const rows = {};
    const ring = sectionRing(low, high, glassHalf(x), glassRing, rows);
    const { foot, eave, crown } = rows;
    const right = far ? [eave] : [eave, eave + glassRing.k / 2];
    const top = [...right.map((i) => ring[i]), ring[crown], ...right.reverse().map((i) => ring[2 * crown - i])];
    if (high >= roof - 1e-6) {
      roofSections.push({ x, pts: top.map(([z, y]) => [z, y + 0.008]) });
    }
    return { x, pts: [ring[foot], ...top, ring[2 * crown - foot]] };
  });
  return {
    min,
    max,
    paint: buildLoft(body, true, Math.PI / 3),
    glass: buildLoft(glass, true, Math.PI / 3),
    roofSkin: buildLoft(roofSections, false, Math.PI / 3),
  };
}
