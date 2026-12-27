// What Settings > Garage says about the cars: names, figures, how a car feels and compares, and which
// way the turntable faces. Pure, and checked under Node (scripts/test_garage.mjs); the page itself is
// garage-page.js, and main.js keeps choosing and swapping the car being driven.

export const PAINT_NAMES = Object.freeze({
  "1f5fd6": "Ocean blue",
  f2f4f5: "Pearl white",
  "292d34": "Graphite",
  a32932: "Canyon red",
  "315b4d": "Forest green",
  c4c8ce: "Silver",
});

export function paintName(hex) {
  return Object.hasOwn(PAINT_NAMES, hex) ? PAINT_NAMES[hex] : `#${hex}`;
}

const metres = (value) => `${value.toFixed(2)} m`;
const kilograms = (value) => `${value.toLocaleString("en-CA")} kg`;
const kilowatts = (watts) => Math.round(watts / 1000);

export function specLine(model, paint) {
  const spec = model.spec;
  return `${model.name}${paint ? ` in ${paintName(paint)}` : ""} · ${spec.length.toFixed(2)} × ${metres(spec.width)} · ${kilograms(spec.mass)} · ${kilowatts(spec.power)} kW at wheels · ${model.drive}`;
}

// How `model` differs from `current` in length, mass and power, such as "0.62 m longer · 470 kg heavier".
export function specDelta(model, current) {
  if (!model || !current || model.id === current.id) return "";
  const parts = [];
  const length = model.spec.length - current.spec.length;
  if (Math.abs(length) >= 0.05) parts.push(`${metres(Math.abs(length))} ${length > 0 ? "longer" : "shorter"}`);
  const mass = model.spec.mass - current.spec.mass;
  if (Math.abs(mass) >= 10) parts.push(`${kilograms(Math.abs(mass))} ${mass > 0 ? "heavier" : "lighter"}`);
  const power = kilowatts(model.spec.power - current.spec.power);
  if (power) parts.push(`${Math.abs(power)} kW ${power > 0 ? "more" : "less"} power`);
  const text = parts.length ? `${parts.join(" · ")} than the ${current.name}` : `Same size as the ${current.name}`;
  return model.drive === current.drive ? text : `${text} · ${model.drive}`;
}

// How each car is to drive, from what the physics gives it (sim/vehicle-models.js).
export const FEEL = Object.freeze({
  compact: "Light and easy to place. The least power here, so it gathers speed slowly.",
  sedan: "Even and predictable. A good first car.",
  sport: "Low, light and strong, driven from the back. Go gently in the wet.",
  wagon: "Long and settled. All four wheels pull, so it stays calm in rain and snow.",
  suv: "Tall and heavy. It leans in bends and pulls well through snow.",
  pickup: "Big and heavy, with a wide turning circle. Leave it plenty of room.",
});

const MEASURES = [
  ["length", "Length", (m) => m.spec.length, metres],
  ["power", "Power", (m) => kilowatts(m.spec.power), (v) => `${v} kW`],
  ["mass", "Weight", (m) => m.spec.mass, kilograms],
];

// What drives the car, in words, and the front wheels' share of it.
export function driveShare(model) {
  const front = Math.round((model.spec.driveFront ?? 1) * 100);
  const text = front >= 100 ? "Front wheels" : front <= 0 ? "Rear wheels" : `All four, ${front}% front`;
  return { front: front / 100, text };
}

// `model` against the rest of `models`, for bars that all start at zero: each figure's value in words, its
// share of the largest and where the others stand on the same scale.
export function garageFigures(model, models) {
  return MEASURES.map(([id, name, value, words]) => {
    const most = Math.max(...models.map(value));
    return {
      id,
      name,
      text: words(value(model)),
      share: value(model) / most,
      others: models.filter((m) => m.id !== model.id).map((m) => value(m) / most),
    };
  });
}

// Which way the car on the turntable faces, for someone who can't see it: `turn` in degrees, as the slider
// has it, where 0 shows the car's right side and the car turns with its near side moving right.
const SIDES = [
  "right side",
  "right side and rear",
  "rear",
  "left side and rear",
  "left side",
  "left side and front",
  "front",
  "right side and front",
];
export function facing(turn) {
  const at = ((turn % 360) + 360) % 360;
  return SIDES[Math.round(at / 45) % 8];
}

// Where a key takes the turntable from `turn` (whole degrees), or null for a key that doesn't turn it.
export const FIRST_TURN = 325;
const KEY_TURNS = { ArrowRight: 15, ArrowUp: 15, ArrowLeft: -15, ArrowDown: -15, PageUp: 45, PageDown: -45 };
export function turnFor(key, turn) {
  if (key === "Home") return FIRST_TURN;
  if (key === "End") return (FIRST_TURN + 180) % 360;
  if (!Object.hasOwn(KEY_TURNS, key)) return null;
  return (((turn + KEY_TURNS[key]) % 360) + 360) % 360;
}
