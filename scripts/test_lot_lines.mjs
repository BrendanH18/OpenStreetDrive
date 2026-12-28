// The street and parcel surveys are independent. Only a house that fits one lot can use its boundaries.
import assert from "./safe_assert.mjs";
import { names, readFixturePack } from "./drive_lab_maps.mjs";
import { mapFingerprint, simulatedPack } from "../static/js/brain/recording.js";
import { LotLines, matchLots, parcelIndexSteps } from "../static/js/render/lot-lines.js";
import { GroundGrid, KEEP } from "../static/js/render/yard-grid.js";
import { atOnce } from "../static/js/slices.js";
import { PIECES, YardPlanner } from "../static/js/render/yard-plan.js";

const layer = (...parcels) => ({ parcels_version: "1", parcels });
const parcelIndex = (layer) => atOnce(parcelIndexSteps(layer));
const index = (...parcels) => parcelIndex(layer(...parcels));
for (const [x, right] of [
  [4.04, 8.04],
  [10.04, 70.04],
]) {
  const lot = {
    id: "inclusive",
    pts: [
      [x, 0],
      [right, 0],
      [right, 12],
      [x, 12],
    ],
  };
  assert.ok(index(lot) !== null, "the browser keeps the same inclusive side lengths as the importer");
}
const house = {
  i: 10,
  kind: "house",
  cx: 19,
  cy: -16,
  pts: [
    [15, -12],
    [24, -12],
    [24, -20],
    [15, -20],
  ],
};
const left = {
  id: "a",
  pts: [
    [12, -9],
    [26, -9],
    [27, -41],
    [13, -41],
  ],
};
const right = {
  id: "b",
  pts: [
    [26, -9],
    [37, -9],
    [38, -41],
    [27, -41],
  ],
};
const street = (sign) => ({
  edge: {
    pts: [
      [0, 0],
      [100, 0],
    ],
    cum: [0, 100],
  },
  base: sign * 8,
  sign,
  who: new Int32Array(100),
  wall: new Float32Array(100).fill(10),
  at: (s, d) => [s, -sign * (8 + d)],
});
const frontage = () => ({ b: 0, k0: 15, k1: 24, s0: 11, s1: 27 });
const moved = {
  ...house,
  i: 11,
  cx: 32,
  pts: [
    [29, -12],
    [35, -12],
    [35, -20],
    [29, -20],
  ],
};
for (const sign of [-1, 1]) {
  const flip = (o) => ({ ...o, ...("cy" in o && { cy: o.cy * sign }), pts: o.pts.map(([x, y]) => [x, sign * y]) });
  const a = frontage(),
    b = { b: 1, k0: 29, k1: 35, s0: 27, s1: 39, before: a };
  a.after = b;
  const side = street(sign);
  const borders = new LotLines(PIECES.cedar.hw);
  matchLots(index(flip(right), flip(left)), side, [a, b], [flip(house), flip(moved)], borders);
  assert.deepEqual([a.s0, a.s1, b.s0, b.s1], [12, 26, 26, 37]);
  assert.equal(a.lot.front, 1);
  assert.equal(a.lot.back, 33);
  for (const d of [1, 17, 33]) {
    const p = a.lot.at(a.s1, d);
    assert.deepEqual(p, b.lot.at(b.s0, d));
    assert.deepEqual(p, [26 + (d - 1) / 32, -sign * (8 + d)]);
  }
  assert.deepEqual(a.lot.at(a.s0, a.lot.back), [13, -sign * 41]);

  // From the cross street the divider between the back yards looks like open
  // ground. A late hedge used to grow through this island on Ontario Street.
  const openBed = (s, lines) => {
    let plants = 0;
    const yard = Object.assign(Object.create(YardPlanner.prototype), {
      ground: [],
      style: { stone: 0 },
      plant() {
        plants++;
      },
    });
    yard.islandBed(side, s, 17, 2.5, 1.15, "open:e155:1:36:far1", lines);
    return [yard.ground.length, plants];
  };
  assert.deepEqual(openBed(26.5, borders), [0, 0], "no stone, mulch or plants across the divider");
  assert.deepEqual(openBed(5, borders), [2, 7], "outside both properties, leave the plan alone");
  assert.deepEqual(openBed(19, borders), [2, 7], "a bed wholly inside stays");
  assert.deepEqual(openBed(26.5, null), [2, 7], "no survey, no restriction");
  const tip = [
    [11, -11],
    [11, -8],
    [14, -8],
  ];
  assert.ok(borders.crosses(flip({ pts: tip }).pts), "a corner between vertices crosses the bed");
  assert.ok(!borders.crosses(flip({ pts: tip.map(([x, y]) => [x - 2, y]) }).pts), "clear of that corner");
  const strip = (y) =>
    flip({
      pts: [
        [17, y],
        [18, y],
        [18, y + 0.1],
      ],
    }).pts;
  assert.ok(borders.crosses(strip(-8.7)), "30 cm from the centre line is still inside the cedar");
  assert.ok(!borders.crosses(strip(-8.5)), "50 cm clears the cedar");

  // From Balsam Street a bed can be well behind the six metres of open lawn
  // that the planner reserves. Late fences and a second street must see it.
  for (const lines of [borders, null]) {
    const grid = new GroundGrid();
    const cross = { ...side, open: new Float32Array(100).fill(21), heading: () => 0 };
    const planner = Object.assign(Object.create(YardPlanner.prototype), {
      grid,
      low: new GroundGrid(),
      counts: { open: 0 },
      ground: [],
      style: { open: { box: 1 }, stone: 0 },
      line() {},
      plant(_kind, street, s, d) {
        assert.equal(grid.at(...street.at(s, d)) & KEEP, 0, "the bed is open to its own planting");
      },
    });
    planner.openGround(cross, 13, 25, "open:e155:1:36", lines);
    const beds = planner.ground.filter((sheet) => sheet.surface === "stone");
    assert.ok(beds.length > 0, "a bed was planted beyond the open lawn");
    for (const { quads } of beds) {
      const [x, y, s, d] = quads[0][0];
      assert.ok(d > 6 && grid.at(x, y) & KEEP, "a late fence sees the bed");
      assert.ok(!planner.clearArea(cross, s - 1, s + 1, d - 1, d + 1), "another street cannot replant the centre");
    }
  }

  // On a 14 m frontage the second bed has less room than the first. Check
  // the stone edging too, using the seed of a bed on West 13th Avenue.
  const garden = Object.assign(Object.create(YardPlanner.prototype), {
    ground: [],
    style: { stone: 0 },
    clearArea: () => true,
    plant() {},
  });
  garden.lawnFeature(a.lot, a, { feature: true }, "yard:1869:e26:1", 4);
  assert.equal(garden.ground.length, 4, "two edged beds");
  for (const { quads } of garden.ground)
    for (const [, , s] of quads.flat()) assert.ok(s >= a.s0 && s <= a.s1, "the bed stays on its own lot");
  const estimated = { ...a, lot: undefined, s0: a.s1 - 12 };
  const stretches = [];
  garden.lawnBed = (_side, from, room) => stretches.push([from, from + room]);
  garden.lawnFeature(side, estimated, { feature: true }, "yard:1869:e26:1", 4);
  assert.deepEqual(
    stretches,
    [
      [14, 21.5],
      [21.5, 26],
    ],
    "the neighbour's bed also stops at the surveyed line",
  );

  // A corner house has its porch on the cross street, where an inferred
  // back would extend into the neighbouring property.
  const streetFace = { ...a, near: 4, depth: 4 };
  const crossFace = { ...frontage(), near: 2, depth: 2 };
  const main = { sign, frame: () => ({ nx: 0, ny: -1 }), fronts: [streetFace] };
  const cross = { sign, frame: () => ({ nx: 1, ny: 0 }), fronts: [crossFace] };
  for (const sides of [
    [main, cross],
    [cross, main],
  ]) {
    const chosen = [];
    const corner = Object.assign(Object.create(YardPlanner.prototype), {
      sides,
      shapes: [{ ...flip(house), boxes: [{ part: "porch", ux: -sign, uy: 0 }] }],
      frontLines: () => [],
      backsAlong: (street) => chosen.push(street === main ? "main" : "cross"),
    });
    atOnce(corner.backs());
    assert.deepEqual(chosen, ["main"], "the mapped lot sets the back yard on either traversal");
    chosen.length = 0;
    crossFace.lot = streetFace.lot;
    atOnce(corner.backs());
    assert.deepEqual(chosen, ["cross"], "the porch still decides between two mapped frontages");
    delete crossFace.lot;
    chosen.length = 0;
    streetFace.depth = 17;
    atOnce(corner.backs());
    assert.deepEqual(chosen, [], "a deep mapped front still rules out an inferred back across the boundary");
    streetFace.depth = 4;
  }

  // Inspect the lines the planner asks for, before they are cut into panels or
  // trimmed by obstacles. Only one neighbour draws a shared fence.
  const lines = [];
  const planner = Object.assign(Object.create(YardPlanner.prototype), {
    counts: { backs: 0, yards: 0 },
    style: { backs: { fences: { board: 1 }, wood: [0x876543], gates: 0, binShare: 0, items: { patio: 1 } } },
    grid: { polygon() {} },
    backLine(_kind, at, from, to) {
      lines.push([at(from), at(to)]);
    },
  });
  const back = (f, depth) => ({ f: { ...f, wall: () => 10 }, rear: depth - 4, back: depth, key: "back" });
  const deep = {
    ...right,
    pts: [
      [26, -9],
      [37, -9],
      [38.125, -45],
      [27.125, -45],
    ],
  };
  const end = [27.125, -sign * 45];
  for (const lots of [[left, deep], [left], [deep]]) {
    const first = frontage(),
      second = { b: 1, k0: 29, k1: 35, s0: 27, s1: 39, before: first };
    first.after = second;
    matchLots(index(...lots.map(flip)), side, [first, second], [flip(house), flip(moved)]);
    lines.length = 0;
    planner.backYard(side, back(first, 31), null, back(second, 37));
    assert.deepEqual(lines[0][1], end, "the single side fence reaches the deeper back");
    if (!first.lot)
      assert.deepEqual(lines.at(-1)[1], second.lot.at(second.s0, 31), "the estimated back meets the right divider");
    if (lots.length === 1 && first.lot) {
      lines.length = 0;
      planner.backYard(side, back(second, 37), null, null);
      assert.deepEqual(lines[1][1], end, "a house without a back plan still gives its neighbour the boundary");
      assert.deepEqual(lines.at(-1)[0], end, "the estimated back meets the left divider");
    }
  }
  for (const depth of [29, 37]) {
    const first = { ...frontage(), k1: 26 },
      second = { b: 1, k0: 29, k1: 35, s0: 27, s1: 39, before: first };
    first.after = second;
    matchLots(index(flip(left)), side, [first, second], [flip(house), flip(moved)]);
    assert.equal(first.s1, first.k1);
    const a = back(first, 31),
      b = back(second, depth);
    lines.length = 0;
    planner.backYard(side, a, null, b);
    planner.backYard(side, b, a, null);
    assert.equal(lines.length, 5, "two backs, two outside edges and one divider");
    assert.deepEqual(lines[0][1], first.lot.at(first.s1, Math.max(33, depth)), "either neighbour can provide room");
  }

  // Only one house has room for a back yard. The divider is 30 cm from
  // that house and the neighbour's lot continues another four metres.
  for (const onLeft of [true, false]) {
    const divider = onLeft ? 24.3 : 28.7;
    const first = frontage(),
      second = { b: 1, k0: 29, k1: 35, s0: 27, s1: 39, before: first };
    first.after = second;
    const lot = (id, lo, hi, far) =>
      flip({
        id,
        pts: [
          [lo, -9],
          [hi, -9],
          [hi, -far],
          [lo, -far],
        ],
      });
    const lots = index(lot("a", 12, divider, onLeft ? 41 : 45), lot("b", divider, 37, onLeft ? 45 : 41));
    matchLots(lots, side, [first, second], [flip(house), flip(moved)]);
    const own = onLeft ? first : second;
    assert.ok(first.lot && second.lot);
    const bins = [];
    planner.style.backs.binShare = 1;
    planner.place = (kind, x) => {
      if (kind === "bins") bins.push(x);
      return false;
    };
    lines.length = 0;
    planner.backYard(side, back(own, 31), null, null);
    assert.equal(lines.length, 3, "one plan still draws both sides and the back");
    assert.deepEqual(lines[onLeft ? 0 : 1][1], [divider, -sign * 45], "follow the longer shared edge");
    assert.ok(bins.length > 0 && bins.every((x) => x > own.s0 && x < own.s1), "bins stay on their own lot");
    planner.style.backs.binShare = 0;
  }

  // The front fence sits five metres behind the sidewalk. Lawn features, soil
  // and the first row of planting must all be inside it.
  const lot = {
    ...left,
    pts: [
      [12, -13],
      [26, -13],
      [27, -41],
      [13, -41],
    ],
  };
  const recessed = { ...house, cy: -22, pts: house.pts.map(([x, y]) => [x, y - 6]) };
  const front = { ...frontage(), depth: 10, near: 10, wall: () => 10 };
  matchLots(index(flip(lot)), side, [front], [flip(recessed)]);
  assert.equal(front.lot.front, 5);
  const plants = [],
    strips = [];
  Object.assign(planner, {
    low: { hits: () => false },
    line(_kind, at, from, to) {
      lines.push([at(from), at(to)]);
      return [];
    },
    plant(kind, _side, _s, depth) {
      plants.push([kind, depth - PIECES[kind].hw]);
      return true;
    },
    strip(_side, _kind, _color, from, _to, start) {
      strips.push(start(from));
    },
    use() {},
    gaps: () => [],
  });
  for (const cover of ["garden", "lawn"]) {
    lines.length = plants.length = strips.length = 0;
    planner.recipe = () => ({ cover, edge: "picket", key: "test", veg: true });
    planner.house(side, front, recessed);
    assert.equal(lines[0][0][1], -sign * 13);
    assert.ok(plants.length > 0 && plants.every(([, depth]) => depth > 5.07));
    if (cover === "lawn") assert.ok(plants.some(([kind]) => kind === "veg"));
    else assert.ok(strips.length > 0 && strips.every((depth) => depth >= 5));
  }
  const skewed = {
    ...left,
    pts: [
      [12, -7.5],
      [26, -8.5],
      [27, -41],
      [13, -41],
    ],
  };
  matchLots(index(flip(skewed)), side, [front], [flip(recessed)]);
  lines.length = 0;
  planner.house(side, front, recessed);
  assert.ok(
    lines[0].every(([, y]) => -sign * y > 8.25),
    "both front corners clear the sidewalk",
  );
}

