// Gardens, fences, low walls and parking lots between the sidewalks and the buildings: yard-plan.js decides
// what goes where, yard-pack.js lays that out in arrays (both in a worker where they can: yards-ahead.js),
// yard-kit.js makes the shapes, and this draws them. Render-only: the simulation never sees
// any of it. With multi-draw the yards are three draws (the ground, the side and back yards' ground, and everything
// standing on them) and one per nearby shadow cascade.
import * as THREE from "three";
import { BatchBuilder, BatchLOD, multiDrawAvailable, shareSites } from "./batching.js";
import { hideParkedCar, restoreParkedCar } from "./cars.js";
import { detailLimits } from "./far-detail.js";
import { MIRROR_SKIP_LAYER, wetReflective } from "./reflection.js";
import { LAYER, groundLayer } from "./scene.js";
import { streetFurniture } from "./furniture.js";
import { snowable } from "./weather.js";
import { YardKit, shaderEdits, yardMaterialSteps } from "./yard-kit.js";
import { GROUND_M, PAVING_STEP_M, WIDE_M, YardWork, middleOf } from "./yard-pack.js";
import { LATER_KINDS } from "./yard-plan.js";
import { yardStyle } from "./yard-styles.js";

// Under the garden walks and the sidewalks, over the lawns, parks and water.
export const YARD_GROUND = LAYER.sidewalk - 2;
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

