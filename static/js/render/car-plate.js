// The driven car's own rear number plate, printed: the one part of a car that is a picture.
import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";

// Fictional mountain plate, only on the driven car. Use one cached texture across paint and
// model changes. The frame and inset sit directly on the rear plate in the shared body.
let plateMaterial;
export function addTouringPlate(body, [x, y]) {
  if (!plateMaterial) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 104;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#183142";
    ctx.fillRect(0, 0, 256, 104);
    ctx.fillStyle = "#fcfaf1";
    ctx.fillRect(4, 4, 248, 96);
    ctx.fillStyle = "#9ecfdd";
    ctx.beginPath();
    ctx.moveTo(4, 46);
    for (const [x, y] of [
      [42, 14],
      [62, 28],
      [112, 7],
      [153, 26],
      [168, 18],
      [185, 30],
      [216, 12],
      [252, 52],
      [252, 61],
      [4, 61],
    ])
      ctx.lineTo(x, y);
    ctx.fill();
    ctx.fillStyle = "#103856";
    ctx.textAlign = "center";
    ctx.font = "bold 62px sans-serif";
    ctx.fillText("OSD  42", 128, 80, 218);
    ctx.fillStyle = "#c14329";
    ctx.fillRect(26, 88, 204, 5);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    // A low-output plate light reveals the printing after dark.
    plateMaterial = new THREE.MeshStandardMaterial({
      map,
      roughness: 0.42,
      emissiveMap: map,
      emissive: 0xfff4dc,
      emissiveIntensity: 0,
    });
    shareActorResources([plateMaterial]);
  }
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.165).rotateY(-Math.PI / 2), plateMaterial);
  plate.name = "touring-plate";
  plate.position.set(x, y, 0);
  plate.receiveShadow = true;
  body.add(plate);
  return plate;
}
