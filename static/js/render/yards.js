// Gardens, fences, low walls and parking lots between the sidewalks and the buildings: yard-plan.js decides
// what goes where, yard-kit.js makes the shapes, and this draws them. Render-only: the simulation never sees
// any of it. With multi-draw the yards are two draws (the ground and everything standing on it) and one per
// nearby shadow cascade.
import * as THREE from "three";
import { BatchBuilder, BatchLOD, multiDrawAvailable, shareSites } from "./batching.js";
import { hideParkedCar, restoreParkedCar } from "./cars.js";
import { detailLimits } from "./far-detail.js";
import { MIRROR_SKIP_LAYER, wetReflective } from "./reflection.js";
import { LAYER, groundLayer } from "./scene.js";
import { outskirtsOf } from "./surroundings.js";
import { snowable } from "./weather.js";
import { YardKit, shaderEdits, yardMaterialSteps } from "./yard-kit.js";
import { SURFACES, yardPlanSteps } from "./yard-plan.js";
import { yardStyle } from "./yard-styles.js";

// Under the garden walks and the sidewalks, over the lawns, parks and water.
export const YARD_GROUND = LAYER.sidewalk - 2;
// Pieces change shape together in groups this wide.
const GROUP_M = 12;
const GROUND_M = 60;
const WIDE_M = GROUND_M * 3; // (a square of ground without multi-draw)
// Full, plain and sketched pieces, then none: [nearer, farther] in metres on a 900 px view. A lighter preset
// brings the last limit of each of these closer (far-detail.js).
const PIECE_LIMITS = [
  [25, 30],
  [72, 84],
  [200, 220],
];
const GROUND_LIMITS = [[260, 285]];
// The cars of a lot are left out beyond this.
const LOT_LIMITS = [[200, 225]];
// Without multi-draw, squares of yards are drawn this near the car, and cast shadows this near.
const NEAR_LIMITS = [[60, 69]];
const NEAR_SHADOW_M = 8;
// Shadow cameras wider than this many metres skip pieces a metre high.
const SHADOW_HALF_M = 60;

// Scenery that is there up to one distance and gone past it, without a batch to pick shapes in. `fresh`: which
// of its two limits a load starts from.
class Within extends THREE.Object3D {
  constructor(name, kind, limits, fresh = 1) {
    super();
    this.name = name;
    this.kind = kind;
    this.base = limits;
    this.isLOD = true; // (SceneView updates it once a frame)
    this.autoUpdate = false;
    this.detail = 1;
    this.row = null;
    this.fresh = fresh;
    this.settled = undefined; // the row it was last shown by
  }

  setDetailScale(scale) {
    this.detail = scale;
  }

  setFarDetail(table) {
    this.row = table?.[this.kind] ?? null;
  }

  // [inward, outward] metres for this frame: what is shown stays up to the second, and comes back within the
  // first. A preset's distances follow the lens, as a BatchLOD's do, and the builder's own are `scale` times as far.
  // After a change of setting one limit holds for all, so the street is the one a load would show.
  reach(photoMode, projection, scale = 1) {
    const row = photoMode ? null : this.row;
    const limits = detailLimits(
      this.base,
      this.detail * scale,
      row?.map((m) => (m * projection) / scale),
    )[0];
    if (row === this.settled) return limits;
    this.settled = row;
    return [limits[this.fresh], limits[this.fresh]];
  }

  levelCounts() {
    const shown = this.children.filter((mesh) => mesh.visible).length;
    return [shown, this.children.length - shown];
  }
}

// --- ground ---

const uint = (n) => new Uint8Array(n);
const channels = uint(256).map((_, byte) =>
  Math.round(255 * Math.sqrt(new THREE.Color().setRGB(byte / 255, 0, 0, THREE.SRGBColorSpace).r)),
);
const channel = (byte) => channels[byte];

// Ground vertices are kept to 16 bytes: half-centimetre steps from the middle of the chunk (which reach 163 m;
// a wider one takes longer steps), and two-centimetre steps along and across the street, which start again
// every PAVING_M (whole pavers).
const STEP_M = 0.005;
const STEPS = 32767;
const PAVING_STEP_M = 0.02;
const PAVING_M = 40;

