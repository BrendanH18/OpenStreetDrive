// In a rear view the glass, lamp pockets and lower bumper describe the body
// even in silhouette. Each profile is drawn from inside to outside on one
// half of the car. Horizontal coordinates are fractions of half width.
// Vertical coordinates are metres above the axis of the rear lamps.
import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";

const REAR = {
  sedan: {
    pocket: [
      [0.68, 0.113],
      [0.9, 0.097],
      [0.88, -0.071],
      [0.54, -0.109],
      [0.39, -0.052],
    ],
    blade: [
      [0.175, 0.05],
      [0.813, 0.082],
      [0.869, 0.055],
      [0.849, -0.047],
      [0.757, -0.055],
      [0.774, 0.023],
      [0.238, 0.014],
    ],
    inset: [
      [0.4, -0.004],
      [0.734, -0.009],
      [0.714, -0.052],
      [0.49, -0.069],
    ],
    glow: 0.68,
    plate: -0.235,
  },
  // Tall outer hooks follow the short, upright hatch.
  hatch: {
    pocket: [
      [0.45, 0.016],
      [0.82, 0.136],
      [0.921, 0.094],
      [0.855, -0.126],
      [0.55, -0.097],
      [0.42, -0.055],
    ],
    blade: [
      [0.484, 0.001],
      [0.812, 0.105],
      [0.888, 0.076],
      [0.834, -0.093],
      [0.753, -0.081],
      [0.788, 0.036],
      [0.538, -0.031],
    ],
    inset: [
      [0.565, -0.053],
      [0.734, -0.032],
      [0.718, -0.075],
      [0.6, -0.079],
    ],
    glow: 0.785,
    plate: -0.213,
  },
  // Two narrow bars either side of a recessed panel below the spoiler.
  sport: {
    pocket: [
      [0.74, 0.078],
      [0.913, 0.074],
      [0.881, -0.041],
      [0.602, -0.084],
      [0.305, -0.04],
    ],
    blade: [
      [0.115, 0.042],
      [0.886, 0.056],
      [0.858, 0.02],
      [0.168, 0.011],
    ],
    inset: [
      [0.323, -0.009],
      [0.853, 0],
      [0.808, -0.031],
      [0.566, -0.049],
    ],
    glow: 0.61,
    plate: -0.207,
  },
  // The wagon lamp climbs the outer pillars at the edge of the tailgate.
  wagon: {
    pocket: [
      [0.69, 0.061],
      [0.8, 0.157],
      [0.9, 0.151],
      [0.879, -0.096],
      [0.72, -0.104],
      [0.36, -0.035],
    ],
    blade: [
      [0.298, 0.022],
      [0.737, 0.043],
      [0.811, 0.128],
      [0.866, 0.125],
      [0.84, -0.05],
      [0.766, -0.024],
      [0.356, -0.015],
    ],
    inset: [
      [0.498, -0.029],
      [0.727, -0.04],
      [0.783, -0.076],
      [0.66, -0.068],
    ],
    glow: 0.766,
    plate: -0.237,
  },
  suv: {
    pocket: [
      [0.385, 0.094],
      [0.875, 0.112],
      [0.926, 0.039],
      [0.87, -0.122],
      [0.51, -0.11],
      [0.383, -0.062],
    ],
    blade: [
      [0.426, 0.064],
      [0.845, 0.08],
      [0.89, 0.024],
      [0.844, -0.084],
      [0.794, -0.066],
      [0.807, 0.023],
      [0.484, 0.014],
    ],
    inset: [
      [0.449, -0.015],
      [0.767, -0.022],
      [0.743, -0.078],
      [0.523, -0.069],
    ],
    glow: 0.706,
    plate: -0.248,
  },
  pickup: {
    pocket: [
      [0.218, 0.073],
      [0.64, 0.071],
      [0.694, 0.114],
      [0.918, 0.105],
      [0.897, -0.213],
      [0.694, -0.195],
      [0.673, 0.005],
      [0.239, 0.016],
    ],
    blade: [
      [0.724, 0.084],
      [0.887, 0.076],
      [0.87, -0.17],
      [0.797, -0.166],
      [0.808, 0.026],
      [0.724, 0.027],
    ],
    inset: [
      [0.717, -0.009],
      [0.774, -0.009],
      [0.768, -0.146],
      [0.724, -0.153],
    ],
    glow: 0.819,
    plate: -0.36,
  },
};

