// node --experimental-default-type=module scripts/test_home_lights.mjs
// Residential streets at night (render/home-lights.js, render/night-lights.js facadeLit): the porch
// lamps buildings.js records are the lit ones it draws, each lighting its own porch and the door
// drawn on its wall; the window spill lays each wall's windows and seeds their rooms with the facade
// shader's own GLSL from the wall's own facade (corners, door, style), so a patch lies under every
// window the wall draws, corner-laid walls and gable ends included, and only lit windows spill, on the
// walls that face a street; both are hidden by day and cost no draw,
// and Low leaves out the spill; and walls, trim, hedges and trunks take the facade lamps, as many
// as the quality preset allows (Low half of High's).
import assert from "node:assert/strict";
import { KITSILANO, loadMap, patched, THREE } from "./k2_render_world_env.mjs";

const B = await import("../static/js/render/buildings.js");
const H = await import("../static/js/render/home-lights.js");
const N = await import("../static/js/render/night-lights.js");
const { lighting, updateNightMaterials } = await import("../static/js/render/atmosphere.js");
const { FACADE_STYLES } = await import("../static/js/render/textures.js");
const { decodeDoor, f, facadeWallsOf, groundWindows, keyOf } = await import("./facade_layout.mjs");
const { hash01 } = await import("../static/js/render/geo.js");
const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { NearLights } = await import("../static/js/render/citylights.js");

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log(`✓ ${name}`);
}

const map = loadMap(KITSILANO);
const group = B.buildBuildings(map);
const { porchLamps, shapes, facadeDoors } = group.userData;

test("every porch lamp drawn lit is recorded, at the lamp, beside its door", () => {
  // the lit lamps are the glow boxes in the porch lamp's colour (buildings.js PORCH_LAMP)
  const lamp = new THREE.Color(0xffd28c);
  assert.ok(porchLamps.length > 100, `${porchLamps.length} porch lamps`);
  // the recorded lamps by metre cell, in the scene's axes (x, height, -y)
  const cells = new Map();
  porchLamps.forEach((p, i) => {
    const key = `${Math.round(p.x)},${Math.round(-p.y)}`;
    cells.set(key, [...(cells.get(key) ?? []), i]);
  });
  const corners = new Array(porchLamps.length).fill(0);
  let stray = 0;
  const v = new THREE.Vector3();
  for (const mesh of group.children) {
    if (!mesh.isMesh || mesh.material.customProgramCacheKey() !== "building-glow-v1") continue;
    mesh.updateMatrixWorld();
    const color = mesh.geometry.getAttribute("color");
    const position = mesh.geometry.getAttribute("position");
    for (let k = 0; k < color.count; k++) {
      if (
        Math.abs(color.getX(k) - lamp.r) > 1e-4 ||
        Math.abs(color.getY(k) - lamp.g) > 1e-4 ||
        Math.abs(color.getZ(k) - lamp.b) > 1e-4
      )
        continue;
      v.fromBufferAttribute(position, k).applyMatrix4(mesh.matrixWorld);
      // (a corner of the 0.14 m box hung from the lamp's point, 0.12 m above and 0.13 m below it)
      let near = -1;
      for (let dx = -1; dx <= 1 && near < 0; dx++)
        for (let dz = -1; dz <= 1 && near < 0; dz++)
          for (const i of cells.get(`${Math.round(v.x) + dx},${Math.round(v.z) + dz}`) ?? []) {
            const p = porchLamps[i];
            if (Math.hypot(v.x - p.x, v.z + p.y) < 0.11 && Math.abs(v.y - p.z) < 0.14) near = i;
          }
      if (near < 0) stray++;
      else corners[near]++;
    }
  }
  assert.equal(stray, 0, "no lit lamp drawn that is not recorded");
  // (each of a box's four sides and lid gives 4 corners, or 6 where its two triangles part)
  const fewest = Math.min(...corners);
  assert.ok(fewest >= 20 && Math.max(...corners) <= 30, `${fewest} to ${Math.max(...corners)} corners a lamp`);
  for (const porch of porchLamps.slice(0, 400)) {
    const { door } = porch;
    assert.equal(door.part, "door");
    const off = Math.hypot(porch.x - door.cx, porch.y - door.cy);
    assert.ok(off > door.hw && off < door.hw + 0.5, `the lamp stands beside the door (${off.toFixed(2)} m)`);
    assert.ok(porch.z > door.z0 + 1 && porch.z < door.z1, "at about head height");
  }
  // about two lit in three, from the building's own hash (buildings.js houseDetails)
  const lit = shapes.filter((s) => s.kind === "house" && s.pitched && s.boxes?.some((b) => b.part === "door"));
  assert.ok(Math.abs(porchLamps.length / lit.length - 0.68) < 0.08, `${porchLamps.length}/${lit.length} lit`);
  for (const s of lit.slice(0, 200)) {
    const recorded = porchLamps.some((p) => s.boxes.includes(p.door));
    assert.equal(recorded, hash01(s.i, 130) < 0.68);
  }
});

