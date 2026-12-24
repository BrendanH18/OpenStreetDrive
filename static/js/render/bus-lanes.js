import * as THREE from "three";
import { pointAt, headingAt } from "../map/mapdata.js";
import { GeoBuilder } from "./geo.js";
import { ASPHALT_TILE, ROAD_ATTRIBUTES, asphaltMaterial, roadFrame, streetAge } from "./road-surface.js";
import { paintBlend, paintMaterial } from "./road-marks.js";
import { GUTTER } from "../map/streets.js";
import { groundLayer, LAYER } from "./scene.js";
import { once } from "./textures.js";

// BUS ONLY under a diamond: how much of each point is painted (an alpha map).
function stencilTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  // Stretch the letters along the direction of travel. At the driver's
  // eye height a normal line of text disappears into a few rows of pixels.
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = "bold 132px sans-serif";
  ctx.fillText("BUS", 128, 345, 210);
  ctx.fillText("ONLY", 128, 470, 232);
  ctx.beginPath();
  ctx.moveTo(128, 30);
  ctx.lineTo(200, 130);
  ctx.lineTo(128, 230);
  ctx.lineTo(56, 130);
  ctx.closePath();
  ctx.lineWidth = 15;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  // Keep fractional paint coverage in the smaller mip levels. A hard
  // alpha cut reduced the stencil to dots along Main Street. Blend here
  // with the other ground layers, before cars and transparent effects.
  texture.anisotropy = 4;
  return texture;
}

// Fixed ground ordering: surface over asphalt, paint with other road markings.
export function buildBusLanes(map) {
  const group = new THREE.Group();
  group.name = "bus-lanes";
  const surface = new GeoBuilder({ attributes: ROAD_ATTRIBUTES });
  const stencils = [];
  for (const { edge, lane: index } of map.buslanes ?? []) {
    const lane = map.lane(edge, index);
    if (!lane) continue;
    const road = lane.edgeRef;
    const width = road.lane_width * 0.92;
    // The tint follows a single lane's centreline. Give it the road's
    // wheel paths and gutter distances, so that the same snow settles
    // on both layers and the tint never fills in a worn track.
    const age = streetAge(road);
    // (and its place in the street, so the road's cracks, patches and stains show through the colour)
    const frame = roadFrame(road, null),
      stretch = road.cum?.at(-1) > 0 && lane.length > 0 ? road.cum.at(-1) / lane.length : 1;
    const attrs = (lat, s) => {
      const across = (lane.offset ?? 0) + lat;
      return {
        aLane: [0.5 + lat / road.lane_width, 0, 1],
        aCurb: road.asphalt ? [across - road.asphalt[0] + GUTTER, road.asphalt[1] - across + GUTTER] : [99, 99],
        aAge: age,
        aRoad: frame(s * stretch),
      };
    };
    if (lane.length > 8)
      surface.ribbon(lane.pts, -width / 2, width / 2, 0, { from: 4, to: lane.length - 4, scale: ASPHALT_TILE, attrs });
    for (let s = 20; s < lane.length - 10; s += 45) {
      const [x, y] = pointAt(lane.pts, lane.cum, s);
      stencils.push({ x, y, heading: headingAt(lane.pts, lane.cum, s), width });
    }
  }
  if (!surface.empty) {
    const material = asphaltMaterial();
    // The aggregate texture multiplies this tint. Compensate for
    // its middle grey to keep the lane brick red in daylight.
    material.color.set(0x994137).multiplyScalar(1 / new THREE.Color(0x565656).r);
    material.setValues({ opacity: 0.55, ...paintBlend });
    group.add(groundLayer(new THREE.Mesh(surface.toGeometry(), material), LAYER.asphalt + 1));
  }
  if (!stencils.length) return group;
  const material = paintMaterial(0xfff5e6, { alphaMap: once("bus lane", stencilTexture) });
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geometry, material, stencils.length);
  const transform = new THREE.Object3D();
  stencils.forEach(({ x, y, heading, width }, i) => {
    transform.position.set(x, 0, -y);
    transform.rotation.y = heading;
    transform.scale.set(8, 1, width * 0.85);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
  });
  mesh.computeBoundingSphere();
  group.add(groundLayer(mesh, LAYER.marking));
  return group;
}

export const view = {
  mount: {
    order: 1,
    run({ scene, world, map }) {
      if (!world.busLanes) return null;
      scene.add(buildBusLanes(map));
      return true;
    },
  },
};
