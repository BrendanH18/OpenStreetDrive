// The gardens, fences, low walls and parking lots beside the streets (render/yard-plan.js) on every bundled
// map, measured here from the map itself and not with the planner's own grid:
// nothing stands on a road, sidewalk, crossing, curb ramp or driveway, or overlaps a building, trunk or
// post; only knee-high plants stand between a curb and a sidewalk; nothing is taller than a metre, and
// nothing near a driveway, crossing, sign or signal is taller than about half; from a lane, no piece covers
// a child on the sidewalk that the simulation counts as visible; parking lots reach the street, and their
// cars stay inside them, apart from each other and away from the sidewalk; the same map gives the same plan
// without Math.random, and leaves the map as it was.
// node --experimental-default-type=module scripts/test_yard_plan.mjs [map key ...]
import assert from "./safe_assert.mjs";
import { loadMap } from "./k2_render_world_env.mjs";

const { buildingSteps } = await import("../static/js/render/buildings.js");
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { outskirtsOf } = await import("../static/js/render/surroundings.js");
const { apronSites } = await import("../static/js/render/street-space.js");
const { PIECES, TALL_M, YARD_TOP_M, yardPlanSteps } = await import("../static/js/render/yard-plan.js");
const { YARD_STYLES } = await import("../static/js/render/yard-styles.js");
const { walksOf } = await import("../static/js/render/yards.js");
const { atOnce } = await import("../static/js/slices.js");
const { junctionFills } = await import("../static/js/map/junctions.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { CURB, GUTTER, sidewalkOffset, streetOf } = await import("../static/js/map/streets.js");
const { Visibility } = await import("../static/js/sim/visibility.js");
const { CAR } = await import("../static/js/sim/vehicle.js");

const MAPS = {
  winnipeg: "19bb885c9cae",
  edmonton: "3e794edbefcb",
  halifax: "49db0d437c8c",
  toronto: "4a96d42cb3f2",
  kitsilano: "623b012bc8b5",
  mount_pleasant: "7165f1c807a8",
  quebec_city: "8e99888cb743",
  calgary: "a53c5bcf6438",
  montreal: "bb9df59633e0",
  saskatoon: "ca5573a8d934",
  ottawa: "d25b07def0d2",
  victoria: "d7454a9751b7",
};
const VERGE_TOP_M = 0.45; // between the curb and the sidewalk
const SLACK_M = 0.06; // the planner works on half-metre cells and leaves room, so this only absorbs rounding
const EYE_M = 1.2; // the driver's eyes
const CHILD_M = 0.7; // the chest of a child of about 1.1 m
const SEEN_M = 80; // how far the simulation sees (sim/visibility.js)

// Things by the 20 m squares they touch.
class Near {
  constructor(size = 20) {
    this.size = size;
    this.cells = new Map();
  }
  add(item, x0, y0, x1, y1) {
    const at = (n) => Math.floor(n / this.size);
    for (let i = at(x0); i <= at(x1); i++)
      for (let j = at(y0); j <= at(y1); j++) {
        const key = `${i},${j}`;
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push(item);
      }
  }
  at(x, y) {
    return this.cells.get(`${Math.floor(x / this.size)},${Math.floor(y / this.size)}`) ?? [];
  }
}
const bounds = (pts) => [
  Math.min(...pts.map((p) => p[0])),
  Math.min(...pts.map((p) => p[1])),
  Math.max(...pts.map((p) => p[0])),
  Math.max(...pts.map((p) => p[1])),
];
const inside = (x, y, pts) => {
  let yes = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i],
      [bx, by] = pts[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) yes = !yes;
  }
  return yes;
};
// A point of an edge `s` metres along and `lat` to the right of travel.
function pointOn(e, s, lat) {
  let k = 0;
  while (k < e.pts.length - 2 && e.cum[k + 1] < s) k++;
  const [a, b] = [e.pts[k], e.pts[k + 1]];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / L,
    uy = (b[1] - a[1]) / L,
    t = s - e.cum[k];
  return [a[0] + ux * t + uy * lat, a[1] + uy * t - ux * lat];
}

const footprint = ({ kind, x, y, h, sx, size }) => {
  const { hl, hw } = PIECES[kind];
  return { x, y, ux: Math.cos(h), uy: Math.sin(h), hl: hl * sx, hw: hw * size };
};
const outline = ({ x, y, ux, uy, hl, hw }) =>
  [
    [0, 0],
    [1, 1],
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
  ].map(([a, b]) => [x + ux * hl * a - uy * hw * b, y + uy * hl * a + ux * hw * b]);
const topOf = ({ kind, size }) => PIECES[kind].top * size;

