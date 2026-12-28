// Run the facade and spill GLSL at the same wall positions. Deliberately flip one sign to check that
// the comparison detects displaced light.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KITSILANO, loadMap, patched, THREE } from "./k2_render_world_env.mjs";
import { test } from "./named_checks.mjs";

const B = await import("../static/js/render/buildings.js");
const { PLEX_FLOOR } = await import("../static/js/render/house-fronts.js");
const H = await import("../static/js/render/home-lights.js");
const N = await import("../static/js/render/night-lights.js");
const { lighting, updateNightMaterials } = await import("../static/js/render/atmosphere.js");
const { FACADE_STYLES } = await import("../static/js/render/textures.js");
const { decodeDoor, f, facadeWallsOf, groundWindows, keyOf } = await import("./facade_layout.mjs");
const { hash01 } = await import("../static/js/render/geo.js");
const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { NearLights } = await import("../static/js/render/citylights.js");

const map = loadMap(KITSILANO);
const group = B.buildBuildings(map);
const { porchLamps, shapes, facadeWalls: faces } = group.userData;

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
  // the deck's top, each step's, the door wall (and the door's box, where the shader does not draw it in
  // the wall), the porch ceiling and the ground: every one faces the lamp
  const uprights = quads.filter(([, n]) => n[2] === 0).length;
  const roof = porch.boxes.some((b) => b.part === "porch_roof");
  assert.ok(uprights >= 1 && uprights <= (porch.drawn ? 1 : 2));
  assert.equal(quads.length, 1 + steps.length + uprights + (roof ? 1 : 0) + 1);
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

// A porch with no roof over it lights its door wall to a little above the door, but no higher than the
// wall: on a low wall (a bungalow's, or a gable end's eaves) the quad stops at the wall's top and does not
// hang its light in the air above it. (Made up: the maps' porches with no roof stand on taller walls.)
test("a porch with no roof lights its wall no higher than the wall's top", () => {
  const door = { part: "door", cx: 0, cy: 0, ux: 1, uy: 0, hl: 0.03, hw: 0.5, z0: 0.62, z1: 2.7 };
  const deck = { part: "porch", cx: 1.2, cy: 0, ux: 1, uy: 0, hl: 1.2, hw: 1.6, z0: 0, z1: 0.6 };
  const step = { part: "porch_step", cx: 2.6, cy: 0, ux: 1, uy: 0, hl: 0.15, hw: 0.6, z0: 0, z1: 0.3 };
  const wall = { x: 0, y: 0, nx: 1, ny: 0 };
  for (const [top, drawn, expect] of [
    [2.8, true, 2.8], // lower than the door's head and 30 cm
    [2.92, false, 2.92],
    [3.6, true, door.z1 + 0.3], // taller: the usual 30 cm over the door
    [undefined, true, door.z1 + 0.3], // (no top given)
  ]) {
    const quads = H.porchQuads({
      x: 0.45,
      y: 0.7,
      z: 2.3,
      door,
      wall,
      span: [-2.1, 2.1],
      drawn,
      top,
      boxes: [deck, step],
    });
    const wallQuad = quads.find(([, n]) => n[2] === 0 && n[0] === 1 && n[1] === 0);
    assert.ok(wallQuad, "the door wall is lit");
    const zs = wallQuad[0].map((c) => c[2]);
    assert.equal(Math.max(...zs), expect, `a wall ${top} m high is lit to ${expect} m`);
    assert.equal(Math.min(...zs), deck.z1, "from the deck up");
    for (const [corners] of quads) for (const c of corners) assert.ok(Number.isFinite(top) ? c[2] <= top + 1e-9 : true);
  }
});