test("a porch lamp lights its deck, steps, wall, ceiling and the ground before it, and nothing else", () => {
  const porch = porchLamps.find((p) => p.boxes.some((b) => b.part === "porch"));
  const quads = H.porchQuads(porch);
  const deck = porch.boxes.find((b) => b.part === "porch");
  const steps = porch.boxes.filter((b) => b.part === "porch_step");
  // the deck's top, each step's, the door wall, the porch ceiling and the ground: every one faces the lamp
  assert.equal(quads.length, 1 + steps.length + 3);
  for (const [corners, n] of quads) {
    assert.equal(corners.length, 4);
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-9);
    // flat: every corner on the quad's own plane
    const d0 = corners[0][0] * n[0] + corners[0][1] * n[1] + corners[0][2] * n[2];
    for (const c of corners) assert.ok(Math.abs(c[0] * n[0] + c[1] * n[1] + c[2] * n[2] - d0) < 1e-6);
    // and within reach of the lamp, the ground's corners at most a rectangle round its circle
    const reach = (c) => Math.hypot(c[0] - porch.x, c[1] - porch.y, c[2] - porch.z);
    const centre = [0, 1, 2].map((k) => corners.reduce((sum, c) => sum + c[k], 0) / 4);
    assert.ok(reach(centre) < H.PORCH_LIGHT.reach, `a quad ${reach(centre).toFixed(2)} m from its lamp`);
    for (const c of corners) assert.ok(reach(c) < H.PORCH_LIGHT.reach * Math.SQRT2);
    const toward = [porch.x - centre[0], porch.y - centre[1], porch.z - centre[2]];
    assert.ok(toward[0] * n[0] + toward[1] * n[1] + toward[2] * n[2] > 0, "a quad the lamp shines on");
  }
  // the deck's own top, at its height
  assert.equal(
    quads[0][0].every(([, , z]) => z === deck.z1),
    true,
  );
  // the wall quad faces out of the house just before the door's face (the box's, or the wall's where
  // the facade shader draws the door), so the door takes the light
  const { door } = porch;
  const [ox, oy, face] = porch.wall
    ? [
        porch.wall.nx,
        porch.wall.ny,
        (c) => (c[0] - porch.wall.x) * porch.wall.nx + (c[1] - porch.wall.y) * porch.wall.ny,
      ]
    : [door.ux, door.uy, (c) => (c[0] - door.cx) * door.ux + (c[1] - door.cy) * door.uy - door.hl];
  const wall = quads.find(([, n]) => n[2] === 0 && n[0] === ox && n[1] === oy);
  assert.ok(wall);
  assert.ok(wall[0].every((c) => face(c) > 0 && face(c) < 0.02));
  const mesh = H.buildPorchLights(porchLamps);
  assert.equal(mesh.geometry.getAttribute("aLamp").count, mesh.geometry.getAttribute("position").count);
});

