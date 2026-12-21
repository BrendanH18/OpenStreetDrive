// Node 22: node --experimental-default-type=module scripts/test_sim_shortcuts.mjs
// The simulation's hot loops skip work whose result is already known: names, distances, turns, bends and lists
// kept from the step before. Each shortcut gives what the plain way gives, to the last bit: seeded drives, saved
// benchmarks and model recordings depend on every one of them. (The projections onto a line have a check of their
// own, scripts/test_polyline_index.mjs, and what keeps the vehicles quick to read, scripts/test_sim_speed.mjs.)
import assert from "./safe_assert.mjs";
import { drive, map } from "./k2_sim_brain_fixture.mjs";
import { rng } from "../static/js/common.js";
import { cellKey, laneKey } from "../static/js/map/keys.js";
import { cumulative, headingAt, pointAt, projectPoint } from "../static/js/map/mapdata.js";
import { PolylineIndex, lengthOver, polylineIndex, shorter } from "../static/js/map/polyline-index.js";
import { obbOverlap, obbPolygonOverlap } from "../static/js/sim/collision.js";
import { curveProfileSpeed } from "../static/js/sim/controller.js";
import { curveSpeed } from "../static/js/sim/npc.js";
import { closeBeside, middleBeside, parkedBeside } from "../static/js/sim/parked-beside.js";
import { wayOf } from "../static/js/sim/path-way.js";
import { stepWorld } from "../static/js/sim/step.js";
import { sunOf } from "../static/js/sim/sun-glare.js";
import { featureObstacle } from "../static/js/sim/features/index.js";
import { BUS, CAR, ROAD, Vehicle, bodyWithin, comfort } from "../static/js/sim/vehicle.js";
import { wrap } from "../static/js/sim/world.js";

const random = rng(20261221);
const between = (lo, hi) => lo + random() * (hi - lo);
// How many of `count` tries differ, for one assertion on a number.
const wrong = (count, differs) => {
  let n = 0;
  for (let k = 0; k < count; k++) if (differs(k)) n++;
  return n;
};
const test = (name, fn) => {
  fn();
  console.log(`✓ ${name}`);
};

test("grid cells and lanes keep the names they always had", () => {
  // (more of them than are kept at once, so some are made again)
  let bad = 0;
  for (let round = 0; round < 2; round++)
    for (let i = -150; i < 150; i++) for (let j = -120; j < 120; j++) if (cellKey(i, j) !== `${i},${j}`) bad++;
  for (const edge of ["w12:3>4", "", "x", 7, null])
    for (const lane of [0, 2, 1, 31, 32, 400, -1, 0.5, undefined]) if (laneKey(edge, lane) !== `${edge}:${lane}`) bad++;
  for (let k = 0; k < 70000; k++) if (laneKey(`e${k}`, 1) !== `e${k}:1`) bad++;
  assert.equal(bad, 0);
});

test("a distance is compared as Math.hypot has it, ties and extremes included", () => {
  const scales = [1, 1, 40, 1e-3, 1e-170, 1e170, 1e-310];
  const nudge = (r) => r * (1 + (Math.floor(random() * 5) - 2) * Number.EPSILON);
  assert.equal(
    wrong(200000, (k) => {
      const scale = scales[k % scales.length],
        x = between(-scale, scale),
        y = k % 11 ? between(-scale, scale) : 0,
        length = Math.hypot(x, y),
        r = k % 2 ? nudge(length) : between(0, 2 * scale);
      const a = between(0, 6.3);
      // (the same length again, turned round: as near a tie as there is)
      const u = k % 3 ? Math.cos(a) * length : between(-scale, scale),
        v = k % 3 ? Math.sin(a) * length : between(-scale, scale);
      return (
        Math.sign(lengthOver(x, y, r)) !== Math.sign(length - r) || shorter(x, y, u, v) !== length < Math.hypot(u, v)
      );
    }),
    0,
  );
  assert.equal(Number.isNaN(lengthOver(Number.NaN, 0, 1)), true);
  assert.equal(shorter(Number.NaN, 0, 1, 1), false);
});