// One buffer of flat quads in steps of `step` metres from (cx, cy): position, the station and depth along the
// street, and the colour with the surface's number as its fourth byte. (The shader knows which way is up, so
// there are no normals.)
function groundGeometry(sheets, cx, cy, step) {
  let quads = 0;
  for (const sheet of sheets) quads += sheet.quads.length;
  const position = new Int16Array(quads * 16),
    uv = new Int16Array(quads * 8),
    color = uint(quads * 16);
  const index = new Uint32Array(quads * 6);
  let v = 0,
    i = 0;
  for (const { surface, color: hex, quads: list } of sheets) {
    const red = channel((hex >> 16) & 255),
      green = channel((hex >> 8) & 255),
      blue = channel(hex & 255);
    const kind = SURFACES.indexOf(surface);
    // (neighbouring quads of a strip share their corners)
    const shared = new Map();
    const start = Math.floor((list[0]?.[0][2] ?? 0) / PAVING_M) * PAVING_M;
    const vertex = (corner) => {
      const known = shared.get(corner);
      if (known !== undefined) return known;
      const at = v * 4;
      position[at] = Math.round((corner[0] - cx) / step);
      position[at + 2] = Math.round((cy - corner[1]) / step);
      uv[v * 2] = Math.round((corner[2] - start) / PAVING_STEP_M);
      uv[v * 2 + 1] = Math.round(corner[3] / PAVING_STEP_M);
      color[at] = red;
      color[at + 1] = green;
      color[at + 2] = blue;
      color[at + 3] = kind;
      shared.set(corner, v);
      return v++;
    };
    const face = (a, b, c) => {
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      index[i++] = vertex(a); // (facing up)
      index[i++] = vertex(ccw ? b : c);
      index[i++] = vertex(ccw ? c : b);
    };
    for (let k = 0; k < list.length; k++) {
      const quad = list[k];
      face(quad[0], quad[1], quad[2]);
      if (quad[3] !== quad[2]) face(quad[0], quad[2], quad[3]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position.slice(0, v * 4), 4));
  g.setAttribute("uv", new THREE.BufferAttribute(uv.slice(0, v * 2), 2));
  g.setAttribute("yard", new THREE.BufferAttribute(color.slice(0, v * 4), 4, true));
  const size = v < 65536 ? Uint16Array : Uint32Array;
  g.setIndex(new THREE.BufferAttribute(size.from(index.subarray(0, i)), 1));
  return g;
}

// Each surface is drawn by the shader, in metres, and fades to its plain colour before it could shimmer.
const GROUND_SHADE = `
  int yardKind = int( vYard.a * 255.0 + 0.5 );
  vec3 yardTone = vYard.rgb * vYard.rgb;
  float yardPx = max( length( dFdx( vYardXZ ) ), length( dFdy( vYardXZ ) ) );
  float yardFine = 1.0 - smoothstep( 0.02, 0.11, yardPx ), yardCoarse = 1.0 - smoothstep( 0.1, 0.5, yardPx );
  float yardBroad = snowNoise( vYardXZ * 0.9 + 7.0 );
  float yardTrack = 1.0, yardHard = 0.0;
  if ( yardKind == 0 ) {
    // bark mulch: chips lying every way
    float chips = snowNoise( vYardXZ * vec2( 46.0, 15.0 ) ) * 0.5 + snowNoise( vYardXZ.yx * vec2( 41.0, 13.0 ) + 9.0 ) * 0.5;
    yardTone *= 1.0 + yardFine * ( chips - 0.5 ) * 1.9 + yardCoarse * ( yardBroad - 0.5 ) * 0.5;
  } else if ( yardKind == 1 ) {
    vec2 at = vYardXZ * 19.0;
    float stone = snowHash( floor( at + 0.7 * vec2( snowNoise( at * 0.7 ), snowNoise( at * 0.7 + 31.0 ) ) ) );
    yardTone *= 1.0 + yardFine * ( stone - 0.5 ) * 0.75 + ( yardBroad - 0.5 ) * 0.2;
  } else if ( yardKind == 2 ) {
    // pavers in a running bond
    vec2 at = vYardUv / vec2( 0.4, 0.2 );
    at.x += 0.5 * mod( floor( at.y ), 2.0 );
    vec2 edge = abs( fract( at ) - 0.5 ) * vec2( 0.4, 0.2 );
    float joint = max( smoothstep( 0.188, 0.197, edge.x ), smoothstep( 0.088, 0.097, edge.y ) );
    yardTone *= 1.0 + yardCoarse * ( snowHash( floor( at ) ) - 0.5 ) * 0.3 + ( yardBroad - 0.5 ) * 0.16;
    yardTone *= 1.0 - 0.45 * joint * yardFine;
    yardHard = 0.7;
  } else if ( yardKind == 3 ) {
    // ground cover: small overlapping leaves in clumps
    float leaves = snowNoise( vYardXZ * 21.0 ) * 0.6 + snowNoise( vYardXZ * 9.0 + 5.0 ) * 0.4;
    yardTone *= 1.0 + yardFine * ( smoothstep( 0.25, 0.75, leaves ) - 0.5 ) * 1.1 + yardCoarse * ( snowNoise( vYardXZ * 3.1 ) - 0.5 ) * 0.7;
  } else if ( yardKind == 4 ) {
    float blades = snowNoise( vYardXZ * vec2( 34.0, 9.0 ) ) * 0.5 + snowNoise( vYardXZ.yx * vec2( 29.0, 8.0 ) ) * 0.5;
    float patches = snowNoise( vYardXZ * 0.7 );
    yardTone = mix( yardTone, yardTone * vec3( 1.75, 1.3, 0.9 ), smoothstep( 0.35, 0.8, patches ) );
    yardTone *= 1.0 + yardFine * ( blades - 0.5 ) * 1.2;
  } else if ( yardKind == 5 ) {
    yardTone *= 1.0 + yardCoarse * ( snowHash( floor( vec2( vYardUv.x * 3.0, floor( vYardUv.y * 3.0 ) ) ) ) - 0.5 ) * 0.22;
    yardHard = 0.35;
  } else if ( yardKind == 6 ) {
    // worn asphalt: fine aggregate, patches, and old oil in the stalls
    yardTone *= 1.0 + yardFine * ( snowNoise( vYardXZ * 38.0 ) - 0.5 ) * 0.34 + ( yardBroad - 0.5 ) * 0.24;
    yardTone *= 1.0 - 0.3 * smoothstep( 0.72, 0.95, snowNoise( vYardXZ * 1.4 + 40.0 ) );
    yardHard = 1.0;
    yardTrack = 0.62;
  } else {
    float worn = smoothstep( 0.3, 0.62, snowNoise( vYardXZ * 5.0 ) * 0.6 + snowNoise( vYardXZ * 23.0 ) * 0.4 );
    yardTone = mix( vec3( 0.09 ), yardTone, 0.55 + 0.45 * worn );
    yardHard = 0.9;
    yardTrack = 0.62;
  }
  diffuseColor.rgb *= yardTone; // (the weather's wet colour is the material's own)`;

export function yardGroundMaterial() {
  const material = wetReflective(
    snowable(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 }), "concrete"),
    0.6,
  );
  material.name = "Yard ground";
  material.defines = { ...material.defines, SNOW_TRACK: "yardTrack" };
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.vertexShader = shaderEdits(shader.vertexShader, [
      [
        "#include <common>",
        "#include <common>\nattribute vec4 yard;\nvarying vec4 vYard;\nvarying vec2 vYardUv, vYardXZ;",
      ],
      ["#include <beginnormal_vertex>", "vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );"],
      [
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vYard = yard;
        vYardUv = uv * ${PAVING_STEP_M};
        vec4 yardAt = vec4( position, 1.0 );
        #ifdef USE_BATCHING
          yardAt = batchingMatrix * yardAt;
        #endif
        vYardXZ = ( modelMatrix * yardAt ).xz;`,
      ],
    ]);
    shader.fragmentShader = shaderEdits(shader.fragmentShader, [
      ["#include <common>", "#include <common>\nvarying vec4 vYard;\nvarying vec2 vYardUv, vYardXZ;"],
      ["#include <map_fragment>", `#include <map_fragment>\n${GROUND_SHADE}`],
      [
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix( max( roughnessFactor, 0.84 ), roughnessFactor, yardHard );",
      ],
      ["float k = border * reflStrength *", "float k = yardHard * border * reflStrength *"],
    ]);
  };
  material.customProgramCacheKey = () => `yard-ground-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

const middleOf = ({ x, y }, size) => ({
  x: (Math.floor(x / size) + 0.5) * size,
  z: -(Math.floor(y / size) + 0.5) * size,
});

function group(items, size) {
  const cells = new Map();
  for (const item of items) {
    const key = Math.floor(item.x / size) * 65536 + Math.floor(item.y / size);
    const cell = cells.get(key);
    if (cell) cell.push(item);
    else cells.set(key, [item]);
  }
  return cells;
}

// How far (x, y, z) is from a square of the map, in metres.
const awayFrom = (cell, size, { x, y, z }) =>
  Math.hypot(Math.max(0, Math.abs(cell.x - x) - size / 2), Math.max(0, Math.abs(cell.z - z) - size / 2), y);

// Without multi-draw: wide squares of ground, hidden beyond the same distance.
class GroundSquares extends Within {
  constructor() {
    super("Yard ground detail", "yardGround", GROUND_LIMITS);
  }

  update(camera, photoMode = false, projection = 1) {
    const [inward, outward] = this.reach(photoMode, projection);
    for (const mesh of this.children)
      mesh.visible = awayFrom(mesh.userData.cell, WIDE_M, camera.position) < (mesh.visible ? outward : inward);
  }
}

// The middle of a chunk's corners (a long walk reaches far past the middles of its neighbours), how far from it
// they reach, and the steps that reach all of them.
function frameOf(sheets) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const { quads } of sheets)
    for (const quad of quads)
      for (let k = 0; k < quad.length; k++) {
        const x = quad[k][0],
          y = quad[k][1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    radius: Math.hypot(x1 - x0, y1 - y0) / 2,
    step: Math.max(STEP_M, Math.max(x1 - x0, y1 - y0) / 2 / STEPS),
  };
}

export function* groundSteps(root, sheets) {
  if (!sheets.length) return;
  const material = yardGroundMaterial();
  const batch = multiDrawAvailable();
  const size = batch ? GROUND_M : WIDE_M;
  const chunks = group(sheets, size);
  const near = batch ? null : new GroundSquares();
  const builder = new BatchBuilder(material, { name: "Yard ground" });
  const parts = [];
  for (const list of chunks.values()) {
    const { x, y, radius, step } = frameOf(list);
    const geometry = groundGeometry(list, x, y, step);
    const matrix = new THREE.Matrix4().makeScale(step, step, step).setPosition(x, 0, -y);
    if (batch) {
      parts.push({ x, z: -y, radius, builder, id: builder.add(geometry, matrix), levels: [geometry, null] });
    } else {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "Yard ground";
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(matrix);
      mesh.userData.cell = middleOf(list[0], size);
      near.add(groundLayer(mesh, YARD_GROUND));
    }
    yield;
  }
  if (!batch) {
    root.add(near);
    return;
  }
  const mesh = builder.build();
  shareSites([mesh]);
  root.add(groundLayer(mesh, YARD_GROUND));
  const lod = new BatchLOD(GROUND_LIMITS, { projected: true, kind: "yardGround" });
  lod.name = "Yard ground detail";
  // (by the nearest edge: cars and plants are drawn by where they stand, and need their ground under them)
  for (const { x, z, radius, ...part } of parts) lod.addObject(x, z, [part], radius);
  root.add(lod);
  yield;
}

// --- pieces ---

const tintOf = (tint) =>
  tint === null ? null : Array.isArray(tint) ? new THREE.Color(...tint) : new THREE.Color(tint);

const PLAIN = new THREE.Color(1, 1, 1);
const PLACES = 512; // (a batch of pieces grows by this many at least)

const Y = new THREE.Vector3(0, 1, 0);
function poseOf({ x, y, h, sx, size }) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, 0, -y),
    new THREE.Quaternion().setFromAxisAngle(Y, h),
    new THREE.Vector3(sx, size, size),
  );
}

// A wide shadow camera's texels are coarser than these pieces, so it draws none of them.
function nearShadowsOnly(mesh) {
  const before = mesh.onBeforeShadow;
  mesh.onBeforeShadow = function (renderer, object, camera, shadowCamera, ...rest) {
    before.call(this, renderer, object, camera, shadowCamera, ...rest);
    if (shadowCamera.right > SHADOW_HALF_M) this._multiDrawCount = 0;
  };
}

const NONE = PIECE_LIMITS.length; // (the level that draws nothing)

// With multi-draw: every shape is in one batch, and a group's pieces take places in it as the car comes near
// and give them back behind it. A whole map of places would be 7 MB, most of it never in view. A change of
// setting only changes how far out the groups are placed.
class BatchedYards extends BatchLOD {
  // `groups`: [{ x, z, list, shapes }], each piece with the shape of every level.
  constructor(batch, groups) {
    super(PIECE_LIMITS, { projected: true, kind: "yard" });
    this.name = "Yard detail";
    this.batch = batch;
    this.free = [0]; // (the place the batch was built with)
    this.arriving = [];
    const { geometryIds } = batch.userData;
    const known = new Map();
    const idsOf = (levels) => {
      if (!known.has(levels))
        known.set(
          levels,
          levels.map((shape) => (shape ? geometryIds.get(shape) : -1)),
        );
      return known.get(levels);
    };
    // (level -1: not looked at yet)
    for (const { x, z, list, shapes } of groups)
      this.objects.push({ x, y: 0, z, list, shapes: shapes.map(idsOf), places: [], level: -1 });
  }

  prepareFar() {} // (a lighter preset draws the same shapes, less far out)

  update(camera, photoMode = false, projection = 1) {
    super.update(camera, photoMode, projection);
    if (!this.arriving.length) return;
    // (after the groups left behind have given theirs back)
    this.makeRoom(this.arriving.reduce((n, { list }) => n + list.length, 0) - this.free.length);
    for (const object of this.arriving) {
      object.places = object.list.map((piece) => {
        const place = this.free.pop();
        this.batch.setMatrixAt(place, poseOf(piece));
        this.batch.setColorAt(place, tintOf(piece.tint) ?? PLAIN);
        return place;
      });
      this.show(object);
    }
    this.arriving.length = 0;
  }

  makeRoom(more) {
    if (more <= 0) return;
    const { batch } = this;
    const used = batch.instanceCount;
    if (used + more > batch.maxInstanceCount)
      batch.setInstanceCount(Math.ceil((1.2 * (used + more)) / PLACES) * PLACES);
    for (let k = 0; k < more; k++) {
      const place = batch.addInstance(0);
      batch.setVisibleAt(place, false);
      this.free.push(place);
    }
  }

  apply(object) {
    if (object.level === NONE) {
      for (const place of object.places) {
        this.batch.setVisibleAt(place, false);
        this.free.push(place);
      }
      object.places = [];
    } else if (object.places.length) this.show(object);
    else this.arriving.push(object);
  }

  show({ level, shapes, places }) {
    for (const [k, place] of places.entries()) {
      const shape = shapes[k][level];
      if (shape >= 0) this.batch.setGeometryIdAt(place, shape);
      this.batch.setVisibleAt(place, shape >= 0);
    }
  }
}

function* batchedPieces(root, pieces, kit, { material, depth }) {
  const builder = new BatchBuilder(material, { name: "Yards", castShadow: true });
  const groups = [];
  const all = new THREE.Box3();
  const at = new THREE.Vector3();
  for (const list of group(pieces, GROUP_M).values()) {
    let x = 0,
      z = 0;
    const shapes = list.map((piece) => {
      x += piece.x / list.length;
      z -= piece.y / list.length;
      all.expandByPoint(at.set(piece.x, 0, -piece.y));
      const levels = kit.levels(piece.kind, piece.v);
      for (const shape of levels) builder.shape(shape);
      return levels;
    });
    groups.push({ x, z, list, shapes });
    yield;
  }
  const [first] = builder.shapes.keys();
  builder.add(first, new THREE.Matrix4(), PLAIN);
  const batch = builder.build();
  batch.setVisibleAt(0, false);
  // (its pieces come and go, so its bounds hold all there are)
  batch.boundingBox = all.expandByScalar(2);
  batch.boundingSphere = all.getBoundingSphere(new THREE.Sphere());
  batch.customDepthMaterial = depth;
  batch.layers.set(MIRROR_SKIP_LAYER); // (a wet road never shows anything this low so far from the curb)
  nearShadowsOnly(batch);
  root.add(batch, new BatchedYards(batch, groups));
  yield;
}

// Without multi-draw: each square of the map is merged into one mesh of the plainer shapes as the car comes
// near and dropped again behind it, because a whole map of them would take 100 MB.
const CORNER = { position: 3, normal: 3, color: 3, uv: 2, soft: 1 };
// (with a merged square's attributes, so the startup precompile picks the program a full one draws with)
const NO_GEOMETRY = new THREE.BufferGeometry();
for (const [name, size] of Object.entries(CORNER))
  NO_GEOMETRY.setAttribute(name, new THREE.BufferAttribute(new Float32Array(0), size));

class PieceSquares extends Within {
  constructor(pieces, kit, { material, depth }) {
    super("Yard detail", "yard", NEAR_LIMITS, 0);
    this.kit = kit;
    this.seen = null;
    this.cells = [...group(pieces, GROUND_M).values()].map((list) => {
      const mesh = new THREE.Mesh(NO_GEOMETRY, material);
      mesh.name = "Yards";
      mesh.visible = false;
      mesh.castShadow = true; // (until the first update, for the precompile)
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = depth;
      mesh.layers.set(MIRROR_SKIP_LAYER);
      mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
      this.add(mesh);
      return { list, mesh, ...middleOf(list[0], GROUND_M) };
    });
  }

  update(camera, photoMode = false, projection = 1) {
    const { x, z } = camera.position;
    const [inward, outward] = this.reach(photoMode, projection);
    // One square a frame while driving. A new place needs all of them at once.
    const jumped = !this.seen || Math.hypot(x - this.seen.x, z - this.seen.z) > 20;
    this.seen = { x, z };
    let budget = jumped ? Infinity : 1;
    for (const cell of this.cells) {
      const { mesh } = cell;
      const away = awayFrom(cell, GROUND_M, camera.position);
      if (mesh.visible && away > outward) {
        mesh.geometry.dispose();
        mesh.geometry = NO_GEOMETRY;
        mesh.visible = false;
      } else if (!mesh.visible && away < inward && budget > 0) {
        budget--;
        mesh.geometry = mergedGeometry(cell.list, this.kit);
        mesh.visible = true;
      }
      mesh.castShadow = away < NEAR_SHADOW_M;
    }
  }
}

function mergedGeometry(list, kit) {
  const p = new THREE.Vector3(),
    n = new THREE.Vector3(),
    turn = new THREE.Matrix3();
  const shapes = list.map((piece) => kit.levels(piece.kind, piece.v)[1]);
  let vertices = 0,
    indices = 0;
  for (const shape of shapes) {
    vertices += shape.getAttribute("position").count;
    indices += shape.index.count;
  }
  const data = Object.fromEntries(
    Object.entries(CORNER).map(([name, size]) => [name, new Float32Array(vertices * size)]),
  );
  const index = vertices < 65536 ? new Uint16Array(indices) : new Uint32Array(indices);
  let v = 0,
    i = 0;
  for (const [k, piece] of list.entries()) {
    const { position, normal, color, uv, soft } = shapes[k].attributes;
    const pose = poseOf(piece);
    turn.getNormalMatrix(pose);
    const tint = tintOf(piece.tint)?.toArray() ?? [1, 1, 1];
    for (let j = 0; j < shapes[k].index.count; j++) index[i++] = shapes[k].index.array[j] + v;
    data.uv.set(uv.array, v * 2);
    data.soft.set(soft.array, v);
    for (let j = 0; j < position.count; j++, v++) {
      p.fromBufferAttribute(position, j)
        .applyMatrix4(pose)
        .toArray(data.position, v * 3);
      n.fromBufferAttribute(normal, j)
        .applyMatrix3(turn)
        .normalize()
        .toArray(data.normal, v * 3);
      for (let c = 0; c < 3; c++) data.color[v * 3 + c] = color.array[j * 3 + c] * tint[c];
    }
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, array] of Object.entries(data))
    geometry.setAttribute(name, new THREE.BufferAttribute(array, CORNER[name]));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

// --- everything ---

// Leaves out the cars of lots a long way off, which would only be dots behind their hedges. `parked` is the
// group parkedCarSteps made with them.
export class LotCars extends Within {
  constructor(lots, parked) {
    super("Lot cars", "lotCars", LOT_LIMITS);
    this.lots = lots
      .map(({ x, y, cars }) => ({
        x,
        z: -y,
        shown: true,
        handles: cars.map((car) => parked.userData.instances.get(car)).filter(Boolean),
      }))
      .filter(({ handles }) => handles.length);
  }

  levelCounts() {
    return []; // (the cars count with the other parked cars)
  }

  update(camera, photoMode = false, projection = 1) {
    const { x, y, z } = camera.position;
    // (in a small window the paving and the hedges stop sooner, so the cars do too)
    const [inward, outward] = this.reach(photoMode, projection, Math.min(1, projection));
    for (const lot of this.lots) {
      const shown = Math.hypot(lot.x - x, y, lot.z - z) < (lot.shown ? outward : inward);
      if (shown === lot.shown) continue;
      lot.shown = shown;
      for (const handle of lot.handles) (shown ? restoreParkedCar : hideParkedCar)(handle);
    }
  }
}

// The walks and paving a builder has drawn, as polygons in map coordinates.
export function walksOf(buildings) {
  const polygons = [];
  for (const mesh of buildings.children) {
    if (mesh.name !== "Garden walks") continue;
    const { array } = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.getIndex()?.array;
    const count = index?.length ?? array.length / 3;
    for (let k = 0; k + 2 < count; k += 3)
      polygons.push(
        [k, k + 1, k + 2].map((j) => {
          const v = (index ? index[j] : j) * 3;
          return [array[v], -array[v + 2]];
        }),
      );
  }
  return polygons;
}

// Plans and draws a map's yards in steps (slices.js). `buildings` is the group buildingSteps made, before
// its meshes are batched. The group's userData.cars are the cars in the lots, for the parked car batches.
export function* yardSteps(map, { id = null, buildings }) {
  const root = new THREE.Group();
  root.name = "Yards";
  const plan = yield* yardPlanSteps(map, {
    id,
    shapes: buildings.userData.shapes,
    doors: buildings.userData.doors,
    keep: walksOf(buildings),
    water: outskirtsOf(map).water,
  });
  yield* groundSteps(root, plan.ground);
  if (plan.pieces.length) {
    const kit = new YardKit(yardStyle(id));
    const materials = yield* yardMaterialSteps();
    yield;
    if (multiDrawAvailable()) yield* batchedPieces(root, plan.pieces, kit, materials);
    else root.add(new PieceSquares(plan.pieces, kit, materials));
  }
  // (the parked cars' own fallback would spend some 90 draws on them)
  root.userData.cars = multiDrawAvailable() ? plan.cars : [];
  root.userData.lots = multiDrawAvailable() ? plan.lots : [];
  root.userData.counts = { ...plan.counts, pieces: plan.pieces.length, cars: plan.cars.length };
  return root;
}
