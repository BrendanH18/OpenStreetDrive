import assert from "node:assert/strict";
import { test } from "node:test";
import { boxGap, corridorQuery, obbOverlap, pointBoxDist, polygonBounds } from "../static/js/sim/collision.js";
import { Visibility } from "../static/js/sim/visibility.js";
import { BIKE, BUS, CAR, Vehicle, bodyWithin } from "../static/js/sim/vehicle.js";
import { setWeather } from "../static/js/sim/weather.js";
import { StaticObstacles, obbCircleOverlap } from "../static/js/sim/static-obstacles.js";
import { segmentHitsBox } from "../static/js/sim/crosswalk.js";
import { fixtureWorld } from "../static/tests/jev-fixtures.js";
import { MapData, cumulative, projectPoint, wrapAngle } from "../static/js/map/mapdata.js";

const rect = (x0, y0, x1, y1) => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const box = (x, y, halfLength = 2, halfWidth = 1, heading = 0) => ({
  center: [x, y],
  halfLength,
  halfWidth,
  heading,
});
const sightWith = (pts, h = 4) => new Visibility({ pack: { buildings: [{ pts, h }] } });
const carAt = (x, y, id) => Object.assign(new Vehicle(x, y), { id });

test("Fail a collision query whose close encounter has an invalid pose", () => {
  const stopped = box(0, 0);
  assert.throws(() => obbOverlap(stopped, box(NaN, 0)), /collision box pose/);
  assert.throws(() => obbOverlap(stopped, box(1, 0, 2, 1, Infinity)), /collision box pose/);
});

test("Compute each box's heading axes once across all collision projections", () => {
  let reads = 0;
  const a = {
    ...box(0, 0),
    get heading() {
      reads++;
      return Math.PI / 5;
    },
  };
  const b = {
    ...box(0, 0),
    get heading() {
      reads++;
      return Math.PI / 7;
    },
  };
  assert.equal(obbOverlap(a, b), true);
  assert.equal(reads, 2);
});

test("Preserve collision verdicts for swapped box order in angled encounters", () => {
  const a = box(17, -20, 2, 1, Math.PI / 3);
  for (const y of [-24, -22, -20, -18, -16]) {
    const b = box(17, y, 1.2, 0.4, Math.PI / 7);
    assert.equal(obbOverlap(a, b), obbOverlap(b, a));
  }
  assert.equal(obbOverlap(a, box(17, -20, 1.2, 0.4, Math.PI / 7)), true);
  assert.equal(obbOverlap(a, box(17, -16, 1.2, 0.4, Math.PI / 7)), false);
});

test("Treat tangent box bodies as contact and distinguish a positive gap", () => {
  assert.equal(obbOverlap(box(0, 0), box(4, 0)), true);
  assert.equal(boxGap(box(0, 0), box(4.25, 0)), 0.25);
});

test("Split collision clearance margins equally between two vehicle footprints", () => {
  const level = box(0, 0);
  assert.equal(obbOverlap(level, box(0, 2.25), 0.25), true);
  assert.equal(obbOverlap(level, box(0, 2.25), 0.24), false);
  // At 45 degrees the projected reach is 3.42 m, or only 3.37 m if the level box gets all the padding.
  const tilted = box(0, 3.4, 2, 1, Math.PI / 4);
  assert.equal(obbOverlap(level, tilted, 0.25), true);
  assert.equal(obbOverlap(tilted, level, 0.25), true);
});

test("Keep diagonal corner contacts beyond the sum of the half-lengths", () => {
  const car = (x, y) => box(x, y, CAR.length / 2, CAR.width / 2);
  const ego = car(0, 0);
  assert.equal(obbOverlap(ego, car(4.4, 1.8)), true);
  assert.equal(obbOverlap(ego, car(4.51, 1.8)), false);
  assert.equal(obbOverlap(ego, car(4.7, 2.1)), false);
  assert.equal(obbOverlap(ego, car(4.7, 2.1), 0.3), true);
  assert.equal(obbOverlap(ego, box(2.4, 1.35, 0.45, 0.2, Math.PI / 2)), true);
});