// Lines that wind, run straight and turn sharply.
function line() {
  const pts = [[between(-900, 900), between(-900, 900)]];
  let heading = between(-3, 3);
  for (let i = 1 + Math.floor(random() * 90); i > 0; i--) {
    const [x, y] = pts.at(-1),
      step = random() < 0.04 ? 0 : between(0.2, 14);
    if (random() < 0.3) heading += between(-1, 1) * (random() < 0.2 ? 2 : 0.1);
    pts.push([x + Math.cos(heading) * step, y + Math.sin(heading) * step]);
  }
  return pts;
}

test("a line's index has its points, lengths and turns as the plain functions do", () => {
  let bad = 0;
  for (let k = 0; k < 1500; k++) {
    const pts = line(),
      cum = cumulative(pts),
      index = new PolylineIndex(pts, cum),
      lengths = index.lengths();
    for (let i = 0; i < index.segments; i++)
      if (!Object.is(lengths[i], Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))) bad++;
    for (let q = 0; q < 12; q++) {
      const s = between(-5, cum.at(-1) + 5),
        got = index.pointAt(s),
        want = pointAt(pts, cum, s);
      if (!Object.is(got[0], want[0]) || !Object.is(got[1], want[1])) bad++;
      const at = Math.max(0, Math.min(s, cum.at(-1)));
      if (index.segmentNear(at, Math.floor(random() * index.segments)) !== index.segmentAt(at)) bad++;
      const p = [want[0] + between(-20, 20), want[1] + between(-20, 20)];
      index.find(p[0], p[1]);
      const spot = index.spot(),
        found = index.found();
      index.find(0, 0); // (a spot holds what was found, whatever is looked for next)
      const same = ["distance", "s", "lateral", "index", "heading"].every((key) => Object.is(spot[key], found[key]));
      if (!same || spot.point[0] !== found.point[0] || spot.point[1] !== found.point[1]) bad++;
      if (spot.beyond(6) !== found.distance > 6) bad++;
      // No two segments of a stretch head further apart than it turns in all.
      const from = Math.floor(random() * index.segments),
        to = from + Math.floor(random() * (index.segments - from));
      const apart = Math.abs(wrap(index.headings[to] - index.headings[from]));
      if (apart > index.swing(from, to) + 1e-9) bad++;
    }
  }
  assert.equal(bad, 0);
});

// The bends ahead, each distance looked at whatever is known already.
function plainProfile(route, s) {
  const { lat, decel } = comfort();
  let v = Infinity,
    at = 0;
  for (let d = 0; d <= 60 && s + d < route.length; d += 3) {
    const s0 = Math.min(s + d, route.length - 1),
      from = headingAt(route.pts, route.cum, Math.max(0, s0 - 6)),
      to = headingAt(route.pts, route.cum, Math.min(route.length, s0 + 6));
    const delta = Math.abs(to - from),
      dh = delta > Math.PI ? Math.abs(delta - 2 * Math.PI) : delta;
    if (dh < 1e-3) continue;
    const bend = Math.sqrt(lat * (12 / dh)),
      now = Math.sqrt(bend * bend + 2 * decel * 0.8 * d);
    if (now < v) {
      v = now;
      at = d;
    }
  }
  return { v, at };
}
function plainCurve(path, s) {
  const { lat, decel } = comfort();
  let best = Infinity;
  for (let d = 0; d <= 40 && s + d < path.length; d += 3) {
    const from = headingAt(path.pts, path.cum, Math.max(0, s + d - 6)),
      to = headingAt(path.pts, path.cum, Math.min(path.length, s + d + 6));
    const dh = Math.abs(wrap(to - from));
    if (dh < 0.02) continue;
    const bend = Math.sqrt((lat * 1.25 * 12) / dh);
    best = Math.min(best, Math.sqrt(bend * bend + 2 * decel * d));
  }
  return best;
}

