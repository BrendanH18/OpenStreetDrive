// The snow that stands on the houses in winter: a thick lip along the eaves and rakes of the pitched roofs, and
// a slab on each porch roof and chimney. (The weather shader whitens the flat of them: weather.js.) Its shapes are
// made from the list buildings.js keeps, in slices once the drive is open or when it first snows, whichever comes
// first, and hidden in any other weather.
import * as THREE from "three";
import { BatchBuilder, multiDrawAvailable } from "./batching.js";
import { KEEP_M, NEVER, detailLimits } from "./far-detail.js";
import { IndexedGeoBuilder, hash01 } from "./geo.js";
import { facadeLit } from "./night-lights.js";
import { snowable } from "./weather.js";
import { atOnce } from "../slices.js";

const CELL_M = 90;
// Past this a lip is under a pixel deep. A lighter preset takes its `trim` distances.
const SEEN_M = [190, 205];
const WHITE = new THREE.Color(0.9, 0.925, 0.96);

// A slab on a box's flat top (centre, long axis, half extents), its edge rounded over by two bevels.
function slab(b, { cx, cy, ux, uy, hl, hw, z }, deep) {
  const ring = (out, up) =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([s, t]) => {
      const u = s * (hl + out),
        v = t * (hw + out);
      return [cx + u * ux - v * uy, cy + u * uy + v * ux, z + up];
    });
  const inset = Math.min(0.7 * deep, 0.5 * hw);
  const rings = [ring(0.025, -0.025), ring(0.015, 0.55 * deep), ring(-inset, deep)];
  for (let i = 0; i < 2; i++)
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      b.quad(rings[i][k], rings[i][n], rings[i + 1][n], rings[i + 1][k], null, WHITE);
    }
  b.quad(...rings[2], null, WHITE);
}

// The lip round a pitched roof: up the slope, over the edge and down in front of the gutter or the rake board.
function lips(b, { r, hip, top, zE, eave, gutter }, deep) {
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const rise = (top - zE) / (r.hw + eave);
  // [distance out past the roof's edge, height over the roof's plane there]
  const over = [
    [-0.55, 0],
    [-0.09, deep],
    [gutter, 0.5 * deep + gutter * rise],
    [gutter + 0.005, 0.01],
  ];
  for (const side of hip ? [-1, 1, -2, 2] : [-1, 1]) {
    const along = Math.abs(side) === 1,
      s = Math.sign(side);
    const inner = along ? r.hw : r.hl,
      half = along ? r.hl : r.hw;
    // (a hip roof's sides meet on its corners' diagonals; a gable's run to the rake)
    const line = over.map(([out, up]) => {
      const d = inner + eave + out,
        end = half + eave + (hip ? out : 0.02),
        z = zE - out * rise + up;
      return [-1, 1].map((e) => (along ? P(e * end, s * d, z) : P(s * d, e * end, z)));
    });
    const away = along ? [-s * r.uy, s * r.ux, 0.8] : [s * r.ux, s * r.uy, 0.8];
    for (let i = 0; i < 3; i++) b.quad(line[i][0], line[i][1], line[i + 1][1], line[i + 1][0], null, WHITE, away);
  }
  if (hip) return;
  const run = r.hw + eave;
  for (const e of [-1, 1])
    for (const s of [-1, 1]) {
      const line = [
        [-0.42, 0],
        [-0.07, deep],
        [0.03, 0.5 * deep],
        [0.035, -0.05],
      ].map(([out, up]) => [
        P(e * (r.hl + eave + out), s * (run + 0.02), zE + up),
        P(e * (r.hl + eave + out), 0, top + up),
      ]);
      const away = [e * r.ux, e * r.uy, 0.8];
      for (let i = 0; i < 3; i++) b.quad(line[i][0], line[i][1], line[i + 1][1], line[i + 1][0], null, WHITE, away);
    }
}