test("a door drawn on its wall takes its porch lamp's light and gives none of its own", () => {
  const house = group.children.find((m) => m.material?.customProgramCacheKey?.() === "facade-atlas-v3-house");
  assert.ok(!/doorLit|vec3\( 1\.0, 0\.72, 0\.42 \)/.test(patched(house.material).fragmentShader));
  const shapeOf = new Map();
  for (const s of shapes) for (const b of s.boxes ?? []) shapeOf.set(b, s);
  let drawn = 0,
    nearest = Infinity,
    furthest = -Infinity;
  for (const porch of porchLamps) {
    const { door } = porch;
    const shape = shapeOf.get(door);
    if (!shape) continue;
    // the wall the facade shader draws the door on (aDoor: kind 0), its centre where the box stood
    const wall = B.facadeWalls(shape, facadeDoors.get(shape)).find(
      (w) =>
        decodeDoor(w.door).kind === 0 && Math.abs(decodeDoor(w.door).at - w.s0 - alongOf(w, door.cx, door.cy)) < 0.01,
    );
    if (!wall) continue;
    drawn++;
    const t = tangentOf(wall);
    const at = alongOf(wall, door.cx, door.cy);
    // the porch's wall quad lies just before that wall, over the door, its casing and its lamp
    const [corners] = H.porchQuads(porch).find(([, n]) => n[2] === 0);
    const out = corners.map((c) => (c[0] - wall.p[0]) * t[1] - (c[1] - wall.p[1]) * t[0]);
    nearest = Math.min(nearest, ...out);
    furthest = Math.max(furthest, ...out);
    const along = corners.map((c) => alongOf(wall, c[0], c[1]) - at);
    assert.ok(Math.min(...along) <= B.DOOR_CLEAR[0] && Math.max(...along) >= B.DOOR_CLEAR[1]);
    const zs = corners.map((c) => c[2]);
    assert.ok(Math.min(...zs) <= door.z0 + 0.05 && Math.max(...zs) >= door.z1, "from its foot to above its head");
  }
  console.log(
    `  ${drawn} drawn doors under a lit porch lamp, its light ${nearest.toFixed(3)} to ${furthest.toFixed(3)} m before the wall`,
  );
  assert.ok(drawn > 800, `${drawn} drawn doors under a lit porch lamp`);
  assert.ok(nearest > 0 && furthest < 0.01, "just before the wall, over the door");
});

// (along a wall { p, q, l } from its start, and its direction)
function tangentOf(w) {
  return [(w.q[0] - w.p[0]) / w.l, (w.q[1] - w.p[1]) / w.l];
}
function alongOf(w, x, y) {
  const [tx, ty] = tangentOf(w);
  return (x - w.p[0]) * tx + (y - w.p[1]) * ty;
}

