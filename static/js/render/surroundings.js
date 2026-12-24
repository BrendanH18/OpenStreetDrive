// Beyond-map scenery so neighbourhoods do not end in empty plains: water, filler street grid,
// Vancouver landmarks (English Bay, downtown, Stanley Park) when the extract is local.
// Laid out in meters around Kitsilano (49.265 N, 123.160 W); other Vancouver maps align by origin.
// Scenery only — instanced/chunked, not simulated.

import * as THREE from "three";
import { LAYER, groundLayer, toThree } from "./scene.js";
import { glowsAtNight, lighting } from "./atmosphere.js";
import { BatchBuilder, joinable, multiDrawAvailable, shareSites } from "./batching.js";
import { MeshSwap } from "./far-detail.js";
import { hash01 } from "./geo.js";
import { frames, inVancouver, isWater, outskirtsOf } from "./outskirts.js";
import { waterMaterial } from "./water.js";

export { inVancouver, isWater, outskirtsOf };

const CITY_RADIUS = 2600;
// The building and its roof stay in the same cell. Split distant sprawl
// finely enough that the mirror and the short shadow frusta can skip it.
export const CHUNK = 1200;
const TREE_DETAIL_M = 140;
const SEA_SHALLOWS_M = 60;
// The grid the sea is looked for on: squares of SEA_CELL_M, from SEA_WEST and SEA_SOUTH on.
const SEA_CELL_M = 50,
  SEA_WEST = -6000,
  SEA_SOUTH = -2000,
  SEA_COLUMNS = 240,
  SEA_ROWS = 160;
// `squares` holds each square's first vertex, column by column, or -1 where it is land.
const seaSquare = (squares, i, j) =>
  i >= 0 && i < SEA_COLUMNS && j >= 0 && j < SEA_ROWS ? squares[i * SEA_ROWS + j] : -1;

// Distance haze shared by everything out here: color follows the fog, strength the weather. `snow` is 1 in
// winter: snow on roofs and treetops, and bare broadleaf crowns, as on the streets in front (trees.js).
export const haze = { color: { value: new THREE.Color(0xc9dbea) }, k: { value: 0.00022 }, snow: { value: 0 } };

const isDowntown = (x, y) => x > 1600 && x < 4150 && y > 1330 && y < 2700 && !isWater(x, y);
const isPark = (x, y) => ((x - 1450) / 1400) ** 2 + ((y - 4050) / 900) ** 2 < 0.92;

// Window patterns, as instance attributes (facadeA, facadeB, facadeC): bay width, floor height,
// ground-floor height and glass tint; the window's extent within its bay and floor; the share of
// windows lit after dark, their glow, and the wall's roughness and metalness.
const FACADE_ATTRIBUTES = ["facadeA", "facadeB", "facadeC"];
const FACADES = {
  house: [3, 3, 0.9, 0.85, 0.25, 0.75, 0.3, 0.75, 0.62, 0.9, 0.85, 0],
  apartment: [3, 3, 0.5, 0.85, 0.15, 0.85, 0.3, 0.8, 0.55, 1.0, 0.85, 0],
  tower: [1.6, 3.6, 0, 0.7, 0.08, 0.95, 0.18, 0.92, 0.5, 1.3, 0.4, 0.3],
};