test("Measure point clearance in the rotated box frame", () => {
  assert.ok(Math.abs(pointBoxDist([2, 0], box(0, 0, 3, 1, Math.PI / 2)) - 1) < 1e-9);
  assert.equal(pointBoxDist([0, 2], box(0, 0, 3, 1, Math.PI / 2)), 0);
});

test("Separate diagonally offset vehicles whose world-axis bounding boxes overlap", () => {
  const a = box(0, 0, 2, 0.15, Math.PI / 4);
  const b = box(0, 1, 2, 0.15, Math.PI / 4);
  assert.equal(obbOverlap(a, b), false);
  assert.ok(boxGap(a, b) > 0.4);
});

test("Apply scenery margins to the vehicle half-extents before a circle contact test", () => {
  const b = box(0, 0);
  const post = { x: 2.5, y: 0, radius: 0.25 };
  assert.equal(obbCircleOverlap(b, post, 0.5), true);
  assert.equal(obbCircleOverlap(b, post, 0.49), false);
});

test("Clip pedestrian sight segments to a rotated moving vehicle footprint", () => {
  const b = box(0, 0, 2, 1, Math.PI / 2);
  assert.equal(segmentHitsBox([-4, 1.5], [4, 1.5], b), true);
  assert.equal(segmentHitsBox([-4, 2.5], [4, 2.5], b), false);
});

test("Build polygon bounds without spreading the vertices into call arguments", () => {
  const points = Array.from({ length: 150000 }, (_, i) => [(i % 9) - 5, (i % 17) - 10]);
  assert.deepEqual(polygonBounds(points), [-5, -10, 3, 6]);
});

test("Ignore malformed polygon vertices when indexing sightline obstructions", () => {
  const sight = sightWith([[NaN, 0], null, [0, 1]]);
  assert.equal(sight.occluded([-2, 0], [2, 0]), false);
  assert.equal(sight.grid.size, 0);
});

test("Visit obstacle cells in coordinate order and same-cell buildings in insertion order, once each", () => {
  const index = new StaticObstacles({
    pack: {
      buildings: [
        { id: "east", pts: rect(25, 1, 35, 3), h: 8 },
        { id: "west", pts: rect(-35, 1, -32, 3), h: 8 },
        { id: "span", pts: rect(-34, 1, 30, 3), h: 8 },
        { id: "west2", pts: rect(-33, 1, -29, 3), h: 8 },
      ],
    },
  });
  assert.deepEqual(
    index.query([-40, -3, 40, 3]).map((o) => o.id),
    ["building:west", "building:span", "building:west2", "building:east"],
  );
  assert.equal(index.touching({ x: -34, y: 2, psi: 0 }, CAR)?.id, "building:west");
});

test("Avoid unbounded static grid iteration on non-finite or unsafe pose bounds", () => {
  const index = new StaticObstacles({ pack: { buildings: [] } });
  assert.equal(index.query([Infinity, 0, Infinity, 0]).length, 0);
  assert.equal(index.query([1e30, 0, 1e30, 0]).length, 0);
});

test("Distinguish already-touching scenery from a sweep that first makes contact later", () => {
  const index = new StaticObstacles({ pack: { buildings: [{ pts: rect(-2, -2, 4, 2), h: 8 }] } });
  const from = { x: 0, y: 0, psi: 0 };
  const hit = index.sweep(from, { x: 10, y: 0, psi: 0 }, CAR);
  assert.equal(hit.fraction, 0);
  assert.equal(hit.safePose.x, 0);
});