const f = frontage();
const after = { b: 1, k0: 29, k1: 35, s0: 27, s1: 39, before: f };
f.after = after;
matchLots(index(left), street(1), [f, after], [house, moved]);
assert.equal(after.s0, 26, "the estimated yard ends at the mapped one");
assert.equal(after.lot, undefined);

const blocked = street(1);
blocked.who[12] = -2;
for (const [lots, building, side = street(1)] of [
  [index(left, { ...left, id: "duplicate" }), house],
  [index(left), { ...house, pts: [...house.pts, [27, -16]] }],
  [index(left), { ...house, i: "painted house" }],
  [index(left), { ...house, kind: "apartments" }],
  [index(left), house, blocked],
  [
    index({
      ...left,
      pts: [
        [12, -9],
        [26, -9],
        [29, -41],
        [15, -41],
      ],
    }),
    house,
  ],
]) {
  const f = frontage();
  matchLots(lots, side, [f], [building]);
  assert.deepEqual(f, frontage(), "a poor match leaves both estimates untouched");
}
const huge = Array(4).fill([1e30, 1e30]);
for (const data of [null, {}, layer(), layer({ id: "x", pts: huge }), { ...layer(left), parcels_version: "2" }])
  assert.equal(parcelIndex(data), null);

for (const id of ["kitsilano", "mount_pleasant"]) {
  const pack = readFixturePack(names[id], { layers: ["coast", "parcels"] });
  assert.ok(pack.parcels.parcels.length > 1000);
  const plain = { ...pack };
  delete plain.parcels;
  assert.equal(mapFingerprint({ pack }), mapFingerprint({ pack: plain }), `${id} recordings ignore lot lines`);
  assert.equal("parcels" in simulatedPack(pack), false);
  assert.equal("parcels" in pack, true, "the renderer still has the layer");
}
console.log("Mapped homes, shared fences, missing neighbours, estimates and recording fingerprints OK");
