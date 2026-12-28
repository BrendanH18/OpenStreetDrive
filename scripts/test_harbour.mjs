// Render the harbour edge from the map pack's coast layer.
import fs from "node:fs";
import assert from "./safe_assert.mjs";
import "./render_actor_test_support.mjs";

const { ShaderLib } = await import("three");
const { MapData } = await import("../static/js/map/mapdata.js");
const { names, readPreparedMap } = await import("./drive_lab_maps.mjs");
const { mapFingerprint, simulatedPack } = await import("../static/js/brain/recording.js");
const { apronPieces, buildHarbour, harbourGround, harbourPlan, inBerth, quayRows, BERTH_M, KERB_M } = await import(
  "../static/js/render/harbour.js"
);
const { seaBodies, waterMask } = await import("../static/js/render/water.js");

const maps = new URL("../data/maps/", import.meta.url);
function withCoast(id) {
  const pack = readPreparedMap(id);
  const file = new URL(`${names[id]}.coast.v1.json`, maps);
  const coast = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(coast.coast_version, "1", `${id}: coast layer version`);
  return { plain: new MapData(readPreparedMap(id)), map: new MapData({ ...pack, coast }) };
}

// distance from a point to the nearest street's asphalt edge (negative on the road)
function streetClearance(map, x, y) {
  let best = Infinity;
  for (const edge of map.edges.values()) {
    const pts = edge.pts;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1],
        [bx, by] = pts[i];
      const dx = bx - ax,
        dy = by - ay,
        l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t) - (edge.width ?? 7) / 2);
    }
  }
  return best;
}

let checks = 0;
const random = Math.random;
Math.random = () => {
  throw new Error("the harbour must not draw random numbers");
};

