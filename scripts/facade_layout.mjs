// The windows of a wall's ground storey as the facade shader lays them (render/buildings.js
// FACADE_ROOMS: facadeWallU, facadeCut), worked out here from what the wall carries: its distances along
// its run to the run's corners and its run's plane (aWall), its door (aDoor), its style and seed (aFacade)
// and the planar u at its start. For the door and straight-split checks (test_k2_render-world_doors.mjs)
// and the window spill's (test_home_lights.mjs). Import it after k2_render_world_env.mjs.
const B = await import("../static/js/render/buildings.js");
const { FACADE_STYLES, FACADE_TILE, facadeLayout } = await import("../static/js/render/textures.js");

export const f = Math.fround;
const fract = (x) => x - Math.floor(x);
// (a corner as the geometry stores it, in float32)
export const keyOf = (x, y) => `${f(x)},${f(y)}`;

// aDoor, decoded as the shader does (facadeDoor): its kind (-1 none, 0 drawn, 1 a box, 2 a paired
// entrance), its centre as aWall counts along the wall and the balcony doors above it
export function decodeDoor(raw) {
  const v = f(raw);
  const kind = v < B.DOOR_NONE / 2 ? -1 : Math.floor(f(f(v + B.DOOR_SLACK) / B.DOOR_STEP));
  return { kind: kind % 3, at: f(v - f(kind * B.DOOR_STEP)), levels: Math.max(0, Math.floor(kind / 3)) };
}

// The walls of a group's facades of `kind` ("house" or "block"), by their ground corners (keyOf(p) >
// keyOf(q), in the order the wall runs): { p, q, l, h, n, s0, s1, plane, door, facade, u, kind }, read
// from the vertices at the foot of each wall (h: its height; n: its outward normal, as the shader has it;
// plane: a house wall's run's, as its aWall carries it, null on a block, whose shader works it out).
export function facadeWallsOf(group, kind = "house") {
  const walls = new Map();
  // the parts of a wall in two materials that stand on its lower one: their tops, by their ends and foot
  const upper = new Map();
  for (const mesh of group.children) {
    if (mesh.material?.customProgramCacheKey?.().endsWith(`-${kind}`) !== true) continue;
    const g = mesh.geometry;
    const pos = g.getAttribute("position"),
      wall = g.getAttribute("aWall"),
      door = g.getAttribute("aDoor"),
      facade = g.getAttribute("aFacade"),
      uv = g.getAttribute("uv"),
      normal = g.getAttribute("normal");
    const index = g.index ? g.index.array : Array.from({ length: pos.count }, (_, k) => k);
    for (let t = 0; t < index.length; t += 3) {
      const tri = [index[t], index[t + 1], index[t + 2]];
      const foot = Math.min(...tri.map((k) => pos.getY(k)));
      const ground = tri.filter((k) => pos.getY(k) === foot);
      if (ground.length !== 2) continue;
      const h = pos.getY(tri.find((k) => pos.getY(k) !== foot));
      // (a house wall runs the way aWall's distance from its start grows; a block's the way its u does)
      const [a, c] = ground.sort((m, n) => (kind === "house" ? wall.getX(m) - wall.getX(n) : uv.getX(m) - uv.getX(n)));
      // (Three's x, y, z are the map's x, z, -y)
      const p = [pos.getX(a), -pos.getZ(a)],
        q = [pos.getX(c), -pos.getZ(c)];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!(l > 0.01)) continue;
      if (foot !== 0) {
        upper.set(`${keyOf(...p)}>${keyOf(...q)}@${foot}`, h);
        continue;
      }
      walls.set(`${keyOf(...p)}>${keyOf(...q)}`, {
        kind,
        p,
        q,
        l,
        h,
        n: [normal.getX(a), -normal.getZ(a)],
        s0: wall.getX(a),
        s1: wall.getY(c),
        // (aWall and the planar u at both ends as stored, for a check that interpolates them as the GPU does)
        ends: [a, c].map((k) => ({
          wall: [0, 1, 2].slice(0, wall.itemSize).map((j) => wall.getComponent(k, j)),
          u: uv.getX(k),
        })),
        plane: wall.itemSize > 2 ? wall.getZ(a) : null,
        door: door ? door.getX(a) : B.DOOR_NONE,
        facade: facade.getX(a),
        u: uv.getX(a) * FACADE_TILE,
      });
    }
  }
  for (const [key, w] of walls) w.h = upper.get(`${key}@${w.h}`) ?? w.h;
  return walls;
}

const GROUND = Object.fromEntries(
  ["house", "block"].map((kind) => [
    kind,
    FACADE_STYLES[kind].map((style) => facadeLayout(kind, style).filter((w) => w.floor === 0)),
  ]),
);
// Where along the tile (m) the start of wall `w` lies (facadeWallU less the distance along it).
export function tileStart({ l, s0, s1, facade, u }) {
  const seed = fract(facade);
  const wear = Math.min(1, Math.max(0, fract(seed * 4) * 2 - 0.5));
  const bayFirst = (Math.floor(wear * 64) % 4) * B.BAY;
  const half = B.NOT_A_CORNER / 2;
  if (s0 < half && s1 < half) return s0 - B.bayMargin(s0 + l + s1) + bayFirst;
  if (s0 < half) return s0 + bayFirst;
  if (s1 < half) return bayFirst - l - s1;
  if (B.WORLD_LAID && s0 < B.WORLD_LAID / 2) return s0 - B.NOT_A_CORNER;
  return u;
}
// The ground storey's windows of wall `w` (its glass, from and to metres along it from its start, and
// its room's cell: the 3 m bay along the tile) as the shader lays them, with the corner rule and, unless
// `rule` is false, the door's.
export function groundWindows(w, rule = true) {
  const { l, s0, s1 } = w;
  const style = Math.floor(w.facade);
  const c0 = tileStart(w);
  const d = decodeDoor(w.door);
  const clear = d.kind === 2 ? B.PAIR_CLEAR : B.DOOR_CLEAR;
  const doorS = d.at - s0;
  const out = [];
  for (let k = Math.floor((c0 - 12) / FACADE_TILE); k * FACADE_TILE <= c0 + l + 12; k++) {
    for (const win of GROUND[w.kind ?? "house"][style]) {
      const a = k * FACADE_TILE + win.x - c0,
        b = a + win.w;
      if (b <= 0 || a >= l) continue;
      if (Math.min(s0 + a, l + s1 - b) <= B.CORNER_CLEAR) continue;
      if (rule && d.kind >= 0 && b - doorS + B.WINDOW_FRAME >= clear[0] && a - doorS - B.WINDOW_FRAME <= clear[1])
        continue;
      out.push([a, b, k * 4 + win.bay]);
    }
  }
  return out;
}
