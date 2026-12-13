// Mapped buildings are kept off the street when MapData reads a pack (map/building-clearance.js): on
// every bundled map no footprint has area inside a street's band from curb to curb, building indices
// stay where they were, a map with no intrusion keeps the same pack, clearing twice changes nothing,
// and the Johnson Street bridge shelter (Victoria, building 680) no longer stands in the outside lane
// for collision, sight or drawing. Also: a facade over the asphalt moves back to the curb, a building a
// street runs under is split in two, a sliver left at the curb is left out, and a street that ends
// inside or beside a building removes only its own band, and a two-way street's reverse edge changes
// nothing.
// node --experimental-default-type=module scripts/test_building_clearance.mjs
import assert from "./safe_assert.mjs";
import { load, names, readPreparedMap } from "./drive_lab_maps.mjs";

const { CLEARANCE_M, MIN_PART_M2, clearBuildings } = await import("../static/js/map/building-clearance.js");
const { MapData } = await import("../static/js/map/mapdata.js");
const { StaticObstacles } = await import("../static/js/sim/static-obstacles.js");
const { Visibility } = await import("../static/js/sim/visibility.js");
const { obbPolygonOverlap } = await import("../static/js/sim/collision.js");

const area = (pts) =>
  Math.abs(pts.reduce((s, p, i) => s + p[0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * p[1], 0)) /
  2;

// Area of a footprint inside one segment's band (lateral lo..hi, right of travel positive), clipped
// independently of the module: the polygon in segment coordinates, against four half-planes.
function inBand(pts, p, q, lo, hi) {
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const ux = (q[0] - p[0]) / length,
    uy = (q[1] - p[1]) / length;
  let poly = pts.map(([x, y]) => [(x - p[0]) * ux + (y - p[1]) * uy, (x - p[0]) * uy - (y - p[1]) * ux]);
  const clip = (axis, bound, below) => {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i],
        b = poly[(i + 1) % poly.length];
      const ina = below ? a[axis] <= bound : a[axis] >= bound,
        inb = below ? b[axis] <= bound : b[axis] >= bound;
      if (ina) out.push(a);
      if (ina !== inb) {
        const t = (bound - a[axis]) / (b[axis] - a[axis]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    poly = out;
  };
  clip(0, 0, false);
  if (poly.length >= 3) clip(0, length, true);
  if (poly.length >= 3) clip(1, lo, false);
  if (poly.length >= 3) clip(1, hi, true);
  return poly.length >= 3 ? area(poly) : 0;
}

function asphaltOverlaps(pack) {
  let worst = 0,
    count = 0;
  for (const e of pack.edges) {
    for (let i = 0; i + 1 < e.pts.length; i++) {
      const p = e.pts[i],
        q = e.pts[i + 1];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9) continue;
      const reach = Math.max(Math.abs(e.asphalt[0]), Math.abs(e.asphalt[1])) + 1;
      for (const b of pack.buildings) {
        if (b.pts.length < 3) continue;
        const xs = b.pts.map((v) => v[0]),
          ys = b.pts.map((v) => v[1]);
        if (Math.min(...xs) > Math.max(p[0], q[0]) + reach || Math.max(...xs) < Math.min(p[0], q[0]) - reach) continue;
        if (Math.min(...ys) > Math.max(p[1], q[1]) + reach || Math.max(...ys) < Math.min(p[1], q[1]) - reach) continue;
        const a = inBand(b.pts, p, q, e.asphalt[0], e.asphalt[1]);
        if (a >= 0.01) count++;
        worst = Math.max(worst, a);
      }
    }
  }
  return { count, worst };
}

let changedMaps = 0;
for (const id of Object.keys(names)) {
  const raw = readPreparedMap(id);
  const before = raw.buildings.length;
  const map = new MapData(raw);
  const { count } = asphaltOverlaps(map.pack);
  assert.equal(count, 0, `${id}: footprints left on the asphalt`);
  // indices: every original building keeps its place; extra parts come after and name their source
  const after = map.pack.buildings;
  assert.ok(after.length >= before, `${id}: buildings went missing from the list`);
  for (let i = before; i < after.length; i++)
    assert.ok(Number.isInteger(after[i].part_of) && after[i].part_of < before, `${id}: part ${i} names no building`);
  const changed = new Set(map.clearedBuildings.map((c) => c.index));
  for (let i = 0; i < before; i++) {
    if (!changed.has(i)) assert.ok(after[i] === raw.buildings[i], `${id}: building ${i} changed without a reason`);
  }
  if (map.clearedBuildings.length) changedMaps++;
  else assert.ok(map.pack === raw, `${id}: a map with nothing to clear keeps its pack`);
  // clearing again changes nothing
  assert.equal(clearBuildings(map.pack).cleared.length, 0, `${id}: clearing is not idempotent`);
  // kept parts are big enough to be mapped
  for (const c of map.clearedBuildings) for (const a of c.parts) assert.ok(a >= MIN_PART_M2 - 0.5, `${id}: tiny part`);
}
assert.ok(changedMaps >= 10, `only ${changedMaps} maps had a building to clear`);

// Victoria: the shelter on the Johnson Street bridge (index 680, 1.67 m into e430's outside lane).
{
  const raw = readPreparedMap("victoria");
  assert.ok(raw.buildings[680].pts.length === 4, "the stored pack still has the shelter");
  const map = load("victoria");
  assert.equal(map.pack.buildings[680].pts.length, 0);
  assert.equal(map.pack.buildings[680].h, raw.buildings[680].h);
  // the outside lane of e430 at station 10..40 is clear for a car's width
  const lane = map.lanes.get("e430:1");
  const obstacles = new StaticObstacles(map);
  const spec = { length: 4.6, width: 1.9, rearOverhang: 1 };
  const hits = [];
  let storedHits = 0;
  for (let s = 10; s <= 40; s += 2) {
    const i = Math.max(
      1,
      lane.cum.findIndex((c) => c >= s),
    );
    const p = lane.pts[i],
      o = lane.pts[i - 1];
    const psi = Math.atan2(p[1] - o[1], p[0] - o[0]);
    const hit = obstacles.touching({ x: p[0], y: p[1], psi }, spec);
    if (hit?.kind === "building") hits.push(hit.id);
    // the stored shelter is in that lane (the check sees what it means to)
    const offset = spec.length / 2 - spec.rearOverhang;
    const box = {
      center: [p[0] + Math.cos(psi) * offset, p[1] + Math.sin(psi) * offset],
      heading: psi,
      halfLength: spec.length / 2,
      halfWidth: spec.width / 2,
    };
    if (obbPolygonOverlap(box, raw.buildings[680].pts)) storedHits++;
  }
  assert.deepEqual(hits, []);
  assert.ok(storedHits > 0, "the stored shelter stands in the outside lane");
  // sight across the bridge is no longer blocked by it
  const sight = new Visibility(map);
  const before = new Visibility({ pack: { buildings: [raw.buildings[680]] } });
  const from = [-436.5, 322.5],
    to = [-455, 330];
  assert.equal(before.occluded(from, to), true);
  assert.equal(sight.occluded(from, to), false);
}

// Synthetic: one east-west two-way street, asphalt -3.5..3.5.
{
  const edge = {
    id: "e1",
    pts: [
      [0, 0],
      [100, 0],
    ],
    asphalt: [-3.5, 3.5],
  };
  const rect = (x0, y0, x1, y1) => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const keep = { pts: rect(10, -20, 20, -10), h: 9 }; // well clear
  const facade = { pts: rect(30, -12, 40, -2), h: 9 }; // 1.5 m onto the asphalt on the right
  const across = { pts: rect(50, -15, 70, 15), h: 12 }; // the street runs under it
  const sliver = { pts: rect(80, -4.5, 95, -2.5), h: 3 }; // only a strip at the curb
  const { buildings, cleared } = clearBuildings({ edges: [edge], buildings: [keep, facade, across, sliver] });
  assert.ok(buildings[0] === keep);
  const ys = buildings[1].pts.map((p) => p[1]);
  assert.ok(Math.abs(Math.max(...ys) - (-3.5 - CLEARANCE_M)) < 0.011, "the facade moves back to the curb");
  assert.ok(Math.abs(area(buildings[1].pts) - 10 * (12 - 3.5 - CLEARANCE_M)) < 0.2);
  assert.equal(buildings[3].pts.length, 0, "the sliver is left out");
  assert.equal(buildings.length, 5, "the split building's second part is appended");
  assert.equal(buildings[4].part_of, 2);
  assert.equal(buildings[4].h, 12);
  const halves = [buildings[2], buildings[4]].map((b) => Math.sign(b.pts[0][1]));
  assert.deepEqual(halves.sort(), [-1, 1]);
  assert.deepEqual(
    cleared.map((c) => [c.index, c.parts.length]),
    [
      [1, 1],
      [2, 2],
      [3, 0],
    ],
  );
}

// Synthetic: streets that end inside or beside a building take only their own band. A dead end that
// pokes 1 m into a large building leaves a notch, not a slot through it; the building keeps its look
// and almost all its area (the band, curb to curb, is 1 m by 7 + 2 * CLEARANCE_M m).
{
  const rect = (x0, y0, x1, y1) => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const deadEnd = {
    id: "e2",
    pts: [
      [0, 0],
      [41, 0],
    ],
    asphalt: [-3.5, 3.5],
  };
  const big = { pts: rect(40, -30, 80, 30), h: 15 };
  const before = area(big.pts);
  const { buildings } = clearBuildings({ edges: [deadEnd], buildings: [big] });
  const kept = buildings.filter((b) => b.pts.length >= 3).reduce((sum, b) => sum + area(b.pts), 0);
  const band = 1 * (7 + 2 * CLEARANCE_M);
  assert.ok(kept > 0.95 * before, `the dead end keeps ${((100 * kept) / before).toFixed(1)}% of the building`);
  assert.ok(Math.abs(before - kept - band) < 1.5, `the dead end removes its band (${(before - kept).toFixed(2)} m2)`);
  const curb = 3.5 + CLEARANCE_M;
  for (const b of buildings) if (b.pts.length >= 3) assert.ok(inBand(b.pts, [0, 0], [41, 0], -curb, curb) < 0.01);
  assert.ok(
    buildings.slice(1).every((b) => b.part_of === 0),
    "any further part names the original",
  );
  // A clearing pass over the cleared buildings changes nothing.
  assert.equal(clearBuildings({ edges: [deadEnd], buildings }).cleared.length, 0);

  // A street that runs past one corner of a building moves that facade back without cutting the rest
  // of the building beyond the street's end.
  const corner = { pts: rect(90, -40, 130, -2), h: 9 };
  const short = {
    id: "e3",
    pts: [
      [60, 0],
      [100, 0],
    ],
    asphalt: [-3.5, 3.5],
  };
  const out = clearBuildings({ edges: [short], buildings: [corner] }).buildings.filter((b) => b.pts.length >= 3);
  const keptCorner = out.reduce((sum, b) => sum + area(b.pts), 0);
  const notch = 10 * (3.5 + CLEARANCE_M - 2); // x 90..100, from y -2 back to the curb
  assert.ok(
    Math.abs(area(corner.pts) - keptCorner - notch) < 1,
    `the corner loses only the band (${(area(corner.pts) - keptCorner).toFixed(2)} m2)`,
  );

  // A two-way street is two directed edges over one centreline: adding the reverse edge keeps the same
  // building on the outside of a bend (overlapping bands must not count their shared area twice).
  const turn = (15 * Math.PI) / 180;
  const bend = {
    id: "e4",
    pts: [
      [0, 0],
      [100, 0],
      [100 + 100 * Math.cos(turn), 100 * Math.sin(turn)],
    ],
    asphalt: [-9.5, 9.5],
  };
  const reverse = { id: "e5", pts: bend.pts.slice().reverse(), asphalt: [-9.5, 9.5] };
  const outside = { pts: rect(90, -30, 130, 0), h: 9 };
  const keptWith = (edges) =>
    clearBuildings({ edges, buildings: [outside] })
      .buildings.filter((b) => b.pts.length >= 3)
      .reduce((sum, b) => sum + area(b.pts), 0);
  const one = keptWith([bend]),
    both = keptWith([bend, reverse]);
  assert.ok(Math.abs(one - both) < 0.01, `the reverse edge keeps ${both.toFixed(2)} m2, not ${one.toFixed(2)} m2`);
}

console.log("building clearance: ok");
process.exit(0);
