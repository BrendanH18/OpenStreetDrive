// The City life page's switches: their groups, labels, what each one does, the presets and the filter.
// Pure code, checked under Node (scripts/test_k2_hud-ui_settings.mjs); ui/city-life.js draws the page.

// Readable names for free-drive switches the core list in ui/hud.js does not name.
export const SWITCH_LABELS = Object.freeze({
  vans: "Double-parked vans",
  calming: "Traffic calming",
  collection: "Garbage trucks",
  contraflow: "Contraflow cyclists",
  redrunners: "Red-light runners",
  sunglare: "Sun glare",
  driveways: "Driveway reversers",
  potholes: "Potholes",
  balls: "Ball, then a child",
  geese: "Geese crossing",
  tailgaters: "Tailgaters",
  ice: "Black ice",
  snowbanks: "Snowbanks",
  puddles: "Puddles and splashes",
  parkers: "Traffic parking",
  roadclosures: "Road closures",
  officers: "Police officers directing traffic",
});

// What a switch brings to the street, in a sentence. Each says when or where it can happen if that is not
// anywhere, any time.
export const SWITCH_HELP = Object.freeze({
  buses: "City buses run their routes, stop for riders and pull out again.",
  streetcars: "Streetcars stop in their lane while riders cross to the kerb. Only in The Annex.",
  trains: "A heritage streetcar runs the old line and rings its way over each crossing. Only in Old Strathcona.",
  schoolbuses: "Yellow buses stop with red lights flashing, and everyone waits. From 7:00 to 17:00.",
  emergency: "Ambulances, fire trucks and police come through with sirens. Pull over and let them by.",
  plows: "While it snows, slow plows clear the main streets. Stay well back.",
  collection: "By day a garbage truck works the quiet streets, stopping every few doors.",
  vans: "Delivery vans stop in the lane, so you wait for a gap and go round.",
  scramble: "Some signals stop all traffic while people cross every way, corner to corner.",
  nightflash: "Late at night some signals only flash: red means stop, amber means take care.",
  outages: "Now and then a signal goes dark, and the junction becomes an all-way stop.",
  leftonred: "From a one-way street on to another, you may turn left on red after stopping.",
  redturnsigns: "Some corners have a sign against turning on red.",
  amberlights: "Amber means stop if you can do it safely, and keep going if you cannot.",
  restrictions: "The no-left, no-right and no-U-turn signs of the real streets apply.",
  buslanes: "Bus lanes keep their real hours, and other traffic stays out.",
  hazards: "Someone may step out from behind a parked car or van.",
  pxo: "At crossovers, wait until people are right across the road. Toronto and Ottawa.",
  guards: "By a school, a guard with a stop paddle walks children across. Montréal and Halifax.",
  officers: "At some junctions a police officer directs traffic, whatever the lights say.",
  cyclistpass: "A cyclist in your lane needs a full metre, so you wait until the other side is clear.",
  contraflow: "On some one-way streets, bicycles may come towards you.",
  balls: "On quiet streets by day a ball may roll out between parked cars, with a child after it.",
  geese: "By day, near parks and water, a line of geese may walk across the road.",
  workzones: "A crew closes one lane, and flaggers take turns letting each side through.",
  closures: "Cones close the kerb lane, and two lanes take turns to merge into one.",
  roadclosures: "A block on your route may close for an event, with a detour round it.",
  roadside: "Tow trucks and police stop at the roadside with lights flashing. Slow down and move over.",
  calming: "Speed humps and raised crossings stand where the real streets have them.",
  potholes: "Some lanes have potholes worth slowing for or steering round.",
  ice: "In snow, black ice can hide on the road, on bridges first.",
  snowbanks: "Ploughed snow narrows the side streets to one car at a time. Only when the drive starts in snow.",
  puddles: "In rain, deep water by the kerb soaks anyone you pass too fast.",
  sunglare: "With the sun low ahead, signals and people are harder to see.",
  highbeams: "On dark streets drivers use high beams, and dip them for each other.",
  tailgaters: "Now and then a driver follows too close behind you.",
  redrunners: "Once in a while a driver runs a light that has just turned red.",
  parkers: "A car ahead may stop and back into a parking space.",
  driveways: "Cars back out of driveways into the street.",
  followingdistance: "Everyone leaves a longer gap when the road is slippery.",
  park: "At the destination, autopilot backs into a space at the kerb.",
});

// Ordinary traffic and the rules of the road, with nothing to surprise anyone: what every preset but
// "Everything" starts from.
const ORDINARY = [
  "buses",
  "streetcars",
  "trains",
  "schoolbuses",
  "plows",
  "scramble",
  "leftonred",
  "redturnsigns",
  "amberlights",
  "restrictions",
  "buslanes",
  "pxo",
  "guards",
  "cyclistpass",
  "contraflow",
  "calming",
  "highbeams",
  "followingdistance",
  "park",
];