test("a door drawn on its wall takes its porch lamp's light and gives none of its own", () => {
  const house = group.children.find((m) => m.material?.customProgramCacheKey?.().endsWith("-house"));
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
    const wall = faces
      .get(shape)
      ?.find(
        (w) =>
          decodeDoor(w.door).kind === 0 && Math.abs(decodeDoor(w.door).at - w.s0 - alongOf(w, door.cx, door.cy)) < 0.01,
      );
    if (!wall) continue;
    drawn++;
    const t = tangentOf(wall);
    const at = alongOf(wall, door.cx, door.cy);
    // the porch's wall quad lies just before that wall, over the door and its casing (and on as far as the
    // wall does, within the lamp's reach: test_k2_render-world_doors.mjs)
    const [corners] = H.porchQuads(porch).find(([, n]) => n[2] === 0);
    const out = corners.map((c) => (c[0] - wall.p[0]) * t[1] - (c[1] - wall.p[1]) * t[0]);
    nearest = Math.min(nearest, ...out);
    furthest = Math.max(furthest, ...out);
    const along = corners.map((c) => alongOf(wall, c[0], c[1]) - at);
    const casing = B.DOOR.half + B.DOOR.case;
    assert.ok(Math.min(...along) <= -casing + 1e-6 && Math.max(...along) >= casing - 1e-6);
    assert.ok(Math.min(...along) >= -B.PORCH_REACH - 1e-6 && Math.max(...along) <= B.PORCH_REACH + 1e-6);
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

// --- GLSL as it stands, run in JavaScript ---
// A shader's own statements, run here as written, for the scalar lines that lay a wall out: a float,
// int or vec declaration becomes a var, vec3 builds an array, a swizzle reads a field of the object it
// is given, and the built-ins are GLSL's.
const squash = (text) => text.replace(/\s+/g, "");
const GLSL = {
  floor: Math.floor,
  fract: (x) => x - Math.floor(x),
  mod: (x, y) => x - y * Math.floor(x / y),
  clamp: (x, a, b) => Math.min(Math.max(x, a), b),
  step: (edge, x) => (x < edge ? 0 : 1),
  smoothstep: (a, b, x) => THREE.MathUtils.smoothstep(x, a, b),
  mix: THREE.MathUtils.lerp,
  max: Math.max,
  min: Math.min,
  int: Math.trunc,
  dot: (a, b) => a.x * b.x + a.y * b.y,
  vec2: (x, y) => ({ x, y }),
  vec3: (...a) => a,
};
const declarations = (glsl) => glsl.replace(/\b(?:bool|float|int|ivec2|vec2|vec3|vec4)\s+(?=\w+\s*=)/g, "var ");
// Run `glsl` (statements) with `scope`, returning the values of `out`.
function runGlsl(glsl, scope, out) {
  const names = [...Object.keys(GLSL), ...Object.keys(scope)];
  const fn = new Function(...names, `${declarations(glsl)}\nreturn { ${out.join(", ")} };`);
  return fn(...Object.values(GLSL), ...Object.values(scope));
}
// Keep the wall and door functions, and the light level before the shader chooses the lamp colour.
const layout = B.FACADE_ROOMS.match(/float\s+facadeWear\b[\s\S]*?(?=float\s+facadeRoom\b)/)[0];
const roomLight = B.FACADE_ROOMS.match(/vec4\s+facadeRoomLight\b[\s\S]*?float\s+lit\s*=[^;]*;/)[0];
const functions = `${layout}\n${roomLight} return lit; }`
  .replace(/\b(?:float|vec[24])\s+(\w+)\s*\(/g, "function $1(")
  .replace(/\b(?:float|vec[24]|bool)\s+(?=\w+\s*[,)])/g, "");
Object.assign(
  GLSL,
  runGlsl(functions, {}, ["facadeWear", "facadeBayFirst", "facadeWallU", "facadeDoor", "facadeCut", "facadeRoomLight"]),
);

test("balcony doors leave the ground entrance and its window spill in place", () => {
  for (const kind of [0, 1, 2])
    for (const levels of [1, 2]) {
      const code = kind * B.DOOR_STEP + levels * B.BALCONY_STEP;
      const door = GLSL.facadeDoor(f(code + 4.5));
      assert.deepEqual(door, { x: kind, y: 4.5 });
      assert.deepEqual(GLSL.facadeDoor(f(code - 1.5)), { x: kind, y: -1.5 });
      // This window clears a single door and overlaps the lintel above a pair.
      const cut = GLSL.facadeCut({ x: 1.3, z: 2.5 }, 1.5, 6, 6, door, true);
      assert.equal(cut, kind === 2 ? 1 : 0);
    }
});

test("only the floors with a landing replace a window with a door at the balcony height", () => {
  const pts = [
    [0, 0],
    [9, 0],
    [9, 9],
    [0, 9],
  ];
  const plex = B.buildBuildings({ pack: { buildings: [{ h: 10, pts }] } }, { look: "plex" });
  const house = plex.children.find((mesh) => mesh.geometry?.hasAttribute("aDoor"));
  const shader = patched(house.material).fragmentShader;
  const lines = shader.match(/vec2\s+door\s*=\s*facadeDoor\s*\(\s*vDoor\s*\);[\s\S]*?float\s+doorKind\s*=[^;]+;/)[0];
  assert.ok(
    squash(shader).includes(squash("facadeCut( win, tileM.x, fromStart, toEnd, door, bay.y == 0 || landing )")),
  );
  for (const kind of [0, 1, 2])
    for (const levels of [0, 1, 2]) {
      const fromStart = 1019.5;
      const vDoor = f(fromStart + kind * B.DOOR_STEP + levels * B.BALCONY_STEP);
      for (const z of [0, 2.999, 3, PLEX_FLOOR, 5.999, 6, PLEX_FLOOR + 3, 8.999, 9]) {
        const level = z < 3 ? 0 : z < 6 ? 1 : z < 9 ? 2 : 3;
        const on = level > 0 && level <= levels;
        const result = runGlsl(lines, { vDoor, fromStart, wallZ: z }, [
          "landing",
          "doorX",
          "doorKind",
          "doorZ",
          "flatIndex",
        ]);
        assert.equal(result.landing, on);
        assert.equal(result.doorX, 0);
        assert.equal(result.doorKind, on ? 0 : kind);
        assert.equal(result.flatIndex, on ? level : 0);
        const foot = level === 1 ? PLEX_FLOOR : PLEX_FLOOR + 3;
        assert.ok(Math.abs(result.doorZ - (on ? z - foot + B.DOOR.foot : z)) < 1e-6);
      }
    }
});

// The statement of a shader that declares `name` (its type to its semicolon).
function declaring(shader, name) {
  const m = shader.match(new RegExp(`(?:float|int|vec2|vec4)\\s+[^;{}]*?\\b${name}\\s*=[^;]*;`));
  assert.ok(m, `the shader declares ${name}`);
  return m[0];
}
// A vec4 table of a shader (vec4s in buildings.js), as rows.
const tableRows = (shader, name) =>
  squash(shader.match(new RegExp(`const vec4 ${name}\\[[^;]*;`))[0])
    .match(/vec4\(([^()]*)\)/g)
    .map((r) => r.slice(5, -1).split(",").map(Number));

test("the window spill lays out and lights its rooms with the facade shader's own code", () => {
  const facades = ["house", "block"].map((kind) =>
    patched(group.children.find((m) => m.material?.customProgramCacheKey?.().endsWith(`-${kind}`)).material),
  );
  const spill = H.buildWindowSpill([[0, 0, 10, 0, 0, 0.3, 0, 0, B.DOOR_NONE]]).material;
  const shader = spill.fragmentShader;
  // one source: both carry FACADE_ROOMS whole, and neither has a room or a layout of its own (spacing
  // aside)
  for (const s of [...facades.map((x) => x.fragmentShader), shader]) {
    assert.ok(s.includes(B.FACADE_ROOMS), "FACADE_ROOMS, word for word");
    const own = squash(s.replace(B.FACADE_ROOMS, ""));
    for (const copy of [
      "fract( p * 0.1031 )",
      "roomSeed * 11.3",
      "roomSeed * 31.7",
      "bedtime + 0.05",
      "( fromStart + toEnd +",
      "floor( wear * 64.0 )",
      "v + 250.0",
    ])
      assert.ok(!own.includes(squash(copy)), `no copy of ${copy}`);
  }
  // the calls into it, spacing aside: the same window cut, the same room and its light
  assert.ok(squash(shader).includes(squash("facadeCut( win, tileX, fromStart, toEnd, facadeDoor( vDoor ), true )")));
  assert.ok(squash(facades[0].fragmentShader).includes(squash("vec2 door = facadeDoor( vDoor );")));
  assert.ok(
    facades.every((x) =>
      squash(x.fragmentShader).includes(squash("facadeCut( win, tileM.x, fromStart, toEnd, door, bay.y == 0 )")),
    ),
  );
  assert.ok(squash(shader).includes(squash("facadeRoom( vec2( floor( wallU / 3.0 ), 0.0 ), plane )")));
  assert.ok(
    facades.every((x) =>
      squash(x.fragmentShader).includes(squash("float roomSeed = facadeRoom( roomCell, wallPlane );")),
    ),
  );
  assert.ok(facades.every((x) => squash(x.fragmentShader).includes(squash("vec2 roomCell = floor( fUv * 4.0 )"))));
  assert.ok(
    facades.every((x) =>
      squash(x.fragmentShader).includes(
        squash("facadeRoomLight( roomSeed, facadeMask.b, uNight, uLate, uClosed, uTime )"),
      ),
    ),
  );
  assert.ok(squash(shader).includes(squash("shop, uNight, uLate, uClosed, uTime )")));
  // (the facade's tile and its window, which the strip check below takes from wallU as these lay them)
  for (const x of facades) {
    assert.ok(squash(x.fragmentShader).includes(squash("vec2 wallUv = vec2( wallU / 12.0, vMapUv.y );")));
    assert.ok(
      squash(x.fragmentShader).includes(
        squash("vec2 tileM = vec2( fract( wallUv.x ), facadeTileV( wallUv ) ) * 12.0;"),
      ),
    );
    assert.ok(
      squash(x.fragmentShader).includes(squash("ivec2 bay = ivec2( clamp( floor( tileM / 3.0 ), 0.0, 3.0 ) );")),
    );
    assert.ok(
      squash(x.fragmentShader).includes(squash("vec4 win = FACADE_WINDOWS[ facadeStyle * 16 + bay.y * 4 + bay.x ];")),
    );
  }
  // its window table is the facade's ground storey: the house styles' rows, then the blocks'
  const rows = tableRows(shader, "SPILL_WINDOWS");
  assert.equal(rows.length, 4 * (FACADE_STYLES.house.length + FACADE_STYLES.block.length));
  for (const [k, kind] of ["house", "block"].entries()) {
    const own = tableRows(facades[k].fragmentShader, "FACADE_WINDOWS");
    own.forEach((cell, j) => {
      if (j % 16 >= 4) return;
      const row = (kind === "block" ? FACADE_STYLES.house.length * 4 : 0) + Math.floor(j / 16) * 4 + (j % 4);
      assert.deepEqual(rows[row], cell, `${kind} window ${j}`);
    });
  }
});

// The spill's layout of strip i of `mesh` (buildWindowSpill) at t along it, from its own vertex and
// fragment statements, at the outer edge of the strip.
function spillAt(sources, mesh, i, t) {
  const g = mesh.geometry;
  const [ax, az, rx, rz] = [0, 1, 2, 3].map((j) => g.getAttribute("aWall").getComponent(i, j));
  const [sx, sy, sz, sw] = [0, 1, 2, 3].map((j) => g.getAttribute("aSpill").getComponent(i, j));
  const position = { x: t, y: g.getAttribute("position").getY(2) };
  const len = Math.hypot(rx, rz);
  const along = GLSL.vec2(rx / len, rz / len);
  const away = sources.normal(along);
  const xz = GLSL.vec2(
    sources.coord({ xy: ax }, rx, away.x, position),
    sources.coord({ xy: az }, rz, away.y, position),
  );
  const { vWall, vDoor } = runGlsl(
    sources.vWall,
    { position, len, world: { xz }, along, aDoor: g.getAttribute("aDoor").getX(i), vWall: null, vDoor: null },
    ["vWall", "vDoor"],
  );
  // the fragment's own lines, from the top of main to the window it looks up
  return runGlsl(
    sources.main,
    {
      uNight: 1,
      vWall: { x: vWall[0], y: vWall[1], z: vWall[2] },
      vSpill: { x: sx, y: sy, z: sz, w: sw },
      vDoor,
      xz,
      vLength: len,
      SPILL_WINDOWS: sources.table,
    },
    ["plane", "row", "shop", "fromStart", "toEnd", "wallU", "tileX", "bay", "win", "vDoor", "xz"],
  );
}
// The facade's layout of wall `w` (facadeWallsOf) at t along it, from its own fragment statements, its
// attributes interpolated along the wall as the GPU does.
function facadeAt(sources, w, t) {
  const [p, q] = w.ends;
  const lerp = (a, b) => a + (b - a) * t;
  const wall = p.wall.map((v, j) => lerp(v, q.wall[j]));
  const scope = {
    vFacade: w.facade,
    vWall: { x: wall[0], y: wall[1], z: wall[2] },
    vMapUv: { x: lerp(p.u, q.u), y: 0 },
  };
  const out = runGlsl(sources.lines, scope, [
    "facadeStyle",
    "fromStart",
    "toEnd",
    "wallU",
    ...(sources.plane ? ["wallPlane"] : []),
  ]);
  // (its tile and window as the lines checked above lay them out from wallU)
  const tileX = GLSL.fract(out.wallU / 12) * 12;
  const bay = GLSL.clamp(Math.floor(tileX / 3), 0, 3);
  return { ...out, tileX, bay, win: sources.table[out.facadeStyle * 16 + bay] };
}
function spillSources(material) {
  const { vertexShader, fragmentShader } = material;
  const [, main, cut] = fragmentShader.match(/void main\(\) \{([\s\S]*?)(if \( win\.z <= win\.x[^;]*;)/);
  // Evaluate the vector sum for x and z separately, with the mesh's identity model matrix.
  const vertex = `
    function normal(along) { ${declaring(vertexShader, "away")} return away; }
    function coord(aWall, run, away, position) { ${declaring(vertexShader, "xz")} return xz; }`;
  return {
    ...runGlsl(vertex, {}, ["normal", "coord"]),
    vWall: vertexShader.match(/v(?:Wall|Door)\s*=[^;]*;/g).join("\n"),
    main: main.replace(/discard;/g, "return null;"),
    cut: `${cut.replace("discard;", "return true;")} return false;`,
    table: tableRows(fragmentShader, "SPILL_WINDOWS"),
  };
}
function facadeSources(material, house) {
  const s = patched(material).fragmentShader;
  const names = ["facadeStyle", "facadeSeed", "houseWear", "gablePlain", "fromStart", "wallU"];
  return {
    lines: [...names.map((n) => declaring(s, n)), ...(house ? [declaring(s, "wallPlane")] : [])].join("\n"),
    plane: house,
    table: tableRows(s, "FACADE_WINDOWS"),
  };
}

test("each strip carries its wall's facade as the wall does, and lays out its windows as the wall does", () => {
  const strips = H.spillWalls(shapes, map, faces);
  const walls = new Map([...facadeWallsOf(group, "house"), ...facadeWallsOf(group, "block")]);
  const mesh = H.buildWindowSpill(strips);
  const material = (kind) =>
    group.children.find((m) => m.material?.customProgramCacheKey?.().endsWith(`-${kind}`)).material;
  const facade = { house: facadeSources(material("house"), true), block: facadeSources(material("block"), false) };
  // the walls under a gable end (buildings.js gableWall), whose gable lays its bays as on them
  const gables = new Set();
  for (const s of shapes) {
    if (s.kind !== "house" || !s.pitched || !s.r) continue;
    const edges = B.wallEdges(s.pts);
    for (const side of [-1, 1]) {
      const under = B.gableWall(edges, s.r, side);
      if (!under) continue;
      for (const e of edges)
        if (e.run && e.run.l === under.l && e.run.plane === under.plane)
          gables.add(`${keyOf(...e.p)}>${keyOf(...e.q)}`);
    }
  }
  const seen = { strips: 0, both: 0, one: 0, run: 0, gable: 0, door: 0, block: 0, windows: 0, edge: 0, samples: 0 };
  let missing = 0,
    doorCuts = 0,
    differ = 0,
    planes = 0,
    oldMissed = 0;
  // Every strip, at points along it: its own shader's layout against its wall's. Returns how many
  // points disagree (`sources`: the spill's, as built or with a planted fault).
  const compare = (sources, count = strips.length) => {
    let wrong = 0;
    for (let i = 0; i < count; i++) {
      const [x0, y0, x1, y1] = strips[i];
      const wall = walls.get(`${keyOf(x0, y0)}>${keyOf(x1, y1)}`);
      if (!wall) continue;
      for (const t of [0.13, 0.5, 0.87]) {
        const a = spillAt(sources, mesh, i, t),
          b = facadeAt(facade[wall.kind], wall, t);
        if (!a) {
          wrong++;
          continue;
        }
        // Three's z points south. Measure from the actual facade along its outward normal.
        const depth = (a.xz.x - wall.p[0]) * wall.n[0] - (a.xz.y + wall.p[1]) * wall.n[1];
        assert.ok(
          depth > 0 && Math.abs(depth - H.SPILL.depth) < 2e-3,
          `strip ${i} reaches ${depth} m outside its wall`,
        );
        // (a point within 2 mm of a bay's edge may fall either side)
        const edge = Math.abs(b.tileX / 3 - Math.round(b.tileX / 3)) < 7e-4;
        // (a wall laid in world space carries WORLD_LAID, from which the spill counts on along it: past
        // WORLD_LAID / 2 both lay it by its planar u, and no corner comes near)
        const level = (x, y) => Math.abs(x - y) < 2e-3 || (x > B.WORLD_LAID / 2 && y > B.WORLD_LAID / 2);
        const same =
          level(a.fromStart, b.fromStart) &&
          level(a.toEnd, b.toEnd) &&
          Math.abs(a.wallU - b.wallU) < 2e-3 &&
          (edge || (a.bay === b.bay && a.win?.every((v, j) => v === b.win[j]))) &&
          (wall.kind === "block" ? a.shop === 1 : a.shop === 0 && a.plane === b.wallPlane);
        if (!same) wrong++;
        if (sources === built) seen.samples++;
      }
    }
    return wrong;
  };
  const built = spillSources(mesh.material);
  const wrong = compare(built);
  // the same check with a fault planted in a copy of the spill's shader: each is caught
  const planted = {
    "fromStart counted backward": [/vSpill\.z \+ along/, "vSpill.z - along"],
    "toEnd from the start": [/vSpill\.w \+ vLength - along/, "vSpill.w + along"],
    "the planar u's sign": [/dot\( world\.xz, along \)/, "- dot( world.xz, along )"],
    "the table's bays reversed": [/int\( row \* 4\.0 \+ bay \)/, "int( row * 4.0 + 3.0 - bay )"],
    "the next style's row": [/int\( row \* 4\.0 \+ bay \)/, "int( row * 4.0 + 4.0 + bay )"],
    "the plane unrounded": [/floor\( vSpill\.x \+ 0\.5 \)/, "floor( vSpill.x + 0.5 ) + 1.0"],
  };
  const caught = {};
  for (const [name, [re, by]] of Object.entries(planted)) {
    const key = re.source.includes("world") ? "vWall" : "main";
    assert.ok(re.test(built[key]), `the spill has the line to plant ${name} in`);
    const faulty = { ...built, [key]: built[key].replace(re, by) };
    caught[name] = compare(faulty, 400);
    assert.ok(caught[name] > 0, `a planted fault is caught: ${name}`);
  }
  const doors = mesh.geometry.getAttribute("aDoor");
  for (const [i, [x0, y0, x1, y1, plane, code, s0, s1]] of strips.entries()) {
    const key = `${keyOf(x0, y0)}>${keyOf(x1, y1)}`;
    const wall = walls.get(key);
    if (!wall) {
      missing++;
      continue;
    }
    seen.strips++;
    const block = code >= FACADE_STYLES.house.length;
    const strip = {
      kind: block ? "block" : "house",
      l: Math.hypot(x1 - x0, y1 - y0),
      s0: f(s0),
      s1: f(s1),
      door: doors.getX(i),
      facade: f(code - (block ? FACADE_STYLES.house.length : 0)),
      // (the planar u at its start, along the wall's tangent)
      u: (x0 * (x1 - x0) + y0 * (y1 - y0)) / Math.hypot(x1 - x0, y1 - y0),
    };
    // the very values the wall's vertices carry
    assert.equal(strip.kind, wall.kind);
    assert.equal(strip.facade, wall.facade, key);
    assert.equal(strip.door, wall.door, key);
    assert.equal(strip.s0, wall.s0, key);
    assert.equal(strip.s1, wall.s1, key);
    if (!block) assert.equal(f(plane), wall.plane, key);
    else {
      // (a block's plane the facade shader works out from the wall's own vertices and normal: n.p in half
      // metres; a wall within a millimetre of a step between two rounds either way)
      const half = (wall.p[0] * wall.n[0] + wall.p[1] * wall.n[1]) * 2 + 0.5;
      if (Math.abs(half - Math.round(half)) < 2e-3) seen.edge++;
      else if (Math.floor(half) !== plane) planes++;
      assert.ok(Math.abs(strip.u - wall.u) < 2e-3, `${key}: u ${strip.u} ${wall.u}`);
    }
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
    const corner = B.NOT_A_CORNER / 2;
    if (strip.s0 < corner && strip.s1 < corner) seen.both++;
    else if (strip.s0 < corner || strip.s1 < corner) seen.one++;
    if (!block && ((strip.s0 > 0.01 && strip.s0 < corner) || (strip.s1 > 0.01 && strip.s1 < corner))) seen.run++;
    if (gables.has(key)) seen.gable++;
    const door = decodeDoor(wall.door);
    if (door.kind >= 0) {
      seen.door++;
      // Without the door a window would span this point. Only the uploaded doorway should cut it.
      const at = door.at - wall.s0;
      if (at > 0 && at < wall.l && groundWindows(wall, false).some(([a, b]) => a < at && at < b)) {
        const sample = spillAt(built, mesh, i, at / wall.l);
        const [x, , z] = sample.win;
        const cut = (vDoor) => runGlsl(built.cut, { ...sample, win: { x, z }, vDoor }, []);
        assert.equal(cut(B.DOOR_NONE), false, key);
        assert.equal(cut(sample.vDoor), true, key);
        doorCuts++;
      }
    }
    if (block) seen.block++;
    // (a spill laid on the world's 12 m grid would light under no window of many of these walls)
    if (!block && (strip.s0 < corner || strip.s1 < corner)) {
      const grid = groundWindows({ ...strip, s0: B.WORLD_LAID, s1: B.WORLD_LAID, door: B.DOOR_NONE });
      const centres = (ws) => ws.map(([a, b]) => Math.round((a + b) * 5)).join();
      if (centres(grid) !== centres(theirs)) oldMissed++;
    }
  }
  console.log(
    `  ${seen.strips} strips (${seen.both} laid from two corners, ${seen.one} from one, ${seen.run} part of a longer run, ${seen.gable} under a gable, ${seen.door} by a door, ${seen.block} shop rows) over ${seen.windows} windows; ` +
      `${differ} laid otherwise than their wall, ${planes} in another plane (${seen.edge} on a step between two); the world grid would have missed the windows of ${oldMissed}`,
  );
  console.log(
    `  the shaders' own statements at ${seen.samples} points: ${wrong} disagree; planted faults caught at ${Object.entries(
      caught,
    )
      .map(([k, v]) => `${v} (${k})`)
      .join(", ")} of 1,200 points`,
  );
  assert.equal(missing, 0, "every strip lies along a wall the facade draws");
  // (Kitsilano: about 3,000 walls laid from two corners, 750 from one, 1,900 under a gable, 1,700 by a door)
  assert.ok(seen.both > 1500 && seen.one > 300 && seen.gable > 1000 && seen.door > 800 && seen.block > 500);
  assert.ok(seen.run > 50, "walls that are part of a longer run");
  assert.ok(doorCuts > 0, "doorways displace ground-floor windows");
  assert.equal(differ, 0, "every strip lights the windows its wall draws");
  assert.equal(planes, 0, "every strip seeds its rooms in its wall's plane");
  assert.ok(seen.samples > 10000);
  assert.equal(wrong, 0, "the spill's own statements lay out every strip as its wall's lay out the wall");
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
  const code = B.facadeCode("house", B.facadeStyle("house", square.i, square.h), square.i);
  assert.ok(groundWindows({ l: 10, s0: 0, s1: 0, facade: code, door: B.DOOR_NONE }).length > 0);
  const walls = H.spillWalls([square]);
  assert.equal(walls.length, 4);
  const [x0, y0, x1, y1, plane, facade, s0, s1, door] = walls[0];
  assert.deepEqual([x0, y0, x1, y1], [0, 0, 10, 0]);
  // the outward normal of the south wall is -y: n.p = 0 there; the east wall's is +x at x = 10
  assert.equal(plane, 0);
  assert.equal(walls[1][4], Math.floor(10 * 2 + 0.5));
  assert.ok(s0 === 0 && s1 === 0);
  assert.equal(facade, code);
  assert.equal(door, B.DOOR_NONE);
  const near = H.spillWalls(shapes, map, faces);
  const all = H.spillWalls(shapes, null, faces);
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
  // (the buildings' walls, kept to lay the spill by, are let go once it is laid)
  assert.equal(group.userData.facadeWalls, null);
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

test("the home lights are built after the first frame by day and before it after dark, from programs compiled at the start", () => {
  // main.js: not in the scenery phase but in slices, before the first frame if they would show in it and otherwise
  // once it is up, after the back yards; window.__jev.advance finishes them first, so a headless picture at night has
  // them; the start's precompile (laterGroup) holds a sample of each
  const main = readFileSync(new URL("../static/js/main.js", import.meta.url), "utf8").replace(/\s+/g, "");
  const scenery = main.slice(main.indexOf("asyncfunctionboot("), main.indexOf('endPhase("scenery")'));
  assert.equal(scenery.length > 1000 && !scenery.includes("homeLightSteps"), true);
  assert.match(main, /view\.later=laterGroup\(\[[^\]]*\.\.\.homeLightSamples\(\)[^\]]*\]\)/);
  assert.match(
    main,
    /consthomeLights=\(function\*\(\)\{view\.scene\.add\(yield\*homeLightSteps\(buildings,map\)\);?\}\)\(\);/,
  );
  assert.match(main, /window\.__jev\.advance=[\s\S]*?atOnce\(backYards\(\)\);atOnce\(homeLights\);[\s\S]*?frame\(/);
  const dark = main.indexOf("if(lighting.night.value>0)awaitinSlices(homeLights);");
  assert.equal(
    dark > 0 && dark < main.indexOf("awaitprecompileNextFrame("),
    true,
    "after dark the first frame has them",
  );
  assert.match(
    main,
    /shown\(\)[^;]*\.then\(\(\)=>inSlices\(backYards\(\),\{sliceMs:4\}\)\)[^;]*\.then\(\(\)=>inSlices\(homeLights,\{sliceMs:4\}\)\)/,
  );
  // each sample is the real mesh's program: its shaders, cache key and switches, with its attributes
  const home = H.buildHomeLights(group, map);
  const samples = H.homeLightSamples();
  assert.equal(samples.length, 2);
  const program = (m) =>
    JSON.stringify([
      m.vertexShader,
      m.fragmentShader,
      m.customProgramCacheKey(),
      m.defines ?? {},
      m.vertexColors,
      m.fog,
      m.transparent,
      m.blending,
      m.side,
      Object.keys(m.uniforms).sort(),
    ]);
  for (const [i, sample] of samples.entries()) {
    const real = home.children[i];
    assert.equal(sample.name, real.name);
    assert.equal(program(sample.material), program(real.material));
    assert.equal(program(sample.material) !== program(home.children[1 - i].material), true);
    assert.equal(sample.geometry.isInstancedBufferGeometry === true, real.geometry.isInstancedBufferGeometry === true);
    const attributes = (g) =>
      Object.entries(g.attributes)
        .map(([name, a]) => `${name}:${a.itemSize}:${a.array.constructor.name}:${a.normalized}`)
        .sort()
        .join(" ");
    assert.equal(attributes(sample.geometry), attributes(real.geometry));
    // (cheap: a few quads, one strip)
    assert.equal(sample.geometry.attributes.position.count <= 16, true);
    assert.equal((sample.geometry.instanceCount ?? 1) <= 1, true);
  }
  console.log(
    `  samples: porch ${samples[0].geometry.attributes.position.count} vertices, spill ${samples[1].geometry.instanceCount} strip`,
  );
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
  assert.ok(facade.some(([k]) => k.includes("facade-atlas")));
  assert.ok(facade.some(([, m]) => m.userData.surface === "roof" && !m.map));
  assert.ok(facade.some(([, m]) => m.userData.surface === "leaf"));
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

process.exit(0);
