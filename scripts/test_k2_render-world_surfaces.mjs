import assert from "node:assert/strict";
import { KITSILANO, SASKATOON, THREE, loadMap, meshes, patched } from "./k2_render_world_env.mjs";

const { buildRoads, streetAge, CURB_RAMP_M, LETDOWN_M, curbProfile, clearOpenings } = await import(
  "../static/js/render/roads.js"
);
const B = await import("../static/js/render/buildings.js");
const { buildBridges, bridgeSpans, PARAPET_H } = await import("../static/js/render/bridges.js");
const { buildRail } = await import("../static/js/render/rail.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { snowable, WeatherView } = await import("../static/js/render/weather.js");
const { buildingShapes } = await import("../static/js/map/building-scenery.js");
const { commercialFronts, gardenWalk, streetHouses, reservedSites, buildingSites, chaseIndex } = await import(
  "../static/js/render/street-fronts.js"
);
const { outskirtsOf } = await import("../static/js/render/surroundings.js");
const { PointGrid, fixedScenery } = await import("../static/js/render/street-space.js");
const { broadleafForm } = await import("../static/js/render/trees.js");
const { buildDriveways } = await import("../static/js/render/driveway-reversers.js");
const { sidewalkOffset, streetOf } = await import("../static/js/map/streets.js");

const kits = loadMap(KITSILANO);
const saskatoon = loadMap(SASKATOON);

// --- the asphalt ---
const roads = buildRoads(kits);
const asphalt = roads.group.children.filter((m) => m.renderOrder === LAYER.asphalt);
const age = asphalt[0].geometry.getAttribute("aAge");
assert.ok(age && age.count === asphalt[0].geometry.getAttribute("position").count, "every asphalt vertex has an age");
const ages = new Set();
for (const m of asphalt) {
  const a = m.geometry.getAttribute("aAge");
  for (let i = 0; i < a.count; i += 37) ages.add(a.getX(i).toFixed(2));
}
assert.ok(ages.size > 20, `streets differ in age: ${ages.size}`);
const edges = [...kits.edges.values()];
const mean = (list) => list.reduce((s, e) => s + streetAge(e), 0) / list.length;
const arterials = edges.filter((e) => /^(primary|secondary|tertiary)/.test(e.cls)),
  side = edges.filter((e) => e.cls === "residential");
assert.ok(mean(arterials) < mean(side), "arterials are resurfaced more often");
assert.ok(edges.every((e) => streetAge(e) >= 0 && streetAge(e) <= 1));
const road = patched(asphalt[0].material);
for (const added of [
  "gutterPan",
  "oilDrip",
  "vAge",
  "vCrossing",
  "ponding",
  "roadWet",
  "shoulderSnow",
  "snowColor = SNOW_TINT",
])
  assert.ok(road.fragmentShader.includes(added), `asphalt shader has ${added}`);
// the snow track hook sits in the snow cover, after the drifts are worked out
const drift = road.fragmentShader.indexOf("snowCover = clamp(uSnow");
const track = road.fragmentShader.indexOf("snowCover * SNOW_TRACK");
const definition = road.fragmentShader.search(/^\s*#define SNOW_TRACK roadSnowTrack\( snowN, roadStreak \)\s*$/m);
assert.ok(drift > 0 && track > drift, "traffic wears tracks into the drifted snow");
assert.ok(definition >= 0 && definition < track, "the asphalt defines its wear function before applying it");
// (a surface without the hook keeps its snow as it was)
const plain = patched(snowable(new THREE.MeshStandardMaterial(), "grass"));
assert.ok(plain.fragmentShader.includes("#ifdef SNOW_TRACK") && !plain.fragmentShader.includes("#define SNOW_TRACK"));

// --- the sidewalks ---
const walks = roads.group.children.filter((m) => m.renderOrder === LAYER.sidewalk);
const walk = walks[0].geometry.getAttribute("aWalk");
let near = 0,
  far = 0;
for (let i = 0; i < walk.count; i++) walk.getX(i) < 0.01 ? near++ : walk.getX(i) > 0.99 && far++;
assert.ok(near > 0 && near === far, "each sidewalk runs 0 to 1 across");
const walkShader = patched(walks[0].material);
const sidewalk = walkShader.fragmentShader;
for (const added of ["slab", "roadSnowTrack", "tReflect", "uSnow"])
  assert.ok(sidewalk.includes(added), `sidewalk shader has ${added}`);
assert.ok(walkShader.uniforms.macroMap.value.isTexture && walkShader.uniforms.walkWet);
assert.match(walkShader.vertexShader, /vWalk = aWalk/);
assert.match(sidewalk, /walkN = texture2D\( macroMap, vGroundXZ \* 0\.11 \)/);
assert.match(sidewalk, /stainCell = floor\( vGroundXZ \/ 0\.9 \)/);
assert.match(sidewalk, /walkPuddle = walkWet \*/);
assert.doesNotMatch(walkShader.vertexShader + sidewalk, /walkMacro|vWalkXZ/);

// --- tactile plates at signal crosswalks ---
const tactile = roads.group.children.filter(
  (m) => m.renderOrder === LAYER.marking && m.material.map?.image && m.material.roughness === 0.5,
);
assert.ok(tactile.length > 0, "tactile plates are drawn");
const plates = tactile.reduce((n, m) => n + m.geometry.getAttribute("position").count / 6, 0);
const signals = edges.filter((e) => e.control?.type === "signal" && e.control.s_line + 4.2 < e.cum.at(-1)).length;
const midBlock = kits.crosswalks.filter((c) => kits.edges.has(c.edge)).length;
assert.equal(plates, (signals + midBlock) * 2, "a plate at both kerbs of every signal and mid-block crosswalk");

// --- curb ramps and driveway letdowns: no raised kerb face where people cross or cars turn in ---
const faces = roads.group.children.filter((m) => m.material?.userData.surface === "curb" && m.renderOrder === 0);
const facePoints = [];
for (const m of faces) {
  const p = m.geometry.getAttribute("position"),
    n = m.geometry.getAttribute("normal");
  for (let i = 0; i < p.count; i += 6) if (Math.abs(n.getY(i)) < 0.5) facePoints.push([p.getX(i), -p.getZ(i)]);
}
assert.ok(facePoints.length > 1000, `kerb face quads: ${facePoints.length}`);
const { pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const nearFace = (x, y, r) => facePoints.some(([fx, fy]) => Math.hypot(fx - x, fy - y) < r);
// the kerb line beside an edge at station s, on the right (side 1) or the left (-1)
const kerbAt = (e, s, side) => {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const lat = side > 0 ? e.asphalt[1] + 0.3 : e.asphalt[0] - 0.3;
  return [p[0] + Math.sin(h) * lat, p[1] - Math.cos(h) * lat];
};
const { analyzeStreets } = await import("../static/js/map/scenery.js");
// The worn band has to be visible above junction fills regardless of the
// order in which their chunks are visited. The markings must stay above it.
const treads = roads.group.children.filter((m) => m.userData.snowOnly);
assert.equal(treads.length, 1);
assert.ok(asphalt.every((m) => m.renderOrder < treads[0].renderOrder));
assert.ok(treads[0].renderOrder < LAYER.patch && treads[0].renderOrder < LAYER.marking);
assert.ok(asphalt.every((m) => !m.geometry.hasAttribute("aCrossing") && !m.material.defines.CROSSING_TREAD));
assert.equal(treads[0].material.defines.CROSSING_TREAD, 1);
assert.equal(treads[0].material.blending, THREE.CustomBlending);
assert.equal(treads[0].material.blendEquation, THREE.MinEquation);
const weather = new WeatherView({ scene: roads.group });
weather.setParticles = () => {};
for (const kind of ["snow", "rain", "dry", "fog", "snow"]) {
  weather.apply(kind);
  assert.equal(treads[0].visible, kind === "snow");
  if (kind === "snow") {
    const paint = roads.group.children.find(
      (m) => m.material?.userData.surface === "paint" && m.material.roughness !== 0.5,
    );
    const cover = tactile[0].material.userData.snow.value;
    assert.ok(
      cover > 0 && cover < paint.material.userData.snow.value,
      "tactile plate over the lowered curb stays legible",
    );
  }
}
const roadRay = new THREE.Raycaster();
roadRay.layers.enableAll();
const crossingDistance = (e, s, lateral = 0) => {
  const [cx, cy] = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const x = cx + Math.sin(h) * lateral,
    y = cy - Math.cos(h) * lateral;
  roadRay.set(new THREE.Vector3(x, 2, -y), new THREE.Vector3(0, -1, 0));
  const distances = roadRay.intersectObjects(treads, false).map(({ object, face, barycoord }) => {
    const d = object.geometry.getAttribute("aCrossing");
    return Math.abs(d.getX(face.a) * barycoord.x + d.getX(face.b) * barycoord.y + d.getX(face.c) * barycoord.z);
  });
  // Where two approaches meet, min blending keeps the darker track.
  return Math.min(...distances);
};
const checkRamp = (e, s) => {
  for (const lateral of [e.asphalt[0] * 0.75, 0, e.asphalt[1] * 0.75]) {
    const distance = crossingDistance(e, s, lateral);
    assert.ok(distance < 0.25, `snow wear on ${e.id} at lateral ${lateral} misses crossing at ${s} by ${distance} m`);
  }
  for (const side of [1, -1]) {
    const point = kerbAt(e, s, side);
    assert.ok(!nearFace(...point, CURB_RAMP_M - 1.2), `raised kerb at ${e.id} s=${s}, side ${side}`);
  }
};
for (const c of kits.crosswalks) checkRamp(kits.edges.get(c.edge), c.s);
let checkedSignals = 0,
  mirrored = 0;
for (const { edge, twin } of analyzeStreets(kits).streets) {
  for (const e of [edge, twin]) {
    if (e?.control?.type !== "signal" || e.control.s_line + 4.2 >= e.cum.at(-1)) continue;
    checkRamp(e, e.control.s_line + 2.5);
    checkedSignals++;
    if (e === twin) mirrored++;
  }
}
assert.equal(checkedSignals, signals);
assert.ok(mirrored > 0, "check the opposite approach of two-way signal crossings too");
let letdowns = 0;
for (const d of kits.driveways) {
  const e = kits.edges.get(d.edge);
  const s = (Math.max(0, Math.min(e.length, d.s)) * e.cum.at(-1)) / e.length;
  if (!nearFace(...kerbAt(e, s, d.side === "left" ? -1 : 1), LETDOWN_M - 1.4)) letdowns++;
}
assert.ok(letdowns >= kits.driveways.length * 0.8, `letdowns at ${letdowns} of ${kits.driveways.length} driveways`);

// Cuts start on exact stations, regardless of the tessellation phase. The
// sloping shoulders end at normal kerb height. Overlapping cuts stay flush.
{
  const cuts = [
    { s: 14.37, half: CURB_RAMP_M },
    { s: 17, half: LETDOWN_M },
  ];
  const steps = curbProfile(1, 25, cuts);
  assert.ok(steps.every(({ s, height }, j) => height >= 0 && height <= 0.15 && (j === 0 || s > steps[j - 1].s)));
  assert.ok(steps.some(({ s, height }) => Math.abs(s - 12.37) < 1e-6 && height === 0));
  assert.ok(steps.some(({ s, height }) => Math.abs(s - 11.57) < 1e-6 && Math.abs(height - 0.15) < 1e-6));
  assert.ok(steps.filter(({ s }) => s > 12.37 && s <= 19.2).every(({ height }) => height === 0));
  const curb = kits.crosswalks.find((c) => c.id === "x8523090445");
  assert.ok(curb, "the West 8th reference crossing must stay in the bundled map");
  const edge = kits.edges.get(curb.edge);
  for (const offset of [-4, -1, 1, 4]) {
    const distance = crossingDistance(edge, curb.s + offset);
    assert.ok(Math.abs(distance - Math.abs(offset)) < 0.1, `West 8th snow wear at ${offset} m, got ${distance}`);
  }
  const [boulevard] = streetOf(edge);
  // Trace the approach on both sides and the planting gap at each post.
  const ray = new THREE.Raycaster();
  ray.layers.enableAll(); // Ground is on the layer skipped by the wet-road mirror.
  for (const sign of [1, -1]) {
    const fixed = fixedScenery(kits);
    const spans = clearOpenings(fixed, edge, curb.s, CURB_RAMP_M, sign);
    assert.ok(spans.length && spans.every(([a, b]) => a > 0 || b < 0), "a gap for the crossing post");
    const onWalk = (along, depth) => {
      const [x, y] = kerbAt(edge, curb.s + along, sign);
      const angle = headingAt(edge.pts, edge.cum, curb.s + along),
        offset = sign * (0.22 + depth);
      const px = x + Math.sin(angle) * offset,
        py = y - Math.cos(angle) * offset;
      ray.set(new THREE.Vector3(px, 2, -py), new THREE.Vector3(0, -1, 0));
      const hits = ray.intersectObjects(walks, false);
      if (hits.length) assert.ok(!fixed.near(px, py, 1).some((o) => Math.hypot(px - o.x, py - o.y) < o.radius + 0.08));
      return hits.length > 0;
    };
    assert.ok(!onWalk(0, 0.7), "the existing post is outside the paved path");
    for (const [a, b] of spans) for (const f of [0.1, 0.5, 0.95]) assert.ok(onWalk((a + b) / 2, f * boulevard));
  }
  const apron = buildDriveways(kits).getObjectByName("driveway-aprons");
  assert.ok(apron.receiveShadow && apron.material.map && !apron.material.depthWrite);
  assert.ok(patched(apron.material).fragmentShader.includes("tReflect"));
  const v = apron.geometry.getAttribute("position");
  assert.ok(v.count === kits.driveways.length * 12 && v.array.every(Number.isFinite));
  const d = kits.driveways[0],
    e = kits.edges.get(d.edge),
    sign = d.side === "left" ? -1 : 1;
  const p = pointAt(e.pts, e.cum, (d.s * e.cum.at(-1)) / e.length);
  const h = headingAt(e.pts, e.cum, (d.s * e.cum.at(-1)) / e.length);
  const rear = Math.abs(sidewalkOffset(e, sign)) + streetOf(e)[1] / 2;
  const offsets = Array.from(
    { length: 12 },
    (_, i) => sign * ((v.getX(i) - p[0]) * Math.sin(h) + (v.getZ(i) + p[1]) * Math.cos(h)),
  );
  assert.ok(Math.abs(Math.min(...offsets) - rear) < 0.001, "the private apron begins at the sidewalk edge");
  assert.ok(Math.max(...offsets) - rear > 4.95, "there is pavement under a car parked nose-in");
}

// Cell boundaries in both travel directions and on both kerbs. Compare
// every oriented triangle and its shading to the unsplit bank.
{
  const { buildSnowbanks } = await import("../static/js/render/snowbanks.js");
  const { setMultiDraw } = await import("../static/js/render/batching.js");
  const edges = new Map();
  for (const [name, x, y] of [
    ["east", -134, 11],
    ["west", 134, 46],
  ])
    edges.set(name, {
      pts: [
        [x, y],
        [-x, y],
      ],
      cum: [0, 268],
    });
  const runs = [...edges.keys()].flatMap((edge) =>
    [-1, 1].map((side) => ({
      edge,
      side,
      inner: side * 3.8,
      outer: side * 6.5,
      s0: 2,
      s1: 266,
      h: [0.33, 0.69, 0.36, 0.48],
      dirt: 0.42,
    })),
  );
  const world = { map: { edges }, snowbanks: { geo: { runs } } };
  const [original] = buildSnowbanks(world, Infinity).children;
  const { position, normal, color } = original.geometry.attributes;
  const key = (p, i) => [p.getX(i), p.getY(i), p.getZ(i)].join(",");
  const vertices = new Map(Array.from({ length: position.count }, (_, i) => [key(position, i), i]));
  assert.equal(vertices.size, position.count);
  const triangles = new Set();
  const indices = original.geometry.index.array;
  const far = original.geometry.userData.far();
  assert.ok(far.length > 0 && far.length < indices.length);
  for (let i = 0; i < normal.count; i++) assert.ok(normal.getY(i) > 0, "the shadow bias points out of both banks");
  const face = new THREE.Triangle(),
    direction = new THREE.Vector3();
  for (const ix of [indices, far])
    for (let i = 0; i < ix.length; i += 3) {
      face.setFromAttributeAndIndices(position, ix[i], ix[i + 1], ix[i + 2]);
      assert.ok(face.getNormal(direction).y > 0, "both kerbs face up in near and far detail");
      if (ix === indices) triangles.add(ix.subarray(i, i + 3).join(","));
    }
  assert.equal(triangles.size, 4 * 264 * 12);
  for (const size of [50, 100, 200])
    for (const multi of [false, true]) {
      setMultiDraw(multi);
      // (beside the meshes, the group holds the node that thins them on a lighter preset)
      const children = buildSnowbanks(world, size).children.filter((o) => o.isMesh);
      setMultiDraw(false);
      assert.equal(multi ? children.length === 1 && children[0].isBatchedMesh : children.length >= 2, true);
      const remaining = new Set(triangles);
      for (const mesh of children) {
        assert.ok(mesh.receiveShadow && mesh.castShadow && mesh.renderOrder === original.renderOrder);
        const g = mesh.geometry,
          attrs = g.attributes;
        const source = Array.from({ length: attrs.position.count }, (_, i) => {
          const j = vertices.get(key(attrs.position, i));
          assert.ok(Number.isInteger(j));
          assert.equal(key(attrs.normal, i), key(normal, j));
          assert.equal(key(attrs.color, i), key(color, j));
          return j;
        });
        const ix = g.index.array;
        for (let i = 0; i < ix.length; i += 3) {
          assert.ok(
            remaining.delete([source[ix[i]], source[ix[i + 1]], source[ix[i + 2]]].join(",")),
            "unique, unchanged triangle",
          );
        }
      }
      assert.equal(remaining.size, 0, "no missing triangles at a seam");
    }
}

// --- buildings ---
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { buildingOptions } = await import("./render_inspect.mjs");
const { IndexedGeoBuilder, Room } = await import("../static/js/render/geo.js");
const rectangle = (x0, y0, x1, y1) => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const details = (group) => group.children.filter((m) => m.material.userData.surface === "roof" && !m.material.map);
const shapes = buildingShapes(kits);
const mappedCount = shapes.length;
const buildings = B.buildBuildings(kits, buildingOptions(kits));
const counts = buildings.userData.counts;
assert.ok(counts.balconies > 50, `balconies: ${counts.balconies}`);
assert.ok(counts.solar > 10, `solar roofs: ${counts.solar}`);
assert.ok(counts.lobbies > 10, `lit lobbies: ${counts.lobbies}`);
// New entrances and masonry stay in the opaque detail draw. Exercise a
// rotated wall whose first bay begins before its first vertex.
{
  const { pairedEntrance, streetDoor, masonryWindows } = await import("../static/js/render/frontage.js");
  assert.equal(CITY_STYLES.montreal.frontage, "paired");
  assert.equal(CITY_STYLES.winnipeg.frontage, "masonry");
  assert.equal(counts.pairedEntrances + counts.masonryWindows, 0);
  const wall = { p: [0, -1], tx: 0, ty: 1, nx: 1, ny: 0, l: 8, u0: -1, streetDistance: 7 };
  const clear = new B.FootprintIndex([]);
  const blocked = new B.FootprintIndex([rectangle(0.1, -1, 2, 7)]);
  const room = new Room();
  const solid = () => new IndexedGeoBuilder({ colors: true, uvs: false, room });
  const entry = solid();
  const path = (point) => point;
  assert.equal(pairedEntrance(entry, [wall], blocked, 42, 3, path), null);
  assert.equal(pairedEntrance(entry, [{ ...wall, l: 2.4 }], clear, 42, 3, path), null);
  assert.equal(
    pairedEntrance(entry, [{ ...wall, l: 2.98, u0: 0 }], clear, 42, 3, path),
    null,
    "allow space for the downspout",
  );
  assert.equal(pairedEntrance(entry, [{ ...wall, streetDistance: 16.1 }], clear, 42, 3, path), null);
  assert.equal(pairedEntrance(entry, [wall], clear, 42, B.roofSection(4, 2.8, 42).zE, path), null, "clear the soffit");
  assert.equal(
    pairedEntrance(entry, [wall], clear, 42, 3, () => null),
    null,
    "no door without a path",
  );
  assert.equal(entry.vertexCount, 0);
  assert.deepEqual(pairedEntrance(entry, [{ ...wall, l: 2.4, streetDistance: 3 }, wall], clear, 42, 3, path), {
    x: 0,
    y: 1.5,
    ux: 1,
    uy: 0,
    entrance: { wall, at: 2.5 },
  });
  // a house wall lays its bays from its corners (buildings.js bayOrigin), and the pair takes one of them
  const laid = pairedEntrance(solid(), [{ ...wall, origin: 0.4 }], clear, 42, 3, path);
  assert.equal(laid.entrance.at, 4.9);
  assert.ok(Math.abs(laid.y - 3.9) < 1e-9);
  const blockedEnd = new B.FootprintIndex([rectangle(0.08, 2.7, 1.1, 2.95)]);
  assert.equal(pairedEntrance(solid(), [wall], blockedEnd, 42, 3, path).y, 4.5, "allow the full width of the lintel");
  assert.equal(
    pairedEntrance(solid(), [wall], clear, 42, 3, (p) => (p.y < 3 ? null : p)).y,
    4.5,
    "use another bay if its path is clear",
  );
  const fence = new B.FootprintIndex([rectangle(1.9, -2, 2.1, 2)]);
  const walk = { cx: 3, cy: 0, ux: 1, uy: 0, hl: 3, hw: 1.12 };
  assert.ok(fence.overlaps(walk), "a thin obstacle cuts a long path between its ends");
  assert.ok(!fence.overlaps({ ...walk, cy: 3.2 }));
  // In Three coordinates x measures relief, y height and -z the facade's u.
  const glazing = ({ position, color }, depth, bottom, top, panes) => {
    const lower = new Map(),
      upper = new Map();
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(position.getX(i) - depth) > 1e-5) continue;
      const height = position.getY(i);
      const light = color.getX(i) + color.getY(i) + color.getZ(i);
      if (Math.abs(height - bottom) < 1e-5) lower.set(position.getZ(i), light);
      if (Math.abs(height - top) < 1e-5) upper.set(position.getZ(i), light);
    }
    assert.equal(lower.size, 2 * panes);
    assert.equal(upper.size, lower.size);
    for (const [z, value] of lower)
      assert.ok(Math.abs(upper.get(z) / value - 5) < 1e-5, `sky gradient from ${bottom} m`);
  };
  const pair = entry.toGeometry().attributes;
  glazing(pair, 0.061, 1.1, 1.93, 4);
  glazing(pair, 0.038, 2.25, 2.48, 2);
  const single = solid();
  assert.ok(streetDoor(single, [wall], clear, 42, 3, path));
  const glass = single.toGeometry().attributes;
  glazing(glass, 0.035, 1.12, 1.98, 1);
  glazing(glass, 0.03, 2.2, 2.46, 1);
  const doors = pair.position;
  const knobs = new Set();
  for (let i = 0; i < doors.count; i++) {
    assert.ok(doors.getX(i) >= 0 && doors.getX(i) <= 0.121);
    assert.ok(doors.getY(i) > 0 && doors.getY(i) <= 2.7);
    assert.ok(Math.abs(-doors.getZ(i) - 1.5) <= 1.321);
    if (Math.abs(doors.getX(i) - 0.062) < 1e-6) knobs.add(Math.sign(-doors.getZ(i) - 1.5));
  }
  assert.equal(knobs.size, 2, "one handle either side of the door pair");
  const stone = solid();
  assert.equal(masonryWindows(stone, [wall], blocked, 10, []), 0);
  assert.equal(masonryWindows(stone, [wall], clear, 5, []), 0);
  assert.equal(masonryWindows(stone, [wall], clear, 6.2, []), 0, "the first lintel would meet the brick cornice");
  assert.equal(
    masonryWindows(stone, [wall], clear, 10, [{ x: 0, y: 1.5, z: 3 }]),
    3,
    "one balcony among four upper windows",
  );
  const corners = stone.toGeometry().attributes.position;
  let jambs = 0;
  for (let i = 0; i < corners.count; i++) {
    const x = corners.getX(i),
      y = corners.getY(i),
      u = -corners.getZ(i);
    assert.ok(x >= 0 && x <= 0.141 && y > 3.62 && y < 8.9, "clear of shop and roof");
    const off = Math.abs((u % 3) - 1.5);
    assert.ok(off < 0.79 && (u > 3 || y > 6));
    if (x === 0 && Math.abs(off - 0.6) < 1e-5) jambs++;
  }
  assert.ok(jambs >= 12, "both jambs meet each original pane at its edges");
}
// Run the same generator options as the real neighbourhoods.
{
  const detail = (id, key) => B.buildBuildings(loadMap(key), { frontage: CITY_STYLES[id].frontage });
  const street = detail("montreal", "bb9df59633e0");
  const montreal = street.userData.counts;
  const winnipeg = detail("winnipeg", "19bb885c9cae").userData.counts;
  const paths = street.getObjectByName("Garden walks").geometry;
  const point = (i) => new THREE.Vector3().fromBufferAttribute(paths.attributes.position, paths.index?.getX(i) ?? i);
  let wide = 0;
  for (let i = 0; i < (paths.index?.count ?? paths.attributes.position.count); i += 6) {
    const width = point(i + 1).distanceTo(point(i + 2));
    if (Math.abs(width - 2.24) < 0.001) wide++;
    else assert.ok(Math.abs(width - 1.24) < 0.001, "a porch step has a narrower walk");
  }
  assert.ok(montreal.pairedEntrances > 0 && wide >= montreal.pairedEntrances, "a wide concrete walk serves the pair");
  assert.ok(winnipeg.masonryWindows > 0);
  assert.equal(montreal.masonryWindows + winnipeg.pairedEntrances, 0);
}
function checkChase(fringe, { cx, cy }) {
  const existing = { kind: "building", x: cx + 0.5, y: cy };
  const original = [existing];
  const world = { query: () => original };
  const bounds = [cx - 1, cy - 1, cx + 1, cy + 1];
  const obstacles = chaseIndex(world, fringe).query(bounds);
  assert.ok(obstacles.includes(existing), "the camera still sees physical obstacles");
  assert.ok(
    obstacles.some((o) => o.kind === "building" && o.x === cx && o.y === cy),
    "the camera sees the new lot",
  );
  const physical = world.query(bounds);
  assert.ok(physical.length === 1 && physical[0] === existing, "only the camera sees the lot");
}
// A shop needs a whole wall bay and space out to the tip of its hanging
// sign. Check the three actual streets, including side roads and party walls.
{
  const { shopTexture } = await import("../static/js/render/storefronts.js");
  for (const [city, map] of [
    ["kitsilano", kits],
    ["calgary", loadMap("a53c5bcf6438")],
    ["toronto", loadMap("4a96d42cb3f2")],
  ]) {
    const { frontage } = CITY_STYLES[city];
    const mapped = buildingShapes(map);
    const originalCount = map === kits ? mappedCount : mapped.length;
    const { lots, water } = outskirtsOf(map);
    const sites = new B.FootprintIndex(reservedSites(map, mapped));
    sites.add(buildingSites(streetHouses(map, lots, sites, water)));
    const occupied = new B.FootprintIndex(sites.polys);
    const { shops, markets } = commercialFronts(map, frontage, sites, water);
    assert.equal(shops.length > 0, city === "kitsilano");
    assert.equal(markets.length > 0, city === "calgary");
    const street = map === kits ? buildings : B.buildBuildings(map, buildingOptions(map));
    const built = street.userData.counts;
    assert.equal(built.streetShops, shops.length);
    assert.equal(built.markets, markets.length);
    for (const { i, r, pts } of shops.concat(markets)) {
      assert.ok(!occupied.overlaps(r), `${i} clear of mapped land and neighbouring lots`);
      assert.ok(Math.hypot(r.hl, r.hw) < 9, "within the chase camera search margin");
      checkChase(street.userData.fringe, r);
      assert.ok(
        pts.every(([x, y]) => !water(x, y) && map.roadDistance(x, y).distance > 5),
        i,
      );
      occupied.add([pts]);
    }
    // Look down onto one shop roof on West Broadway and all three tent
    // roofs on 11 Avenue SW. A reserved lot by itself must fail this test.
    if (shops.length || markets.length) {
      const lot =
        shops.find((s) => s.i.startsWith("retail:e72:")) ?? markets.find((s) => s.i.startsWith("retail:e478:"));
      assert.ok(!!lot, city);
      const { cx, cy, ux, uy } = lot.r;
      for (const s of markets.length ? [-5.25, 0, 5.25] : [0]) {
        const eye = new THREE.Vector3(cx - uy * s + ux * 0.4, 12, -(cy + ux * s + uy * 0.4));
        const ray = new THREE.Raycaster(eye, new THREE.Vector3(0, -1, 0));
        const hit = ray.intersectObjects(street.children, false)[0];
        assert.ok(hit?.point.y > 2.8 && hit.point.y < (lot.h ?? 4.1), `${city} roof at ${s} m`);
      }
    }
    const signs = new Set();
    let shopfronts = 0,
      displaysTotal = 0;
    for (const b of mapped.concat(shops)) {
      if (b.kind !== "block") continue;
      const displays = B.shopAwnings(map, b.pts, b.i, b.h >= 3.5 ? { sites, water } : null, b.shopRow ? b.r : null);
      displaysTotal += displays.length;
      for (const { x, y, ux, uy, nx, ny, half, sign } of displays) {
        if (sign === undefined) continue;
        shopfronts++;
        const u = x * ux + y * uy - half + 1.35;
        assert.ok(Math.abs(Math.abs(u % 3) - 1.5) < 1e-6, "door on a whole window bay");
        assert.ok(!sites.overlaps({ cx: x + 0.95 * nx, cy: y + 0.95 * ny, ux: nx, uy: ny, hl: 0.94, hw: half + 0.05 }));
        for (const s of [-half, 0, half]) {
          const d = map.roadDistance(x + ux * s + nx * 1.88, y + uy * s + ny * 1.88);
          assert.ok(d.distance > 0.5, `${city} sign ${b.i} clears the kerb`);
        }
        if (city === "toronto" && b.i === 69) signs.add(sign);
      }
    }
    assert.equal(buildingShapes(map).length, originalCount, "display lots stay out of driving geometry");
    if (city === "toronto") assert.ok(signs.size >= 3, "different businesses along the Spadina block");
    assert.equal(built.shopfronts, shopfronts);
    assert.equal(built.signs, displaysTotal);
    assert.ok(built.awnings >= shopfronts && built.awnings < built.signs, `${city} has covered and uncovered shops`);
    const lights = street.children.filter((m) => m.material.map === shopTexture());
    assert.ok(shopfronts > 0 && lights.length > 0);
    assert.equal(new Set(lights.map((m) => m.material)).size, 1, "one shared print and porch-light material");
    assert.ok(lights.every((m) => !m.castShadow && m.material.customProgramCacheKey() === "building-glow-v1"));
    assert.ok(lights.some((m) => m.geometry.attributes.uv.array.some((v) => v > 0)));
    assert.ok(
      lights.some((m) => m.geometry.attributes.uv.array.every((v) => v === 0)),
      "unprinted trim uses white",
    );
  }
}
// A clipped hedge varies its upper edge without leaving the original
// collision rectangle. The foot gets less skylight than its upper surface.
{
  const b = new IndexedGeoBuilder({ colors: true });
  B.clippedHedge(
    b,
    { cx: 3, cy: -2, ux: 0.6, uy: 0.8, hl: 6, hw: 0.45, z0: 0, z1: 1.25 },
    42,
    new THREE.Color(0xffffff),
  );
  const { position: p, color, normal } = b.toGeometry().attributes;
  const tops = new Set();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) - 3,
      y = -p.getZ(i) + 2,
      h = p.getY(i);
    assert.ok(Math.abs(x * 0.6 + y * 0.8) <= 6.00001 && Math.abs(-x * 0.8 + y * 0.6) <= 0.45001 && h >= 0 && h <= 1.25);
    if (h === 0) assert.ok(color.getX(i) < 0.6);
    if (h > 1.12) {
      tops.add(h);
      assert.ok(color.getX(i) > 0.9);
    }
  }
  assert.ok(tops.size >= 3);
  assert.ok(normal.array.every(Number.isFinite));
}
// A matching tangent alone could pick a parallel wall or leave a detail floating in front of it.
function checkBay(walls, { x, y, ux, uy }, lobby = false) {
  for (const { p, tx, ty, l, u0 } of walls) {
    if (Math.abs(tx - ux) > 1e-9 || Math.abs(ty - uy) > 1e-9) continue;
    const dx = x - p[0],
      dy = y - p[1],
      s = dx * tx + dy * ty;
    if (Math.abs(dx * ty - dy * tx) > 1e-6 || s < 1.5 - 1e-6 || s > l - 1.5 + 1e-6) continue;
    const u = u0 + s - 1.5;
    const atEnd = Math.abs(s - 1.5) < 1e-6 || Math.abs(l - s - 1.5) < 1e-6;
    assert.ok(Math.abs(u - 3 * Math.round(u / 3)) < 1e-6 || (lobby && atEnd), "aligned to a facade bay");
    return;
  }
  assert.fail(`no street wall at ${x}, ${y}`);
}
// The second parallel wall is longer and gets the lobby.
{
  const pts = [
    [0, 0],
    [9, 0],
    [9, 2],
    [24, 2],
    [24, 10],
    [0, 10],
  ];
  const map = { nearestLane: (x, y) => (y < 0 ? { point: [x, -8] } : null) };
  const walls = B.streetWalls(map, pts);
  const door = B.lobbyDoor(map, pts);
  assert.equal(door.y, 2);
  checkBay(walls, door, true);
  const balconies = B.balconies(map, pts, 0, 18, "brick");
  assert.deepEqual([...new Set(balconies.map((b) => b.y))].sort(), [0, 2]);
  for (const balcony of balconies) checkBay(walls, balcony);
}
let lobbies = 0,
  balconies = 0;