// Where a point is across the street it is nearest to: on the road, in the grass, on the sidewalk or clear.
function streetBands(map) {
  const near = new Near();
  for (const e of map.edges.values()) {
    if (e.ring) continue;
    const [verge, walk] = streetOf(e);
    for (let k = 1; k < e.pts.length; k++) {
      const a = e.pts[k - 1],
        b = e.pts[k];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      const item = {
        a,
        ux: (b[0] - a[0]) / L,
        uy: (b[1] - a[1]) / L,
        L,
        lo: e.asphalt[0],
        hi: e.asphalt[1],
        verge,
        walk,
      };
      const r = Math.max(-item.lo, item.hi) + 6;
      const [x0, y0, x1, y1] = bounds([a, b]);
      near.add(item, x0 - r, y0 - r, x1 + r, y1 + r);
    }
  }
  return (x, y) => {
    let where = "clear";
    for (const { a, ux, uy, L, lo, hi, verge, walk } of near.at(x, y)) {
      const t = (x - a[0]) * ux + (y - a[1]) * uy;
      if (t < 0 || t > L) continue;
      const lat = (x - a[0]) * uy - (y - a[1]) * ux;
      const out = Math.max(lo - lat, lat - hi) - GUTTER - CURB;
      if (out < -SLACK_M) return "road";
      if (out > verge + SLACK_M && out < verge + walk - SLACK_M) where = "sidewalk";
      else if (out <= verge + SLACK_M && where === "clear") where = "verge";
    }
    return where;
  };
}