test("the window spill lays out and lights its rooms with the facade shader's own code", () => {
  const facades = ["house", "block"].map((kind) =>
    patched(group.children.find((m) => m.material?.customProgramCacheKey?.() === `facade-atlas-v3-${kind}`).material),
  );
  const spill = H.buildWindowSpill([[0, 0, 10, 0, 0, 0.3, 0, B.DOOR_NONE]]).material;
  const shader = spill.fragmentShader;
  // one source: both carry FACADE_ROOMS whole, and neither has a room or a layout of its own
  for (const s of [...facades.map((x) => x.fragmentShader), shader]) {
    assert.ok(s.includes(B.FACADE_ROOMS), "FACADE_ROOMS, word for word");
    const own = s.replace(B.FACADE_ROOMS, "");
    for (const copy of [
      "fract( p * 0.1031 )",
      "roomSeed * 11.3",
      "roomSeed * 31.7",
      "0.42 );",
      "( fromStart + toEnd +",
    ])
      assert.ok(!own.includes(copy), `no copy of ${copy}`);
  }
  for (const call of ["facadeWallU( fromStart, toEnd, ", "facadeCut( win, tile", "facadeRoom( ", "facadeRoomLight( "]) {
    assert.ok(shader.includes(call), `the spill calls ${call}`);
    assert.ok(facades[0].fragmentShader.includes(call), `the facade calls ${call}`);
  }
  // the facade's arguments: the same bay phase, the same room cell (the 3 m bay of the tile), the same plane
  const squash = (text) => text.replace(/\s+/g, " ");
  assert.ok(
    squash(facades[0].fragmentShader).includes(
      "facadeWallU( fromStart, toEnd, facadeBayFirst( houseWear ), vMapUv.x * 12.0 )",
    ),
  );
  assert.ok(squash(facades[0].fragmentShader).includes("float houseWear = facadeWear( facadeSeed );"));
  assert.ok(
    squash(shader).includes(
      "facadeWallU( fromStart, toEnd, facadeBayFirst( facadeWear( fract( vSpill.y ) ) ), vWall.z )",
    ),
  );
  assert.ok(squash(facades[0].fragmentShader).includes("float roomSeed = facadeRoom( roomCell, wallPlane );"));
  assert.ok(squash(shader).includes("facadeRoom( vec2( floor( wallU / 3.0 ), 0.0 ), plane )"));
  assert.ok(
    facades.every((x) =>
      squash(x.fragmentShader).includes("facadeRoomLight( roomSeed, facadeMask.b, uNight, uLate, uClosed, uTime )"),
    ),
  );
  assert.ok(squash(shader).includes("shop, uNight, uLate, uClosed, uTime )"));
  // (the codes arrive as varyings: rounded back to whole numbers before their bits are read)
  assert.ok(squash(shader).includes("float plane = floor( vSpill.x + 0.5 ), code = floor( vSpill.z + 0.5 );"));
  assert.ok(!/mod\( vSpill\.z|step\( 3\.5, vSpill/.test(shader), "no raw varying reaches a bit test");
  // its window table is the facade's ground storey: the house styles' rows, then the blocks'
  const rows = B.groundWindowTable("T").match(/vec4\( [^)]* \)/g);
  assert.equal(rows.length, 4 * (FACADE_STYLES.house.length + FACADE_STYLES.block.length));
  for (const kind of ["house", "block"])
    B.facadeWindows(kind).forEach((cell, k) => {
      if (k % 16 >= 4) return;
      const row = (kind === "block" ? FACADE_STYLES.house.length * 4 : 0) + Math.floor(k / 16) * 4 + (k % 4);
      assert.equal(
        rows[row].replace(/\s/g, ""),
        `vec4(${cell.map((v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(5)))).join(",")})`,
      );
    });
});

test("each strip carries its wall's facade as the wall does, so its patches lie under the windows the wall draws", () => {
  const strips = H.spillWalls(shapes, map, facadeDoors);
  const walls = new Map([...facadeWallsOf(group, "house"), ...facadeWallsOf(group, "block")]);
  // the walls under a gable end (buildings.js gableWall), whose gable lays its bays as on them
  const gables = new Set();
  for (const s of shapes) {
    if (s.kind !== "house" || !s.pitched || !s.r) continue;
    const edges = B.wallEdges(s.pts);
    for (const side of [-1, 1]) {
      const under = B.gableWall(edges, s.r, side);
      if (!under) continue;
      const nx = side * s.r.ux,
        ny = side * s.r.uy;
      const e = edges.find((w) => w.l === under.l && -w.p[0] * ny + w.p[1] * nx === under.xp);
      if (e) gables.add(`${keyOf(...e.p)}>${keyOf(...e.q)}`);
    }
  }
  const seen = { strips: 0, both: 0, one: 0, gable: 0, door: 0, block: 0, windows: 0, edge: 0 };
  let missing = 0,
    differ = 0,
    planes = 0,
    oldMissed = 0;
  for (const [x0, y0, x1, y1, plane, facade, code, door] of strips) {
    const key = `${keyOf(x0, y0)}>${keyOf(x1, y1)}`;
    const wall = walls.get(key);
    if (!wall) {
      missing++;
      continue;
    }
    seen.strips++;
    const l = Math.hypot(x1 - x0, y1 - y0);
    const strip = {
      kind: code & H.SPILL_SHOP ? "block" : "house",
      l,
      s0: code & H.SPILL_START_CORNER ? 0 : B.NOT_A_CORNER,
      s1: code & H.SPILL_END_CORNER ? 0 : B.NOT_A_CORNER,
      door: f(door),
      facade: f(facade),
      // (the planar u at its start, as the strip's shader works it out: along the wall's tangent)
      u: (x0 * (x1 - x0) + y0 * (y1 - y0)) / l,
    };
    // the very values the wall's vertices carry
    assert.equal(strip.kind, wall.kind);
    assert.equal(strip.facade, wall.facade, key);
    assert.equal(strip.door, wall.door, key);
    assert.equal(f(strip.s0), f(wall.s0), key);
    assert.equal(f(strip.s1), f(wall.s1), key);
    if (strip.s0 > 1 && strip.s1 > 1) assert.ok(Math.abs(strip.u - wall.u) < 2e-3, `${key}: u ${strip.u} ${wall.u}`);
    // and the plane the facade shader works out from the wall's own vertices and normal (n.p in half
    // metres; a wall within a millimetre of a step between two rounds either way, on its own fragments too)
    const half = (wall.p[0] * wall.n[0] + wall.p[1] * wall.n[1]) * 2 + 0.5;
    if (Math.abs(half - Math.round(half)) < 2e-3) seen.edge++;
    else if (Math.floor(half) !== plane) planes++;
    // so the windows it lights are the wall's own, each over its own room's cell
    const ours = groundWindows(strip),
      theirs = groundWindows(wall);
    const same =
      ours.length === theirs.length &&
      ours.every(
        ([a, b, cell], k) =>
          Math.abs(a - theirs[k][0]) < 2e-3 && Math.abs(b - theirs[k][1]) < 2e-3 && cell === theirs[k][2],
      );
    if (!same) differ++;
    seen.windows += theirs.length;
    if (strip.s0 === 0 && strip.s1 === 0) seen.both++;
    else if (strip.s0 === 0 || strip.s1 === 0) seen.one++;
    if (gables.has(key)) seen.gable++;
    if (decodeDoor(wall.door).kind >= 0) seen.door++;
    if (strip.kind === "block") seen.block++;
    // (the old spill laid its patches on the world's 12 m grid, under no window of many of these walls)
    if (strip.kind === "house" && (strip.s0 === 0 || strip.s1 === 0)) {
      const grid = groundWindows({ ...strip, s0: B.NOT_A_CORNER, s1: B.NOT_A_CORNER, door: B.DOOR_NONE });
      const centres = (ws) => ws.map(([a, b]) => Math.round((a + b) * 5)).join();
      if (centres(grid) !== centres(theirs)) oldMissed++;
    }
  }
  console.log(
    `  ${seen.strips} strips (${seen.both} laid from two corners, ${seen.one} from one, ${seen.gable} under a gable, ${seen.door} by a door, ${seen.block} shop rows) over ${seen.windows} windows; ` +
      `${differ} laid otherwise than their wall, ${planes} in another plane (${seen.edge} on a step between two); the world grid would have missed the windows of ${oldMissed}`,
  );
  assert.equal(missing, 0, "every strip lies along a wall the facade draws");
  // (Kitsilano: about 3,000 walls laid from two corners, 750 from one, 1,900 under a gable, 1,700 by a door)
  assert.ok(seen.both > 1500 && seen.one > 300 && seen.gable > 1000 && seen.door > 800 && seen.block > 500);
  assert.equal(differ, 0, "every strip lights the windows its wall draws");
  assert.equal(planes, 0, "every strip seeds its rooms in its wall's plane");
  assert.ok(oldMissed > 1500, "the check tells the corner-laid layout from the world grid");
});

test("each spill strip lies along a wall, on its outside, in the wall's own plane", () => {
  const square = {
    kind: "house",
    i: 7,
    h: 6,
    pts: [
      [0, 0],
      [10, 0],
      [10, 8],
      [0, 8],
    ],
  };
  const walls = H.spillWalls([square]);
  if (walls.length) {
    assert.equal(walls.length, 4);
    const [x0, y0, x1, y1, plane, facade, code, door] = walls[0];
    assert.deepEqual([x0, y0, x1, y1], [0, 0, 10, 0]);
    // the outward normal of the south wall is -y: n.p = 0 there; the east wall's is +x at x = 10
    assert.equal(plane, 0);
    assert.equal(walls[1][4], Math.floor(10 * 2 + 0.5));
    // a square's four corners: each wall laid from both; no door
    assert.equal(code, H.SPILL_START_CORNER + H.SPILL_END_CORNER);
    assert.equal(facade, B.facadeCode("house", B.facadeStyle("house", 7, 6), 7));
    assert.equal(door, B.DOOR_NONE);
  }
  const near = H.spillWalls(shapes, map, facadeDoors);
  const all = H.spillWalls(shapes, null, facadeDoors);
  // (the walls that face a street: fronts and the street side of a corner lot, not the sides and backs)
  assert.ok(near.length > 1000 && near.length < all.length / 2, `${near.length} of ${all.length} walls face a street`);
  for (const [x0, y0, x1, y1] of near.slice(0, 300)) {
    const mx = (x0 + x1) / 2,
      my = (y0 + y1) / 2,
      len = Math.hypot(x1 - x0, y1 - y0);
    const out = [(y1 - y0) / len, -(x1 - x0) / len];
    assert.ok(map.roadDistance(mx + out[0] * 6, my + out[1] * 6).distance < map.roadDistance(mx, my).distance);
  }
  const mesh = H.buildWindowSpill(near);
  assert.equal(mesh.geometry.instanceCount, near.length);
  assert.equal(mesh.isInstancedMesh, undefined, "no instance matrices: the strips carry their own walls");
  assert.ok(mesh.geometry.boundingSphere.radius > 100);
});

test("home lights draw only after dark: no draw, shadow or mirror by day", () => {
  lighting.night.value = 0;
  const home = H.buildHomeLights(group, map);
  assert.equal(home.visible, false);
  assert.equal(home.children.length, 2);
  for (const mesh of home.children) {
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.material.transparent && !mesh.material.depthWrite, true);
    assert.equal(mesh.material.blending, THREE.AdditiveBlending);
    assert.equal(mesh.layers.mask, 1 << MIRROR_SKIP_LAYER);
  }
  lighting.night.value = 0.4;
  updateNightMaterials();
  assert.equal(home.visible, true);
  // Low keeps the porch lamps and leaves out the window spill
  const [porch, spill] = home.children;
  N.setNightQuality("low");
  assert.equal(porch.visible && !spill.visible, true);
  N.setNightQuality("high");
  assert.equal(porch.visible && spill.visible, true);
  lighting.night.value = 0;
  updateNightMaterials();
  assert.equal(home.visible, false);
});

