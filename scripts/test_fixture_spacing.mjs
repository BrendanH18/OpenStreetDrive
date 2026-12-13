// Roadside fixture spacing (render/fixture-spacing.js): wire poles and park lanterns keep their
// claim along the curb clear of the simulation's street lamps and of each other, manhole lids stay
// off lane paint, gutters and other carriageways' curbs, the street-review cases on Tommy Banks Way
// (Edmonton) and Broadway (Saskatoon) are resolved, and the simulation's scenery is untouched.
import assert from "./safe_assert.mjs";
import { loadMap } from "./k2_render_world_env.mjs";

const { CURB_CLAIM_M, MAX_SHIFT_M, PAINT_CLEAR_M, CURB_CLEAR_M, curbShifts, spacingReport } = await import(
  "../static/js/render/fixture-spacing.js"
);
const { streetFurniture } = await import("../static/js/render/furniture.js");
const { streetLids, LID_R } = await import("../static/js/render/roads.js");
const { pathLamps } = await import("../static/js/render/parks.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { projectPoint } = await import("../static/js/map/mapdata.js");
const { GUTTER, CURB } = await import("../static/js/map/streets.js");

const GAP = 2 * CURB_CLAIM_M - 1e-6;
const near = (list, x, y, r) => list.filter((p) => Math.abs(p.x - x) < r && Math.hypot(p.x - x, p.y - y) < r);

// --- the shift order ---
assert.deepEqual(curbShifts("hydrant"), [0], "small pieces never shift");
const shifts = curbShifts("pole");
assert.equal(shifts[0], 0);
assert.equal(Math.max(...shifts.map(Math.abs)), MAX_SHIFT_M);
assert.deepEqual(shifts.slice(1, 5), [1, -1, 2, -2], "nearer first, forward before back");

const MAPS = { kitsilano: "623b012bc8b5", edmonton: "3e794edbefcb", saskatoon: "ca5573a8d934" };
const loaded = {};
for (const [name, key] of Object.entries(MAPS)) {
  const map = loadMap(key);
  const scenery = sceneryFor(map);
  const before = JSON.stringify(scenery.lamps.map((l) => [l.id, l.x, l.y])) + scenery.circles.length;
  // Nothing here may draw from a random stream.
  const random = Math.random;
  Math.random = () => {
    throw new Error("fixture spacing drew a random number");
  };
  const report = spacingReport();
  let items, lids, lanterns;
  try {
    items = streetFurniture(map, report);
    lids = streetLids(map, report);
    lanterns = pathLamps(map, undefined, report);
  } finally {
    Math.random = random;
  }
  // the simulation's lamps and obstacles are exactly as they were
  assert.equal(JSON.stringify(scenery.lamps.map((l) => [l.id, l.x, l.y])) + scenery.circles.length, before, name);

  // tall fixtures: no claim overlaps a street lamp's or another's
  const lamps = scenery.lamps.map(({ x, y }) => ({ x, y }));
  const poles = items.filter((i) => i.kind === "pole");
  const tall = [...poles, ...lanterns];
  for (const p of tall) {
    assert.equal(near(lamps, p.x, p.y, GAP).length, 0, `${name}: ${p.key ?? "lantern"} beside a street lamp`);
    assert.equal(near(tall, p.x, p.y, GAP).length, 1, `${name}: ${p.key ?? "lantern"} beside another tall fixture`);
  }
  assert.ok((report.moved.pole ?? 0) > 20, `${name}: ${report.moved.pole} poles moved`);
  assert.ok((report.dropped.pole ?? 0) <= (report.moved.pole ?? 0) / 10, `${name}: few poles left out`);
  // a moved pole stays on its run, within reach of its neighbours' wires
  for (const p of poles) assert.ok(p.run.startsWith(`${p.edge}:`));

  // lids: on the asphalt, off the lane paint, and clear of every other carriageway's raised curb
  for (const lid of lids) {
    const e = map.edges.get(lid.edge);
    assert.ok(lid.lat - LID_R >= e.asphalt[0] + CURB_CLEAR_M && lid.lat + LID_R <= e.asphalt[1] - CURB_CLEAR_M);
    const offs = e.lane_offsets;
    for (let i = 1; i < offs.length; i++)
      assert.ok(
        Math.abs(lid.lat - (offs[i - 1] + offs[i]) / 2) >= LID_R + PAINT_CLEAR_M,
        `${lid.edge} lid on a lane line`,
      );
  }
  console.log(
    `${name}: ${poles.length} poles (${report.moved.pole ?? 0} moved, ${report.dropped.pole ?? 0} left out), ` +
      `${lids.length} lids (${report.moved.cover ?? 0} moved, ${report.dropped.cover ?? 0} left out), ` +
      `${lanterns.length} lanterns (${report.moved.lantern ?? 0} moved)`,
  );
  loaded[name] = { map, items, lids };
}

// Tommy Banks Way NW: the nearest wire pole stood 1.7 m from a street lamp; it now keeps the gap.
{
  const { map, items } = loaded.edmonton;
  const lamp = sceneryFor(map).lamps.find((l) => l.id.startsWith("lamp_post:e292:62."));
  assert.ok(lamp, "the street lamp of the review stays");
  const pole = items.find((i) => i.key === "e292:pole:0");
  assert.ok(pole, "the pole moves rather than going");
  assert.ok(Math.hypot(pole.x - lamp.x, pole.y - lamp.y) >= GAP);
  assert.ok(Math.hypot(pole.x - lamp.x, pole.y - lamp.y) <= GAP + MAX_SHIFT_M);
}

// Broadway (Saskatoon), a divided road: the median-side lane of each carriageway runs under the
// other carriageway's raised curb, so the lids there move into the outer lanes.
{
  const { map, lids } = loaded.saskatoon;
  const e12 = lids.find((l) => l.edge === "e12" && Math.abs(l.s - 266.42) < 0.01);
  const e304 = lids.find((l) => l.edge === "e304" && Math.abs(l.s - 88.57) < 0.01);
  assert.ok(e12 && e304, "both lids are kept");
  assert.equal(e12.lat, map.edges.get("e12").lane_offsets[1]);
  assert.equal(e304.lat, map.edges.get("e304").lane_offsets[1]);
  // checked against the other carriageway directly: its curb face and top are clear of the lid
  for (const [lid, other] of [
    [e12, "e304"],
    [e304, "e12"],
  ]) {
    const o = map.edges.get(other);
    const { lateral } = projectPoint(o.pts, o.cum, [lid.x, lid.y]);
    for (const [face, out] of [
      [o.asphalt[0] - GUTTER, -1],
      [o.asphalt[1] + GUTTER, 1],
    ]) {
      const lo = Math.min(face, face + out * CURB),
        hi = Math.max(face, face + out * CURB);
      const gap = Math.max(lo - lateral, lateral - hi, 0);
      assert.ok(gap >= LID_R + CURB_CLEAR_M - 1e-9, `${other}'s curb ${gap.toFixed(2)} m from the lid`);
    }
  }
}

// placement stays deterministic
const again = streetFurniture(loaded.edmonton.map);
assert.equal(
  again.map((i) => `${i.key}@${i.x},${i.y}`).join("|"),
  loaded.edmonton.items.map((i) => `${i.key}@${i.x},${i.y}`).join("|"),
);
console.log("fixture spacing ok");