// Standard materials with a world-space facade pattern and the distance haze. `facade: true` reads
// the window pattern from each instance (FACADES), so houses, apartment blocks and towers share one
// material and one draw per chunk. `leafy`: crowns that lose their leaves in winter.
function sceneryMaterial({ facade = null, roughness = 0.85, metalness = 0, leafy = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness, fog: false });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.hazeColor = haze.color;
    shader.uniforms.hazeK = haze.k;
    shader.uniforms.hazeSnow = haze.snow;
    shader.uniforms.uNight = lighting.night;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying float vHazeDist;
        varying vec3 vWP;
        varying vec3 vWN;
        // (a roof is wider than it is high: its slope's normal divides by the scale)
        vec3 scaledNormal( mat3 m, vec3 n ) { return m * ( n / vec3( dot( m[ 0 ], m[ 0 ] ), dot( m[ 1 ], m[ 1 ] ), dot( m[ 2 ], m[ 2 ] ) ) ); }`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vHazeDist = length( mvPosition.xyz );
        vec4 wp = vec4( transformed, 1.0 );
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          wn = scaledNormal( mat3( instanceMatrix ), wn );
        #endif
        #ifdef USE_BATCHING
          wp = batchingMatrix * wp;
          wn = scaledNormal( mat3( batchingMatrix ), wn );
        #endif
        vWP = ( modelMatrix * wp ).xyz;
        vWN = normalize( mat3( modelMatrix ) * wn );${leafy ? "\n        vCrownY = position.y;" : ""}${facade ? "\n        vFacadeA = facadeA;\n        vFacadeB = facadeB;\n        vFacadeC = facadeC;" : ""}`,
      );
    if (leafy)
      shader.vertexShader = shader.vertexShader.replace(
        "#include <common>",
        "#include <common>\nvarying float vCrownY;",
      );
    if (facade)
      shader.vertexShader = shader.vertexShader.replace(
        "#include <common>",
        "#include <common>\nattribute vec4 facadeA, facadeB, facadeC;\nvarying vec4 vFacadeA, vFacadeB, vFacadeC;",
      );
    let frag = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform vec3 hazeColor;\nuniform float hazeK;\nuniform float hazeSnow;\nuniform float uNight;\nvarying float vHazeDist;\nvarying vec3 vWP;\nvarying vec3 vWN;\nfloat h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    );
    if (facade) {
      // windows on the walls: floor height and bay width in meters; glass is darker and shinier,
      // and after dark some of it glows
      frag = frag
        .replace("#include <common>", "#include <common>\nvarying vec4 vFacadeA, vFacadeB, vFacadeC;")
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          float bay = vFacadeA.x, storey = vFacadeA.y, base = vFacadeA.z;
          float wall = 1.0 - abs( vWN.y );
          float along = abs( vWN.x ) > abs( vWN.z ) ? vWP.z : vWP.x;
          vec2 cell = vec2( floor( along / bay ), floor( ( vWP.y - base ) / storey ) );
          vec2 f = vec2( fract( along / bay ), fract( ( vWP.y - base ) / storey ) );
          float glass = wall * step( 0.0, vWP.y - base ) * step( vFacadeB.x, f.x ) * step( f.x, vFacadeB.y ) * step( vFacadeB.z, f.y ) * step( f.y, vFacadeB.w );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.09, 0.12, 0.15 ), glass * vFacadeA.w );`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = mix( vFacadeC.z, 0.12, glass );",
        )
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = vFacadeC.w;")
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          float lit = step( vFacadeC.x, h21( cell + floor( vWP.xz / 40.0 ) * 17.0 ) );
          // (each room its own lamp and brightness, brighter toward the ceiling, some with a blind part way down)
          float room = h21( cell * 1.7 ), lamp = h21( cell * 2.9 + 5.0 );
          float up = clamp( ( f.y - vFacadeB.z ) / ( vFacadeB.w - vFacadeB.z ), 0.0, 1.0 );
          vec3 tone = mix( vec3( 1.0, 0.55, 0.25 ), vec3( 1.0, 0.84, 0.6 ), lamp );
          tone = mix( tone, vec3( 0.72, 0.84, 1.0 ), step( 0.78, room ) );
          tone *= ( 0.35 + 0.95 * lamp ) * ( 0.7 + 0.5 * up );
          tone *= 1.0 - 0.6 * step( 1.0 - 0.7 * fract( room * 7.0 ), up ) * step( fract( lamp * 11.0 ), 0.45 );
          totalEmissiveRadiance += tone * glass * lit * uNight * vFacadeC.y;`,
        );
    }
    // (the twigs of a bare crown, frosted, average to a warm grey from this far away; its underside is in its own
    // shade, and what rootedCrown draws down to the ground is bark)
    if (leafy) frag = frag.replace("#include <common>", "#include <common>\nvarying float vCrownY;");
    // (blown snow greys an upright side, or a dark gable end stands out black between two white slopes)
    frag = frag.replace(
      "#include <alphamap_fragment>",
      `#include <alphamap_fragment>
      ${
        leafy
          ? `diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.3, 0.28, 0.27 ), hazeSnow );
      diffuseColor.rgb *= mix( 0.55, 1.0, smoothstep( -0.8, 0.2, vCrownY ) );
      diffuseColor.rgb = mix( vec3( 0.075, 0.055, 0.04 ), diffuseColor.rgb, smoothstep( -0.84, -0.7, vCrownY ) );`
          : facade
            ? ""
            : "diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.6, 0.62, 0.65 ), hazeSnow * 0.7 * ( 1.0 - smoothstep( 0.02, 0.1, abs( vWN.y ) ) ) );"
      }
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.93, 0.95, 0.98 ), hazeSnow * ${leafy ? "0.5" : "0.92"} * smoothstep( 0.35, 0.85, vWN.y ) );`,
    );
    frag = frag.replace(
      "#include <tonemapping_fragment>",
      `
      gl_FragColor.rgb = mix( gl_FragColor.rgb, hazeColor, 1.0 - exp( -vHazeDist * hazeK ) );
      #include <tonemapping_fragment>`,
    );
    shader.fragmentShader = frag;
  };
  mat.customProgramCacheKey = () => `scenery-${facade ? "facades" : leafy ? "leafy" : "plain"}`;
  return mat;
}