test("walls, trim, porches, hedges and trunks take the facade lamps; the ground keeps its own", () => {
  const wall = new THREE.MeshStandardMaterial();
  wall.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${N.NIGHT_LIGHT_PARS}`)
      .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>\n${N.NIGHT_LIGHT_FRAGMENT}`);
  };
  wall.customProgramCacheKey = () => "own";
  N.facadeLit(wall);
  const s = patched(wall);
  assert.equal(wall.defines.NIGHT_FACADE, "");
  assert.equal((s.fragmentShader.match(/uniform vec3 nightLampColor/g) ?? []).length, 1, "declared once");
  assert.equal(wall.customProgramCacheKey(), "own", "its own key stays (the define tells the programs apart)");
  for (const key of ["nightFacadeCount", "nightFacadeLamps", "nightFacadeAims"])
    assert.equal(s.uniforms[key], N.nightLights[key]);
  // a plain material (a trunk) gains the lights in place of the real point lights
  const bark = N.facadeLit(new THREE.MeshStandardMaterial());
  const b = patched(bark);
  assert.match(b.fragmentShader, /uniform vec4 nightFacadeLamps\[ 12 \]/);
  assert.match(b.fragmentShader, /NUM_POINT_LIGHTS > 0 \) && defined\( RE_Direct \) && 0/);
  assert.match(b.fragmentShader, /if \( nightFacadeCount > 0 \|\| nightBeamCount > 0 \)/);
  // wrapping twice changes nothing
  assert.equal(N.facadeLit(bark), bark);
  assert.equal(bark.customProgramCacheKey().startsWith("facade-lit-facade-lit"), false);
  // the buildings' own materials
  const keys = group.children.filter((m) => m.isMesh).map((m) => [m.material.customProgramCacheKey(), m.material]);
  const facade = keys.filter(([, m]) => m.defines?.NIGHT_FACADE === "");
  assert.ok(
    facade.some(([k]) => k.includes("facade-atlas")),
    "the walls",
  );
  assert.ok(
    facade.some(([, m]) => m.userData.surface === "roof" && !m.map),
    "the trim and porches",
  );
  assert.ok(
    facade.some(([, m]) => m.userData.surface === "leaf"),
    "the hedges",
  );
  assert.ok(
    keys.some(([, m]) => m.userData.surface === "roof" && m.map && m.defines?.NIGHT_FACADE === undefined),
    "the roofs keep the ground's lamps",
  );
});