test("Find visibility blockers across negative and positive spatial grid cells", () => {
  const sight = sightWith(rect(-30, -26, -28, 26));
  assert.equal(sight.occluded([-60, -26], [30, 26]), true);
  assert.equal(sight.occluded([-60, 27], [30, 27]), false);
  assert.equal(sightWith(rect(-80, 3, 80, 4)).occluded([1, 0], [1, 10]), true);
});

test("Treat a ray endpoint inside a building as an obstruction even without a wall crossing", () => {
  const sight = sightWith(rect(2, -2, 8, 2));
  assert.equal(sight.occluded([3, 0], [7, 0]), true);
});

test("Leave low mapped objects out of the building sightline index", () => {
  assert.equal(sightWith(rect(2, -2, 4, 2), 1.49).occluded([0, 0], [10, 0]), false);
  assert.equal(sightWith(rect(2, -2, 4, 2), 1.5).occluded([0, 0], [10, 0]), true);
});

test("Fail closed on invalid sight coordinates without consulting the scene or glare hook", () => {
  const sight = new Visibility({ pack: {} });
  sight.glare = () => assert.fail("invalid endpoints must be rejected before glare lookup");
  assert.equal(sight.canSee({ x: 0, y: 0 }, NaN, 2), false);
  assert.equal(sight.occluded([0, 0], [Infinity, 0]), true);
});

test("Keep an observer's extended passing reach bounded by daytime weather and glare", () => {
  const sight = new Visibility({ pack: {} });
  const observer = { x: 0, y: 0, psi: 0 };
  setWeather("dry");
  assert.equal(sight.canSee(observer, 150, 0, 200), true);
  sight.glare = () => 100;
  assert.equal(sight.canSee(observer, 150, 0, 200), false);
  sight.glare = null;
  setWeather("rain");
  assert.equal(sight.canSee(observer, 70, 0, 200), false);
  setWeather("dry");
});

test("Reject a sight target when the injected visibility range is not a number", () => {
  const sight = new Visibility({ pack: {} });
  sight.glare = () => NaN;
  assert.equal(sight.canSee({ x: 0, y: 0 }, 1, 0), false);
});

test("Stop visibility sampling once an actor's centre is seen", () => {
  const sight = new Visibility({ pack: {} });
  const calls = [];
  sight.canSee = (_observer, x, y) => {
    calls.push([x, y]);
    return true;
  };
  const object = {
    obb: () => ({
      center: [4, 6],
      get heading() {
        return assert.fail("needless end samples");
      },
    }),
  };
  assert.equal(sight.sees({ x: 0, y: 0 }, object), true);
  assert.deepEqual(calls, [[4, 6]]);
});

test("Retain nose-only and tail-only actor visibility around a building", () => {
  const sight = sightWith(rect(2, -5, 4, 1));
  const observer = { x: 0, y: 0, psi: 0 };
  const object = { obb: () => box(8, 0, 5, 1, Math.PI / 2) };
  assert.equal(sight.canSee(observer, 8, 0), false);
  assert.equal(sight.canSee(observer, 8, -5), false);
  assert.equal(sight.sees(observer, object), true);
  object.obb = () => box(8, 0, 5, 1, -Math.PI / 2);
  assert.equal(sight.sees(observer, object), true);
});

test("Keep corridor probes independent of the ego's route hint", () => {
  const route = {
    hint: 8,
    project(x, y, hint) {
      if (hint == null) this.hint = 99;
      return { s: x, lateral: y, distance: Math.abs(y), index: 99 };
    },
  };
  assert.equal(corridorQuery(route, 10, 50, 1, [carAt(20, 0, "lead")]).length, 1);
  assert.equal(route.hint, 8);
});

test("Sort corridor matches by progress while preserving order at equal distances", () => {
  const { route } = fixtureWorld();
  const cars = [carAt(35, 0, "far"), carAt(20, 0, "first"), carAt(20, 0, "second"), carAt(14, -4, "other-lane")];
  assert.deepEqual(
    corridorQuery(route, 10, 40, 1, cars).map((m) => m.vehicle.id),
    ["first", "second", "far"],
  );
});

