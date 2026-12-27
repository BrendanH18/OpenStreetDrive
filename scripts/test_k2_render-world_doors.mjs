// Compare float32 facade output against the actual doors and porch lights on all 12 maps. Vertices on
// straight walls must leave windows and paired entrances intact.
import assert from "node:assert/strict";
import { boxPolygon } from "../static/js/map/building-scenery.js";
import { loadMap, patched } from "./k2_render_world_env.mjs";
import { names } from "./drive_lab_maps.mjs";
import { buildingOptions } from "./render_inspect.mjs";

const B = await import("../static/js/render/buildings.js");
const { porchQuads } = await import("../static/js/render/home-lights.js");
const { FACADE_STYLES, casingWidth, headBoard } = await import("../static/js/render/textures.js");
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { decodeDoor: decode, f, facadeWallsOf, groundWindows, keyOf } = await import("./facade_layout.mjs");
const { DOOR, LAMP_BESIDE, DOOR_CLEAR, PAIR_CLEAR, WINDOW_FRAME, DOOR_STEP, DOOR_NONE } = B;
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
// aDoor, decoded as the shader does (facadeDoor)
for (const [raw, kind] of [
  [DOOR_NONE, -1],
  [0.7, 0],
  [1000 + 37.25, 0],
  [-0.4, 0],
  [12.5 + DOOR_STEP, 1],
  [-2.25 + DOOR_STEP, 1],
  [1000 + 640 + DOOR_STEP, 1],
  [1000 + 4.5 + 2 * DOOR_STEP, 2],
]) {
  const d = decode(raw);
  assert.equal(d.kind, kind);
  if (kind >= 0) assert.ok(Math.abs(d.at - (raw - kind * DOOR_STEP)) < 2e-3);
}
// every city paints its doors from its own four
for (const [id, style] of Object.entries(CITY_STYLES)) assert.equal(style.doors?.length, 4, id);

// --- the shader keeps the door's rule and never lights the door itself ---
{
  const map = loadMap(names.kitsilano);
  const group = B.buildBuildings(map, { trims: CITY_STYLES.kitsilano.trims, doors: CITY_STYLES.kitsilano.doors });
  const house = group.children.find((m) => m.material?.customProgramCacheKey?.().endsWith("-house"));
  const block = group.children.find((m) => m.material?.customProgramCacheKey?.().endsWith("-block"));
  const h = patched(house.material),
    b = patched(block.material);
  assert.ok(h.vertexShader.includes("vDoor = aDoor;") && !b.vertexShader.includes("aDoor"));
  assert.ok(h.fragmentShader.includes("uniform vec3 uDoor[ 4 ];") && h.uniforms.uDoor?.value.length === 12);
  assert.ok(!b.fragmentShader.includes("doorPanel"), "a block keeps its own doors");
  // (the door never glows: the porch light lights it, with the wall round it, home-lights.js)
  assert.ok(!/doorLit|vec3\( 1\.0, 0\.72, 0\.42 \)/.test(h.fragmentShader), "no light of the door's own");
  assert.ok(house.geometry.getAttribute("aDoor") && !block.geometry.getAttribute("aDoor"));
}

// How many of a wall's windows, with their frames, come over a stretch of it (as much of each as the
// wall itself shows: one laid past its end shows on the wall beside it, under that wall's own rule).
const touches = (windows, l, [lo, hi]) =>
  windows.filter(
    ([a, b]) => Math.max(0, a - WINDOW_FRAME) < Math.min(hi, l) && Math.min(l, b + WINDOW_FRAME) > Math.max(lo, 0),
  ).length;