function checkPlan(id, key) {
  const map = loadMap(key);
  const before = JSON.stringify(map.pack).length;
  const style = CITY_STYLES[id];
  const buildings = atOnce(buildingSteps(map, { houseColors: style?.houses, frontage: style?.frontage }));
  const { shapes, doors } = buildings.userData;
  const walks = walksOf(buildings);
  const options = { id, shapes, doors, keep: walks, water: outskirtsOf(map).water };
  const { random } = Math;
  Math.random = () => assert.fail("a plan must not draw random numbers");
  const plan = atOnce(yardPlanSteps(map, options));
  Math.random = random;
  assert.equal(JSON.stringify(map.pack).length, before, `${id}: planning leaves the map alone`);
  const { pieces, ground, cars, lots, counts } = plan;
  assert.ok(pieces.length > 10000 && counts.yards > 300 && lots.length > 30, `${id}: ${JSON.stringify(counts)}`);

  // --- off the pavement, the buildings, the trunks and the posts ---
  const band = streetBands(map);
  const solid = new Near();
  for (const { pts } of shapes) solid.add(pts, ...bounds(pts));
  for (const b of map.pack.buildings ?? []) if (b?.pts?.length) solid.add(b.pts, ...bounds(b.pts));
  const fills = new Near();
  for (const { poly } of junctionFills(map)) fills.add(poly, ...bounds(poly));
  const posts = new Near();
  for (const c of sceneryFor(map).circles) posts.add(c, c.x - 2, c.y - 2, c.x + 2, c.y + 2);
  const aprons = new Near();
  for (const s of apronSites(map)) aprons.add(s, s.cx - 14, s.cy - 14, s.cx + 14, s.cy + 14);
  const paths = new Near();
  for (const poly of walks) paths.add(poly, ...bounds(poly));
  const wrong = {
    path: 0,
    road: 0,
    sidewalk: 0,
    junction: 0,
    building: 0,
    post: 0,
    driveway: 0,
    tall: 0,
    verge: 0,
    high: 0,
  };
  let low = 0;
  const first = {};
  const fault = (what, piece) => {
    wrong[what]++;
    first[what] ??= `${piece.kind} at ${piece.x.toFixed(1)}, ${piece.y.toFixed(1)}`;
  };
  for (const piece of pieces) {
    const top = topOf(piece);
    const box = footprint(piece);
    const points = outline(box);
    if (![piece.x, piece.y, piece.h, top].every(Number.isFinite) || top > YARD_TOP_M) fault("high", piece);
    const at = points.map(([x, y]) => band(x, y));
    if (at.includes("road")) fault("road", piece);
    else if (at.includes("sidewalk")) fault("sidewalk", piece);
    else if (at.includes("verge")) {
      low++;
      if (top > VERGE_TOP_M) fault("verge", piece);
    }
    if (points.some(([x, y]) => fills.at(x, y).some((poly) => inside(x, y, poly)))) fault("junction", piece);
    // (a plant against a wall may brush it)
    const core = outline({ ...box, hl: Math.max(0, box.hl - 0.12), hw: Math.max(0, box.hw - 0.12) });
    if (core.some(([x, y]) => solid.at(x, y).some((poly) => inside(x, y, poly)))) fault("building", piece);
    // (tubs and benches may stand on the paving before a shop)
    if (
      !["planter", "bench"].includes(piece.kind) &&
      core.some(([x, y]) => paths.at(x, y).some((poly) => inside(x, y, poly)))
    )
      fault("path", piece);
    for (const c of posts.at(piece.x, piece.y)) {
      const dx = c.x - box.x,
        dy = c.y - box.y;
      const a = Math.max(0, Math.abs(dx * box.ux + dy * box.uy) - box.hl),
        b = Math.max(0, Math.abs(dy * box.ux - dx * box.uy) - box.hw);
      if (Math.hypot(a, b) < c.radius) fault("post", piece);
    }
    for (const { cx, cy, ux, uy, hl, hw } of aprons.at(piece.x, piece.y)) {
      const deep = (piece.x - cx) * ux + (piece.y - cy) * uy + hl,
        wide = Math.abs((piece.y - cy) * ux - (piece.x - cx) * uy);
      if (
        points.some(
          ([x, y]) => Math.abs((x - cx) * ux + (y - cy) * uy) < hl && Math.abs((y - cy) * ux - (x - cx) * uy) < hw,
        )
      )
        fault("driveway", piece);
      // either side of a driveway a driver looks along the sidewalk
      else if (top > TALL_M && deep > 0 && deep < 3 && wide < 9) fault("tall", piece);
    }
    if (top > TALL_M)
      for (const c of posts.at(piece.x, piece.y))
        if (!["tree", "lamp_post"].includes(c.kind) && Math.hypot(c.x - piece.x, c.y - piece.y) < 3)
          fault("tall", piece);
  }
  assert.deepEqual(wrong, Object.fromEntries(Object.keys(wrong).map((k) => [k, 0])), `${id}: ${JSON.stringify(first)}`);
  assert.ok(low > 500, `${id}: ${low} plants beside the curb`);

  // --- what a driver sees ---
  const tall = new Near(10);
  for (const piece of pieces)
    if (topOf(piece) > TALL_M) tall.add(piece, piece.x - 1.5, piece.y - 1.5, piece.x + 1.5, piece.y + 1.5);
  const visibility = new Visibility(map);
  const covers = (eye, child) => {
    const L = Math.hypot(child[0] - eye[0], child[1] - eye[1]);
    const ux = (child[0] - eye[0]) / L,
      uy = (child[1] - eye[1]) / L;
    const seen = new Set();
    for (let t = 2; t < L; t += 4)
      for (const piece of tall.at(eye[0] + ux * t, eye[1] + uy * t)) {
        if (seen.has(piece)) continue;
        seen.add(piece);
        const { x, y, ux: bx, uy: by, hl, hw } = footprint(piece);
        const along = (x - eye[0]) * ux + (y - eye[1]) * uy,
          aside = Math.abs((y - eye[1]) * ux - (x - eye[0]) * uy);
        const reach = hl * Math.abs(bx * uy - by * ux) + hw * Math.abs(bx * ux + by * uy);
        if (along < 0 || along > L || aside > reach) continue;
        if (EYE_M + ((CHILD_M - EYE_M) * along) / L < topOf(piece)) return piece;
      }
    return null;
  };
  const meeting = new Map();
  for (const e of map.edges.values())
    for (const [node, out] of [
      [e.from, true],
      [e.to, false],
    ]) {
      if (!meeting.has(node)) meeting.set(node, []);
      meeting.get(node).push({ e, out });
    }
  let looks = 0,
    hidden = 0;
  const look = (eye, child, where) => {
    if (Math.hypot(child[0] - eye[0], child[1] - eye[1]) > SEEN_M) return;
    if (visibility.occluded(eye, child)) return;
    looks++;
    const piece = covers(eye, child);
    if (piece && !hidden++)
      first.hidden = `${piece.kind} at ${piece.x.toFixed(1)}, ${piece.y.toFixed(1)} seen from ${where}`;
  };
  let k = 0;
  for (const e of map.edges.values()) {
    const L = e.cum.at(-1);
    if (e.ring || L < 12) continue;
    const lane = e.lane_offsets[k++ % e.lane_offsets.length];
    // into the streets that meet ahead
    for (const back of [5, 13, 24, 41])
      if (back < L - 1)
        // (the same street the other way is behind the driver)
        for (const { e: f, out } of meeting.get(e.to) ?? [])
          if (f !== e && !f.ring && !(f.from === e.to && f.to === e.from))
            for (const far of [4, 11, 23, 37, 55]) {
              const M = f.cum.at(-1);
              if (far > M - 1) continue;
              for (const side of [-1, 1])
                look(
                  pointOn(e, L - back, lane),
                  pointOn(f, out ? far : M - far, sidewalkOffset(f, side)),
                  `${e.id} ${back} m before ${f.id}, ${far} m along it on side ${side}`,
                );
            }
    // and along the street itself, round its bends
    if (e.pts.length > 2)
      for (let s = 2; s < L - 20; s += 17)
        for (const ahead of [19, 38, 61])
          if (s + ahead < L)
            for (const side of [-1, 1])
              look(
                pointOn(e, s, lane),
                pointOn(e, s + ahead, sidewalkOffset(e, side)),
                `${e.id} at ${s}, ${ahead} m ahead on side ${side}`,
              );
  }
  assert.ok(looks > 3000, `${id}: only ${looks} sight lines`);
  assert.equal(hidden, 0, `${id}: ${hidden} of ${looks} sight lines covered, first by ${first.hidden}`);

  // --- parking lots ---
  const carBox = ({ x, y, psi }) => {
    const ux = Math.cos(psi),
      uy = Math.sin(psi),
      off = CAR.length / 2 - CAR.rearOverhang;
    return { x: x + ux * off, y: y + uy * off, ux, uy, hl: CAR.length / 2, hw: CAR.width / 2 };
  };
  let parked = 0;
  for (const lot of lots) {
    const where = `${id}: lot at ${lot.x.toFixed(0)}, ${lot.y.toFixed(0)}`;
    const local = ([x, y]) => {
      const dx = x - lot.at[0],
        dy = y - lot.at[1];
      return [dx * lot.u[0] + dy * lot.u[1], dx * lot.v[0] + dy * lot.v[1]];
    };
    // the entrance starts at a sidewalk
    const mouth = [lot.at[0] + lot.u[0] * lot.gate - lot.v[0] * 0.5, lot.at[1] + lot.u[1] * lot.gate - lot.v[1] * 0.5];
    assert.equal(band(...mouth), "sidewalk", `${where} opens onto a sidewalk`);
    const boxes = lot.cars.map(carBox);
    parked += boxes.length;
    for (const [i, box] of boxes.entries()) {
      for (const point of outline(box)) {
        const [u, v] = local(point);
        assert.ok(u > 0 && u < lot.W && v > lot.front && v < lot.back + 0.3, `${where}: a car sticks out`);
        assert.ok(v > 2.5, `${where}: a car stands by the sidewalk`);
        assert.ok(!solid.at(...point).some((poly) => inside(...point, poly)), `${where}: a car stands in a building`);
      }
      for (const other of boxes.slice(i + 1))
        assert.ok(Math.hypot(box.x - other.x, box.y - other.y) > CAR.width + 0.2, `${where}: two cars overlap`);
    }
  }
  assert.equal(cars.length, parked, `${id}: every car belongs to a lot`);
  assert.ok(parked > lots.length, `${id}: ${parked} cars in ${lots.length} lots`);
  assert.ok(ground.every(({ quads }) => quads.flat().every(([x, y, s, d]) => Number.isFinite(x + y + s + d))));
  return { plan, again: () => atOnce(yardPlanSteps(loadMap(key), options)), looks };
}