const city = drive({ seed: 3, npcs: 24, weather: "dry" });
const { world } = city;

test("a route answers as its polyline does, and slows for the same bends", () => {
  const { route } = world,
    { pts, cum } = route,
    mu = ROAD.mu;
  let bad = 0;
  for (let k = 0; k < 6000; k++) {
    const s = k % 50 ? between(0, route.length) : between(-9, 0),
      p = route.pointAt(s),
      q = pointAt(pts, cum, s);
    if (!Object.is(p[0], q[0]) || !Object.is(p[1], q[1])) bad++;
    if (!Object.is(route.headingAt(s), headingAt(pts, cum, s))) bad++;
    const x = q[0] + between(-15, 15),
      y = q[1] + between(-15, 15),
      hint = Math.floor(random() * pts.length);
    const seen = route.seek(x, y, hint),
      whole = projectPoint(pts, cum, [x, y], hint);
    if (seen.s !== whole.s || seen.lateral !== whole.lateral || seen.distance !== whole.distance) bad++;
    ROAD.mu = [mu, 0.55, 0.3, 0.12][k % 4];
    const quick = curveProfileSpeed(route, Math.max(0, s)),
      plain = plainProfile(route, Math.max(0, s));
    if (!Object.is(quick.v, plain.v) || quick.at !== plain.at) bad++;
  }
  ROAD.mu = mu;
  assert.equal(bad, 0);
});

test("comfortable limits follow the road's grip, and nobody can alter the ones they share", () => {
  const mu = ROAD.mu,
    dry = comfort();
  ROAD.mu = mu / 3;
  const slippery = comfort();
  ROAD.mu = mu;
  assert.equal(slippery.decel < dry.decel, true);
  assert.equal(comfort().decel, dry.decel);
  assert.equal(Object.isFrozen(comfort()), true);
});

test("a turn between two streets is the same asked again as asked once", () => {
  // (a map that has kept nothing works each out afresh)
  const fresh = Object.create(map, { turnsKept: { value: undefined, writable: true } });
  let bad = 0,
    turns = 0;
  for (const edge of map.edges.keys())
    for (const next of map.out.get(map.edges.get(edge).to) ?? []) {
      fresh.turnsKept = undefined;
      const want = fresh.turnAngle(edge, next);
      turns++;
      if (!Object.is(map.turnAngle(edge, next), want) || !Object.is(map.turnAngle(edge, next), want)) bad++;
    }
  assert.equal(turns > 500, true);
  assert.equal(bad, 0);
});

// Box against box and polygon, by the book.
const inside = (box, [x, y]) => {
  const dx = x - box.center[0],
    dy = y - box.center[1],
    c = Math.cos(box.heading),
    s = Math.sin(box.heading);
  return [dx * c + dy * s, -dx * s + dy * c];
};
function plainPolygonOverlap(box, pts, margin) {
  const half = [box.halfLength + margin / 2, box.halfWidth + margin / 2],
    local = pts.map((p) => inside(box, p));
  if (local.some(([x, y]) => Math.abs(x) <= half[0] && Math.abs(y) <= half[1])) return true;
  for (let i = 0; i < local.length; i++) {
    const a = local[i],
      b = local[(i + 1) % local.length];
    let lo = 0,
      hi = 1;
    for (const axis of [0, 1]) {
      const d = b[axis] - a[axis];
      if (Math.abs(d) < 1e-12) {
        if (Math.abs(a[axis]) > half[axis]) hi = -1;
      } else {
        const t0 = (-half[axis] - a[axis]) / d,
          t1 = (half[axis] - a[axis]) / d;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
      }
    }
    if (lo <= hi) return true;
  }
  let within = false;
  for (let i = 0, j = local.length - 1; i < local.length; j = i++) {
    const a = local[i],
      b = local[j];
    if (a[1] > 0 !== b[1] > 0 && 0 < ((b[0] - a[0]) * -a[1]) / (b[1] - a[1]) + a[0]) within = !within;
  }
  return within;
}

