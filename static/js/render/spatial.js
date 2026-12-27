import { pointBoxDist } from "../sim/collision.js";

// Look for scenery circles in the nine cells around a point or the centre of a park fixture.
export function circleGrid(cell) {
  const grid = new Map();
  const put = (x, y, r) => {
    const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y, r]);
  };
  const clear = (x, y, r, box = null) => {
    const gx = Math.floor(x / cell),
      gy = Math.floor(y / cell);
    for (let i = gx - 1; i <= gx + 1; i++)
      for (let j = gy - 1; j <= gy + 1; j++)
        for (const [cx, cy, cr] of grid.get(`${i},${j}`) ?? []) {
          const distance = box ? pointBoxDist([cx, cy], box) : Math.hypot(x - cx, y - cy);
          if (distance < r + cr) return false;
        }
    return true;
  };
  return { put, clear };
}