// A 1.2 km cell often wraps around the edge of the surveyed neighbourhood.
// Its sphere can touch all three shadow cameras with no building in any of
// them. Bound the occupied parts separately, but keep a single draw per cell.
const PATCH = CHUNK / 4;
const worldBox = new THREE.Box3();
class SceneryCell extends THREE.InstancedMesh {
  computeBoundingBox() {
    const patches = new Map();
    const matrix = new THREE.Matrix4();
    const box = new THREE.Box3();
    if (!this.geometry.boundingBox) this.geometry.computeBoundingBox();
    for (let i = 0; i < this.count; i++) {
      this.getMatrixAt(i, matrix);
      const x = Math.floor(matrix.elements[12] / PATCH);
      const z = Math.floor(matrix.elements[14] / PATCH);
      const key = `${x},${z}`;
      if (!patches.has(key)) patches.set(key, new THREE.Box3());
      patches.get(key).union(box.copy(this.geometry.boundingBox).applyMatrix4(matrix));
    }
    this.patches = [...patches.values()];
    this.boundingBox = new THREE.Box3();
    for (const patch of this.patches) this.boundingBox.union(patch);
  }

  intersectsFrustum(frustum) {
    if (!super.intersectsFrustum(frustum)) return false;
    for (const patch of this.patches) {
      if (frustum.intersectsBox(worldBox.copy(patch).applyMatrix4(this.matrixWorld))) return true;
    }
    return false;
  }
}

// The same vertices drawn by another index.
function overVertices(geometry, corners) {
  const view = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) view.setAttribute(name, attribute);
  view.setIndex(corners);
  view.boundingBox = geometry.boundingBox;
  view.boundingSphere = geometry.boundingSphere;
  return view;
}

// On a lighter preset (far-detail.js) these shapes lose the faces that always look at the ground, and the
// distant crowns a few more. `plain` draws fewer of a geometry's own triangles, so the facade each instance
// carries stays with it.
const plain = (keep) => (geometry) => {
  const index = geometry.getIndex(),
    normal = geometry.getAttribute("normal"),
    corners = [];
  const count = index?.count ?? normal.count;
  for (let i = 0; i < count; i += 3) {
    const at = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
    if (keep(at.map((k) => normal.getY(k)))) corners.push(...at);
  }
  return overVertices(geometry, corners);
};
const noUnderside = plain((up) => up.some((y) => y > -0.99));

// The sea's squares over fewer triangles: a block of open water, all past the shallows, is one fan round its
// middle that still uses every vertex on its rim, so it meets the squares beside it without a crack. The
// water is flat and shaded by its position, so it looks the same.
function openWater(geometry, squares) {
  const shore = geometry.getAttribute("aShore"),
    corners = [];
  const open = (first) => first >= 0 && [0, 1, 2, 5].every((k) => shore.getX(first + k) === 1);
  const at = (i, j) => seaSquare(squares, i, j);
  const block = (i0, j0, size) => {
    let wet = 0,
      whole = true;
    for (let i = i0; i < i0 + size; i++)
      for (let j = j0; j < j0 + size; j++) {
        if (at(i, j) >= 0) wet++;
        whole &&= open(at(i, j));
      }
    if (!wet) return;
    if (size === 1) {
      for (let k = 0; k < 6; k++) corners.push(at(i0, j0) + k);
      return;
    }
    const half = size / 2;
    if (!whole || size === 2) {
      for (const [i, j] of [
        [0, 0],
        [half, 0],
        [0, half],
        [half, half],
      ])
        block(i0 + i, j0 + j, half);
      return;
    }
    // (a square's vertices run a, b, c, a, c, d round it from its low corner)
    const vertex = (i, j) => {
      const [u, v] = [i === size ? 1 : 0, j === size ? 1 : 0];
      return at(i0 + i - u, j0 + j - v) + (v ? (u ? 2 : 5) : u);
    };
    const rim = [];
    for (let k = 0; k < size; k++) rim.push([k, 0]);
    for (let k = 0; k < size; k++) rim.push([size, k]);
    for (let k = size; k > 0; k--) rim.push([k, size]);
    for (let k = size; k > 0; k--) rim.push([0, k]);
    const middle = vertex(half, half);
    rim.forEach(([i, j], k) => corners.push(middle, vertex(i, j), vertex(...rim[(k + 1) % rim.length])));
  };
  const BLOCK = 16;
  // (in the order their first wet squares come)
  const down = Math.ceil(SEA_ROWS / BLOCK);
  const blocks = new Set();
  for (let i = 0; i < SEA_COLUMNS; i++)
    for (let j = 0; j < SEA_ROWS; j++)
      if (at(i, j) >= 0) blocks.add(Math.floor(i / BLOCK) * down + Math.floor(j / BLOCK));
  for (const id of blocks) block(Math.floor(id / down) * BLOCK, (id % down) * BLOCK, BLOCK);
  return overVertices(geometry, corners);
}

