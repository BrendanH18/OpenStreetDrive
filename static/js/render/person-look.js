// Who a person is and what they wear, all seeded by their look (render-only: the simulation never sees any
// of it, and nothing here hints at what a person will do). `personTraits` gives the body, which never
// changes; `outfitFor` the clothes, which follow the weather: jackets and hoods in the rain, a jacket or a coat
// in the fog, coats, toques, scarves, gloves and boots in the snow.
import { sceneryHash as hash01 } from "../map/scenery-hash.js";

const SKIN = [0xffdfc4, 0xf3cfb0, 0xe8b893, 0xdca47c, 0xcf9468, 0xb87a50, 0x9c6240, 0x7f4e32, 0x633c27, 0x4c2e1f];
const DARK_HAIR = [0x15110f, 0x1e1613, 0x2a1b14, 0x3a261a];
const FAIR_HAIR = [0x3a261a, 0x5b3b24, 0x7a5230, 0xa57a48, 0xc9a469, 0x8a3f1f, 0x2a1b14];
const GREY_HAIR = [0x8d8b88, 0xb9b6b1, 0xdcd9d3, 0x6f6c69];
const HEADSCARVES = [0x2f3b52, 0x7c4a5b, 0x3f5e57, 0xb9a78c, 0x1f2024, 0x8b6f9b];
const TURBANS = [0x1f3a6b, 0x8a2433, 0xc8741e, 0x20242b, 0x2f5d4a];

// Tops, coats and trousers, most of them quiet, a few bright (each list is drawn from evenly).
const SHIRTS = [
  0xe9e7e1, 0xd9dde2, 0x9fb4c8, 0x35516f, 0x7f2f35, 0x3e5c4b, 0xc28e3a, 0x55585d, 0xb7684b, 0x6b5b86, 0xcfa3a0,
];
const KNITS = [0x8c4a3c, 0x40566b, 0xc9b79c, 0x5c6f58, 0x6d3b52, 0x9a9fa6, 0xc77f35, 0x2f3d55];
const JACKETS = [
  0x2e4057, 0x4b5320, 0x6e3b2c, 0x3a3f47, 0x8a7a5e, 0x35605a, 0x9c3b34, 0x5b6b80, 0xb58b4c, 0x26303c, 0x7a8791,
];
// (no white or pale grey coats: their wearers would vanish against the snow)
const COATS = [0x7c6248, 0x2f3947, 0x5c5f66, 0x7b2f38, 0xa38b6d, 0x3f5a52, 0x24282f, 0x7d2f4a, 0x4a4f7a];
const PARKAS = [0x31435c, 0xa63a2f, 0x3d5a4a, 0x6b7078, 0xc7832b, 0x23272d, 0x2d6f8f, 0x7a3e63, 0xb8452f];
// (nor any raincoat or umbrella as light as a wet street, but for a yellow one)
const RAINWEAR = [0xe0b42c, 0x1f5483, 0x264a3a, 0xa33c2b, 0x1f3357, 0x23282f, 0x6a2a4a];
const DENIM = [0x2c3e58, 0x3f5878, 0x1f2a3c, 0x6d84a0];
const TROUSERS = [0x24272d, 0x8d7b60, 0x4a4e55, 0x5a5f4c, 0x343b48, 0x6d5a48];
const BRIGHT = [0xd9483b, 0x2f8fd0, 0xf0b429, 0x3aa776, 0xe07aa8, 0x7a5cc7, 0xf07c35, 0x35b0b8];
// Cyclists dress to be seen, over dark tights or trousers.
const RIDER_LEGS = [0x1c1f26, 0x24272d, 0x1f2a3c, 0x343b48, 0x2c3e58, 0x3a2f33];
const SHOES = [0xe9e7e2, 0x23252a, 0x5a3b27, 0x7a7f87, 0x2a2c31, 0xc9c5bb, 0x2f4668, 0x3f3029, 0x8c2f2f];
const BOOTS = [0x4a3324, 0x1f2126, 0x6b5136, 0x3a4048];
const WARM_HATS = [0x8c1d24, 0x27406b, 0x2f4f3a, 0xd7d2c4, 0x3b3f46, 0xc76b1e, 0x6d3b6b, 0x4d8aa5];
const PACKS = [0x23262b, 0x7a2f33, 0x2f4f78, 0x445a40, 0x8a6b3e, 0x5b5f68];
const HARD_HATS = [0xf4f4f0, 0xf2a20c, 0xe8d31c];
const UMBRELLAS = [0x1d2026, 0x24426f, 0x8c2430, 0x2f6048, 0x5d437c, 0xd3a72c, 0xc4452f, 0x3f8199];
const BAGS = [0xb58d5c, 0xe6e0d2, 0x31604a, 0x8c2430, 0x23262b];
const HI_VIS = 0xd6f21c;

