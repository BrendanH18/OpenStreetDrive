// The rows a strip along a street is laid from (render/geo.js GeoBuilder.ribbon, render/yard-plan.js).

// Reuse the prepared distance and miter rows across ribbons on the same static street.
export class RibbonPath {
  constructor(pts) {
    if (pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
      this.rows = [];
      return;
    }
    pts = pts.filter(([x, y], i) => i === 0 || x !== pts[i - 1][0] || y !== pts[i - 1][1]);
    const n = pts.length;
    if (n < 2) {
      this.rows = [];
      return;
    }
    const segments = [];
    for (let i = 0; i < n - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0],
        dy = pts[i + 1][1] - pts[i][1];
      const l = Math.hypot(dx, dy) || 1;
      segments.push({ nx: dy / l, ny: -dx / l, length: l });
    }
    const rows = [];
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) s += segments[i - 1].length;
      let nx,
        ny,
        k = 1;
      if (i === 0) ({ nx, ny } = segments[0]);
      else if (i === n - 1) ({ nx, ny } = segments[n - 2]);
      else {
        const a = segments[i - 1],
          b = segments[i];
        nx = a.nx + b.nx;
        ny = a.ny + b.ny;
        const l = Math.hypot(nx, ny);
        if (l < 1e-6) ({ nx, ny } = a);
        else {
          nx /= l;
          ny /= l;
          k = Math.min(2, 1 / Math.max(0.3, a.nx * nx + a.ny * ny));
        }
      }
      rows.push({ s, x: pts[i][0], y: pts[i][1], nx: nx * k, ny: ny * k });
    }
    this.rows = rows;
  }
}