// How far under a crown's middle the ground is, in the crown's own radii.
const CROWN_FOOT = 4.5 / 3.4;

// A crown on a trunk of the crown's own triangles: the points at its foot (below `foot`) draw in to a stem, and the
// lowest go into the ground. It is still culled by the crown, which is in view whenever the trunk is.
function rootedCrown(crown, foot) {
  crown.computeBoundingBox();
  crown.computeBoundingSphere();
  crown.userData.culledBy = crown.boundingSphere;
  const at = crown.getAttribute("position");
  let low = Infinity;
  for (let i = 0; i < at.count; i++) low = Math.min(low, at.getY(i));
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    if (y > foot) continue;
    const stem = 0.1 / Math.max(0.1, Math.hypot(x, z));
    at.setXYZ(i, x * stem, y > low + 0.01 ? -0.8 : -1.7 * CROWN_FOOT, z * stem);
  }
  return crown;
}

// A crown far past the map: a six-sided outline from any side, drawn in to its trunk at the ground.
function plainCrown() {
  const rings = [
    [-CROWN_FOOT, 0.2],
    [0.2, 0.95],
  ];
  const position = [],
    index = [];
  for (const [y, r] of rings)
    for (let i = 0; i < 4; i++) {
      const a = ((i + 0.5) * Math.PI) / 2;
      position.push(Math.cos(a) * r, y, Math.sin(a) * r);
    }
  position.push(0, 1, 0);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    index.push(i, 4 + i, j, j, 4 + i, 4 + j, 4 + i, 8, 4 + j);
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  crown.setAttribute("normal", new THREE.Float32BufferAttribute(position, 3));
  crown.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(18), 2));
  crown.setIndex(index);
  crown.computeBoundingBox();
  crown.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1); // (the crown alone, as in rootedCrown)
  crown.userData.culledBy = crown.boundingSphere;
  return crown;
}

// `sets`: [{ shape, items, name, far? }, ...] sharing a material, `far` making a lighter preset's shape from
// the set's own. With multi-draw the whole backdrop is one draw per material, each house culled on its own;
// without it, an instanced mesh per set and 1.2 km cell.
function scatter(group, mat, sets, options) {
  if (multiDrawAvailable()) batched(group, mat, sets, options);
  else for (const { shape, items, name, far } of sets) instanced(group, shape, mat, items, { ...options, name, far });
}

// The box with one window pattern on every vertex, for a batch (which has no instance attributes).
function facadeBox(box, facade) {
  const geometry = box.clone();
  const count = geometry.getAttribute("position").count;
  for (const [k, name] of FACADE_ATTRIBUTES.entries()) {
    const data = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) data.set(FACADES[facade].slice(k * 4, k * 4 + 4), i * 4);
    geometry.setAttribute(name, new THREE.BufferAttribute(data, 4));
  }
  return geometry;
}

function batched(group, mat, sets, { shadow = false, swap }) {
  const builder = new BatchBuilder(mat, { name: sets[0].name, castShadow: shadow });
  const lighter = []; // [shape, what makes its cheaper one]
  const Y = new THREE.Vector3(0, 1, 0),
    q = new THREE.Quaternion(),
    position = new THREE.Vector3(),
    scale = new THREE.Vector3();
  for (const { shape: own, items, far } of sets) {
    const facades = new Map();
    const shape = ({ facade }) => {
      if (!facades.has(facade)) {
        const geometry = facade === undefined ? own : facadeBox(own, facade);
        facades.set(facade, geometry);
        if (far) lighter.push([geometry, far]);
      }
      return facades.get(facade);
    };
    for (const it of items)
      builder.add(
        shape(it),
        new THREE.Matrix4().compose(
          position.set(it.x, it.z || 0, -it.y),
          q.setFromAxisAngle(Y, it.rot || 0),
          scale.set(it.sx, it.sy, it.sz),
        ),
        it.color === undefined ? null : new THREE.Color(it.color),
      );
  }
  const batch = builder.build();
  if (!batch) return;
  shareSites([batch]);
  group.add(batch);
  const { geometryIds } = batch.userData;
  swap.swapBatch(
    batch,
    lighter.map(([geometry, far]) => [geometryIds.get(geometry), () => joinable(batch.geometry, far(geometry))]),
  );
}

