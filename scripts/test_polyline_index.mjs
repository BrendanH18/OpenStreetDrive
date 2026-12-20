// The fast searches of a polyline give the answers of the plain one, to the last bit: projectPoint
// (map/mapdata.js), a PolylineIndex (map/polyline-index.js), and the parked cars measured once along a
// driver's path (sim/parked-beside.js). Seeded traffic depends on every bit of them.
import assert from "./safe_assert.mjs";
import { cumulative, headingAt, pointAt, projectPoint } from "../static/js/map/mapdata.js";
import { PolylineIndex, polylineIndex } from "../static/js/map/polyline-index.js";
import { parkedBeside } from "../static/js/sim/parked-beside.js";

// The plain search, as projectPoint was before it learned to pass segments over: every segment (the ones
// around `hint` first), the first of the nearest.
function plain(pts, cum, p, hint = null) {
  if (!Number.isInteger(hint) || hint < 0 || hint >= pts.length - 1) hint = null;
  let best = null;
  const lo = hint === null ? 0 : Math.max(0, hint - 5);
  const hi = hint === null ? pts.length - 1 : Math.min(pts.length - 1, hint + 25);
  for (let pass = 0; pass < 2; pass++) {
    const a0 = pass === 0 ? lo : 0,
      a1 = pass === 0 ? hi : pts.length - 1;
    for (let i = a0; i < a1; i++) {
      const a = pts[i],
        b = pts[i + 1];
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      const seg2 = dx * dx + dy * dy;
      const t = seg2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / seg2));
      const qx = a[0] + dx * t,
        qy = a[1] + dy * t;
      const d = Math.hypot(p[0] - qx, p[1] - qy);
      if (best === null || d < best.distance) {
        const segLen = Math.sqrt(seg2);
        const lateral = segLen > 0 ? ((p[0] - qx) * dy - (p[1] - qy) * dx) / segLen : 0;
        best = { distance: d, s: cum[i] + t * segLen, lateral, index: i, point: [qx, qy], heading: Math.atan2(dy, dx) };
      }
    }
    const atEdge = best && ((best.index === lo && lo > 0) || (best.index === hi - 1 && hi < pts.length - 1));
    if (hint === null || (best && best.distance < 6 && !atEdge)) break;
  }
  return best;
}

let seed = 4242;
const random = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 2 ** 32;
};
const same = (a, b) =>
  Object.is(a.distance, b.distance) &&
  Object.is(a.s, b.s) &&
  Object.is(a.lateral, b.lateral) &&
  a.index === b.index &&
  Object.is(a.heading, b.heading) &&
  Object.is(a.point[0], b.point[0]) &&
  Object.is(a.point[1], b.point[1]);

// Lines of every kind: short and long, winding, with points on a grid (so that many segments are exactly
// as near as each other) and with repeated points.
function line(k) {
  const count = 2 + Math.floor(random() * (k % 3 ? 60 : k % 30 === 0 ? 900 : 12));
  const grid = k % 5 === 0;
  let x = random() * 4000 - 2000,
    y = random() * 4000 - 2000,
    heading = random() * 6.28;
  if (grid) {
    x = Math.round(x);
    y = Math.round(y);
  }
  const pts = [];
  for (let i = 0; i < count; i++) {
    pts.push([x, y]);
    if (random() < 0.05) continue;
    if (grid) {
      x += Math.floor(random() * 3) - 1;
      y += Math.floor(random() * 3) - 1;
    } else {
      heading += (random() - 0.5) * 0.8;
      const step = random() * 12;
      x += Math.cos(heading) * step;
      y += Math.sin(heading) * step;
    }
  }
  return { pts, grid };
}

const differ = {
  projectPoint: 0,
  hinted: 0,
  index: 0,
  seeded: 0,
  indexHinted: 0,
  window: 0,
  heading: 0,
  within: 0,
  offset: 0,
};
let projections = 0;
for (let k = 0; k < 6000; k++) {
  const { pts, grid } = line(k);
  const cum = cumulative(pts),
    index = new PolylineIndex(pts, cum),
    count = pts.length;
  for (let q = 0; q < 6; q++) {
    const near = pts[Math.floor(random() * count)];
    const p = grid
      ? [near[0] + Math.floor(random() * 5) - 2, near[1] + Math.floor(random() * 5) - 2]
      : [near[0] + (random() - 0.5) * 120, near[1] + (random() - 0.5) * 120];
    // (on a point of the line, and a hair off one)
    if (q === 3) [p[0], p[1]] = near;
    if (q === 4) {
      p[0] = near[0] + (random() - 0.5) * 1e-7;
      p[1] = near[1] + (random() - 0.5) * 1e-7;
    }
    const hint = Math.floor(random() * (count + 3)) - 1;
    const whole = plain(pts, cum, p),
      hinted = plain(pts, cum, p, hint);
    projections++;
    if (!same(projectPoint(pts, cum, p), whole)) differ.projectPoint++;
    if (!same(projectPoint(pts, cum, p, hint), hinted)) differ.hinted++;
    index.find(p[0], p[1]);
    if (!same(index.found(), whole)) differ.index++;
    // (a segment to begin with only saves time)
    index.find(p[0], p[1], 0, index.segments, Math.floor(random() * index.segments));
    if (!same(index.found(), whole)) differ.seeded++;
    index.findFrom(p[0], p[1], hint);
    if (!same(index.found(), hinted)) differ.indexHinted++;
    // The stretch of a path a driver looks along: what projects into it is found among its segments alone.
    const from = random() * cum.at(-1),
      to = from + 60;
    const first = index.segmentAt(from - 1e-6, Math.floor(random() * index.segments)),
      last = index.segmentAt(to + 1e-6, first) + 1;
    index.find(p[0], p[1], first, last);
    if (whole.s > from && whole.s <= to && !same(index.found(), whole)) differ.window++;
    // Within a distance: what is nearer is found as ever, and nothing is reported that is surely further away.
    const reach = whole.distance * (0.5 + random());
    index.findWithin(p[0], p[1], reach * reach);
    const beyond = whole.distance > reach * (1 + 1e-6);
    if (index.at >= 0 ? beyond || !same(index.found(), whole) : whole.distance < reach) differ.within++;
    for (const s of [from, 0, cum.at(-1), cum[Math.floor(random() * count)], -1]) {
      const at = Math.max(0, Math.min(s, cum.at(-1)));
      const segment = index.segmentAt(at, Math.floor(random() * index.segments));
      if (!Object.is(index.headings[segment], headingAt(pts, cum, s))) differ.heading++;
      // (so many metres to the right of there)
      const right = random() * 8 - 4,
        out = [NaN, NaN, NaN, NaN],
        h = headingAt(pts, cum, s),
        [x, y] = pointAt(pts, cum, s);
      index.offsetPoint(s, right, out, 2, Math.floor(random() * index.segments));
      if (out[2] !== x + Math.sin(h) * right || out[3] !== y - Math.cos(h) * right) differ.offset++;
    }
  }
}
assert.deepEqual(
  Object.entries(differ).filter(([, count]) => count),
  [],
);
console.log(
  `✓ ${projections} projections onto 6000 lines: projectPoint and a PolylineIndex give the plain search's answers`,
);