// --- Halifax: the waterfront along Lower Water Street ---
{
  const { plain, map } = withCoast("halifax");
  assert.equal(mapFingerprint(map), mapFingerprint(plain), "the coast stays out of the map fingerprint");
  assert.equal(Object.hasOwn(simulatedPack(map.pack), "coast"), false, "the simulated pack has no coast");
  assert.ok(map.coast.sea.length >= 1, "Halifax has mapped sea");
  const plan = harbourPlan(map);
  const again = harbourPlan(map);
  assert.equal(JSON.stringify(again.boats), JSON.stringify(plan.boats), "the layout repeats exactly");
  assert.ok(plan.quays.length >= 5, `Halifax has quays beside its streets (${plan.quays.length})`);
  assert.ok(plan.piers.length >= 10, `Halifax has wharves (${plan.piers.length})`);
  assert.ok(plan.boats.length >= 2, `boats lie alongside (${plan.boats.length})`);
  assert.ok(plan.lamps.length >= 10 && plan.bollards.length >= 10, "lamps and bollards line the quays");
  // the review's view: Lower Water Street at e235, looking north with the harbour to the right
  const pose = { x: 790.6, y: -159.3 };
  const nearest = Math.min(...plan.quays.flat().map((r) => Math.hypot(r.x - pose.x, r.y - pose.y)));
  assert.ok(nearest < 160, `a quay lies beside the Lower Water Street view (${nearest.toFixed(0)} m)`);
  const wet = waterMask(seaBodies(map), 3);
  assert.ok(wet(1000, -100) && !wet(pose.x, pose.y), "the harbour is east of the street, the street is dry");
  // nothing stands on a street, and every boat floats in the harbour
  for (const p of [...plan.posts, ...plan.lamps, ...plan.bollards])
    assert.ok(
      streetClearance(map, p.x, p.y) > 0.5,
      `harbour fitting at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) is off the road`,
    );
  for (const b of plan.boats) assert.ok(wet(b.x, b.y), `boat ${b.key} is in the water`);
  // the boardwalk keeps clear of the asphalt and footway
  for (const rows of plan.quays)
    for (const r of rows)
      if (r.w >= 1.5) {
        const x = r.x - r.nx * (0.7 + r.w),
          y = r.y - r.ny * (0.7 + r.w);
        assert.ok(streetClearance(map, x, y) > 1.5, "the boardwalk's inland edge stays off the footway");
      }
  // beyond the surveyed map the waterfront between Lower Water Street and the harbour is a paved apron:
  // never inside the map, on a street's sidewalk, in the water or on a wharf
  const [x0, y0, x1, y1] = map.extent;
  const onApron = (x, y) => plan.apron.some((r) => y >= r.y0 && y < r.y1 && x >= r.x0 && x <= r.x1);
  assert.ok(plan.apron.length >= 100, `Halifax has a waterfront apron (${plan.apron.length} runs)`);
  for (const r of plan.apron) {
    assert.ok(r.x1 - r.x0 >= 6 && r.y1 > r.y0, "apron runs have length");
    for (const x of [r.x0, (r.x0 + r.x1) / 2, r.x1]) {
      const y = (r.y0 + r.y1) / 2;
      assert.ok(!(x > x0 && x < x1 && y > y0 && y < y1), "the apron stays outside the surveyed map");
      const road = map.roadDistance(x, y);
      assert.ok(
        road.distance >= KERB_M - 0.5,
        `the apron at (${x.toFixed(1)}, ${y.toFixed(1)}) stops short of the sidewalk (${road.distance.toFixed(2)} m from ${road.edge?.id} ${road.edge?.asphalt}, lateral ${road.lateral?.toFixed(2)})`,
      );
      assert.ok(!wet(x, y), "the apron is on land");
    }
  }
  // the lawn east of the review's view is now waterfront, out to the harbour wall
  assert.ok(onApron(850, -150) && onApron(900, -150), "the apron fills the ground east of Lower Water Street");
  assert.ok(
    plan.apron.some((r) => r.wet1 && r.y0 < -100 && r.y1 > -200),
    "the apron meets the water east of the view",
  );
  assert.ok(harbourGround(map)(850, -150), "the filler city keeps off the apron");
  // the railing opens at each berth
  assert.ok(inBerth(BERTH_M) && !inBerth(BERTH_M / 2 + 5), "berths every BERTH_M");
  assert.ok(harbourGround(map)(plan.quays[0][0].x, plan.quays[0][0].y), "the filler city keeps off the quays");
  const group = buildHarbour(map);
  const meshes = group.children.filter((c) => c.isMesh);
  assert.ok(meshes.length <= 4, `the harbour is at most four draws (${meshes.length})`);
  assert.equal(meshes.filter((m) => m.castShadow).length, 1, "only the iron and boats cast shadows");
  assert.ok(group.userData.counts.boats === plan.boats.length, "counts match the plan");
  const deck = meshes.find((m) => m.geometry.hasAttribute("aDeck"));
  const { aDeck, normal } = deck.geometry.attributes;
  assert.equal([...new Set(aDeck.array)].sort().join(), "0,1,2", "plain stone, timber and granite paving");
  for (let i = 0; i < aDeck.count; i++)
    if (normal.getY(i) === 0) assert.equal(aDeck.getX(i), 0, "vertical sides are plain");
  const shader = { ...ShaderLib.standard, uniforms: {} };
  deck.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /vDeck\s*=\s*aDeck/);
  const fragment = shader.fragmentShader.replace(/\s+/g, "");
  assert.ok(fragment.includes("if(vDeck>0.5&&vDeck<1.5){floatplank="), "only timber gets plank seams");
  assert.ok(/\}elseif\(vDeck>1\.5\)\{[^}]*floatsett=/.test(fragment), "the granite branch is exclusive");
  checks += 1;
}

// --- Victoria: the Inner Harbour is inside the map; nothing lands on its streets or buildings ---
{
  const { map } = withCoast("victoria");
  const plan = harbourPlan(map);
  const wet = waterMask(seaBodies(map), 3);
  let wetJunctions = 0;
  for (const n of map.nodes.values()) if (wet(n.x, n.y)) wetJunctions++;
  assert.ok(wetJunctions <= 0.05 * map.nodes.size, `Victoria's junctions stay dry (${wetJunctions} wet)`);
  for (const p of [...plan.posts, ...plan.lamps, ...plan.bollards])
    assert.ok(streetClearance(map, p.x, p.y) > 0.5, "Victoria's harbour fittings are off the road");
  for (const b of plan.boats) assert.ok(wet(b.x, b.y), "Victoria's boats are in the water");
  // its apron is only narrow strips between the streets the quays line and the water, outside the map
  const [x0, y0, x1, y1] = map.extent;
  let area = 0;
  for (const r of plan.apron) {
    const x = (r.x0 + r.x1) / 2,
      y = (r.y0 + r.y1) / 2;
    assert.ok(!(x > x0 && x < x1 && y > y0 && y < y1), "Victoria's apron stays outside the map");
    assert.ok(map.roadDistance(x, y).distance >= KERB_M - 0.5, "Victoria's apron stops short of the sidewalk");
    assert.ok(!wet(x, y), "Victoria's apron is on land");
    area += (r.x1 - r.x0) * (r.y1 - r.y0);
  }
  assert.ok(area < 120_000, `Victoria's apron is small (${Math.round(area)} m²)`);
  checks += 1;
}