function instanced(group, geo, mat, items, { shadow = false, name = "", swap = null, far = null } = {}) {
  // chunked so the camera can skip what is behind it
  if (!items.length) return;
  const chunks = new Map();
  for (const it of items) {
    const k = `${Math.floor(it.x / CHUNK)},${Math.floor(it.y / CHUNK)}`;
    if (!chunks.has(k)) chunks.set(k, []);
    chunks.get(k).push(it);
  }
  const Y = new THREE.Vector3(0, 1, 0),
    q = new THREE.Quaternion(),
    m = new THREE.Matrix4(),
    position = new THREE.Vector3(),
    scale = new THREE.Vector3(),
    color = new THREE.Color();
  for (const list of chunks.values()) {
    // Facade boxes carry their window pattern per instance, so each chunk's boxes get their own
    // copy of the (tiny) box geometry to hold those attributes.
    const facades = list[0].facade !== undefined;
    const mesh = new SceneryCell(facades ? geo.clone() : geo, mat, list.length);
    if (facades) {
      for (const [k, name] of FACADE_ATTRIBUTES.entries()) {
        const data = new Float32Array(list.length * 4);
        list.forEach((it, i) => data.set(FACADES[it.facade].slice(k * 4, k * 4 + 4), i * 4));
        mesh.geometry.setAttribute(name, new THREE.InstancedBufferAttribute(data, 4));
      }
    }
    list.forEach((it, i) => {
      q.setFromAxisAngle(Y, it.rot || 0);
      mesh.setMatrixAt(i, m.compose(position.set(it.x, it.z || 0, -it.y), q, scale.set(it.sx, it.sy, it.sz)));
      if (it.color !== undefined) mesh.setColorAt(i, color.set(it.color));
    });
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    // Unioning thousands of spheres in traversal order can greatly inflate
    // a cell. The enclosing box also bounds every transformed vertex.
    mesh.computeBoundingBox();
    mesh.boundingSphere = mesh.boundingBox.getBoundingSphere(new THREE.Sphere());
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    if (far) swap.swap(mesh, far);
  }
}

// The bulk carriers that wait at anchor in English Bay, all swung the same way by the tide: hull, hatches,
// cranes and the white superstructure aft, as boxes { x, y, z, sx, sy, sz, rot, color }, and their deck
// lights. `fromK` takes the Kitsilano frame to the map's.
export function anchoredShips(fromK) {
  const boxes = [],
    lights = [];
  let ships = 0;
  for (let i = 0; i < 14 && ships < 7; i++) {
    const kx = -3600 + 5000 * hash01(i, 401),
      ky = 2000 + 2300 * hash01(i, 402);
    // (afloat, with room to swing)
    if (![0, 1, 2, 3, 4, 5, 6, 7].every((k) => isWater(kx + 260 * Math.cos(k), ky + 260 * Math.sin(k)))) continue;
    const [x, y] = fromK(kx, ky);
    if (boxes.some((b) => Math.hypot(b.x - x, b.y - y) < 420)) continue;
    ships++;
    const rot = 2.75 + 0.2 * hash01(i, 403),
      L = 150 + 70 * hash01(i, 404),
      W = L * 0.15;
    const c = Math.cos(rot),
      s = Math.sin(rot);
    const at = (a) => ({ x: x + c * a, y: y + s * a, rot });
    const hull = [0x7c2b22, 0x23303c, 0x1f4a3a, 0x3a3d40][Math.floor(hash01(i, 405) * 4)];
    boxes.push({ ...at(0), z: 0, sx: L * 0.94, sy: 2.2, sz: W, color: 0x8c3a2c }); // the boot topping
    boxes.push({ ...at(0), z: 2.2, sx: L, sy: 8, sz: W, color: hull });
    boxes.push({ ...at(L * 0.48), z: 10.2, sx: L * 0.05, sy: 3, sz: W * 0.7, color: hull }); // the forecastle
    for (let k = 0; k < 5; k++)
      boxes.push({ ...at(L * (0.36 - k * 0.14)), z: 10.2, sx: L * 0.1, sy: 2, sz: W * 0.6, color: 0x9a5b3c });
    for (let k = 0; k < 4; k++)
      boxes.push({ ...at(L * (0.29 - k * 0.14)), z: 10.2, sx: 3, sy: 15, sz: 3, color: 0xd8c27a });
    boxes.push({ ...at(-L * 0.39), z: 10.2, sx: L * 0.09, sy: 17, sz: W * 0.9, color: 0xe9e8e2 });
    boxes.push({ ...at(-L * 0.45), z: 10.2, sx: L * 0.04, sy: 21, sz: W * 0.3, color: hull });
    for (const a of [0.47, 0.2, -0.05, -0.34, -0.43])
      lights.push({ ...at(L * a), z: a < -0.4 ? 32 : 15, sx: 3, sy: 2, sz: 3 });
  }
  return { ships, boxes, lights };
}