for (const { pts, i, h, kind } of shapes) {
  if (kind !== "block") continue;
  const walls = B.streetWalls(kits, pts);
  const door = B.lobbyDoor(kits, pts);
  if (door) {
    checkBay(walls, door, true);
    lobbies++;
  }
  for (const b of B.balconies(kits, pts, i, h, B.facadeStyle(kind, i, h))) {
    assert.ok(b.z >= 3 && b.z + B.BALCONY.rail < h + 0.01, "balconies sit between the first floor and the roof");
    checkBay(walls, b);
    balconies++;
  }
}
assert.ok(lobbies > 0 && balconies > 50);
// Count actual masts, once per roof, at the top of their 2.2 m posts.
{
  const houses = Array.from({ length: 512 }, (_, i) => ({ h: 8, pts: rectangle(20 * i + 4, 6, 20 * i + 16, 14) }));
  const street = B.buildBuildings({ pack: { buildings: houses } });
  const peaks = street.userData.shapes.map((shape) => B.wallTop(shape).section?.top);
  const roofs = new Set();
  for (const { geometry } of details(street)) {
    const { position } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const roof = Math.floor(position.getX(i) / 20);
      if (Math.abs(position.getY(i) - peaks[roof] - 2.2) < 1e-5) roofs.add(roof);
    }
  }
  const share = roofs.size / peaks.filter(Boolean).length;
  assert.ok(share > 0.08 && share < 0.17, `${roofs.size} roofs have antennas`);
}
assert.ok(new Set(buildings.children.map((m) => m.material)).size <= 9, "the new details add three materials");
const glow = buildings.children.find((m) => m.material.customProgramCacheKey() === "building-glow-v1");
assert.ok(glow, "porch lamps and signs share the glow material");
assert.match(
  patched(glow.material).fragmentShader,
  /diffuseColor\.rgb \* glowNight/,
  "glow retains the shop lettering",
);
assert.ok(!glow.castShadow, "lamps and signs add no shadow draws");
const solar = buildings.children.find((m) => m.material.map?.image && m.material.metalness === 0.35);
assert.ok(solar, "solar panels draw");
// every panel lies on a south-facing slope: its normal points up and south (Three +z)
const sn = solar.geometry.getAttribute("normal");
for (let i = 0; i < sn.count; i++) assert.ok(sn.getY(i) > 0.3 && sn.getZ(i) > 0.1, "panels face the sun");
assert.equal(B.solarSlope({ ux: 0, uy: 1, hl: 6 }, 0), 0, "a ridge running north-south has no sunny slope");
let sunny = 0;
for (let k = 0; k < 400; k++) if (B.solarSlope({ ux: 1, uy: 0, hl: 6 }, k)) sunny++;
assert.ok(sunny > 30 && sunny < 100, `about one roof in seven: ${sunny}/400`);
// Housing beyond the map's edge stays out of the driving geometry.
{
  const { lots, water, near: protectedStreet } = outskirtsOf(kits);
  const index = new B.FootprintIndex(reservedSites(kits, shapes));
  const homes = streetHouses(kits, lots, index, water);
  assert.ok(protectedStreet(-806, 3, 3), "West 8th extends past the building extract");
  assert.ok(homes.some((h) => Math.abs(h.cx + 806) < 18 && Math.abs(h.cy) < 35));
  assert.equal(counts.streetHouses, homes.length);
  checkChase(buildings.userData.fringe, homes[0]);
  for (const [map, lots] of [
    [kits, homes],
    [
      saskatoon,
      streetHouses(
        saskatoon,
        outskirtsOf(saskatoon).lots,
        new B.FootprintIndex(reservedSites(saskatoon, buildingShapes(saskatoon))),
        outskirtsOf(saskatoon).water,
      ),
    ],
  ]) {
    for (const house of lots)
      for (const [x, y] of house.pts) {
        const lane = map.nearestLane(x, y, null, 30);
        if (!lane) continue;
        const side = Math.sign(lane.lateral);
        const margin =
          Math.abs(sidewalkOffset(lane.lane.edgeRef, side) - lane.lane.offset) + streetOf(lane.lane.edgeRef)[1] / 2;
        assert.ok(Math.abs(lane.lateral) > margin, "a house must not cover a sidewalk");
      }
  }
  assert.ok(
    homes.every(
      (h) =>
        !index.near(h.cx, h.cy, 9) && h.pts.every(([x, y]) => !water(x, y) && kits.roadDistance(x, y).distance >= 5),
    ),
  );
  assert.equal(buildingShapes(kits).length, mappedCount, "the driving map has no generated housing");
  index.add(buildingSites(homes));
  // (from the houses as drawn: one with a flat roof has a stoop of its own, or a door at the sidewalk)
  const paths = buildings.userData.shapes.map((b) => gardenWalk(kits, b.boxes, index)).filter(Boolean);
  assert.ok(paths.length > 100);
  assert.equal(paths.length + counts.streetDoors, counts.gardenWalks);
  for (const { x, y, ux, uy, length } of paths) {
    for (let s = 0; s < length; s += 0.5) {
      const near = fixedScenery(kits).near(x + ux * s, y + uy * s, 1);
      assert.ok(near.every((p) => Math.hypot(p.x - x - ux * s, p.y - y - uy * s) >= p.radius + 0.619));
    }
    const end = kits.nearestLane(x + ux * length, y + uy * length, null, 30);
    const e = end.lane.edgeRef;
    const offset = sidewalkOffset(e, Math.sign(end.lateral)) - end.lane.offset;
    assert.ok(Math.abs(end.lateral - offset) < streetOf(e)[1] / 2 + 0.03, "a path meets its sidewalk");
  }
  const pathsMesh = buildings.getObjectByName("Garden walks");
  assert.ok(pathsMesh.renderOrder < LAYER.sidewalk && pathsMesh.receiveShadow && !pathsMesh.material.depthWrite);
  assert.ok(pathsMesh.geometry.attributes.position.array.every(Number.isFinite));
  assert.ok(patched(pathsMesh.material).fragmentShader.includes("tReflect"));
  const t = { x: 1, y: -2, key: "test", size: 1 };
  const open = new PointGrid(),
    sign = new PointGrid([{ x: 1, y: 2 }]);
  const tree = broadleafForm(t, open),
    clipped = broadleafForm(t, sign);
  assert.ok(clipped.trunkH > tree.trunkH && clipped.rx < tree.rx && clipped.rz < tree.rz);
  assert.deepEqual(tree, broadleafForm(t, new PointGrid([{ x: 20, y: 20 }])));
  for (let i = 0; i < 48; i++) {
    const spot = { ...t, key: `form${i}`, size: i % 2 === 0 ? 0.8 : 1.4 };
    for (const [grid, height] of [
      [open, 2.4],
      [sign, 3.4],
    ]) {
      const { cz, ry } = broadleafForm(spot, grid);
      assert.ok(cz - 1.24 * ry >= height - 1e-6, "crown clears the sign or the pavement");
    }
  }
}
// tall buildings carry aircraft warning lamps; Kitsilano has one, Saskatoon many
const sask = B.buildBuildings(saskatoon);
const generic = sask.userData.counts;
assert.equal(generic.shopfronts + generic.markets + generic.streetShops, 0, "no commercial profile by default");
assert.ok(sask.userData.counts.beacons >= 12, `beacons: ${sask.userData.counts.beacons}`);
const beacon = sask.children.find((m) => m.material.customProgramCacheKey() === "aircraft-beacon-v1");
const beaconShader = patched(beacon.material);
assert.match(beaconShader.vertexShader, /flat varying float vBeaconPhase;[\s\S]*vBeaconPhase = aBeaconPhase;/);
assert.match(beaconShader.fragmentShader, /flat varying float vBeaconPhase;/);
assert.match(beaconShader.fragmentShader, /fract\( beaconTime \* 0\.5 \+ vBeaconPhase \)/, "the lamps flash");
assert.match(beaconShader.fragmentShader, /\* beaconNight;/, "only after dark");
// Two roofs share a 60 m square, while the third straddles its edge.
{
  const centres = [12, 34, 60];
  const towers = centres.map((x) => ({ h: 50, pts: rectangle(x - 5, 10, x + 5, 20) }));
  const group = B.buildBuildings({ pack: { buildings: towers } });
  const phases = centres.map(() => new Set());
  for (const { geometry } of group.children) {
    const { position, aBeaconPhase } = geometry.attributes;
    if (!aBeaconPhase) continue;
    assert.equal(aBeaconPhase.count, position.count);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const roof = centres.findIndex((cx) => Math.abs(x - cx) < 5);
      assert.ok(roof >= 0);
      phases[roof].add(aBeaconPhase.getX(i));
    }
  }
  assert.deepEqual(
    phases.map((set) => set.size),
    [1, 1, 1],
    "lamps on each roof flash together",
  );
  assert.equal(new Set(phases.flatMap((s) => [...s])).size, centres.length, "neighbouring roofs flash separately");
}
// shader patches on walls and roofs
const wallMesh = buildings.children.find((m) => m.material.customProgramCacheKey().endsWith("-block"));
const wall = patched(wallMesh.material).fragmentShader;
for (const added of ["sillDirt", "splashBack", "wallWet", "uWet", "bulb < 0.55", "bedtime", "uLate", "uClosed"])
  assert.ok(wall.includes(added), `facade shader has ${added}`);
