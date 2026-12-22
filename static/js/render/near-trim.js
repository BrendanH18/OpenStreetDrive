// The fine woodwork and ironwork of the house and shop fronts: railings, brackets, rafter tails, gutters,
// stair treads. Up close it is what makes a porch a porch; from the end of the block it is under a pixel wide.
// So it is no part of the buildings' own meshes: each square of the map is drawn into one mesh as the car comes
// near, a few houses a frame, and dropped again behind it. A whole map of it would be 60 MB.
import * as THREE from "three";
import { detailLimits } from "./far-detail.js";
import { IndexedGeoBuilder } from "./geo.js";
import { MIRROR_SKIP_LAYER } from "./reflection.js";
import { letGoOnceSent } from "./sent-arrays.js";

export const NEAR_CELL_M = 60;
export const NEAR_TRIM_M = [88, 104]; // from the square's nearest edge: made within the first, dropped past the second
const SHADOW_M = 30; // (past it a baluster's shadow is under a texel)
const SHADOW_HALF_M = 30; // a preset that thins the distance draws none in a wider shadow map, whose texels are coarser still
const A_FRAME = 4; // fronts drawn in a frame while driving

export class NearTrim extends THREE.Object3D {
  // `fronts`: [{ x, y, draw }], each with the functions that draw it into a builder (in map coordinates).
  constructor(fronts, material) {
    super();
    this.name = "Near trim";
    this.isLOD = true; // SceneView updates it once a frame (addScenery)
    this.autoUpdate = false;
    this.matrixAutoUpdate = false;
    this.detailScale = 1;
    this.row = null;
    this.seen = null;
    this.cells = [];
    const squares = new Map();
    for (const front of fronts) {
      const i = Math.floor(front.x / NEAR_CELL_M),
        j = Math.floor(front.y / NEAR_CELL_M);
      const id = `${i},${j}`;
      if (!squares.has(id)) {
        const cell = {
          fronts: [],
          x: (i + 0.5) * NEAR_CELL_M,
          z: -(j + 0.5) * NEAR_CELL_M,
          made: false,
          builder: null,
          at: 0,
        };
        cell.mesh = Object.assign(new THREE.Mesh(NOTHING, material), { receiveShadow: true, matrixAutoUpdate: false });
        cell.mesh.name = this.name;
        cell.mesh.visible = false;
        cell.mesh.userData.drawsSoon = true; // (render/precompile.js)
        cell.mesh.onBeforeShadow = (_renderer, _mesh, _camera, { right }, geometry) => {
          if (this.settled && right > SHADOW_HALF_M) geometry.setDrawRange(Infinity, 0); // (Three then draws nothing)
        };
        cell.mesh.onAfterShadow = (_renderer, _mesh, _camera, _shadowCamera, geometry) =>
          geometry.setDrawRange(0, Infinity);
        // (a wet road never shows anything this fine)
        cell.mesh.layers.set(MIRROR_SKIP_LAYER);
        squares.set(id, cell);
        this.cells.push(cell);
        this.add(cell.mesh);
      }
      squares.get(id).fronts.push(front);
    }
  }

  setDetailScale(scale) {
    this.detailScale = scale;
  }

  setFarDetail(table) {
    this.row = table?.fronts ?? null;
  }

  levelCounts() {
    const shown = this.cells.filter(({ mesh }) => mesh.visible).length;
    return [shown, this.cells.length - shown];
  }

  update(camera, photoMode = false, projection = 1) {
    const { x, z } = camera.position;
    const row = photoMode ? null : this.row;
    const [[inward, outward]] = detailLimits(
      [NEAR_TRIM_M],
      this.detailScale * projection,
      row?.map((m) => m / this.detailScale),
    );
    // (a new place needs all of them at once)
    const jumped = !this.seen || Math.hypot(x - this.seen.x, z - this.seen.z) > 20 || row !== this.settled;
    this.seen = { x, z };
    this.settled = row;
    let budget = jumped ? Infinity : A_FRAME;
    for (const cell of this.cells) {
      const { mesh } = cell;
      const away = Math.hypot(
        Math.max(0, Math.abs(x - cell.x) - NEAR_CELL_M / 2),
        Math.max(0, Math.abs(z - cell.z) - NEAR_CELL_M / 2),
      );
      if (away > (jumped ? inward : outward)) {
        cell.builder = null;
        if (!cell.made) continue;
        if (mesh.visible) mesh.geometry.dispose();
        mesh.geometry = NOTHING;
        mesh.visible = cell.made = false;
      } else if (!cell.made && away < inward && budget > 0) {
        if (!cell.builder) Object.assign(cell, { builder: trimBuilder(), at: 0 });
        while (budget-- > 0 && cell.at < cell.fronts.length)
          for (const draw of cell.fronts[cell.at++].draw) draw(cell.builder);
        if (cell.at < cell.fronts.length) continue;
        cell.made = true;
        mesh.visible = !cell.builder.empty;
        if (mesh.visible) {
          mesh.geometry = cell.builder.toGeometry();
          mesh.geometry.computeBoundingBox(); // (which the scene inspection measures)
          letGoOnceSent(mesh.geometry);
        }
        cell.builder = null;
      }
      mesh.castShadow = away < SHADOW_M;
    }
  }
}

// (solid colours, as the houses' other trim, whose material and program it shares)
export const trimBuilder = () => new IndexedGeoBuilder({ colors: true, uvs: false, floats: true });
const NOTHING = new THREE.BufferGeometry();
for (const name of ["position", "normal", "color"])
  NOTHING.setAttribute(name, new THREE.BufferAttribute(new Float32Array(0), 3));