test("Measure corridor occupancy in the lane frame after a road-lane transition", () => {
  const { route } = fixtureWorld();
  const cars = [carAt(20, -3.5, "changing-frame"), carAt(20, 0, "other-lane")];
  const results = corridorQuery(route, 10, 35, 1, cars, 0, 0, () => -3.5);
  assert.deepEqual(
    results.map((m) => m.vehicle.id),
    ["changing-frame"],
  );
  assert.equal(results[0].lateral, 0);
});

// The lookups the simulation makes many times a step, against the plain way to do each of them. Seeded drives
// depend on the answers, and on their order.
let seed = 97531;
const random = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 2 ** 32;
};
const spread = (metres) => (random() - 0.5) * metres;
// A building: a box turned any way, some of them long enough to reach over many cells.
const building = (_, id) => {
  const x = spread(900),
    y = spread(900),
    h = random() * 6.28,
    l = 4 + random() * (random() < 0.1 ? 300 : 30),
    w = 4 + random() * 20;
  const pts = [
    [l, w],
    [-l, w],
    [-l, -w],
    [l, -w],
  ].map(([a, b]) => [x + (a * Math.cos(h) - b * Math.sin(h)) / 2, y + (a * Math.sin(h) + b * Math.cos(h)) / 2]);
  return { id, pts, h: 6, footprint: box(x, y, l / 2, w / 2, h) };
};

test("Sight lines are blocked by the same buildings as when every building is tried", () => {
  const buildings = Array.from({ length: 160 }, building);
  const city = new Visibility({ pack: { buildings } });
  let blocked = 0,
    wrong = 0;
  for (let i = 0; i < 3000; i++) {
    const from = [spread(1000), spread(1000)],
      to = [from[0] + spread(300), from[1] + spread(300)];
    const plain = buildings.some(({ footprint }) => segmentHitsBox(from, to, footprint));
    if (plain) blocked++;
    if (city.occluded(from, to) !== plain) wrong++;
  }
  assert.equal(wrong, 0);
  assert.ok(blocked > 300 && blocked < 2700, `${blocked} of 3000 blocked`);
});

test("An obstacle query gives every obstacle whose bounds meet it once, in the order its cells hold them", () => {
  const obstacles = new StaticObstacles({ pack: { buildings: Array.from({ length: 160 }, building) } });
  const { list } = obstacles;
  let found = 0,
    wrong = 0;
  for (let i = 0; i < 2000; i++) {
    const x = spread(1000),
      y = spread(1000),
      w = random() * (i % 4 ? 30 : 400),
      h = random() * (i % 4 ? 30 : 400);
    const bounds = [x, y, x + w, y + h];
    const ids = obstacles.query(bounds).map((o) => o.id);
    const meets = list.filter(
      ({ bounds: b }) => b[0] <= bounds[2] && b[2] >= bounds[0] && b[1] <= bounds[3] && b[3] >= bounds[1],
    );
    found += ids.length;
    if (new Set(ids).size !== ids.length || ids.length !== meets.length || meets.some((o) => !ids.includes(o.id)))
      wrong++;
    // (and again: nothing is left over from one query for the next)
    const again = obstacles.query(bounds);
    if (again.length !== ids.length || again.some((o, k) => o.id !== ids[k])) wrong++;
  }
  assert.equal(wrong, 0);
  assert.ok(found > 2000, `${found} found`);
});

