// House doors (render/buildings.js): on all 12 maps no window of a house's ground storey, as the facade
// shader lays it, comes near a front door, its casing or its porch lamp, or a paired entrance
// (frontage.js); every door that lost its box is drawn by the shader where the box stood; and a
// door's paint and kind, and its aDoor, read the same in the shader's float32 as in JavaScript.
// The windows are worked out here from the house walls' own vertices (aWall, aDoor, aFacade) as the
// shader lays them; the doors, lamps and entrances from the boxes and the entrances themselves.
import assert from "node:assert/strict";
import { loadMap, patched } from "./k2_render_world_env.mjs";
import { names } from "./drive_lab_maps.mjs";

const B = await import("../static/js/render/buildings.js");
const { FACADE_STYLES, FACADE_TILE, facadeLayout, casingWidth, headBoard } = await import(
  "../static/js/render/textures.js"
);
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { DOOR, LAMP_BESIDE, DOOR_CLEAR, PAIR_CLEAR, WINDOW_FRAME, DOOR_STEP, DOOR_SLACK, DOOR_LIT, DOOR_NONE } = B;
const f = Math.fround;
const fract = (x) => x - Math.floor(x);

// --- the clear zones cover what they protect ---
assert.ok(DOOR_CLEAR[0] <= -(DOOR.half + DOOR.case), "the clear zone covers the casing");
assert.ok(DOOR_CLEAR[1] >= DOOR.half + LAMP_BESIDE.gap + LAMP_BESIDE.cap, "and the lamp beside the door");
assert.ok(PAIR_CLEAR[0] <= -1.32 && PAIR_CLEAR[1] >= 1.32, "a paired entrance's lintel");
// a window's frame: its casing, its sill and its head board reach no further than WINDOW_FRAME past the glass
for (const style of FACADE_STYLES.house) {
  const c = casingWidth(style);
  assert.ok(Math.max(1.6 * c, headBoard(style) ? c + 0.03 : 0) <= WINDOW_FRAME, style);
}

// --- the paint and the kind, as the shader reads them from aFacade ---
for (let key = 0; key < 20000; key += 7) {
  const v = f(FACADE_STYLES.house.indexOf("siding") + B.facadeSeed(key));
  const seed = f(fract(v));
  const trimN = Math.floor(f(seed * 4));
  const wearN = Math.floor(f(Math.min(1, Math.max(0, f(fract(f(seed * 4)) * 2 - 0.5))) * 64));
  assert.equal(trimN, B.trimIndex(key));
  assert.equal(B.doorIndex(key), (trimN + Math.floor(wearN / 4)) % 4, `door paint of ${key}`);
  assert.equal(B.doorStyle(key), B.DOOR_STYLES[(Math.floor(wearN / 16) + trimN) % 3], `door of ${key}`);
}
// aDoor, decoded as the shader does
function decode(raw) {
  const v = f(raw);
  const kind = v < DOOR_NONE / 2 ? -1 : Math.floor(f(f(v + DOOR_SLACK) / DOOR_STEP));
  const rest = f(v - f(kind * DOOR_STEP));
  const lit = kind === 0 && rest >= DOOR_LIT - 2 * DOOR_SLACK ? 1 : 0;
  return { kind, at: f(rest - lit * DOOR_LIT), lit };
}
for (const [raw, kind, lit] of [
  [DOOR_NONE, -1, 0],
  [0.7, 0, 0],
  [1000 + 37.25 + DOOR_LIT, 0, 1],
  [12.5 + DOOR_STEP, 1, 0],
  [-2.25 + DOOR_STEP, 1, 0],
  [1000 + 640 + DOOR_STEP, 1, 0],
  [1000 + 4.5 + 2 * DOOR_STEP, 2, 0],
]) {
  const d = decode(raw);
  assert.equal(d.kind, kind);
  assert.equal(d.lit, lit);
  if (kind >= 0) assert.ok(Math.abs(d.at - (raw - kind * DOOR_STEP - lit * DOOR_LIT)) < 2e-3);
}
// every city paints its doors from its own four
for (const [id, style] of Object.entries(CITY_STYLES)) assert.equal(style.doors?.length, 4, id);

