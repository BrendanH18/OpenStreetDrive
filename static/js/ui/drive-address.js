// What a page's address says of the drive on it, and whether another address is a drive the open street can
// have without building it again (main.js changeDrive).
import { challengeById, challengeConfig } from "../lab/challenges.js";
import { vehicleOptions } from "../sim/vehicle-models.js";
import { parseHour, WorldClock, worldOptions } from "../sim/world-clock.js";
import { graphicsDrive } from "./graphics-drive.js";
import { readWatchReplay } from "./replay-link.js";
import { plannedTrip } from "./trip-link.js";

// What an address asks of the page rather than of the drive: only a page opened anew reads these. (The graphics
// setting is one too, but a saved choice stands in for it, so it is compared as it comes out.)
export const PAGE_PARAMS = Object.freeze(["stats", "adaptive", "touch", "units", "modules", "pseudo"]);

// The drive of an address: at most one of `challenge`, `watch` (a benchmark drive opened with Watch) and `showcase`
// (a graphics reference, given the map), and otherwise a free drive, on a `trip` planned in Explore or not.
export function readDrive(search) {
  const params = new URLSearchParams(search);
  const challenge = challengeById(params.get("challenge"));
  if (params.has("challenge") && !challenge) throw new Error("Unknown challenge.");
  if (challenge) for (const [key, value] of Object.entries(challengeConfig(challenge))) params.set(key, String(value));
  const watch = challenge ? null : readWatchReplay(params);
  const showcase = challenge || watch ? null : graphicsDrive(params);
  return {
    params,
    challenge,
    watch,
    showcase,
    garage: vehicleOptions(watch || showcase ? new URLSearchParams() : params),
    mapQuery: showcase
      ? "kitsilano"
      : challenge?.map || params.get("bbox") || params.get("map") || watch?.bbox?.join(",") || "",
    trip: challenge || watch || showcase ? null : plannedTrip(params),
  };
}

// The same for two addresses of one drive, whoever drives it and in whatever paint: its start can be used again.
// `npcs` is the traffic a drive has when its address does not say.
export function driveKey({ params, challenge, watch, garage }, npcs) {
  if (challenge) return `challenge ${challenge.id}`;
  const own = new URLSearchParams(params);
  for (const name of [...PAGE_PARAMS, "quality", "map", "bbox", "drive", "explore", "paint"]) own.delete(name);
  // (left out or spelled out, a setting is the same setting)
  const { seed, traffic, clockRate } = worldOptions(params, npcs);
  const settings = {
    seed,
    traffic,
    clock: clockRate,
    weather: params.get("weather") || "dry",
    time: new WorldClock(parseHour(params.get("time"))).hour, // (the starting hour, as the checkpoint stores it)
    weekday: Number(params.get("weekday") || 0),
    car: garage.vehicle.id,
  };
  for (const [name, value] of Object.entries(settings)) own.set(name, String(value));
  own.sort();
  return `${watch ? JSON.stringify(watch) : "drive"} ${own}`;
}

// The drive `address` asks for, if the street already open can have it; else null, and the page is opened anew.
// `here` is that page: its `path`, the `streets` its map answers to, what its own address asked of it (`page`), and
// `quality(params)`, whether it draws at the setting a new page would.
export function driveOnStreet(address, here) {
  let url, drive;
  try {
    url = new URL(address, here.path);
    if (url.origin + url.pathname !== here.path || url.searchParams.has("check") || url.searchParams.has("explore"))
      return null;
    drive = readDrive(url.search);
  } catch {
    return null; // (the page that opens says what is wrong with it)
  }
  if (!here.streets.has(drive.mapQuery)) return null;
  if (PAGE_PARAMS.some((name) => (url.searchParams.get(name) ?? null) !== (here.page[name] ?? null))) return null;
  return here.quality(url.searchParams) ? drive : null;
}