function groundGeometry({ position, uv, color, index }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position, 4));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setAttribute("yard", new THREE.BufferAttribute(color, 4, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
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
    // worn asphalt, as on the older streets: aggregate, stretches of its own shade, old oil in the stalls, and
    // cracks sealed with tar (where a slow noise passes a half)
    yardTone *= 1.0 + yardFine * ( snowNoise( vYardXZ * 38.0 ) + snowNoise( vYardXZ * 71.0 ) - 1.0 ) * 0.42 + ( yardBroad - 0.5 ) * 0.2;
    yardTone *= 0.88 + 0.24 * snowNoise( vYardXZ * 0.13 + 21.0 );
    yardTone *= 1.0 - 0.3 * smoothstep( 0.72, 0.95, snowNoise( vYardXZ * 1.4 + 40.0 ) );
    float tar = abs( snowNoise( vYardXZ * 0.31 + 3.0 ) + 0.06 * snowNoise( vYardXZ * 2.7 ) - 0.53 );
    tar = 1.0 - smoothstep( 0.005, 0.012 + 0.35 * yardPx, tar );
    yardTone *= 1.0 - 0.5 * tar * yardCoarse * smoothstep( 0.45, 0.6, snowNoise( vYardXZ * 0.17 + 60.0 ) );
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

// How far (x, y, z) is from a square of the map, in metres.
const awayFrom = (cell, size, { x, y, z }) =>
  Math.hypot(Math.max(0, Math.abs(cell.x - x) - size / 2), Math.max(0, Math.abs(cell.z - z) - size / 2), y);

// Without multi-draw: wide squares of ground, hidden beyond the same distance.
class GroundSquares extends Within {
  constructor() {
    super("Yard ground detail", "yardGround", GROUND_LIMITS);
    this.squares = new Map();
  }

  update(camera, photoMode = false, projection = 1) {
    const [inward, outward] = this.reach(photoMode, projection);
    for (const mesh of this.children)
      mesh.visible = awayFrom(mesh.userData.cell, WIDE_M, camera.position) < (mesh.visible ? outward : inward);
  }
}

// The ground of the yards into `root`, from groundChunks (yard-pack.js): one batch with multi-draw, wide squares
// without. Returns what more ground needs: `more` from the first call, given to a later one, puts that one's
// squares in the place of its own, or with multi-draw makes a batch beside it.
export function* groundSteps(root, chunks, more = null) {
  const material = more?.material ?? yardGroundMaterial();
  const batch = multiDrawAvailable();
  const near = batch ? null : (more?.near ?? new GroundSquares());
  const done = { material, near };
  if (!chunks.length) return done;
  const builder = new BatchBuilder(material, { name: "Yard ground" });
  const parts = [];
  for (const { key, x, y, radius, step, cell, ...buffers } of chunks) {
    const geometry = groundGeometry(buffers);
    const matrix = new THREE.Matrix4().makeScale(step, step, step).setPosition(x, 0, -y);
    const old = near?.squares.get(key);
    if (batch) {
      parts.push({ x, z: -y, radius, builder, id: builder.add(geometry, matrix), levels: [geometry, null] });
    } else if (old) {
      old.geometry.dispose();
      old.geometry = geometry;
      old.matrix.copy(matrix);
    } else {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "Yard ground";
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(matrix);
      mesh.userData.cell = cell;
      near.add(groundLayer(mesh, YARD_GROUND));
      near.squares.set(key, mesh);
    }
    yield;
  }
  if (!batch) {
    if (!near.parent) root.add(near);
    return done;
  }
  const mesh = yield* builder.buildSteps();
  yield;
  shareSites([mesh]);
  mesh.letGo();
  root.add(groundLayer(mesh, YARD_GROUND));
  const lod = new BatchLOD(GROUND_LIMITS, { projected: true, kind: "yardGround" });
  lod.name = "Yard ground detail";
  // (by the nearest edge: cars and plants are drawn by where they stand, and need their ground under them)
  for (const { x, z, radius, ...part } of parts) {
    lod.addObject(x, z, [part], radius);
    delete part.levels; // (the batch has its own copy of the squares)
  }
  mesh.userData.geometryIds.clear();
  root.add(lod);
  yield;
  return done;
}

// --- pieces ---

const PLAIN = new THREE.Color(1, 1, 1);
const PLACES = 512; // (a batch of pieces grows by this many at least)

const Y = new THREE.Vector3(0, 1, 0);
const pose = new THREE.Matrix4(),
  spot = new THREE.Vector3(),
  turned = new THREE.Quaternion(),
  scale = new THREE.Vector3(),
  colour = new THREE.Color();
// Where piece `k` of a pack stands, and its colour (both until the next call).
function poseOf({ place }, k) {
  const at = k * 5,
    size = place[at + 4];
  return pose.compose(
    spot.set(place[at], 0, -place[at + 1]),
    turned.setFromAxisAngle(Y, place[at + 2]),
    scale.set(place[at + 3], size, size),
  );
}
const tintOf = ({ tint }, k) => colour.fromArray(tint, k * 3);

// A pack's bounds in Three.js's ground plane, with `all` in them too.
function boxOf({ count, box }, all = new THREE.Box3()) {
  if (!count) return all;
  return all.union(new THREE.Box3(new THREE.Vector3(box[0], 0, box[1]), new THREE.Vector3(box[2], 0, box[3])));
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
  // `pieces`: a pack of them (yard-pack.js packPieces), its squares the groups.
  constructor(batch, kit, pieces) {
    super(PIECE_LIMITS, { projected: true, kind: "yard" });
    this.name = "Yard detail";
    this.batch = batch;
    this.kit = kit;
    this.free = [0]; // (the place the batch was built with)
    this.arriving = [];
    this.add(pieces);
  }

  // More groups, whose shapes the batch was built with (the side and back yards, planned after it).
  add(pieces) {
    const { geometryIds } = this.batch.userData;
    // (what each of its looks draws at every level, -1 for nothing)
    const looks = pieces.looks.map(({ kind, v }) =>
      this.kit.levels(kind, v).map((shape) => {
        if (!shape) return -1;
        const id = geometryIds.get(shape);
        if (id === undefined) throw new Error("A yard piece has a shape its batch was not built with.");
        return id;
      }),
    );
    // (level -1: not looked at yet)
    const { starts, middles } = pieces;
    for (let s = 0; s + 1 < starts.length; s++)
      this.objects.push({
        x: middles[s * 2],
        y: 0,
        z: middles[s * 2 + 1],
        pieces,
        looks,
        from: starts[s],
        count: starts[s + 1] - starts[s],
        places: [],
        level: -1,
      });
    this.lastPhoto = null; // (they are placed at the next frame, wherever the camera is)
  }

  prepareFar() {} // (a lighter preset draws the same shapes, less far out)

  update(camera, photoMode = false, projection = 1) {
    super.update(camera, photoMode, projection);
    if (!this.arriving.length) return;
    // (after the groups left behind have given theirs back)
    this.makeRoom(this.arriving.reduce((n, { count }) => n + count, 0) - this.free.length);
    for (const object of this.arriving) {
      const { pieces, from, count } = object;
      for (let k = from; k < from + count; k++) {
        const place = this.free.pop();
        this.batch.setMatrixAt(place, poseOf(pieces, k));
        this.batch.setColorAt(place, tintOf(pieces, k));
        object.places.push(place);
      }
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

  show({ level, pieces, looks, from, places }) {
    for (const [k, place] of places.entries()) {
      const shape = looks[pieces.look[from + k]][level];
      if (shape >= 0) this.batch.setGeometryIdAt(place, shape);
      this.batch.setVisibleAt(place, shape >= 0);
    }
  }
}

// The shapes of everything the side and back yards may place, for a batch built before they are planned.
function laterShapes(kit) {
  const shapes = [];
  for (const kind of LATER_KINDS) for (let v = 0; v < kit.variants(kind); v++) shapes.push(...kit.levels(kind, v));
  return shapes;
}

function* firstPieces(root, pieces, kit, atlas, front) {
  const materials = yield* yardMaterialSteps(atlas);
  yield;
  if (!multiDrawAvailable()) {
    const squares = new PieceSquares(pieces, kit, materials);
    root.add(squares);
    return squares;
  }
  const { material, depth } = materials;
  const builder = new BatchBuilder(material, { name: "Yards", castShadow: true });
  for (const { kind, v } of pieces.looks) {
    for (const shape of kit.levels(kind, v)) builder.shape(shape);
    yield;
  }
  if (front) for (const shape of laterShapes(kit)) builder.shape(shape);
  yield;
  const [first] = builder.shapes.keys();
  builder.add(first, new THREE.Matrix4(), PLAIN);
  const batch = yield* builder.buildSteps();
  batch.setVisibleAt(0, false);
  // (its pieces come and go, so its bounds hold all there are)
  batch.boundingBox = boxOf(pieces).expandByScalar(2);
  batch.boundingSphere = batch.boundingBox.getBoundingSphere(new THREE.Sphere());
  batch.customDepthMaterial = depth;
  batch.layers.set(MIRROR_SKIP_LAYER); // (a wet road never shows anything this low so far from the curb)
  nearShadowsOnly(batch);
  const yards = new BatchedYards(batch, kit, pieces);
  root.add(batch, yards);
  yield;
  return yards;
}

// The side and back yards into a batch built already, its bounds grown to hold them.
function laterPieces(yards, pieces) {
  const { batch } = yards;
  yards.add(pieces);
  batch.boundingBox = boxOf(pieces, batch.boundingBox.clone()).expandByScalar(2);
  batch.boundingSphere = batch.boundingBox.getBoundingSphere(new THREE.Sphere());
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
    this.material = material;
    this.depth = depth;
    this.seen = null;
    this.cells = [];
    this.squares = new Map();
    this.more(pieces);
  }

  // A pack of pieces, made in squares as wide as these. A square merged already is merged again with them (the side
  // and back yards).
  more(pieces) {
    const { starts, keys, place } = pieces;
    for (const [s, key] of keys.entries()) {
      const part = { pieces, from: starts[s], to: starts[s + 1] };
      const known = this.squares.get(key);
      if (known) {
        known.parts.push(part);
        known.stale = known.mesh.visible;
        continue;
      }
      const mesh = new THREE.Mesh(NO_GEOMETRY, this.material);
      mesh.name = "Yards";
      mesh.visible = false;
      mesh.userData.drawsSoon = true; // (precompile.js: each frame shows the squares close by)
      mesh.castShadow = true; // (until the first update, for the precompile)
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = this.depth;
      mesh.layers.set(MIRROR_SKIP_LAYER);
      mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
      this.add(mesh);
      const first = part.from * 5;
      const cell = {
        parts: [part],
        mesh,
        stale: false,
        ...middleOf({ x: place[first], y: place[first + 1] }, GROUND_M),
      };
      this.cells.push(cell);
      this.squares.set(key, cell);
    }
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
        mesh.geometry = mergedGeometry(cell.parts, this.kit);
        mesh.visible = true;
        cell.stale = false;
      } else if (cell.stale && mesh.visible && budget > 0) {
        // (the old one stays until the new one is made)
        budget--;
        const old = mesh.geometry;
        mesh.geometry = mergedGeometry(cell.parts, this.kit);
        old.dispose();
        cell.stale = false;
      }
      mesh.castShadow = away < NEAR_SHADOW_M;
    }
  }
}

function mergedGeometry(parts, kit) {
  const p = new THREE.Vector3(),
    n = new THREE.Vector3(),
    turn = new THREE.Matrix3();
  const list = [];
  for (const { pieces, from, to } of parts) {
    const looks = pieces.looks.map(({ kind, v }) => kit.levels(kind, v)[1]);
    for (let k = from; k < to; k++) list.push({ pieces, k, shape: looks[pieces.look[k]] });
  }
  let vertices = 0,
    indices = 0;
  for (const { shape } of list) {
    vertices += shape.getAttribute("position").count;
    indices += shape.index.count;
  }
  const data = Object.fromEntries(
    Object.entries(CORNER).map(([name, size]) => [name, new Float32Array(vertices * size)]),
  );
  const index = vertices < 65536 ? new Uint16Array(indices) : new Uint32Array(indices);
  let v = 0,
    i = 0;
  for (const { pieces, k, shape } of list) {
    const { position, normal, color, uv, soft } = shape.attributes;
    const pose = poseOf(pieces, k);
    turn.getNormalMatrix(pose);
    const tint = tintOf(pieces, k).toArray();
    for (let j = 0; j < shape.index.count; j++) index[i++] = shape.index.array[j] + v;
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

// What the yards' plan is made from (YardWork), as plain values a worker can be sent: `buildings` is the group
// buildingSteps made, before its meshes are batched, and `furniture` streetFurniture(map).
export function yardInputs({ id = null, buildings, furniture }) {
  const { shapes, doors } = buildings.userData;
  return {
    id,
    shapes: shapes.map(({ i, kind, cx, cy, pts, boxes }) => ({ i, kind, cx, cy, pts, boxes })),
    doors,
    keep: walksOf(buildings),
    furniture,
    multiDraw: multiDrawAvailable(),
  };
}

// Draws a map's yards in steps (slices.js). `front` is their plan from a worker (yards-ahead.js); without one they
// are planned here, from `inputs`, which yardInputs makes of the rest. `atlas` is the mip chain of the pictures
// atlasSteps paints (yard-kit.js yardMaterialSteps), if the caller has it. The group's userData.cars are the cars in
// the lots, for the parked car batches, and its userData.entrances where their entrances cross the curbs, for
// roadSteps. The side and back yards come later: userData.later(add, back) gives the steps that draw them, into this
// group's batches where they can, handing `add` any new ground or the first pieces of a street with none yet. `back`
// is the worker's plan of them; without it they are planned here. Once they are done the planner and its plan are let
// go (some 50 to 100 MiB of grids and sheets), though a caller may still hold the steps.
export function* yardSteps(map, { id = null, buildings, furniture, inputs = null, atlas = null, front = null }) {
  const root = new THREE.Group();
  root.name = "Yards";
  inputs ??= yardInputs({ id, buildings, furniture: furniture ?? streetFurniture(map) });
  let work = front ? null : new YardWork(map, inputs);
  let plan = front ?? (yield* work.front());
  const ground = yield* groundSteps(root, plan.ground);
  const kit = new YardKit(yardStyle(id));
  const count = plan.pieces.count;
  const pieces = count ? yield* firstPieces(root, plan.pieces, kit, atlas, true) : null;
  // (the parked cars' own fallback would spend some 90 draws on them)
  const cars = plan.cars.length;
  root.userData.cars = multiDrawAvailable() ? plan.cars : [];
  root.userData.lots = multiDrawAvailable() ? plan.lots : [];
  root.userData.counts = { ...plan.counts, pieces: count, cars };
  root.userData.entrances = plan.entrances; // (roads.js lowers the curb before each)
  plan = null;
  root.userData.later = function* (add = (object) => root.add(object), back = null) {
    try {
      if (!back && !work) {
        // (the worker stopped halfway: the same plan again, from the beginning)
        work = new YardWork(map, inputs);
        yield* work.front();
      }
      const later = back ?? (yield* work.back());
      const first = !pieces && later.pieces.count > 0;
      if (later.ground.length || first) {
        const more = new THREE.Group();
        more.name = first ? "Back yards" : "Back yard ground";
        if (later.ground.length) yield* groundSteps(more, later.ground, ground);
        if (first) yield* firstPieces(more, later.pieces, kit, atlas, false);
        if (more.children.length) add(more);
      }
      if (pieces && later.pieces.count) {
        if (pieces instanceof PieceSquares) pieces.more(later.pieces);
        else laterPieces(pieces, later.pieces);
      }
      root.userData.counts = { ...later.counts, pieces: count + later.pieces.count, cars };
    } finally {
      work = null;
      inputs = null;
      delete root.userData.later;
    }
  };
  return root;
}