// --- the shader keeps the door's rule and never lights the door itself ---
{
  const map = loadMap(names.kitsilano);
  const group = B.buildBuildings(map, { trims: CITY_STYLES.kitsilano.trims, doors: CITY_STYLES.kitsilano.doors });
  const house = group.children.find((m) => m.material?.customProgramCacheKey?.() === "facade-atlas-v3-house");
  const block = group.children.find((m) => m.material?.customProgramCacheKey?.() === "facade-atlas-v3-block");
  const h = patched(house.material),
    b = patched(block.material);
  assert.ok(h.vertexShader.includes("vDoor = aDoor;") && !b.vertexShader.includes("aDoor"));
  assert.ok(h.fragmentShader.includes("max( cornerCut, doorCut )"), "the door's windows are left out");
  assert.ok(h.fragmentShader.includes("uniform vec3 uDoor[ 4 ];") && h.uniforms.uDoor?.value.length === 12);
  assert.ok(!b.fragmentShader.includes("doorPanel"), "a block keeps its own doors");
  // (the door's light is the lamp's, on what it lights; the room glow stays on the glass mask)
  const lamp = h.fragmentShader.slice(h.fragmentShader.indexOf("doorLit > 0.5 && uNight"));
  assert.ok(lamp.includes("diffuseColor.rgb * vec3( 1.0, 0.72, 0.42 )"));
  assert.ok(house.geometry.getAttribute("aDoor") && !block.geometry.getAttribute("aDoor"));
}

// --- a house wall's vertices, as the shader sees them ---
// (a corner as the geometry stores it, in float32)
const keyOf = (x, y) => `${f(x)},${f(y)}`;
function houseWalls(group) {
  const walls = new Map();
  for (const mesh of group.children) {
    if (mesh.material?.customProgramCacheKey?.() !== "facade-atlas-v3-house") continue;
    const g = mesh.geometry;
    const pos = g.getAttribute("position"),
      wall = g.getAttribute("aWall"),
      door = g.getAttribute("aDoor"),
      facade = g.getAttribute("aFacade"),
      uv = g.getAttribute("uv");
    const index = g.index ? g.index.array : Array.from({ length: pos.count }, (_, k) => k);
    for (let t = 0; t < index.length; t += 3) {
      const ground = [index[t], index[t + 1], index[t + 2]].filter((k) => pos.getY(k) === 0);
      if (ground.length !== 2) continue;
      const [a, c] = ground.sort((m, n) => wall.getX(m) - wall.getX(n));
      // (Three's x, y, z are the map's x, z, -y)
      const p = [pos.getX(a), -pos.getZ(a)],
        q = [pos.getX(c), -pos.getZ(c)];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!(l > 0.01)) continue;
      walls.set(`${keyOf(...p)}>${keyOf(...q)}`, {
        p,
        q,
        l,
        s0: wall.getX(a),
        s1: wall.getY(c),
        door: door.getX(a),
        facade: facade.getX(a),
        u: uv.getX(a) * FACADE_TILE,
      });
    }
  }
  return walls;
}
// The ground storey's windows of a wall (its glass, from and to metres along it from its start) as the
// shader lays them, with the corner rule and, unless `rule` is false, the door's.
const GROUND = FACADE_STYLES.house.map((style) => facadeLayout("house", style).filter((w) => w.floor === 0));
function groundWindows(w, rule = true) {
  const { l, s0, s1 } = w;
  const style = Math.floor(w.facade),
    seed = fract(w.facade);
  const wear = Math.min(1, Math.max(0, fract(seed * 4) * 2 - 0.5));
  const bayFirst = (Math.floor(wear * 64) % 4) * B.BAY;
  const both = s0 < B.NOT_A_CORNER / 2 && s1 < B.NOT_A_CORNER / 2;
  // wallU at the wall's start: the shader's wallU less the distance along it
  const c0 = both
    ? -B.bayMargin(s0 + l + s1) + bayFirst
    : s0 < B.NOT_A_CORNER / 2
      ? bayFirst
      : s1 < B.NOT_A_CORNER / 2
        ? bayFirst - l - s1
        : w.u;
  const d = decode(w.door);
  const clear = d.kind === 2 ? PAIR_CLEAR : DOOR_CLEAR;
  const doorS = d.at - s0;
  const out = [];
  for (let k = Math.floor((c0 - 12) / FACADE_TILE); k * FACADE_TILE <= c0 + l + 12; k++) {
    for (const win of GROUND[style]) {
      const a = k * FACADE_TILE + win.x - c0,
        b = a + win.w;
      if (b <= 0 || a >= l) continue;
      if (Math.min(s0 + a, l + s1 - b) <= B.CORNER_CLEAR) continue;
      if (rule && d.kind >= 0 && b - doorS + WINDOW_FRAME >= clear[0] && a - doorS - WINDOW_FRAME <= clear[1]) continue;
      out.push([a, b]);
    }
  }
  return out;
}
// How many of a wall's windows, with their frames, come over a stretch of it (as much of each as the
// wall itself shows: one laid past its end shows on the wall beside it, under that wall's own rule).
const touches = (windows, l, [lo, hi]) =>
  windows.filter(
    ([a, b]) => Math.max(0, a - WINDOW_FRAME) < Math.min(hi, l) && Math.min(l, b + WINDOW_FRAME) > Math.max(lo, 0),
  ).length;

