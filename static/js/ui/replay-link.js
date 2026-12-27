import { isHeldoutRun } from "../bench/heldout.js";
import { driverKind } from "../brain/recording.js";

// Watch keeps one scenario in this browser. A later Watch expires the earlier link.
const WATCH_KEY = "jev-fsd-replay";

export function saveWatchReplay(replay, storage = globalThis.localStorage) {
  const watchId = crypto.randomUUID();
  storage.setItem(WATCH_KEY, JSON.stringify({ ...replay, watchId }));
  return watchId;
}

export function readWatchReplay(params, storage = undefined) {
  if (!params.has("replay")) return null;
  let raw;
  try {
    raw = (storage ?? globalThis.localStorage)?.getItem(WATCH_KEY);
  } catch {
    throw new Error("Browser storage is unavailable. Open Watch from the benchmark in a window with storage enabled.");
  }
  if (!raw) throw new Error("This watch link has no saved drive. Open Watch from the benchmark again in this browser.");
  let replay;
  try {
    replay = JSON.parse(raw);
  } catch {
    throw new Error("The saved benchmark drive is unreadable. Open Watch from the benchmark again.");
  }
  const { start, route } = replay?.scenario ?? {};
  if (
    typeof start?.edge !== "string" ||
    !start.edge ||
    !Number.isFinite(start.s) ||
    !Number.isInteger(start.lane) ||
    !Array.isArray(route?.edges) ||
    !Array.isArray(route.polyline) ||
    route.polyline.length === 0 ||
    !route.polyline.every((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
  )
    throw new Error("The saved benchmark drive is incomplete. Run the benchmark and open Watch again.");
  // Legacy replay=1 links can still open their original untagged storage format.
  const { watchId = "1", ...drive } = replay;
  if (params.get("replay") !== watchId)
    throw new Error("This watch link has expired. Open Watch for this drive from the benchmark again.");
  // Older links can predate the checks on the Watch button. The simulator has no answer tape.
  if (driverKind(drive.brain))
    throw new Error("Watch cannot start a model driver. Replay the recording on the benchmark page.");
  if (isHeldoutRun({ config: drive, results: [drive.scenario] })) throw new Error("Held-out routes cannot be watched.");
  return drive;
}