// What a person carries, seeded by their look: a phone (about one adult in five), a shopping bag (one in
// seven), a skirt or dress (one in five), a cane (one in twenty-five). Workers carry nothing.
export function carriedOf(look, { child = false, worker = false } = {}) {
  if (worker) return { phone: false, bag: false, skirt: false, cane: false };
  const r = (i) => hash01(String(look), i);
  // (the cane goes in the right hand, where a phone would be)
  const cane = !child && r(24) < 0.04;
  return {
    phone: !child && !cane && r(21) < 0.2,
    bag: !child && r(22) < 0.14,
    skirt: r(23) < (child ? 0.12 : 0.2),
    cane,
  };
}

// What a person wears on their head on a dry day: a knitted toque, a ball cap, or nothing.
export function headwearOf(look) {
  const r = hash01(String(look), 16);
  return r < 0.13 ? "toque" : r < 0.27 ? "cap" : null;
}

// A colour with a fifth of its strength washed out.
function quiet(hex) {
  const parts = [hex >> 16, (hex >> 8) & 255, hex & 255];
  const grey = 0.3 * parts[0] + 0.59 * parts[1] + 0.11 * parts[2];
  return parts.reduce((sum, v) => sum * 256 + Math.round(v + 0.22 * (grey - v)), 0);
}

// `size` scales the whole person (1 is 1.82 m tall), `build` their breadth and `femme` the shape
// (0 square shoulders to 1 a waist and hips). `belly` controls the abdomen and `stoop` the forward lean.
export function personTraits(look, { child = false, worker = false, helmet = false } = {}) {
  const r = (i) => hash01(String(look), i);
  const pick = (list, i) => list[Math.floor(r(i) * list.length)];
  const extras = carriedOf(look, { child, worker: worker || helmet });
  const femme = extras.skirt ? 0.75 + 0.25 * r(31) : r(30) < 0.45 ? 0.6 + 0.4 * r(31) : 0.25 * r(31);
  const woman = femme > 0.5;
  const age = child ? "child" : extras.cane || r(32) < 0.13 ? "old" : r(32) < 0.27 ? "teen" : "adult";
  const build = 0.92 + 0.2 * r(7);
  const size = child ? 0.64 + r(5) * 0.13 : (woman ? 0.875 : 0.94) + r(5) * 0.1 - (age === "old" ? 0.02 : 0);
  const tone = Math.floor(r(1) * SKIN.length);
  const old = age === "old";
  const hair = old ? pick(GREY_HAIR, 4) : pick(tone < 4 ? FAIR_HAIR : DARK_HAIR, 4);
  // (a headscarf or a turban, whatever the weather, under a hard hat or a helmet neither)
  const faith = worker || helmet || child ? 1 : r(33);
  const cover = woman && faith < 0.07 ? "headscarf" : !woman && faith < 0.05 ? "turban" : null;
  const style = r(8);
  const cut =
    woman || (child && style > 0.5)
      ? old
        ? style < 0.6
          ? "crop"
          : "bob"
        : ["long", "long", "ponytail", "bob", "bun", "ponytail", "curls", "crop"][Math.floor(style * 8)]
      : old && style < 0.55
        ? "receding"
        : ["short", "short", "crop", "curls", "parted", "parted", "shaved", "long"][Math.floor(style * 8)];
  return {
    look: String(look),
    child,
    worker,
    helmet,
    age,
    old,
    femme: child ? 0.3 : femme,
    woman,
    build: child ? 0.94 + 0.12 * r(7) : build,
    belly: child ? 0.3 : old ? 0.35 + 0.5 * r(34) : r(34) ** 3,
    size,
    stoop: old ? 0.09 + 0.1 * r(35) : 0.02 * r(35),
    // (how long their steps are for their height)
    step: old ? 0.8 : child ? 0.96 : 0.93 + 0.1 * r(36),
    skin: SKIN[tone],
    tone,
    hair: hair,
    cut: cover ? "covered" : cut,
    cover,
    coverColor: cover === "turban" ? pick(TURBANS, 37) : pick(HEADSCARVES, 37),
    beard: !woman && !child && age !== "teen" && r(38) < 0.32 ? (r(39) < 0.4 ? "full" : "short") : null,
    glasses: r(40) < (old ? 0.6 : 0.22),
    // how they wait: hands in pockets, arms crossed, hands together, or arms at their sides
    wait: child ? "fidget" : r(41) < 0.3 ? "pockets" : r(41) < 0.45 ? "crossed" : r(41) < 0.62 ? "clasped" : "sides",
    carries: !extras.cane && !extras.phone && r(14) < 0.7,
    idle: r(15) * Math.PI * 2,
    extras,
  };
}