const total = {
  doors: 0,
  drawn: 0,
  boxes: 0,
  noWall: 0,
  entrances: 0,
  overlaps: 0,
  without: 0,
  pairOverlaps: 0,
  pairWithout: 0,
};
for (const id of Object.keys(names)) {
  const style = CITY_STYLES[id];
  const group = B.buildBuildings(loadMap(names[id]), {
    houseColors: style?.houses,
    frontage: style?.frontage,
    trims: style?.trims,
    doors: style?.doors,
  });
  const walls = houseWalls(group);
  const wallsOf = (s) =>
    s.pts.map((p, k) => walls.get(`${keyOf(...p)}>${keyOf(...s.pts[(k + 1) % s.pts.length])}`)).filter(Boolean);
  let overlaps = 0;
  const drawnAt = new Set();
  for (const w of walls.values()) if (decode(w.door).kind === 0) drawnAt.add(w);
  for (const s of group.userData.shapes) {
    if (s.kind !== "house" || !s.pitched) continue;
    for (const box of s.boxes ?? []) {
      if (box.part !== "door") continue;
      total.doors++;
      // the walls it faces: the nearest it stands over (on or in front of), and every wall in that plane
      const facing = [];
      for (const w of wallsOf(s)) {
        const tx = (w.q[0] - w.p[0]) / w.l,
          ty = (w.q[1] - w.p[1]) / w.l;
        if (ty * box.ux - tx * box.uy < 0.99) continue;
        const at = (box.cx - w.p[0]) * tx + (box.cy - w.p[1]) * ty,
          gap = (box.cx - w.p[0]) * ty - (box.cy - w.p[1]) * tx - box.hl;
        if (gap >= -0.1 && gap <= B.DOOR_FRONT) facing.push({ w, at, gap });
      }
      const over = facing.filter(({ w, at }) => at + box.hw > 0 && at - box.hw < w.l);
      if (!over.length) {
        total.noWall++;
        continue;
      }
      const gap = Math.min(...over.map((v) => v.gap));
      let drawn = false;
      for (const { w, at } of facing.filter((v) => Math.abs(v.gap - gap) < 0.02)) {
        const d = decode(w.door);
        if (d.kind === 0 && Math.abs(d.at - w.s0 - at) < 1e-2) {
          drawn = true;
          drawnAt.delete(w);
        }
        // the casing round the door, and the lamp (with its cap) beside it, toward the wall's end
        const zones = [
          [at - box.hw - DOOR.case, at + box.hw + DOOR.case],
          [at + box.hw + LAMP_BESIDE.gap - LAMP_BESIDE.cap, at + box.hw + LAMP_BESIDE.gap + LAMP_BESIDE.cap],
        ];
        for (const zone of zones) {
          overlaps += touches(groundWindows(w), w.l, zone);
          total.without += touches(groundWindows(w, false), w.l, zone);
        }
      }
      if (drawn) total.drawn++;
      else total.boxes++;
    }
  }
  // a paired entrance: its frame and lintel, 1.32 m each side of its centre, on its wall and any wall
  // beside it in that plane
  for (const e of group.userData.pairedEntrances) {
    total.entrances++;
    const s = group.userData.shapes.find((t) => t.i === e.i);
    const plane = wallsOf(s)
      .map((w) => {
        const tx = (w.q[0] - w.p[0]) / w.l,
          ty = (w.q[1] - w.p[1]) / w.l;
        const at = (e.x - w.p[0]) * tx + (e.y - w.p[1]) * ty;
        const level = ty * e.nx - tx * e.ny > 0.99 && Math.abs((e.x - w.p[0]) * ty - (e.y - w.p[1]) * tx) < 0.02;
        return level && { w, at };
      })
      .filter(Boolean);
    assert.ok(
      plane.some(({ w, at }) => at > 0 && at < w.l),
      `the paired entrance of ${e.i} stands on a wall of its house`,
    );
    for (const { w, at } of plane) {
      const zone = [at - 1.32, at + 1.32];
      total.pairOverlaps += touches(groundWindows(w), w.l, zone);
      total.pairWithout += touches(groundWindows(w, false), w.l, zone);
    }
  }
  // (a door the shader draws has a door box behind it)
  assert.equal(drawnAt.size, 0, `${id}: a drawn door with no door box`);
  total.overlaps += overlaps;
}
console.log(
  `${total.doors} house doors (${total.drawn} drawn on their wall, ${total.boxes} boxes, ${total.noWall} with no wall), ${total.entrances} paired entrances; ` +
    `windows over a door, its casing or its lamp: ${total.overlaps} (${total.without} without the rule), over a paired entrance: ${total.pairOverlaps} (${total.pairWithout})`,
);
assert.ok(total.drawn > 5000 && total.entrances > 50, "the maps have doors and entrances to check");
assert.equal(total.overlaps, 0, "no window comes near a door, its casing or its lamp");
assert.equal(total.pairOverlaps, 0, "no window comes near a paired entrance");