test("A body is within reach exactly when its middle is", () => {
  let within = 0,
    wrong = 0;
  for (let i = 0; i < 20000; i++) {
    const v = new Vehicle(spread(60), spread(60), random() * 12 - 6, 0, [CAR, BIKE, BUS][i % 3]);
    const x = spread(60),
      y = spread(60),
      [cx, cy] = v.center;
    // (on the very edge of it every fourth time)
    const r = i % 4 ? random() * 40 : Math.sqrt((cx - x) ** 2 + (cy - y) ** 2);
    const plain = (cx - x) ** 2 + (cy - y) ** 2 <= r * r;
    if (plain) within++;
    if (bodyWithin(v, x, y, r) !== plain) wrong++;
  }
  assert.equal(wrong, 0);
  assert.ok(within > 4000 && within < 16000, `${within} of 20000 within`);
});

test("The nearest lane is the one measuring every lane around gives", () => {
  // streets of two lanes each way on a grid, some of them winding, so that many lanes are near each other
  const nodes = [],
    edges = [],
    lanes = [];
  for (let k = 0; k < 24; k++) {
    const across = k % 2 === 0,
      at = Math.floor(k / 2) * 45 - 250;
    for (const back of [false, true]) {
      const id = `${k}${back ? "b" : "a"}`;
      const pts = Array.from({ length: 30 }, (_, i) => {
        const along = (back ? 29 - i : i) * 20 - 290,
          side = at + (k % 3 ? 0 : Math.sin(along / 40) * 6);
        return across ? [along, side] : [side, along];
      });
      nodes.push({ id: `${id}0`, x: pts[0][0], y: pts[0][1] }, { id: `${id}1`, x: pts[29][0], y: pts[29][1] });
      edges.push({
        id,
        from: `${id}0`,
        to: `${id}1`,
        pts,
        length: cumulative(pts).at(-1),
        lanes: 2,
        lane_width: 3.2,
        lane_offsets: [1.6, 4.8],
        asphalt: [0, 6.4],
        parking: [0, 0],
        cls: "residential",
        limit: 13.9,
        oneway: false,
        name: id,
      });
      for (const idx of [0, 1]) lanes.push({ edge: id, idx, pts: pts.map(([x, y]) => [x + idx * 2, y + idx * 2]) });
    }
  }
  const map = new MapData({
    bbox: [0, 0, 1, 1],
    extent: [-400, -400, 400, 400],
    nodes,
    edges,
    lanes,
    intersections: [],
    stops: [],
    buildings: [],
  });
  const plain = (x, y, heading, radius, tolerance = Math.PI / 3) => {
    let best = null,
      fallback = null;
    for (const lane of map.lanesNear(x, y, radius)) {
      const proj = projectPoint(lane.pts, lane.cum, [x, y]);
      if (!proj || proj.distance > radius) continue;
      if (!fallback || proj.distance < fallback.distance) fallback = { ...proj, lane };
      if (
        heading !== null &&
        (!best || proj.distance < best.distance) &&
        Math.abs(wrapAngle(proj.heading - heading)) <= tolerance
      )
        best = { ...proj, lane };
    }
    return best ?? fallback;
  };
  let found = 0,
    wrong = 0;
  for (let i = 0; i < 4000; i++) {
    // (on whole metres every third time, where two lanes are often exactly as near)
    const [x, y] = [spread(640), spread(640)].map((v) => (i % 3 ? v : Math.round(v)));
    const heading = i % 5 ? random() * 12 - 6 : null,
      radius = [60, 3, 12, 0][i % 4];
    const want = plain(x, y, heading, radius),
      got = map.nearestLane(x, y, heading, radius);
    if (want) found++;
    if (
      (want === null) !== (got === null) ||
      (want &&
        (want.lane !== got.lane ||
          want.index !== got.index ||
          ["s", "lateral", "distance", "heading"].some((key) => !Object.is(want[key], got[key])) ||
          want.point.some((v, k) => v !== got.point[k])))
    )
      wrong++;
  }
  assert.equal(wrong, 0);
  assert.ok(found > 1500, `${found} of 4000 near a lane`);
  // a caller may change the list it is given
  const near = map.lanesNear(0, 0);
  const before = near.length;
  near.length = 0;
  assert.equal(map.lanesNear(0, 0).length, before);
});