// The clothes for a season: "dry", "rain", "fog" or "snow".
//   top: { cut: tee | shirt | hoodie | jacket | coat | puffer | raincoat | vest, color, inner, hem (m) }
//   legs: { cut: trousers | shorts | bare | tights, color, fabric }   skirt: { color, hem } or null
//   feet: { cut: shoes | boots, color }   head: toque | cap | hardhat | hood | null
export function outfitFor(traits, season = "dry", { hardHat = false, seated = false, police = false } = {}) {
  const { look, child, worker, helmet, old, extras, cover } = traits;
  const r = (i) => hash01(look, i);
  const pick = (list, i) => list[Math.floor(r(i) * list.length)];
  const wet = season === "rain",
    cold = season === "snow",
    raw = season === "fog"; // (nobody walks a foggy street in a T-shirt)
  const lively = child || r(50) < (helmet ? 0.65 : 0.07);
  const denim = r(51) < 0.5;
  const out = {
    season,
    top: null,
    legs: { cut: "trousers", color: denim ? pick(DENIM, 3) : pick(TROUSERS, 3), fabric: denim ? "denim" : "cloth" },
    skirt: null,
    feet: { cut: "shoes", color: pick(SHOES, 6), sole: r(52) < 0.6 ? 0xdedcd5 : 0x2b2d31 },
    head: hardHat ? "hardhat" : worker || helmet || cover ? null : headwearOf(look),
    hatColor: lively ? pick(BRIGHT, 17) : pick(WARM_HATS, 17),
    hardHat: pick(HARD_HATS, 18),
    scarf: null,
    gloves: null,
    pack: null,
    strap: null,
    reflective: r(53) < 0.3,
    umbrella: pick(UMBRELLAS, 13),
    bag: pick(BAGS, 20),
  };
  if (worker) {
    out.top = {
      cut: "vest",
      color: HI_VIS,
      inner: cold ? 0x2a3140 : pick([0x243d5b, 0x3a3f47, 0x4a4034], 2),
      hem: 0.9,
    };
    out.legs = { cut: "trousers", color: pick([0x27303f, 0x3b3a35, 0x2f3338], 3), fabric: "cloth" };
    out.feet = { cut: "boots", color: pick([0x8a5a2c, 0x3a2a1c], 6), sole: 0x26272a };
    if (cold || wet) out.gloves = 0x3a3428;
    if (cold && !hardHat) out.head = "toque";
    if (police) {
      out.top.inner = out.legs.color = out.hatColor = 0x1b2436;
      out.feet.color = 0x16171a;
      out.gloves = 0xf2f2ec;
      out.head = "police";
    }
    return out;
  }
  const inner = lively ? pick(BRIGHT, 2) : pick(SHIRTS, 2);
  const kind = r(10);
  if (cold) {
    const parka = child || kind < 0.6;
    out.top = parka
      ? { cut: "puffer", color: pick(lively ? BRIGHT : PARKAS, 54), hem: kind < 0.3 && !child && !helmet ? 0.72 : 0.84 }
      : {
          cut: "coat",
          color: pick(COATS, 54),
          inner: pick(KNITS, 2),
          hem: helmet || seated ? 0.84 : 0.6 + 0.14 * r(55),
        };
    out.top.fur = parka && r(56) < 0.35;
    out.feet = { cut: "boots", color: pick(BOOTS, 6), sole: 0x2b2a28 };
    out.gloves = lively ? pick(BRIGHT, 57) : pick(BOOTS, 57);
    if (!helmet && !cover) out.head = r(16) < 0.62 || child ? "toque" : out.top.cut === "puffer" ? "hood" : null;
    if (r(58) < 0.5) out.scarf = pick(WARM_HATS, 59);
    if (child) out.legs = { cut: "trousers", color: pick([0x2b3446, 0x4a3050, 0x2f4b46], 3), fabric: "shell" };
  } else if (wet) {
    const slicker = child || kind < 0.5 || !traits.carries;
    out.top = slicker
      ? {
          cut: "raincoat",
          color: child ? pick([0xe8b923, 0xe0583f, 0x3a8fc4], 54) : pick(helmet && lively ? BRIGHT : RAINWEAR, 54),
          hem: child ? 0.68 : 0.76,
        }
      : { cut: "coat", color: pick(COATS, 54), inner, hem: 0.62 + 0.16 * r(55) };
    if (helmet || seated) out.top.hem = 0.86;
    // (under an umbrella the hood stays down)
    if (slicker && !traits.carries && !helmet && !cover) out.head = "hood";
    if (child || r(60) < 0.3)
      out.feet = {
        cut: "boots",
        color: child ? pick(BRIGHT, 6) : pick([0x2f4a3c, 0x23262b, 0x27406b], 6),
        sole: 0x2b2d31,
        rubber: true,
      };
  } else {
    const cut = raw
      ? kind < 0.6
        ? "jacket"
        : "coat"
      : kind < 0.24
        ? "tee"
        : kind < 0.4
          ? "shirt"
          : kind < 0.58
            ? "hoodie"
            : kind < 0.7
              ? "knit"
              : kind < 0.9
                ? "jacket"
                : "coat";
    const color =
      cut === "jacket"
        ? pick(lively ? BRIGHT : JACKETS, 54)
        : cut === "coat"
          ? pick(COATS, 54)
          : cut === "knit"
            ? pick(KNITS, 54)
            : lively
              ? pick(BRIGHT, 54)
              : pick(SHIRTS, 54);
    out.top = {
      cut,
      color,
      inner,
      hem:
        cut === "coat"
          ? helmet || seated
            ? 0.84
            : 0.64 + 0.12 * r(55)
          : ({ tee: 0.93, shirt: 0.91, hoodie: 0.94, knit: 0.92 }[cut] ?? 0.88),
    };
    if (cut === "tee" && r(61) < 0.35) out.top.stripe = pick(SHIRTS, 62);
    if (!old && !raw && r(63) < (cut === "tee" ? 0.42 : 0.06) + (child ? 0.15 : 0) + (helmet ? 0.25 : 0))
      out.legs = { cut: "shorts", color: pick(TROUSERS, 3), fabric: "cloth" };
  }
  if (extras.skirt && !helmet && !seated) {
    // (a dress is the colour of its top)
    const dress = !cold && !wet && out.top.cut === "tee" && r(19) < 0.6;
    out.skirt = {
      color: dress ? out.top.color : pick([0x2b2f3a, 0x6d3b45, 0x36524b, 0x8a7a5e, 0x3f4c73], 19),
      hem: child ? 0.52 : 0.36 + 0.16 * r(64),
    };
    out.legs = { cut: cold || wet || r(65) < 0.5 ? "tights" : "bare", color: 0x23252b, fabric: "cloth" };
    if (out.top.cut === "coat" && out.top.hem < out.skirt.hem + 0.06) out.top.hem = out.skirt.hem + 0.06;
  }
  if (helmet) out.legs = { ...out.legs, color: pick(RIDER_LEGS, 3), fabric: "cloth" };
  else if (!child) {
    out.top.color = quiet(out.top.color);
    if (out.skirt) out.skirt.color = quiet(out.skirt.color);
  }
  if ((child && r(9) < 0.8) || (!extras.cane && r(9) < 0.24))
    out.pack = { color: lively ? pick(BRIGHT, 11) : pick(PACKS, 11), big: child || r(66) < 0.5 };
  else if (!helmet && !seated && !child && r(67) < 0.24) out.strap = pick([0x4a2f1e, 0x23252a, 0x7c5a3a, 0x5d2b30], 68);
  return out;
}
