// How each city builds its houses: what the walls are made of, how steep the roofs are and what covers them,
// and what stands at the front door. Stylised regional cues, not surveyed houses. buildings.js draws a street in
// the look city-identity.js gives its city; without one it takes PLAIN. Every choice comes from the house's key,
// so a house looks the same in every drive.
import { hash01 } from "./geo.js";

// `styles`: the share of each wall (textures.js FACADE_STYLES.house). No look has more than three, because the
// facade atlas holds only the ones its city uses.
// `hip`: the share of hipped roofs, and `pitch` their steepness against the plain one; `cover`: what lies on
// them (a "metal" roof has standing seams); `roofs`: their colours.
// `gables`: the share of gable ends shingled above the eaves, and `accents` the paint they may take.
// `porch`: the share of each porch roof (house-fronts.js PORCH_ROOFS), and `posts` of each kind of post.
// `dormers`: the share of roofs with any; `oriel`: of houses with a bay standing over the porch; `special`: of
// Vancouver specials; `flat`: of rows built up to a flat roof and a cornice, with an outside stair (`stairs`).
// `chimneys`: the share with one. `signs`: the language of its shops' (storefronts.js NAMES).
const PLAIN = Object.freeze({
  styles: { siding: 0.55, shakes: 0.25, stucco: 0.2 },
  hip: 0.4,
  pitch: 1,
  porch: { shed: 0.4, hip: 0.3, gable: 0.3 },
  posts: { square: 0.6, turned: 0.4 },
  chimneys: 0.45,
  signs: "en",
});

const SLATE = [0x55595f, 0x4c4e53, 0x666a6f, 0x5a5552];
const CLAY_BRICK = [0x8c5748, 0x7d4c40, 0x99695a, 0x70493f, 0xa98472, 0x85604f];