// One index for a line, until its points or its lengths are replaced.
{
  const { pts } = line(1),
    cum = cumulative(pts);
  const index = polylineIndex(pts, cum);
  assert.equal(polylineIndex(pts, cum) === index, true);
  assert.equal(polylineIndex(pts, cumulative(pts)) === index, false);
  assert.equal(polylineIndex([...pts], cum) === index, false);
  assert.equal(projectPoint([[3, 4]], [0], [0, 0]).distance, 5);
  assert.equal(projectPoint([], [], [0, 0]), null);
  assert.equal(projectPoint(pts, cum, [Number.NaN, 0]), null);
  console.log("✓ a line keeps its index until its points or lengths are replaced");
}

// The parked cars beside a path: each measured once, and again when it, the path or the set changes.
{
  const pts = Array.from({ length: 80 }, (_, i) => [i * 5, Math.sin(i / 6) * 8]),
    cum = cumulative(pts);
  const car = (x, y, psi) => ({
    x,
    y,
    psi,
    spec: { width: 1.8, length: 4.5 },
    get center() {
      return [this.x + Math.cos(this.psi) * 1.4, this.y + Math.sin(this.psi) * 1.4];
    },
  });
  const cars = Array.from({ length: 150 }, () => car(random() * 400, random() * 60 - 30, random() * 6.28));
  const parked = {
    grid: {},
    revision: 0,
    near: (x, y, r) => cars.filter((c) => (c.x - x) ** 2 + (c.y - y) ** 2 <= r * r),
  };
  const index = polylineIndex(pts, cum);
  const measured = (beside) => {
    const at = projectPoint(pts, cum, [beside.car.x, beside.car.y]),
      [cx, cy] = beside.car.center;
    return Object.is(beside.s, at.s) && Object.is(beside.lateral, at.lateral) && beside.cx === cx && beside.cy === cy;
  };
  let lists = 0,
    kept = null,
    wrong = 0,
    x = 20,
    y = 0;
  // (a driver going along the path: the same list does until it has moved some metres)
  for (let step = 0; step < 900; step++) {
    x = 20 + step * 0.4;
    y = Math.sin(x / 30) * 8;
    const beside = parkedBeside(index, parked, x, y, 60);
    if (beside !== kept) lists++;
    kept = beside;
    // every car within reach is there, in the order the parked cars give them, measured as projectPoint has it
    const there = parked.near(x, y, 60);
    const listed = beside.filter((b) => there.includes(b.car)).map((b) => b.car);
    if (listed.length !== there.length || listed.some((c, i) => c !== there[i])) wrong++;
    if (!beside.every(measured)) wrong++;
  }
  assert.equal(wrong, 0);
  assert.equal(lists > 20 && lists < 120, true, `${lists} lists over 900 steps`);
  // (a car that moves is measured again, in the list there is)
  const moved = kept[0].car;
  moved.x += 0.5;
  moved.psi += 0.1;
  const after = parkedBeside(index, parked, x, y, 60);
  assert.equal(after === kept, true);
  assert.equal(after.every(measured), true);
  // (and a set of parked cars that has changed, or another reach, is looked through afresh)
  parked.revision++;
  const changed = parkedBeside(index, parked, x, y, 60);
  assert.equal(changed === after, false);
  const nearer = parkedBeside(index, parked, x, y, 40);
  assert.equal(nearer === changed, false);
  parked.grid = {};
  const regridded = parkedBeside(index, parked, x, y, 40);
  assert.equal(regridded === nearer, false);
  assert.equal(parkedBeside(index, parked, x, y, 40) === regridded, true);
  console.log(
    `✓ the parked cars beside a path are measured once, and again when anything changes (${lists} lists in 900 steps)`,
  );
}
