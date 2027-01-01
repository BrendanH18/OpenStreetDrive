import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KITSILANO, SASKATOON, THREE, loadMap, patched } from "./k2_render_world_env.mjs";

const { buildRoads, laneTurns } = await import("../static/js/render/roads.js");
const { CITY_ROADS, asphaltMaterial, setRoadDetail, sidewalkMaterial } = await import(
  "../static/js/render/road-surface.js"
);
const { MARK_ATTRIBUTES, laneArrow, markLine, markRect, paintMaterial } = await import(
  "../static/js/render/road-marks.js"
);
const { GeoBuilder } = await import("../static/js/render/geo.js");
const { buildPotholes } = await import("../static/js/render/potholes.js");
const { buildPuddles } = await import("../static/js/render/puddles.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { WeatherView } = await import("../static/js/render/weather.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");
const weatherFor = (scene) => new WeatherView({ scene, camera: new THREE.PerspectiveCamera(), quality: "low" });

// --- every bundled city wears its own way ---
const cities = [
  ...readFileSync(new URL("../jev/maps.py", import.meta.url), "utf8").matchAll(/^ {8}"id": "(\w+)"/gm),
].map(([, id]) => id);
assert.ok(cities.length >= 12, `${cities.length} cities`);
for (const id of cities) assert.ok(Object.hasOwn(CITY_ROADS, id), `${id} has its own roads`);
assert.equal(new Set(Object.values(CITY_ROADS).map(String)).size, Object.keys(CITY_ROADS).length, "no two alike");

// --- lane arrows ---
let arrows = 0;
for (const map of [loadMap(KITSILANO), loadMap(SASKATOON)]) {
  const banned = new Set((map.restrictions || []).map((r) => r.from));
  for (const e of map.edges.values()) {
    const lanes = laneTurns(map, e);
    if (!lanes) continue;
    arrows++;
    assert.ok(e.control.type === "signal" && e.lanes > 1 && lanes.length === e.lanes);
    assert.equal(banned.has(e.id), false, `${e.id}: no arrows where a turn is banned`);
    const ways = new Set(map.successors(e.id).map((id) => map.classifyTurn(map.turnAngle(e.id, id))));
    lanes.forEach((turns, i) => {
      for (const way of turns) assert.ok(ways.has(way), `${e.id}: a ${way} arrow leads somewhere`);
      // (as sim/npc.js laneInto takes them)
      assert.ok(!turns.includes("left") || i === 0, "left from the first lane");
      assert.ok(!turns.includes("right") || i === e.lanes - 1, "right from the curb lane");
    });
  }
}
assert.ok(arrows > 10, `${arrows} approaches with arrows`);
{
  const approach = { id: "a", to: "n", lanes: 2, control: { type: "signal", s_line: 60 } };
  const exits = { l: 1.57, s: 0, r: -1.57 };
  const map = {
    edges: new Map(Object.keys(exits).map((id) => [id, { id, length: 80 }])),
    successors: () => Object.keys(exits),
    turnAngle: (_from, to) => exits[to],
    classifyTurn: (a) => (Math.abs(a) < 0.4 ? "straight" : a > 0 ? "left" : "right"),
  };
  assert.deepEqual(laneTurns(map, approach), [
    ["left", "straight"],
    ["straight", "right"],
  ]);
  assert.equal(laneTurns({ ...map, restrictions: [{ from: "a", to: ["l"] }] }, approach), null);
  assert.deepEqual(laneTurns({ ...map, buslanes: [{ edge: "a", lane: 1 }] }, approach)[1], [], "none in a bus lane");
  assert.equal(laneTurns(map, { ...approach, control: { type: "stop", s_line: 60 } }), null);
  map.edges.get("s").length = 9;
  assert.equal(laneTurns(map, approach), null, "nor where the junction goes on past a short link");
}

// --- paint: its own size, whatever the quad's, and facing up ---
function* lanePoints(p, { x, y, heading }) {
  const c = Math.cos(heading),
    s = Math.sin(heading);
  for (let i = 0; i < p.count; i++) {
    const dx = p.getX(i) - x,
      dy = -p.getZ(i) - y;
    yield [dx * c + dy * s, dx * s - dy * c];
  }
}
const facesUp = (p) => {
  for (let i = 0; i < p.count; i += 3) {
    const cross =
      (p.getZ(i + 1) - p.getZ(i)) * (p.getX(i + 2) - p.getX(i)) -
      (p.getX(i + 1) - p.getX(i)) * (p.getZ(i + 2) - p.getZ(i));
    if (!(cross > 0)) return false;
  }
  return p.count > 0;
};
for (const turns of [["left"], ["right"], ["straight"], ["left", "straight"], ["straight", "right"]]) {
  const b = new GeoBuilder({ attributes: MARK_ATTRIBUTES });
  laneArrow(b, 10, 20, 0.7, turns);
  const g = b.toGeometry();
  assert.ok(facesUp(g.attributes.position), `${turns} faces the sky`);
  assert.ok(g.boundingSphere.radius < 2.6, "an arrow fits in its lane");
  const tips = new Set();
  for (const [ahead, right] of lanePoints(g.attributes.position, { x: 10, y: 20, heading: 0.7 })) {
    if (ahead > 1.8 && Math.abs(right) < 0.1) tips.add("straight");
    if (ahead > 0 && Math.abs(right) > 0.8) tips.add(right < 0 ? "left" : "right");
  }
  assert.deepEqual(tips, new Set(turns), `arrowheads for ${turns}`);
}
{
  const b = new GeoBuilder({ attributes: MARK_ATTRIBUTES });
  markRect(b, 0, 0, 0, 3, 0.55);
  markLine(
    b,
    [
      [0, 0],
      [50, 0],
    ],
    1.5,
    0.075,
    { from: 10, to: 13 },
  );
  const mark = b.toGeometry().getAttribute("aMark");
  const sizes = new Set();
  for (let i = 0; i < mark.count; i++) {
    sizes.add(`${(2 * mark.getY(i)).toFixed(2)}x${(2 * mark.getW(i)).toFixed(2)}`);
    assert.ok(Math.abs(mark.getX(i)) >= mark.getY(i) && Math.abs(mark.getZ(i)) >= mark.getW(i), "the quad holds it");
  }
  assert.deepEqual([...sizes].sort(), ["0.15x3.00", "0.55x3.00"]);
}

// --- Low leaves the finest detail out, whether a material is made before or after the setting changes ---
{
  const before = [asphaltMaterial(), sidewalkMaterial(), paintMaterial(0xffffff, { shaped: true })];
  assert.ok(before.every((m) => "ROAD_DETAIL" in m.defines));
  setRoadDetail("low");
  for (const m of [...before, asphaltMaterial(), sidewalkMaterial(), paintMaterial(0xffffff)])
    assert.equal("ROAD_DETAIL" in m.defines, false);
  setRoadDetail("ultra");
  assert.ok(before.every((m) => "ROAD_DETAIL" in m.defines));
  // High and Ultra add only the cracks to Low's three road texture reads.
  const wear = patched(before[0]).fragmentShader;
  const low = wear.replace(/#ifdef ROAD_DETAIL[\s\S]*?#(?:else|endif)/g, "");
  const reads = (code) => (code.match(/\btexture\w*\s*\(\s*(?:crackMap|wearMacro)\b/g) ?? []).length;
  assert.equal(reads(low), 3);
  assert.equal(reads(wear), 4);
  // The same film smooths the asphalt and sharpens its reflection, only in rain.
  const rain = wear.match(/if\s*\(\s*rainRings\s*>\s*0\.0\s*\)\s*\{([^{}]+)\}/)?.[1];
  assert.ok(rain, "rain gates the film");
  assert.match(rain, /\bponding\s*=[^;]*\brutFilm\b/);
  assert.match(rain, /\bpuddleBias\s*\+=[^;]*\brutFilm\b/);
  assert.doesNotMatch(rain, /\btexture\w*\s*\(/);
  // Slush builds on the shoulders of the wheel paths, outside the crossing tread.
  const snow = wear.match(/float roadSnowTrack\b[^{]+\{([^{}]*)\}/)?.[1];
  assert.ok(snow?.includes("#ifdef CROSSING_TREAD"));
  const [crossing, street] = snow.split("#else");
  assert.doesNotMatch(crossing, /\bridge\b/);
  assert.match(street, /\bbank\s*\+=[^;]*\bridge\b/);
  for (const code of [low, patched(before[1]).fragmentShader, patched(before[2]).fragmentShader])
    assert.doesNotMatch(code, /\b(?:rutFilm|rutDetail)\b/, "no rut detail on Low, sidewalks or paint");
}

// Project each rough outline onto the two axes of the simulated ellipse.
function reach(mesh, h) {
  let along = 0,
    across = 0;
  for (const [u, v] of lanePoints(mesh.geometry.attributes.position, h)) {
    if (Math.hypot(u, v) > 5) continue; // Another hole in the same mesh.
    along = Math.max(along, Math.abs(u));
    across = Math.max(across, Math.abs(v));
  }
  return [along, across];
}

// --- potholes: where the simulation has them, as large as they were ---
{
  const list = [
    { x: 30, y: 12, heading: 0.4, a: 0.6, b: 0.25, shape: 7 },
    { x: 80, y: -5, heading: 2, a: 0.8, b: 0.5, shape: 21 },
  ];
  const mount = (weather) => buildPotholes({ weather, potholes: { list } });
  const group = mount("dry"),
    [rim, hole] = group.children;
  for (const h of list) {
    const [along, across] = reach(hole, h),
      [outerA, outerB] = reach(rim, h);
    assert.ok(along > 0.85 * h.a && along < 1.3 * h.a, `lengthwise radius ${along}`);
    assert.ok(across > 0.85 * h.b && across < 1.3 * h.b, `crosswise radius ${across}`);
    assert.ok(outerA > along && outerB > across, "in a rim of broken asphalt");
  }
  const floor = patched(hole.material).fragmentShader;
  for (const added of ["pitWall", "pitStone"]) assert.ok(floor.includes(added), added);
  assert.ok(hole.material.color.getHex() === 0x2c2a27 && rim.renderOrder < hole.renderOrder);
  assert.ok(hole.renderOrder < LAYER.marking);
  const weather = weatherFor(group);
  const floors = new Map(),
    disposed = [];
  for (const name of ["dry", "rain", "snow", "fog", "dry"]) {
    const fresh = mount(name);
    weather.apply(name);
    weather.applySurfaces(fresh);
    for (const [i, mesh] of [rim, hole].entries()) {
      const expected = fresh.children[i].material;
      assert.ok(mesh.material.color.equals(expected.color), `${name} tint`);
      assert.equal(mesh.material.roughness, expected.roughness);
      assert.equal(mesh.material.depthWrite, false);
    }
    const wet = name === "rain" || name === "snow";
    const material = hole.material;
    assert.equal(material.roughness < 0.1, wet, `water in ${name}`);
    if (!floors.has(wet)) {
      floors.set(wet, material.id);
      material.addEventListener("dispose", () => disposed.push(material.id));
    }
    assert.equal(material.id, floors.get(wet), "reuse the floor");
    retireActor(fresh);
  }
  assert.notEqual(floors.get(false), floors.get(true));
  assert.equal(disposed.length, 0);
  retireActor(group);
  assert.deepEqual(disposed.sort(), [...floors.values()].sort(), "retire both floors once");
}

// --- puddles: where the simulation has them, as large, and a mirror right across ---
{
  const h = { x: 12, y: 4, heading: 0.3, a: 2, b: 0.3, shape: 5 };
  const [water] = buildPuddles({ weather: "rain", puddles: { enabled: true, list: [h] } }).children;
  const [along, across] = reach(water, h);
  assert.ok(along > 0.85 * h.a && along < 1.2 * h.a && across > 0.85 * h.b && across < 1.2 * h.b);
  assert.equal(water.material.defines.PUDDLE_BIAS, "1.0");
}

// --- nothing on the ground sinks under it ---
{
  const box = new THREE.Box3();
  for (const mesh of buildRoads(loadMap(KITSILANO), { city: "kitsilano" }).group.children) {
    if (!mesh.isMesh || mesh.isInstancedMesh || !(mesh.renderOrder < 0)) continue;
    mesh.geometry.computeBoundingBox();
    box.copy(mesh.geometry.boundingBox);
    assert.ok(box.min.y >= 0, `layer ${mesh.renderOrder} reaches ${box.min.y}`);
  }
}
console.log(`road looks: ${arrows} approaches with arrows, ${cities.length} cities`);
process.exit(0);