test("bodies touch buildings and each other just where they did", () => {
  const box = (x, y) => ({
    center: [x, y],
    heading: random() < 0.2 ? (Math.floor(random() * 4) * Math.PI) / 2 : between(-4, 4),
    halfLength: between(0.3, 6),
    halfWidth: between(0.2, 1.5),
  });
  let touching = 0;
  const bad = wrong(60000, (k) => {
    const x = between(-500, 500),
      y = between(-500, 500),
      a = box(x, y),
      reach = between(0, 14),
      margin = [0, 0.05, 0.3][k % 3];
    // (concave as often as not, some round the box and some with a corner just on its side)
    const count = 3 + Math.floor(random() * 9);
    const pts = Array.from({ length: count }, (_, i) => {
      const turn = (i / (3 + (k % 9))) * 2 * Math.PI + between(0, 0.4),
        r = between(1, 25);
      return [x + reach + Math.cos(turn) * r, y - reach + Math.sin(turn) * r];
    });
    if (k % 7 === 0) pts[0] = [x + Math.cos(a.heading) * a.halfLength, y + Math.sin(a.heading) * a.halfLength];
    const hit = plainPolygonOverlap(a, pts, margin);
    if (hit) touching++;
    // Two boxes: apart if their middles are further apart than both half lengths, whatever their corners do.
    const b = box(x + between(-14, 14), y + between(-14, 14)),
      corners = [
        [1, 1],
        [1, -1],
        [-1, -1],
        [-1, 1],
      ].map(([u, v]) => {
        const c = Math.cos(b.heading),
          s = Math.sin(b.heading);
        return [
          b.center[0] + u * b.halfLength * c - v * b.halfWidth * s,
          b.center[1] + u * b.halfLength * s + v * b.halfWidth * c,
        ];
      });
    const boxes = obbOverlap(a, b, 0),
      apart = Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) > a.halfLength + b.halfLength + 0.01;
    // (boxes that overlap by a hair may round either way, so only a margin's difference counts)
    const grown = (by) => ({ ...a, halfLength: a.halfLength + by, halfWidth: a.halfWidth + by });
    const right = apart
      ? !boxes
      : boxes
        ? plainPolygonOverlap(grown(1e-6), corners, 0)
        : !plainPolygonOverlap(grown(-1e-6), corners, 0);
    return obbPolygonOverlap(a, pts, margin) !== hit || !right;
  });
  assert.equal(touching > 5000 && touching < 55000, true);
  assert.equal(bad, 0);
  assert.equal(obbPolygonOverlap(box(0, 0), []), false);
});