// The lip along the edge from p to q of a small roof (a porch's), `out` the way it faces.
function edgeLip(b, { edge: [p, q], out }, deep) {
  const line = [
    [-0.4, 0.09 + 0.2 * deep],
    [-0.08, deep],
    [0.03, 0.5 * deep],
    [0.035, -0.03],
  ].map(([d, up]) => [p, q].map(([x, y, z]) => [x + out[0] * d, y + out[1] * d, z + up]));
  for (let i = 0; i < 3; i++)
    b.quad(line[i][0], line[i][1], line[i + 1][1], line[i + 1][0], null, WHITE, [out[0], out[1], 0.8]);
}

// `loads`: [{ key, r, hip, top, zE, eave, gutter } for a roof, { key, slab } for a flat top, { key, edge, out } for
// the edge of a small one].
export class RoofSnow extends THREE.Object3D {
  constructor(loads) {
    super();
    this.name = "Snow on the roofs";
    this.isLOD = true; // SceneView updates it once a frame (addScenery)
    this.autoUpdate = false;
    this.matrixAutoUpdate = false;
    this.loads = loads;
    this.cells = [];
    this.row = null;
    this.detailScale = 1;
    this.userData.snowOnly = true;
    this.userData.onWeather = (name) => {
      if (name === "snow") this.settle();
    };
  }

  // Make the snow, once: what is left of it now, or a roof at a time ahead of the weather (`steps`).
  settle() {
    atOnce(this.steps());
  }
  steps() {
    this.settling ??= this.build();
    return this.settling;
  }
  *build() {
    const builders = new Map();
    for (const load of this.loads) {
      const { cx, cy } = load.r ?? load.slab ?? { cx: load.edge[0][0], cy: load.edge[0][1] };
      const id = `${Math.floor(cx / CELL_M)},${Math.floor(cy / CELL_M)}`;
      // (the same colours and no texture as the houses' trim, whose program it shares)
      if (!builders.has(id)) builders.set(id, new IndexedGeoBuilder({ colors: true, uvs: false, floats: true }));
      const deep = 0.12 + 0.07 * hash01(load.key, 260);
      if (load.r) lips(builders.get(id), load, deep);
      else if (load.edge) edgeLip(builders.get(id), load, 0.8 * deep);
      else slab(builders.get(id), load.slab, load.deep ?? deep);
      yield;
    }
    this.loads = null;
    if (!builders.size) return;
    const material = facadeLit(
      snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), "roof"),
    );
    const options = { name: this.name, castShadow: false, receiveShadow: true };
    const batch = multiDrawAvailable() ? new BatchBuilder(material, options) : null;
    for (const builder of builders.values()) {
      const geometry = builder.toGeometry();
      geometry.computeBoundingSphere();
      const { center, radius } = geometry.boundingSphere;
      const cell = { center, radius, shown: true };
      if (batch) cell.id = batch.add(geometry, new THREE.Matrix4());
      else {
        cell.mesh = Object.assign(new THREE.Mesh(geometry, material), options, { matrixAutoUpdate: false });
        this.add(cell.mesh);
      }
      this.cells.push(cell);
      yield;
    }
    if (batch) {
      this.batch = batch.build();
      this.batch.userData.geometryIds.clear();
      this.add(this.batch);
    }
  }

  setDetailScale(scale) {
    this.detailScale = scale;
  }

  setFarDetail(table) {
    this.row = table?.trim ?? null;
  }

  levelCounts() {
    return [];
  }

  update(camera, photoMode = false, projection = 1) {
    if (!this.visible) return;
    const [[inward, outward]] = photoMode
      ? [NEVER]
      : detailLimits([SEEN_M], this.detailScale, this.row, KEEP_M / projection);
    for (const cell of this.cells) {
      const away = (camera.position.distanceTo(cell.center) - cell.radius) / projection;
      const shown = away < (cell.shown ? outward : inward);
      if (shown === cell.shown) continue;
      cell.shown = shown;
      if (cell.mesh) cell.mesh.visible = shown;
      else this.batch.setVisibleAt(cell.id, shown);
    }
  }
}