// A box face has two triangles spanning the door's height, one with its bottom edge and one with its top.
const edgeKey = (a, b, z) => `${[a, b].sort().join(">")}@${f(z)}`;
function doorEdges(group) {
  const counts = new Map();
  const foot = f(DOOR.foot),
    top = f(DOOR.top);
  const heights = [
    [foot, top],
    [top, foot],
  ];
  for (const { geometry, material, visible } of group.children) {
    if (!visible || !material.visible || geometry.attributes.uv) continue;
    const p = geometry.attributes.position,
      ix = geometry.index.array;
    const end = (i) => keyOf(p.getX(i), -p.getZ(i));
    for (let t = 0; t < ix.length; t += 3) {
      if (p.getY(ix[t]) !== foot && p.getY(ix[t]) !== top) continue;
      const tri = [ix[t], ix[t + 1], ix[t + 2]];
      for (const [z, opposite] of heights) {
        const side = tri.filter((i) => p.getY(i) === z);
        if (side.length !== 2 || !tri.some((i) => p.getY(i) === opposite)) continue;
        const key = edgeKey(end(side[0]), end(side[1]), z);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  return counts;
}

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
  splits: 0,
  entrancesAcross: 0,
  across: 0,
  cut: 0,
  otherRoom: 0,
  porches: 0,
  uprights: 0,
  offWall: 0,
  boxFaces: 0,
  floorsUnlit: 0,
};
const STRAIGHT = Math.cos((3 * Math.PI) / 180);
const cutAt = {};
for (const id of Object.keys(names)) {
  const map = loadMap(names[id]);
  const group = B.buildBuildings(map, buildingOptions(map));
  const edges = doorEdges(group);
  const walls = facadeWallsOf(group);
  const wallsOf = (s) =>
    s.pts.map((p, k) => walls.get(`${keyOf(...p)}>${keyOf(...s.pts[(k + 1) % s.pts.length])}`)).filter(Boolean);
  let overlaps = 0;
  const drawnAt = new Set();
  const drawnBoxes = new Set();
  for (const w of walls.values()) if (decode(w.door).kind === 0) drawnAt.add(w);
  for (const s of group.userData.shapes) {
    if (s.kind !== "house") continue;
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
      if (!over.length) total.noWall++;
      const gap = Math.min(...over.map((v) => v.gap));
      let drawn = 0;
      for (const { w, at } of facing.filter((v) => Math.abs(v.gap - gap) < 0.02)) {
        const d = decode(w.door);
        if (d.kind === 0 && Math.abs(d.at - w.s0 - at) < 1e-2) {
          drawn++;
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
      const [, a, b] = boxPolygon(box);
      for (const z of [box.z0, box.z1]) {
        const key = edgeKey(keyOf(...a), keyOf(...b), z);
        assert.equal(drawn + (edges.get(key) ?? 0), 1, `${id} house ${s.i}: one door at ${key}`);
      }
      if (drawn) {
        total.drawn++;
        drawnBoxes.add(box);
      } else total.boxes++;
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
    const own = plane.find(({ w, at }) => at > 0 && at < w.l);
    assert.ok(own, `the paired entrance of ${e.i} stands on a wall of its house`);
    // (its frame may stand across a point where the wall runs straight on, onto the next wall of its run)
    if (own.at < 1.32 || own.at > own.w.l - 1.32) total.entrancesAcross++;
    for (const { w, at } of plane) {
      const zone = [at - 1.32, at + 1.32];
      total.pairOverlaps += touches(groundWindows(w), w.l, zone);
      total.pairWithout += touches(groundWindows(w, false), w.l, zone);
    }
  }
  // (a door the shader draws has a door box behind it)
  assert.equal(drawnAt.size, 0, `${id}: a drawn door with no door box`);
  total.overlaps += overlaps;

  // --- a point where a house's outline runs straight on cuts no window ---
  cutAt[id] = 0;
  for (const s of group.userData.shapes) {
    if (s.kind !== "house") continue;
    const n = s.pts.length;
    for (let k = 0; k < n; k++) {
      const a = s.pts[(k + n - 1) % n],
        p = s.pts[k],
        c = s.pts[(k + 1) % n];
      const ux = p[0] - a[0],
        uy = p[1] - a[1],
        vx = c[0] - p[0],
        vy = c[1] - p[1];
      const lu = Math.hypot(ux, uy),
        lv = Math.hypot(vx, vy);
      if (!(lu > 0 && lv > 0) || (ux * vx + uy * vy) / (lu * lv) <= STRAIGHT) continue;
      const before = walls.get(`${keyOf(...a)}>${keyOf(...p)}`),
        after = walls.get(`${keyOf(...p)}>${keyOf(...c)}`);
      if (!before || !after) continue;
      total.splits++;
      // each window across the point, on either wall, runs on on the other: the same glass (3 mm) and
      // the same room (its cell along the tile, and the plane that seeds it)
      const l = before.l;
      const pairs = [
        [groundWindows(before), groundWindows(after), l, -l],
        [groundWindows(after), groundWindows(before), 0, l],
      ];
      for (const [from, to, at, shift] of pairs)
        for (const [x0, x1, cell] of from) {
          if (!(x0 < at - 1e-3 && x1 > at + 1e-3)) continue;
          total.across++;
          const on = to.find(([y0, y1]) => Math.abs(y0 - x0 - shift) < 3e-3 && Math.abs(y1 - x1 - shift) < 3e-3);
          if (!on) {
            total.cut++;
            cutAt[id]++;
          } else if (on[2] !== cell || before.plane !== after.plane) total.otherRoom++;
        }
    }
  }

  // --- a porch lamp lights the wall round its door only where it is, and its door's box on its face ---
  const ownerOf = new Map();
  for (const s of group.userData.shapes) for (const b of s.boxes ?? []) ownerOf.set(b, s);
  for (const lamp of group.userData.porchLamps ?? []) {
    total.porches++;
    const s = ownerOf.get(lamp.door);
    const mine = (s ? wallsOf(s) : []).map((w) => {
      const tx = (w.q[0] - w.p[0]) / w.l,
        ty = (w.q[1] - w.p[1]) / w.l;
      return { ...w, tx, ty, nx: ty, ny: -tx };
    });
    const quads = porchQuads(lamp);
    const floors = lamp.boxes.filter((b) => b.part === "porch" || b.part === "porch_step").length;
    if (quads.filter(([, n]) => n[2] === 1).length !== floors + 1) total.floorsUnlit++;
    const box = lamp.door;
    // (a box the shader draws in the wall instead is no face to light)
    const boxShown = !drawnBoxes.has(box);
    for (const [corners, n] of quads) {
      if (n[2] !== 0) continue;
      total.uprights++;
      const onBox =
        boxShown &&
        corners.every(([x, y, z]) => {
          const dx = x - box.cx,
            dy = y - box.cy;
          const out = dx * box.ux + dy * box.uy - box.hl,
            side = -dx * box.uy + dy * box.ux;
          return (
            out > -2e-3 && out < 0.012 && Math.abs(side) <= box.hw + 1e-3 && z >= box.z0 - 1e-3 && z <= box.z1 + 1e-3
          );
        });
      if (onBox) {
        total.boxFaces++;
        continue;
      }
      // every point of its foot lies on the face of a wall of the house facing its way (within 3 cm, with
      // the 5 mm it stands before it), along that wall, and its top no higher than the wall
      const [c0, c1, c2] = corners;
      const top = Math.max(c2[2], corners[3][2]);
      const len = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
      const m = Math.max(2, Math.ceil(len / 0.05));
      let off = false;
      for (let j = 0; j <= m && !off; j++) {
        const f = (1e-3 + ((len - 2e-3) * j) / m) / len;
        const x = c0[0] + (c1[0] - c0[0]) * f,
          y = c0[1] + (c1[1] - c0[1]) * f;
        off = !mine.some((w) => {
          if (w.nx * n[0] + w.ny * n[1] < 0.99) return false;
          const along = (x - w.p[0]) * w.tx + (y - w.p[1]) * w.ty,
            out = (x - w.p[0]) * w.nx + (y - w.p[1]) * w.ny;
          return along > -1e-3 && along < w.l + 1e-3 && out > -0.035 && out < 0.04 && top <= w.h + 1e-3;
        });
      }
      if (off) total.offWall++;
    }
  }
}
console.log(
  `${total.doors} house doors (${total.drawn} drawn on their wall, ${total.boxes} boxes, ${total.noWall} with no wall), ${total.entrances} paired entrances (${total.entrancesAcross} across a straight point); ` +
    `windows over a door, its casing or its lamp: ${total.overlaps} (${total.without} without the rule), over a paired entrance: ${total.pairOverlaps} (${total.pairWithout})`,
);
console.log(
  `${total.splits} points where a house's outline runs straight on, ${total.across} window pieces across them (each wall's): ` +
    `${total.cut} cut (${Object.entries(cutAt)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}), ${total.otherRoom} with another room past the point`,
);
console.log(
  `${total.porches} lit porches, ${total.uprights} upright lit quads (${total.boxFaces} on a door's box): ` +
    `${total.offWall} past or off their wall; ${total.floorsUnlit} porches with a floor unlit`,
);
assert.ok(total.drawn > 5000 && total.boxes > 0 && total.entrances > 50, "the maps exercise both door types");
assert.equal(total.overlaps, 0, "no window comes near a door, its casing or its lamp");
assert.equal(total.pairOverlaps, 0, "no window comes near a paired entrance");
assert.ok(total.entrancesAcross > 0, "a paired entrance may stand across a point where its wall runs straight on");
assert.ok(total.splits > 1000 && total.across > 1000, "the maps have straight points with windows across them");
assert.equal(total.cut, 0, "no window is cut where an outline runs straight on");
assert.equal(total.otherRoom, 0, "a window across a straight point has one room");
assert.ok(total.porches > 1000 && total.boxFaces > 50, "the maps have lit porches, with doors' boxes");
assert.equal(total.offWall, 0, "no porch light lies past its wall or off it");
assert.equal(total.floorsUnlit, 0, "every porch's deck, steps and walk are lit");
