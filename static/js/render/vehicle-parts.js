import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// The inputs are temporary. Only the merged geometry is mounted or shared.
export function mergeParts(parts) {
  const geometry = mergeGeometries(
    parts.map((part) => (part.index ? part.toNonIndexed() : part)),
    false,
  );
  for (const part of parts) part.dispose();
  return geometry;
}

export function addWiper(fittings, surface, from, to, width, lift, color) {
  fittings.add(surface.line("front", [from, to], width, { lift }), color);
}