assert.ok(!wall.includes("#include <map_fragment>"), "the facade map chunk is replaced");
// flat roofs pond in rain; awnings are striped on some blocks
const flat = buildings.children.find((m) => m.material.customProgramCacheKey().includes("roof-ponding"));
assert.ok(flat, "flat roofs take the ponding hook");
assert.match(patched(flat.material).fragmentShader, /pond = pondWet/);
const canvas = new THREE.Color(0xefe9dc);
let creamTriangles = 0;
for (const m of details(buildings)) {
  const c = m.geometry.getAttribute("color");
  const index = m.geometry.index;
  for (let corner = 0; corner < (index?.count ?? c.count); corner += 3) {
    const i = index?.getX(corner) ?? corner;
    if (Math.abs(c.getX(i) - canvas.r) < 1e-6 && Math.abs(c.getZ(i) - canvas.b) < 1e-6) creamTriangles++;
  }
}
assert.ok(creamTriangles > 40, `cream canvas stripe triangles on awnings: ${creamTriangles}`);
assert.ok(B.STRIPED_SHARE > 0 && B.STRIPED_SHARE < 1);
// older streets carry more crack sealing
assert.match(road.fragmentShader, /\.r \* smoothstep\( 0\.1, 0\.7, vAge \)/);
const roof = buildings.children.find(
  (m) => m.material.userData.surface === "roof" && m.material.side === THREE.DoubleSide,
);
const roofShader = patched(roof.material).fragmentShader;
assert.match(roofShader, /- roofN\.z/, "moss grows on the slopes facing north");
assert.match(roofShader, /uSnow/, "roofs still take snow");