// The lamp seats and lower bumper wrap back into the rounded body. Even the
// parked shell needs their sides in a three-quarter view. Only the lenses lie
// close enough to their backing to use just the rear face at that distance.
// The silhouette uses just the dark rear faces, in its existing trim draw.
export function rearFascia(st, { paint, trim, chrome, tails }, detail = "full") {
  const shell = detail !== "full";
  const design = REAR[st.name];
  const section = (part, points, back, depth, side = 1, flat = false) => {
    const path = points.map(([z, y]) => new THREE.Vector2(side * z * st.width * 0.5, y + st.tailY));
    const face = new THREE.Shape(path);
    const geometry = flat
      ? new THREE.ShapeGeometry(face)
      : new THREE.ExtrudeGeometry(face, { depth, bevelEnabled: false });
    geometry.rotateY(-Math.PI / 2).translate(st.xr - back + (flat ? 0 : depth), 0, 0);
    geometry.userData.part = part;
    return geometry;
  };
  const across = (part, edge, back, depth) =>
    section(part, [...edge, ...[...edge].reverse().map(([z, y]) => [-z, y])], back, depth, 1, detail === "silhouette");
  const sill = st.sill - st.tailY;
  const plate = design.plate;
  const top = Math.min(sill + (st.name === "pickup" ? 0.28 : 0.17), plate - 0.098);
  trim.push(
    across("lamp-panel", design.pocket, 0.043, 0.245),
    across(
      "plate-pocket",
      [
        [0.338, plate + 0.103],
        [0.287, plate - 0.099],
      ],
      0.046,
      0.196,
    ),
    across(
      "valance",
      [
        [0.54, top],
        [0.916, top + 0.05],
        [0.87, sill + 0.005],
        [0.605, sill - 0.023],
      ],
      0.051,
      0.242,
    ),
  );
  if (detail === "silhouette") return;
  for (const side of [-1, 1]) {
    tails.push(
      section("light-blade", design.blade, 0.057, 0.022, side, shell),
      section("light-return", design.inset, 0.058, 0.021, side, shell),
    );
  }
  if (!shell) {
    // The painted shoulder and the lip of the plate recess catch separate
    // highlights. The pocket sits behind the plate, clear of the amber lamps.
    if (st.name === "sedan" || st.name === "sport")
      paint.push(
        across(
          "deck-lip",
          [
            [0.71, 0.187],
            [0.86, 0.156],
            [0.82, 0.133],
            [0.5, 0.119],
          ],
          0.038,
          0.19,
        ),
      );
    chrome.push(
      across(
        "deck-grip",
        [
          [0.35, plate + 0.122],
          [0.315, plate + 0.094],
        ],
        0.054,
        0.09,
      ),
    );
    for (const s of [-1, 1]) {
      paint.push(
        section(
          "bumper-cheek",
          [
            [0.344, plate + 0.082],
            [0.606, plate + 0.037],
            [0.872, plate + 0.087],
            [0.843, top + 0.038],
            [0.307, top],
          ],
          0.037,
          0.13,
          s,
        ),
      );
      chrome.push(
        section(
          "valance-trim",
          [
            [0.548, top - 0.024],
            [0.859, top + 0.021],
            [0.841, top - 0.005],
            [0.604, top - 0.041],
          ],
          0.057,
          0.028,
          s,
        ),
      );
      chrome.push(
        section(
          "crest",
          [
            [0.006, -0.028],
            [0.108, 0.046],
            [0.053, 0.046],
            [0.006, 0.012],
          ],
          0.055,
          0.036,
          s,
        ),
      );
    }
  }
  return {
    plateY: st.tailY + plate,
    rearLampZ: (design.glow * st.width) / 2,
    indicatorY: st.tailY + Math.min(...design.blade.concat(design.inset).map((point) => point[1])) - 0.058,
  };
}

// Fictional mountain plate, only on the driven car. Use one cached texture across paint and
// model changes. The frame and inset sit directly on the rear plate in the shared body.
let plateMaterial;
export function addTouringPlate(body, spec, plateY) {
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
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.422, 0.166).rotateY(-Math.PI / 2), plateMaterial);
  plate.name = "touring-plate";
  plate.position.set(-spec.rearOverhang - 0.06, plateY, 0);
  plate.receiveShadow = true;
  body.add(plate);
  return plate;
}
