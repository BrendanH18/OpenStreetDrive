// Three.js geometries of the trees' shapes (tree-shapes.js), each made once. A worker makes the shapes while the page
// fetches the map (`treesAhead`); one it has not sent yet is made here, the same to the bit.
import { makeAhead, painted } from "./paint-ahead.js";
import { makeShape, order } from "./shape-makers.js";
import { geometryOf } from "./solid-geometry.js";
import { SPECIES, VARIANTS } from "./tree-shapes.js";

// The shape a part of a tree is drawn in: all broadleaf trunks are one, and all conifers' another; neither they nor
// a conifer change with the season.
function shapeOf(part, species, variant, winter) {
  const conifer = !!SPECIES[species]?.conifer;
  if (part === "trunk") return order("tree", part, conifer ? "spruce" : "maple", 0, false);
  return order("tree", part, species, variant, winter && !conifer);
}

const made = new Map();

// The levels of a part of a tree, near to far, as geometries (or null to draw nothing), and `low`: what a
// lighter preset draws far off. `winter` gives the same part under snow; conifers and trunks keep theirs.
export function treeLevels(part, species = "", variant = 0, winter = false) {
  const { name, maker, args } = shapeOf(part, species, variant, winter);
  if (!made.has(name)) {
    const solids = painted(name, () => makeShape(maker, args));
    const geometry = (solid) => {
      const g = solid && geometryOf(solid);
      g?.computeBoundingSphere();
      return g;
    };
    const levels = solids.slice(0, 3).map(geometry);
    levels.low = solids[3] === solids[2] ? levels[2] : geometry(solids[3]);
    made.set(name, levels);
  }
  return made.get(name);
}

// Have a worker make every tree's shapes for the season a drive opens in, whatever grows on its map.
export function treesAhead(winter) {
  const orders = Object.keys(SPECIES).flatMap((species) =>
    Array.from({ length: VARIANTS }, (_, variant) =>
      ["trunk", "limbs", "crown"].map((part) => shapeOf(part, species, variant, winter)),
    ).flat(),
  );
  makeAhead(orders.filter(({ name }) => !made.has(name)));
}