export const HOUSE_LOOKS = Object.freeze({
  // Vancouver: craftsman houses with broad gables, tapered posts on piers and shingled gable ends, and between
  // them a Vancouver special, low and wide with a balcony across the front.
  craftsman: {
    styles: { siding: 0.52, shakes: 0.3, stucco: 0.18 },
    hip: 0.22,
    pitch: 1.05,
    gables: 0.75,
    accents: [0x8a5f45, 0x6d7a62, 0x5e6f7c, 0xa8906a],
    porch: { gable: 0.5, shed: 0.28, hip: 0.22 },
    posts: { craftsman: 0.75, square: 0.25 },
    dormers: 0.5,
    special: 0.16,
    chimneys: 0.5,
    brackets: true,
  },
  // Victoria: painted heritage houses, a little finer in the trim.
  heritage: {
    styles: { siding: 0.68, shakes: 0.24, stucco: 0.08 },
    hip: 0.34,
    pitch: 1.12,
    gables: 0.7,
    accents: [0x8c4a3a, 0x4f6b58, 0x55708a, 0xc09a55],
    porch: { hip: 0.4, gable: 0.32, shed: 0.28 },
    posts: { turned: 0.65, craftsman: 0.35 },
    dormers: 0.5,
    oriel: 0.3,
    chimneys: 0.6,
    brackets: true,
  },
  // Toronto: narrow brick houses, a gable to the street with a bay under it, and a brick-piered porch.
  bayAndGable: {
    styles: { brick: 0.72, siding: 0.14, stucco: 0.14 },
    bricks: [0x87503f, 0x95614e, 0x784438, 0xb09168, 0x6d433a, 0xb79f7a],
    hip: 0.12,
    pitch: 1.25,
    gables: 0.6,
    accents: [0x3d3b38, 0x5a6a5c, 0x6f4a38, 0xd8cfbb],
    roofs: SLATE,
    porch: { hip: 0.45, shed: 0.35, gable: 0.2 },
    posts: { pier: 0.6, turned: 0.25, square: 0.15 },
    dormers: 0.35,
    oriel: 0.6,
    chimneys: 0.6,
  },
  // Ottawa: brick and clapboard, steep plain gables for the snow.
  capital: {
    styles: { brick: 0.5, siding: 0.32, stucco: 0.18 },
    bricks: CLAY_BRICK,
    hip: 0.25,
    pitch: 1.18,
    gables: 0.45,
    accents: [0xd9d2c2, 0x6e7b74, 0x4d5a63, 0x8a6a4c],
    porch: { shed: 0.4, gable: 0.35, hip: 0.25 },
    posts: { square: 0.45, turned: 0.35, pier: 0.2 },
    dormers: 0.4,
    oriel: 0.25,
    chimneys: 0.5,
  },
  // Montréal: brick and greystone plexes, two or three flats up to a flat roof with a cornice, each with its own
  // door and an iron stair outside up to the first floor.
  plex: {
    styles: { brick: 0.62, stone: 0.28, stucco: 0.1 },
    bricks: [0x83503f, 0x73473b, 0x966553, 0x927c66, 0x674640, 0xa88c72],
    stones: [0x9a9890, 0x8b8c8a, 0xaaa598, 0x7f8285],
    hip: 0.2,
    pitch: 1.2,
    roofs: [0x3f4448, 0x5a6d66, 0x6b3a33, 0x4c4e53],
    porch: { shed: 0.6, hip: 0.4 },
    posts: { turned: 0.5, square: 0.5 },
    dormers: 0.45,
    flat: 0.84,
    stairs: true,
    signs: "fr",
    cornices: [0x4a5a4e, 0x7a3a30, 0xd9d2c4, 0x3b4148, 0x6a7a80],
    chimneys: 0.3,
  },
  // Québec City: fieldstone and render under steep metal roofs with a row of dormers.
  quebec: {
    styles: { stone: 0.5, stucco: 0.36, siding: 0.14 },
    stones: [0xa39c8e, 0x928d84, 0xb3a994, 0x85837f],
    hip: 0.1,
    pitch: 1.5,
    cover: "metal",
    signs: "fr",
    roofs: [0x8c3a30, 0x5f7f74, 0x8b9196, 0x474c50, 0xa8493a, 0x6e8a80],
    porch: { shed: 0.6, hip: 0.4 },
    posts: { turned: 0.7, square: 0.3 },
    dormers: 0.85,
    chimneys: 0.7,
  },
  // Halifax: bright clapboard and shingle, steep gables, dormers over the front.
  maritime: {
    styles: { siding: 0.66, shakes: 0.34 },
    hip: 0.12,
    pitch: 1.22,
    gables: 0.35,
    accents: [0xf0eadb, 0x2f4a5c, 0x9a3a30, 0xd0a548],
    roofs: SLATE,
    porch: { gable: 0.45, shed: 0.35, hip: 0.2 },
    posts: { turned: 0.7, square: 0.3 },
    dormers: 0.7,
    oriel: 0.35,
    chimneys: 0.6,
  },
  // The prairie cities: bungalows and storey-and-a-half houses under low hipped roofs.
  prairie: {
    styles: { siding: 0.45, stucco: 0.4, brick: 0.15 },
    bricks: [0x9a6c56, 0xab8a6c, 0x855646, 0xb8a183],
    hip: 0.62,
    pitch: 0.78,
    gables: 0.25,
    accents: [0x8a6a4c, 0x5f6f78, 0xb7a488, 0x6d5a4a],
    porch: { hip: 0.4, shed: 0.35, gable: 0.25 },
    posts: { square: 0.7, pier: 0.3 },
    dormers: 0.2,
    chimneys: 0.4,
  },
  // Winnipeg: the same with older brick houses among them.
  redRiver: {
    styles: { brick: 0.42, siding: 0.34, stucco: 0.24 },
    bricks: [0x825042, 0xaa8763, 0x936352, 0xbba383],
    hip: 0.5,
    pitch: 1,
    gables: 0.4,
    accents: [0x6d4a3a, 0xc9b896, 0x52636b, 0x7a7a5c],
    porch: { hip: 0.5, shed: 0.3, gable: 0.2 },
    posts: { square: 0.5, pier: 0.5 },
    dormers: 0.4,
    chimneys: 0.5,
  },
});

// `name`: a key of HOUSE_LOOKS (city-identity.js CITY_STYLES `look`).
export const lookOf = (name) => ({ ...PLAIN, ...(Object.hasOwn(HOUSE_LOOKS, name) ? HOUSE_LOOKS[name] : null) });

// Pick from { name: weight } or ordered [value, weight] pairs that preserve numeric values.
export function pick(shares, key, salt) {
  const entries = Array.isArray(shares) ? shares : Object.entries(shares);
  let r = hash01(key, salt) * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [name, w] of entries) if ((r -= w) < 0) return name;
  return entries.at(-1)[0];
}
export const chance = (share, key, salt) => hash01(key, salt) < (share ?? 0);