// --- Vancouver keeps its own English Bay; inland and river maps have no harbour at all ---
for (const id of ["kitsilano", "mount_pleasant"]) {
  const { plain, map } = withCoast(id);
  assert.equal(mapFingerprint(map), mapFingerprint(plain), `${id}: fingerprint unchanged`);
  const plan = harbourPlan(map, { sea: false });
  assert.equal(plan.quays.length + plan.piers.length, 0, `${id}: no quay or wharf beside its streets`);
  assert.equal(plan.apron.length, 0, `${id}: no waterfront apron`);
  assert.equal(buildHarbour(map, { sea: false }).children.length, 0, `${id}: nothing drawn`);
  checks += 1;
}
for (const id of ["saskatoon", "ottawa", "toronto", "calgary", "edmonton", "winnipeg", "montreal", "quebec_city"]) {
  const { map } = withCoast(id);
  assert.equal(map.coast.sea.length + map.coast.quays.length, 0, `${id}: no coastline (rivers stay parks.js water)`);
  assert.equal(buildHarbour(map).children.length, 0, `${id}: nothing drawn`);
  checks += 1;
}

// A street cut off at both ends, with no asphalt widths or roadDistance. Moving east across
// the first 50 m cell brings the shore three cells away into reach, starting at x = 43.25.
{
  const line = (x) => [
    [x, -5],
    [x, 5],
  ];
  const street = { id: "short", pts: line(100) };
  const quay = { edge: street.id, pts: line(150) };
  const ring = [
    [70, 0],
    [80, 0],
    [80, 6],
    [70, 6],
  ];
  const { apron } = harbourPlan({
    extent: [99, -5, 101, 5],
    edges: new Map([[street.id, street]]),
    coast: { quays: [quay], shores: [quay], piers: [{ ring }] },
  });
  assert.deepEqual([...new Set(apron.map((r) => r.y0))], [-6, -4, -2, 0, 2, 4], "the apron stops at both cut ends");
  const spans = (y0) => apron.filter((r) => r.y0 === y0).map((r) => [r.x0, r.x1]);
  const east = [108.5, 206.75];
  assert.deepEqual(spans(-6), [[43.25, 91.5], east], "exact street, shore and kerb limits");
  assert.deepEqual(spans(4), [[43.25, 69.75], [80, 91.5], east], "a pier splits the western run at its edges");
  checks += 1;
}

// --- a quay's rows: deduplicated, normals toward the water (right of travel) ---
{
  const rows = quayRows({
    pts: [
      [0, 0],
      [0, 0],
      [10, 0],
      [20, 0],
    ],
    widths: [1, 1, 2, 3],
  });
  assert.equal(rows.length, 3, "repeated points are dropped");
  assert.ok(rows[1].ny < -0.99 && rows[1].w === 2, "the water lies to the right of a quay");
  checks += 1;
}

// --- the apron's runs join row to row where they line up, so a slanting edge is smooth ---
{
  const run = (y0, x0, x1) => ({ y0, y1: y0 + 2, x0, x1, wet0: false, wet1: true });
  const slant = apronPieces([run(0, 0, 10), run(2, 1, 11)]);
  assert.equal(slant.length, 3, "two lined-up runs: a lower half, a join and an upper half");
  assert.ok(slant[1].a.y === 1 && slant[1].b.y === 3 && slant[1].b.x0 === 1, "the join runs middle to middle");
  assert.ok(
    slant.every((p) => p.wet1 && !p.wet0),
    "the water side stays the water side",
  );
  const fork = apronPieces([run(0, 0, 20), run(2, 0, 5), run(2, 10, 20)]);
  assert.equal(fork.length, 6, "a run meeting two others is left as half rows");
  checks += 1;
}

Math.random = random;
console.log(`harbour: ${checks} checks passed`);