test("Low lights the facades with half of High's lamps, fading in and out of that set", () => {
  assert.equal(N.FACADE_LAMPS.low * 2, N.FACADE_LAMPS.high);
  for (const q of ["low", "high", "ultra"]) {
    const { wanted, held } = N.setNightQuality(q);
    assert.equal(wanted, N.FACADE_LAMPS[q]);
    assert.ok(held >= wanted && held <= N.FACADE_SLOTS);
  }
  assert.equal(N.setNightQuality("low").held * 2, N.setNightQuality("high").held);
  const lamps = Array.from({ length: 60 }, (_, i) => {
    const side = i % 2 ? 1 : -1;
    return { x: i * 20, y: side * 9, lx: i * 20, ly: side * 7, h: 7, tall: false, heading: 0 };
  });
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute("poolFade", new THREE.InstancedBufferAttribute(new Float32Array(lamps.length).fill(1), 1));
  const pools = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), lamps.length);
  const uniforms = {
    nightLampCount: { value: 0 },
    nightLamps: { value: new Float32Array(N.LAMP_SLOTS * 4) },
    nightLampAims: { value: new Float32Array(N.LAMP_SLOTS * 4) },
    nightFacadeCount: { value: 0 },
    nightFacadeLamps: { value: new Float32Array(N.FACADE_SLOTS * 4) },
    nightFacadeAims: { value: new Float32Array(N.FACADE_SLOTS * 4) },
  };
  const camera = new THREE.PerspectiveCamera();
  const place = (x) => {
    camera.position.set(x, 3, 0);
    camera.lookAt(x + 20, 1, 0);
    camera.updateMatrixWorld();
  };
  lighting.night.value = 1;
  for (const q of ["high", "low"]) {
    N.setNightQuality(q);
    const near = new NearLights(new THREE.Group(), lamps, pools, null, uniforms);
    place(400);
    near.update(camera, 0.016);
    assert.equal(uniforms.nightFacadeCount.value, N.FACADE_LAMPS[q]);
    // the facade lamps are the nearest of the analytic set, at full strength
    const xs = Array.from(
      { length: uniforms.nightFacadeCount.value },
      (_, i) => uniforms.nightFacadeLamps.value[i * 4],
    );
    const ground = new Set(
      Array.from({ length: uniforms.nightLampCount.value }, (_, i) => uniforms.nightLamps.value[i * 4]),
    );
    assert.ok(xs.every((x) => ground.has(x)));
    assert.ok(
      xs.every((x) => Math.abs(x - 400) < 120),
      `${xs}`,
    );
    for (let i = 0; i < xs.length; i++) assert.equal(uniforms.nightFacadeLamps.value[i * 4 + 3], 95);
    // moving on, one lamp fades in and one out, never more than the preset holds
    place(420);
    near.next = 0;
    near.update(camera, 0.1);
    assert.ok(uniforms.nightFacadeCount.value > N.FACADE_LAMPS[q]);
    assert.ok(uniforms.nightFacadeCount.value <= N.facadeLamps.held);
    const fading = [...near.facades.values()].filter((w) => w > 0 && w < 1);
    assert.ok(fading.length >= 2);
    near.clear();
    assert.equal(uniforms.nightFacadeCount.value, 0);
    assert.equal(near.facades.size, 0);
  }
  N.setNightQuality("high");
  lighting.night.value = 0;
});

console.log(`${checks} home-light checks passed`);
process.exit(0);