export function buildSurroundings(map) {
  const group = new THREE.Group();
  group.name = "Surroundings";
  const [ex0, ey0, ex1, ey1] = map.extent;
  const insideMap = (x, y, margin = 12) => x > ex0 - margin && x < ex1 + margin && y > ey0 - margin && y < ey1 + margin;
  // geography queries in the Kitsilano frame; outside Vancouver there is only land
  const vancouver = inVancouver(map.pack.origin);
  const { toK, fromK } = frames(map.pack.origin);
  // (and outside Vancouver, the lakes and rivers the map's parks layer outlines: water.js)
  const { near, water } = outskirtsOf(map);
  const downtown = (x, y) => vancouver && isDowntown(...toK(x, y));
  const park = (x, y) => vancouver && isPark(...toK(x, y));

  const swap = new MeshSwap("backdrop");
  swap.name = "Backdrop detail";

  // Water grid, merged where wet.
  const cell = SEA_CELL_M;
  const wpos = [],
    squares = new Int32Array(vancouver ? SEA_COLUMNS * SEA_ROWS : 0).fill(-1);
  for (let i = 0; vancouver && i < SEA_COLUMNS; i++)
    for (let j = 0; j < SEA_ROWS; j++) {
      const x = SEA_WEST + i * cell,
        y = SEA_SOUTH + j * cell;
      if (!water(x + cell / 2, y + cell / 2)) continue;
      squares[i * SEA_ROWS + j] = wpos.length / 3;
      const x1 = x + cell,
        z = -y,
        z1 = -(y + cell);
      wpos.push(x, 0, z, x1, 0, z, x1, 0, z1, x, 0, z, x1, 0, z1, x, 0, z1);
    }
  if (wpos.length) {
    const wgeo = new THREE.BufferGeometry();
    wgeo.setAttribute("position", new THREE.Float32BufferAttribute(wpos, 3));
    const wn = new Float32Array(wpos.length);
    for (let i = 1; i < wn.length; i += 3) wn[i] = 1;
    wgeo.setAttribute("normal", new THREE.BufferAttribute(wn, 3));
    const wuv = new Float32Array((wpos.length / 3) * 2);
    for (let i = 0, j = 0; i < wpos.length; i += 3, j += 2) {
      wuv[j] = wpos[i] / 60;
      wuv[j + 1] = wpos[i + 2] / 60;
    }
    wgeo.setAttribute("uv", new THREE.BufferAttribute(wuv, 2));
    // The open sea: rippled, moving water that mirrors the sky (water.js), lighter and greener over
    // the sandy shallows off the beaches (aShore: how far a vertex is from land, out to SEA_SHALLOWS_M).
    const shore = new Float32Array(wpos.length / 3);
    const memo = new Float32Array((SEA_COLUMNS + 1) * (SEA_ROWS + 1)).fill(-1); // by the grid's corners
    const reach = [10, 25, SEA_SHALLOWS_M];
    for (let i = 0; i < shore.length; i++) {
      const x = wpos[i * 3],
        y = -wpos[i * 3 + 2];
      const corner = ((x - SEA_WEST) / cell) * (SEA_ROWS + 1) + (y - SEA_SOUTH) / cell;
      if (memo[corner] < 0) {
        let d = 1;
        for (const r of reach) {
          if (d < 1) break;
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            if (!water(x + Math.cos(a) * r, y + Math.sin(a) * r)) {
              d = Math.min(d, r / SEA_SHALLOWS_M - 0.15);
              break;
            }
          }
        }
        memo[corner] = Math.max(0, d);
      }
      shore[i] = memo[corner];
    }
    wgeo.setAttribute("aShore", new THREE.BufferAttribute(shore, 1));
    const sea = new THREE.Mesh(wgeo, waterMaterial({ deep: 0x1b3440, shallow: 0x3f6a66, chop: 1.3, whitecaps: true }));
    sea.name = "Sea";
    // Whether any of it lies within `reach` metres of a place in the scene, to a square (rear-mirrors.js).
    sea.userData.within = ({ x, z }, reach) => {
      const [column, row] = [(x - SEA_WEST) / cell, (-SEA_SOUTH - z) / cell].map(Math.floor);
      const span = Math.ceil(reach / cell);
      for (let i = column - span; i <= column + span; i++)
        for (let j = row - span; j <= row + span; j++) if (seaSquare(squares, i, j) >= 0) return true;
      return false;
    };
    groundLayer(sea, LAYER.water);
    group.add(sea);
    swap.swap(sea, (geometry) => openWater(geometry, squares));
  }

  // Filler street grid and houses on the land around the map.
  const houses = [],
    roofs = [],
    trees = [],
    remoteTrees = [],
    blocks = [],
    streets = [];
  const AVE = 100,
    ST = 92; // avenues run east-west every ~100 m, streets north-south every ~92 m
  for (let bx = -CITY_RADIUS; bx < CITY_RADIUS; bx += ST)
    for (let by = -CITY_RADIUS; by < CITY_RADIUS; by += AVE) {
      const cx = bx + ST / 2,
        cy = by + AVE / 2;
      if (
        Math.hypot(cx, cy) > CITY_RADIUS ||
        insideMap(cx, cy, 60) ||
        water(cx, cy) ||
        downtown(cx, cy) ||
        park(cx, cy)
      )
        continue;
      // Check both strips right up to their ends. Testing only the block
      // centre can put a disconnected road across a garden on a diagonal.
      if (!near(cx, cy, 77)) {
        let clear = true;
        for (let s = 0; s <= AVE && clear; s += 10)
          clear = !near(bx + Math.min(ST, s), by, 39) && !near(bx, by + s, 39);
        if (clear) streets.push([bx, by]);
      }
      const key = `${bx},${by}`;
      const arterial = Math.abs(by % (AVE * 4)) < 1; // every fourth avenue is a busy street with apartments
      for (const row of [-1, 1]) {
        const yRow = cy + row * 24;
        for (let lx = bx + 12; lx < bx + ST - 12; lx += 11) {
          const k = `${key}:${row}:${lx}`;
          // The backdrop must never fill a driveable road or the new gardens with
          // oversized tree crowns, blank walls or a second, unrelated street grid.
          if (insideMap(lx, yRow, 8) || water(lx, yRow) || near(lx, yRow, 37)) continue;
          if (arterial && row < 0 && hash01(k, 1) < 0.8) {
            blocks.push({
              x: lx + 5,
              y: yRow - 4,
              sx: 22,
              sy: 10 + hash01(k, 2) * 6,
              sz: 18,
              color: [0xd6cfc2, 0xb9a88f, 0x9b6a55, 0xcfc7ba, 0x8d9094][Math.floor(hash01(k, 3) * 5)],
              facade: "apartment",
            });
            lx += 11;
            continue;
          }
          if (hash01(k, 4) < 0.08) continue;
          const w = 7.5 + hash01(k, 5) * 1.5,
            d = 11 + hash01(k, 6) * 4,
            h = 5.2 + hash01(k, 7) * 2.2;
          const color = [
            0xf2eee6, 0xe9dfc8, 0xd8d3c6, 0xb6c3ae, 0x9fb1c2, 0x707d88, 0x414c58, 0xc9b99c, 0xeadba4, 0x8f604b,
          ][Math.floor(hash01(k, 8) * 10)];
          houses.push({ x: lx, y: yRow, sx: w, sy: h, sz: d, color, facade: "house" });
          roofs.push({
            x: lx,
            y: yRow,
            z: h,
            sx: w + 0.8,
            sy: 2.6 + hash01(k, 9) * 1.4,
            sz: d + 0.8,
            color: [0x585b60, 0x6d7075, 0x80695a, 0x4c4e53][Math.floor(hash01(k, 10) * 4)],
          });
          if (hash01(k, 11) < 0.55 && !near(lx, cy + row * 44, 29)) {
            const x = lx + (hash01(k, 12) - 0.5) * 6,
              y = cy + row * 44;
            // Decide once at build time. No detail swap as the car passes
            // the edge of the extract or as the mirror turns.
            const crowns = insideMap(x, y, TREE_DETAIL_M) || near(x, y, TREE_DETAIL_M) ? trees : remoteTrees;
            crowns.push({
              x,
              y,
              z: 4.5,
              sx: 3.2,
              sy: 3.4,
              sz: 3.2,
              rot: hash01(k, 13) * 6,
              color: [0x3f6b2a, 0x4b7a31, 0x58883a, 0x355d29][Math.floor(hash01(k, 14) * 4)],
            });
          }
        }
      }
    }

  // Downtown and West End towers, taller toward the middle.
  const towers = [];
  for (let x = 1620; vancouver && x < 4150; x += 58)
    for (let y = 1350; y < 2700; y += 58) {
      const k = `t${x},${y}`;
      const kx = x + (hash01(k, 1) - 0.5) * 20,
        ky = y + (hash01(k, 2) - 0.5) * 20;
      if (!isDowntown(kx, ky) || hash01(k, 3) < 0.25) continue;
      const [px, py] = fromK(kx, ky);
      const core = Math.exp(-(((kx - 2800) / 900) ** 2 + ((ky - 2150) / 550) ** 2));
      const h = 25 + (40 + 150 * core) * (0.4 + hash01(k, 4) * 0.8);
      const glassy = hash01(k, 5) < 0.55;
      towers.push({
        x: px,
        y: py,
        sx: 22 + hash01(k, 6) * 16,
        sy: h,
        sz: 22 + hash01(k, 7) * 16,
        rot: 0,
        color: glassy
          ? [0x5d7a86, 0x6f8793, 0x4d6470, 0x7d949c][Math.floor(hash01(k, 8) * 4)]
          : [0xd8d4cc, 0xb8b2a6, 0x9aa0a6, 0xc9bfae][Math.floor(hash01(k, 9) * 4)],
        facade: "tower",
      });
    }

  // Stanley Park old-growth forest.
  const forest = [];
  for (let x = 0; vancouver && x < 2900; x += 32)
    for (let y = 3100; y < 5000; y += 32) {
      const k = `p${x},${y}`;
      const kx = x + hash01(k, 1) * 32,
        ky = y + hash01(k, 2) * 32;
      if (!isPark(kx, ky)) continue;
      const [px, py] = fromK(kx, ky);
      const s = 9 + hash01(k, 3) * 7;
      forest.push({
        x: px,
        y: py,
        z: s * 1.2,
        sx: s,
        sy: s * 1.9,
        sz: s,
        color: [0x1f3a2a, 0x27432f, 0x2c4a2c][Math.floor(hash01(k, 4) * 3)],
      });
    }

  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const prism = (() => {
    // unit gable roof
    const s = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]);
    return new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5); // ridge north-south, gables to the street
  })();
  const blob = rootedCrown(new THREE.IcosahedronGeometry(1, 1), -0.79);
  // Keep the same crown height and smooth lighting at one quarter the faces.
  const distant = new THREE.IcosahedronGeometry(1, 0);
  distant.setAttribute("normal", distant.getAttribute("position").clone());
  distant.computeBoundingBox();
  const radius = 1 / distant.boundingBox.max.y;
  distant.scale(radius, radius, radius);
  rootedCrown(distant, -0.9);
  const cone = new THREE.ConeGeometry(1, 1, 7).translate(0, 0, 0);
  // Houses, apartment blocks and downtown towers: one facade material, the pattern per instance.
  const buildings = [...houses, ...blocks, ...towers];
  scatter(
    group,
    sceneryMaterial({ facade: true }),
    [{ shape: box, items: buildings, name: "Surrounding buildings", far: noUnderside }],
    { shadow: true, swap },
  );
  scatter(group, sceneryMaterial(), [{ shape: prism, items: roofs, name: "Surrounding roofs", far: noUnderside }], {
    shadow: true,
    swap,
  });
  let crown;
  scatter(
    group,
    sceneryMaterial({ roughness: 0.9, leafy: true }),
    [
      { shape: blob, items: trees, name: "Surrounding trees" },
      { shape: distant, items: remoteTrees, name: "Distant trees", far: () => (crown ??= plainCrown()) },
    ],
    { swap },
  );
  instanced(group, cone, sceneryMaterial({ roughness: 0.95 }), forest, { name: "Stanley Park forest" });

  const bay = vancouver ? anchoredShips(fromK) : { ships: 0, boxes: [], lights: [] };
  instanced(group, box, sceneryMaterial({ roughness: 0.7 }), bay.boxes, { name: "Ships at anchor" });
  instanced(
    group,
    box,
    glowsAtNight(new THREE.MeshStandardMaterial({ color: 0xe9e2cf, emissive: 0xffdca0, fog: false }), 0, 5),
    bay.lights,
    { name: "Ships' lights" },
  );

  // filler streets: flat asphalt strips along the grid, under everything
  const spos = [];
  const quad = (x0, y0, x1, y1) => {
    const a = toThree(x0, y0),
      b = toThree(x1, y0),
      c = toThree(x1, y1),
      d = toThree(x0, y1);
    spos.push(a.x, 0, a.z, b.x, 0, b.z, c.x, 0, c.z, a.x, 0, a.z, c.x, 0, c.z, d.x, 0, d.z);
  };
  for (const [bx, by] of streets) {
    quad(bx - 6, by - 6, bx + ST - 6, by + 6);
    quad(bx - 6, by - 6, bx + 6, by + AVE - 6);
  }
  if (spos.length) {
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute("position", new THREE.Float32BufferAttribute(spos, 3));
    const sn = new Float32Array(spos.length);
    for (let i = 1; i < sn.length; i += 3) sn[i] = 1;
    sgeo.setAttribute("normal", new THREE.BufferAttribute(sn, 3));
    const streetMesh = new THREE.Mesh(sgeo, new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.95 }));
    groundLayer(streetMesh, LAYER.water + 1);
    group.add(streetMesh);
  }
  group.add(swap);
  group.userData.counts = { houses: houses.length, towers: towers.length, forest: forest.length, ships: bay.ships };
  return group;
}

// Fog and weather set how far out the scenery can be seen.
export function tintSurroundings(a) {
  haze.color.value.copy(a.fogColor);
  const weatherHaze = a.weather === "fog" ? 0.004 : a.weather === "rain" ? 0.0011 : a.weather === "snow" ? 0.0012 : 0;
  haze.snow.value = a.weather === "snow" ? 1 : 0;
  haze.k.value = weatherHaze || 0.00022 + 0.0002 * (1 - a.day);
}