// Sets of switches to choose at once. `suits` is the weather or the hours a preset shows itself in: the
// page offers to change to them.
export const CITY_PRESETS = Object.freeze([
  { id: "everything", name: "Everything", help: "All that a city can do.", flags: null },
  { id: "quiet", name: "Quiet streets", help: "Ordinary traffic, no surprises.", flags: ORDINARY },
  {
    id: "school",
    name: "School run",
    help: "Children, guards and yellow buses.",
    flags: [...ORDINARY, "hazards", "balls", "driveways", "parkers", "vans", "collection"],
    suits: { from: 8, to: 17, time: "08:15", offer: "School buses and guards are out by day.", action: "Set 8:15" },
  },
  {
    id: "works",
    name: "Road works",
    help: "Cones, detours and dark signals.",
    flags: [...ORDINARY, "workzones", "closures", "roadclosures", "roadside", "potholes", "outages", "officers"],
  },
  {
    id: "winter",
    name: "Winter hazards",
    help: "Ice, snowbanks and plows.",
    flags: [...ORDINARY, "ice", "snowbanks", "potholes", "outages", "emergency"],
    suits: { weather: "snow", offer: "This one needs snow on the ground.", action: "Make it snow" },
  },
  {
    id: "late",
    name: "After dark",
    help: "Flashing signals and risky drivers.",
    flags: [...ORDINARY, "nightflash", "redrunners", "tailgaters", "emergency", "roadside", "hazards", "officers"],
    suits: { from: 23, to: 5, time: "23:30", offer: "This one comes out late at night.", action: "Set 23:30" },
  },
]);

// Which of `flags` a preset turns on.
export function presetFlags(preset, flags) {
  return preset.flags ? flags.filter((flag) => preset.flags.includes(flag)) : [...flags];
}

// The preset that the switches now make, or null for a mix of one's own.
export function presetOf(on, flags) {
  const chosen = new Set(on);
  return (
    CITY_PRESETS.find((preset) => {
      const wanted = presetFlags(preset, flags);
      return wanted.length === chosen.size && wanted.every((flag) => chosen.has(flag));
    }) ?? null
  );
}

// Whether the world's weather and hour already show a preset off.
export function presetSuits({ suits } = {}, { weather = "dry", hour = 12 } = {}) {
  if (!suits) return true;
  if (suits.weather) return weather === suits.weather;
  return suits.from < suits.to ? hour >= suits.from && hour < suits.to : hour >= suits.from || hour < suits.to;
}

// Groups in the order the page lists them; a switch no group names goes under More.
export const FEATURE_GROUPS = Object.freeze([
  {
    id: "vehicles",
    title: "Transit and service vehicles",
    flags: ["buses", "streetcars", "trains", "schoolbuses", "emergency", "plows", "collection", "vans"],
  },
  {
    id: "signals",
    title: "Signals, signs and lanes",
    flags: [
      "scramble",
      "nightflash",
      "outages",
      "leftonred",
      "redturnsigns",
      "amberlights",
      "restrictions",
      "buslanes",
    ],
  },
  {
    id: "people",
    title: "People, cyclists and animals",
    flags: ["hazards", "pxo", "guards", "officers", "cyclistpass", "contraflow", "balls", "geese"],
  },
  {
    id: "works",
    title: "Road works and closures",
    flags: ["workzones", "closures", "roadclosures", "roadside", "calming", "potholes"],
  },
  { id: "weather", title: "Weather and light", flags: ["ice", "snowbanks", "puddles", "sunglare", "highbeams"] },
  {
    id: "drivers",
    title: "Other drivers and parking",
    flags: ["tailgaters", "redrunners", "parkers", "driveways", "followingdistance", "park"],
  },
]);

// [{ id, title, items: [[flag, label], …] }] in FEATURE_GROUPS order, each group's switches in the order
// the switch list gives them; groups with no switch are left out.
export function groupSwitches(switches) {
  const byFlag = new Map(FEATURE_GROUPS.flatMap((group) => group.flags.map((flag) => [flag, group.id])));
  const groups = [...FEATURE_GROUPS, { id: "more", title: "More", flags: [] }].map((group) => ({
    id: group.id,
    title: group.title,
    items: [],
  }));
  const find = (id) => groups.find((group) => group.id === id);
  for (const [flag, label] of switches) find(byFlag.get(flag) ?? "more").items.push([flag, label]);
  return groups.filter((group) => group.items.length);
}

// Whether a switch matches the filter box: every word, ignoring case, appears in its label, its URL
// flag or its group's title.
export function switchMatches(query, ...texts) {
  const words = String(query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return true;
  const haystack = texts.join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// A switch's tooltip: the query flag that turns its feature off in a free-drive link.
export function switchTip(flag) {
  return `Link flag: ?${flag}=0 turns this off`;
}

// "3 of 8", or "all 8" / "none of 8" at the ends.
export function groupCount(enabled, total) {
  if (enabled === total) return `all ${total}`;
  if (enabled === 0) return `none of ${total}`;
  return `${enabled} of ${total}`;
}