test("a vehicle's middle is within a distance just when Vehicle.center is", () => {
  assert.equal(
    wrong(100000, (k) => {
      const v = new Vehicle(between(-50, 50), between(-50, 50), between(-4, 4), 0, k % 2 ? CAR : BUS),
        [cx, cy] = v.center,
        r = between(0, 40);
      // (often right on the edge)
      const a = between(0, 6.3),
        [x, y] = k % 3 ? [between(-60, 60), between(-60, 60)] : [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      return bodyWithin(v, x, y, r) !== (cx - x) ** 2 + (cy - y) ** 2 <= r * r;
    }),
    0,
  );
});

test("the sun is where the clock and the map have it, kept or not", () => {
  const sun = (clock) => {
    const { elevation_deg, azimuth_deg } = sunOf({ clock, map });
    return `${elevation_deg} ${azimuth_deg}`;
  };
  const one = { clock: { hour: 8, day: 281, utc_offset: -7 }, map };
  let bad = 0;
  for (const change of [{}, { hour: 8.5 }, { hour: 17 }, { day: 20 }, { utc_offset: -8 }, { day: undefined }, {}]) {
    Object.assign(one.clock, change);
    const kept = sunOf(one);
    if (`${kept.elevation_deg} ${kept.azimuth_deg}` !== sun({ ...one.clock })) bad++;
    if (sunOf(one) !== kept) bad++;
  }
  assert.equal(bad, 0);
});

// What is kept with each driver's path and with the parked cars, against the same worked out afresh, all through
// a drive in which paths grow, are cut and are planned again and cars park and pull out.
test("what a driver's path and the parked cars keep stays true through a drive", () => {
  const bad = { way: 0, bend: 0, place: 0, beside: 0, close: 0, near: 0 },
    seen = { paths: 0, changed: 0, beside: 0, turns: 0 };
  const lists = new Map();
  let revision = world.parked.revision;
  for (let tick = 0; tick < 60 * 60; tick++) {
    stepWorld(city, 1 / 60, world.t * 1000);
    if (world.parked.revision !== revision) seen.changed++;
    revision = world.parked.revision;
    if (tick % 40) continue;
    const { parked } = world;
    for (const n of world.npcs) {
      const { path } = n;
      if (!(path?.pts?.length > 1) || !path.edges.length) continue;
      if (lists.get(n.id) !== path.pts) seen.paths++;
      lists.set(n.id, path.pts);
      const way = wayOf(path),
        { edges } = path;
      edges.forEach((edge, i) => {
        const next = edges[i + 1];
        seen.turns++;
        const turn = next ? map.classifyTurn(map.turnAngle(edge.id, next.id)) : "straight";
        if (way.turn(map, i) !== turn) bad.way++;
      });
      if (way.controls().join() !== edges.flatMap((edge, i) => (edge.control ? [i] : [])).join()) bad.way++;
      const s = between(0, path.length);
      if (!Object.is(curveSpeed(path, s), plainCurve(path, s))) bad.bend++;
      if (!Object.is(curveSpeed(path, path.s), plainCurve(path, path.s))) bad.bend++;
      const at = path.pointAt(s),
        want = pointAt(path.pts, path.cum, s);
      if (at[0] !== want[0] || at[1] !== want[1]) bad.place++;
      if (!Object.is(path.headingAt(s), headingAt(path.pts, path.cum, s))) bad.place++;
      const index = polylineIndex(path.pts, path.cum),
        beside = parkedBeside(index, parked, n.x, n.y, undefined, true),
        close = new Set(closeBeside(index, featureObstacle));
      for (const b of beside) {
        const { car } = b,
          p = projectPoint(path.pts, path.cum, [car.x, car.y]),
          m = projectPoint(path.pts, path.cum, car.center);
        middleBeside(index, b);
        seen.beside++;
        if (b.s !== p.s || b.lateral !== p.lateral || b.midS !== m.s || b.midLateral !== m.lateral) bad.beside++;
        if (!close.has(b) && (Math.abs(p.lateral) <= 4 || car.spec.width > 2.6 || featureObstacle(car)?.long))
          bad.close++;
      }
    }
    // The table of the grid's cells, against the cells looked up by name.
    const { x, y } = world.ego;
    for (const r of [8, 30, 61]) {
      const want = [];
      for (let i = Math.floor((x - r) / 25); i <= Math.floor((x + r) / 25); i++)
        for (let j = Math.floor((y - r) / 25); j <= Math.floor((y + r) / 25); j++)
          for (const car of parked.grid.get(`${i},${j}`) ?? []) {
            const [cx, cy] = car.center;
            if ((cx - x) ** 2 + (cy - y) ** 2 <= r * r) want.push(car.id);
          }
      const got = parked.near(x, y, r).map((car) => car.id);
      if (got.join() !== want.join()) bad.near++;
    }
  }
  assert.deepEqual(bad, { way: 0, bend: 0, place: 0, beside: 0, close: 0, near: 0 });
  assert.equal(seen.paths > 100 && seen.changed > 0 && seen.beside > 5000 && seen.turns > 5000, true);
});

process.exit(0);
