// Pictures painted ahead. While the page fetches the map and sets up its graphics, a worker (paint-worker.js)
// paints the pictures that need no map and no canvas (paint/pictures.js PAINTERS: the walls' finish, the roofs,
// hedges, curbs, roads and sidewalks, the yards' atlas, the trees' bark and needles, the garden grass, the water
// and the lawn's blades), so that arithmetic is off the page's thread when it builds the street. Their pixels are
// the same to the byte wherever they are worked out: a texture takes the worker's copy if it has come (`painted`)
// and paints its own otherwise, so the first frame is the same either way. The lawn's blades are wanted before the
// worker can have answered, in the scene's constructor: that texture takes its pixels when they come
// (`paintedLater`), and the page waits for them before its first frame (`paintsDone`). In Node, and on a page
// that asks for nothing ahead, every texture paints its own at once.

import { PAINTERS } from "../paint/pictures.js";

// How long the page waits for a picture still to come before it paints its own (a worker that never answers).
export const PAINT_WAIT_MS = 2000;

const jobs = new Map(); // name -> { pixels (undefined while it is painted; null if it could not be), waiting, came }
let worker = null;

// Start the worker, which paints every picture of PAINTERS in their order (the order the street wants them) as
// soon as it has loaded. The page sends it nothing: a message to a worker that is still loading waits for the
// page's thread to pass it on, and that thread is setting up the graphics in one long task by then. False when
// no worker could start.
export function paintAhead({ start = startPaintWorker } = {}) {
  if (worker) return false;
  try {
    worker = start();
  } catch {
    worker = null;
    return false;
  }
  for (const name of Object.keys(PAINTERS)) {
    let settle;
    const came = new Promise((resolve) => {
      settle = resolve;
    });
    jobs.set(name, { pixels: undefined, waiting: [], came, settle });
  }
  worker.onmessage = ({ data }) => arrive(data?.name, data?.pixels ?? null);
  worker.onerror = (event) => {
    event?.preventDefault?.();
    for (const name of [...jobs.keys()]) arrive(name, null);
  };
  return true;
}

// A picture has come, or could not be painted (null): whatever waits for it takes it, or paints its own.
function arrive(name, pixels) {
  const job = jobs.get(name);
  if (!job || job.pixels !== undefined) return;
  job.pixels = pixels;
  for (const { here, use } of job.waiting.splice(0)) use(pixels || here());
  job.settle();
  if ([...jobs.values()].every((j) => j.pixels !== undefined)) {
    worker?.terminate();
    worker = null;
  }
}

// The pixels of `name` now: the worker's if they have come, otherwise `here()`'s.
export function painted(name, here) {
  return jobs.get(name)?.pixels || here();
}

// `use(pixels)` with the pixels of `name`: now if they are here or nothing paints them ahead, otherwise once the
// worker has painted them (or, if it cannot, once `here()` has), by paintsDone at the latest.
export function paintedLater(name, here, use) {
  const job = jobs.get(name);
  if (job && job.pixels === undefined) job.waiting.push({ here, use });
  else use(job?.pixels || here());
}

// The worker's pixels of `name` once they come, or null if nothing paints them ahead (the caller paints its own).
export async function paintedSoon(name, waitMs = PAINT_WAIT_MS) {
  const job = jobs.get(name);
  if (!job) return null;
  if (job.pixels === undefined) await within(job.came, waitMs);
  return job.pixels || null;
}

// Once every picture a texture waits for is in it: before the first frame. Pictures still to come after
// PAINT_WAIT_MS, and any a texture made during the wait asked for, are painted here. The worker's other pictures
// are let go: a texture made from now on paints its own.
export async function paintsDone(waitMs = PAINT_WAIT_MS) {
  const waiting = [...jobs].filter(([, job]) => job.waiting.length);
  if (waiting.length) await within(Promise.all(waiting.map(([, job]) => job.came)), waitMs);
  for (const [name, job] of jobs) if (job.pixels === undefined) arrive(name, null);
  jobs.clear();
  worker?.terminate();
  worker = null;
}

// Once `promise` settles or `ms` have passed, whichever is first (and the timer is let go either way).
async function within(promise, ms) {
  let timer;
  try {
    const passed = new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    await Promise.race([promise, passed]);
  } finally {
    clearTimeout(timer);
  }
}

// A worker has no import map, so it starts from the address the page's map gives its module: on a page whose
// modules come joined (jev/bundle.py), the joined script's copy, which the browser has kept.
function startPaintWorker() {
  return new Worker(import.meta.resolve("./paint-worker.js"), { type: "module" });
}