// --- rail ---
const rail = buildRail(loadMap("3e794edbefcb")); // (Edmonton, the one map with tracks)
const railMesh = rail.children.find((m) => m.renderOrder === LAYER.marking);
const colours = railMesh.geometry.getAttribute("color");
const tones = new Set();
for (let i = 0; i < colours.count; i += 3) tones.add(colours.getX(i).toFixed(2));
assert.ok(tones.size >= 2, "polished heads and rusty sides");
const { map: grain, normalMap: relief } = rail.children[0].material;
assert.ok(grain?.isTexture && relief?.isTexture, "crushed stone has the sidewalk's grain and the asphalt's relief");
const ballast = (await import("../static/js/render/rail.js")).view;
assert.ok(ballast.scenery.build === buildRail);

// --- bridges ---
const spans = bridgeSpans(kits);
assert.ok(spans.length >= 1 && spans.length <= kits.bridges.length, `Kitsilano bridges: ${spans.length}`);
const bridges = buildBridges(kits);
const parapets = meshes(bridges).find((m) => m.name === "Bridge parapets");
const joints = meshes(bridges).find((m) => m.name === "Expansion joints");
assert.ok(parapets?.castShadow, "parapets cast shadows");
assert.equal(joints.renderOrder, LAYER.marking);
assert.equal(joints.geometry.getAttribute("position").count, spans.length * 2 * 6, "a joint at each end of every span");
let top = 0;
const pp = parapets.geometry.getAttribute("position");
for (let i = 0; i < pp.count; i++) top = Math.max(top, pp.getY(i));
assert.ok(top > PARAPET_H && top < 1.4, `the railing tops out at ${top.toFixed(2)} m`);
// parapets stand clear of the carriageway
for (let i = 0; i < pp.count; i += 7) {
  const d = kits.roadDistance(pp.getX(i), -pp.getZ(i));
  assert.ok(d.distance > 0.3, "parapets stand off the road");
}
assert.equal(buildBridges({ bridges: [], edges: new Map() }).children.length, 0);
// Compare each material with the same triangles stored as separate corners.
// Batching can widen the indices to 32 bits and add them to unindexed chunks.
{
  const { batchStaticMeshes, setMultiDraw } = await import("../static/js/render/batching.js");
  for (const district of [buildings, sask]) {
    for (const multi of [false, true]) {
      setMultiDraw(multi);
      const totals = new Map();
      for (const { geometry: g, material } of batchStaticMeshes(district).children.filter((o) => o.isMesh)) {
        const actual = Object.values(g.attributes).reduce((sum, a) => sum + a.array.byteLength, 0);
        const vertices = g.attributes.position.count;
        const corners = g.index?.count ?? vertices;
        const bytes = totals.get(material) ?? { raw: 0, stored: 0 };
        bytes.raw += (actual / vertices) * corners;
        bytes.stored += actual + (g.index?.array.byteLength ?? 0);
        totals.set(material, bytes);
      }
      for (const [material, { raw, stored }] of totals) {
        assert.ok(stored <= raw, `${material.customProgramCacheKey()} multi=${multi}: ${stored} > ${raw}`);
      }
    }
  }
  setMultiDraw(false);
}
const sasBridges = bridgeSpans(saskatoon);
assert.ok(sasBridges.some((s) => /Broadway Bridge/.test(s.name)));
console.log(
  `surfaces ok: ${ages.size} ages, ${plates} tactile plates, ${counts.balconies} balconies, ${counts.solar} solar roofs, ${spans.length} bridges`,
);