assert.deepEqual(Object.keys(YARD_STYLES).sort(), Object.keys(MAPS).sort(), "every neighbourhood has its own yards");
const only = process.argv.slice(2);
const mixes = [];
for (const [id, key] of Object.entries(MAPS)) {
  if (only.length && !only.includes(id)) continue;
  const { plan, again, looks } = checkPlan(id, key);
  if (id === "halifax" || only.length) {
    const digest = ({ pieces, ground, cars }) => JSON.stringify([pieces, ground, cars]);
    assert.ok(digest(plan) === digest(again()), `${id}: the same map gives the same yards`);
  }
  // the share of each kind of front edge
  const edges = ["picket", "iron", "slat", "chain", "rail", "granite", "brick", "timber", "box"];
  const n = edges.map((kind) => plan.pieces.filter((piece) => piece.kind === kind).length);
  const total = n.reduce((a, b) => a + b, 0);
  mixes.push([id, n.map((v) => v / total)]);
  console.log(
    `${id}: ${plan.pieces.length} pieces, ${plan.lots.length} lots, ${plan.cars.length} cars, ${looks} sight lines clear`,
  );
}
for (const [i, [a, p]] of mixes.entries())
  for (const [b, q] of mixes.slice(i + 1)) {
    const apart = p.reduce((sum, v, k) => sum + Math.abs(v - q[k]), 0) / 2;
    assert.ok(apart > 0.08, `${a} and ${b} have nearly the same fences and walls (${apart.toFixed(2)} apart)`);
  }
console.log("yard plan OK");
process.exit(0);
