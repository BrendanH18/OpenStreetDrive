// What stands between a camera and the car, on the ground: walls, porches, trunks and posts from the same
// index the chase camera keeps clear of (street-fronts.js chaseIndex). The 360° camera comes in ahead of
// a wall, and the cinematic camera picks places that can see the car. Pure geometry in sim coordinates.

const wall = (o) => !!o.pts?.length && (o.kind === "building" || o.kind === "porch_post");

// How far along the way from `from` to `to` ([x, y], metres) the first solid thing stands, as a share of
// it: 1 when the way is clear. `slim` counts trunks and posts too, `pad` metres wider than they are.
export function openShare(index, from, to, { slim = false, pad = 0 } = {}) {
  const [x, y] = from,
    dx = to[0] - x,
    dy = to[1] - y;
  const length = Math.hypot(dx, dy);
  if (!index || !(length > 1e-6)) return 1;
  let first = 1;
  const around = [
    Math.min(x, to[0]) - pad,
    Math.min(y, to[1]) - pad,
    Math.max(x, to[0]) + pad,
    Math.max(y, to[1]) + pad,
  ];
  for (const o of index.query(around)) {
    if (wall(o)) {
      let [ax, ay] = o.pts.at(-1);
      for (const [bx, by] of o.pts) {
        const ex = bx - ax,
          ey = by - ay,
          across = dx * ey - dy * ex;
        if (Math.abs(across) > 1e-9) {
          const t = ((ax - x) * ey - (ay - y) * ex) / across,
            u = ((ax - x) * dy - (ay - y) * dx) / across;
          if (t >= 0 && t < first && u >= 0 && u <= 1) first = t;
        }
        ax = bx;
        ay = by;
      }
    } else if (slim && !o.pts && Number.isFinite(o.radius)) {
      const along = ((o.x - x) * dx + (o.y - y) * dy) / length,
        aside = Math.abs((o.x - x) * dy - (o.y - y) * dx) / length,
        reach = o.radius + pad;
      if (aside < reach) {
        const halfChord = Math.sqrt(reach * reach - aside * aside);
        if (along + halfChord > 0) first = Math.min(first, Math.max(0, along - halfChord) / length);
      }
    }
  }
  return first;
}
