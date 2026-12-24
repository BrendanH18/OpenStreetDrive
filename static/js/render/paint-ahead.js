// Pictures painted ahead. While the page fetches the map and sets up its graphics, a worker (paint-worker.js)
// paints the pictures that need no map and no canvas (paint/pictures.js PAINTERS: the walls' finish, the roofs,
// hedges, curbs, roads and sidewalks, the yards' atlas, the trees' bark and leaves, the garden grass, the water
// and the lawn's blades), so that arithmetic is off the page's thread when it builds the street. Their pixels are
// the same to the byte wherever they are worked out: a texture takes the worker's copy if it has come (`painted`)
// and paints its own otherwise, so the first frame is the same either way. The lawn's blades are wanted before the
// worker can have answered, in the scene's constructor: that texture takes its pixels when they come
// (`paintedLater`), and the page waits for them before its first frame (`paintsDone`). In Node, and on a page
// that asks for nothing ahead, every texture paints its own at once.
//
// After its pictures the worker makes shapes the page asks for by name (`makeAhead`, shape-makers.js), which are
// taken in the same way. Once it has made all it was asked for, a fresh one (shape-worker.js) waits in its place for
// the people, who are known only once the world is: a worker keeps what it has grown to use, and the page is about to
// use the most it ever does. `shapesDone` ends that one.

import { PAINTERS } from "../paint/pictures.js";

// How long the page waits for a picture still to come before it paints its own (a worker that never answers).
export const PAINT_WAIT_MS = 2000;

// name -> { picture, made (undefined while it is being made; null if it could not be), waiting, came }
const jobs = new Map();
let worker = null;
let shaping = false; // whether the page asks for shapes too
let next = null; // starts the worker to take the place of the first

function expect(name, picture) {
  let settle;
  const came = new Promise((resolve) => {
    settle = resolve;
  });
  jobs.set(name, { picture, made: undefined, waiting: [], came, settle });
}

// Start the worker, which paints every picture of PAINTERS in their order (the order the street wants them) as
// soon as it has loaded. Painting starts without waiting for shape orders, which may be held up while the
// page's thread sets up the graphics. Returns false when no worker could start.
export function paintAhead({ start = startPaintWorker, startNext = startShapeWorker } = {}) {
  if (worker || !hire(start)) return false;
  next = startNext;
  for (const name of Object.keys(PAINTERS)) expect(name, true);
  return true;
}

function hire(start) {
  try {
    worker = start();
  } catch {
    worker = null;
    return false;
  }
  worker.onmessage = ({ data }) => arrive(data?.name, data?.made ?? null);
  worker.onerror = (event) => {
    event?.preventDefault?.();
    shaping = false; // (another would do no better)
    for (const name of [...jobs.keys()]) arrive(name, null);
    stopWhenIdle();
  };
  return true;
}

// Have the worker make shapes too, once its pictures are painted: `orders` are { name, maker, args }, a maker of
// shape-makers.js and what to give it. (These messages may wait for the page's thread; the pictures take longer.)
export function makeAhead(orders) {
  if (!worker) return;
  shaping = true;
  const asked = [];
  for (const order of orders) {
    if (jobs.has(order.name)) continue;
    expect(order.name, false);
    asked.push(order);
  }
  if (asked.length) worker.postMessage(asked);
}

// A picture or a shape has come, or could not be made (null): whatever waits for it takes it, or paints its own.
function arrive(name, made) {
  const job = jobs.get(name);
  if (!job || job.made !== undefined) return;
  job.made = made;
  for (const { here, use } of job.waiting.splice(0)) use(made || here());
  job.settle();
  stopWhenIdle();
}

function stopWhenIdle() {
  if ([...jobs.values()].some((job) => job.made === undefined)) return;
  if (shaping && !next) return; // (it stays for more)
  worker?.terminate();
  worker = null;
  const start = next;
  next = null;
  if (shaping) hire(start);
}

// The pixels (or the shapes) of `name` now: the worker's if they have come, otherwise `here()`'s.
export function painted(name, here) {
  return jobs.get(name)?.made || here();
}

// The same for whoever copies them out and is done: they are not kept for anyone else.
export function paintedOnce(name, here) {
  const pixels = painted(name, here),
    job = jobs.get(name);
  if (job?.made) job.made = null;
  return pixels;
}

// `use(pixels)` with the pixels of `name`: now if they are here or nothing paints them ahead, otherwise once the
// worker has painted them (or, if it cannot, once `here()` has), by paintsDone at the latest.
export function paintedLater(name, here, use) {
  const job = jobs.get(name);
  if (job && job.made === undefined) job.waiting.push({ here, use });
  else use(job?.made || here());
}

// The worker's pixels of `name` once they come, or null if nothing paints them ahead (the caller paints its own).
export async function paintedSoon(name, waitMs = PAINT_WAIT_MS) {
  const job = jobs.get(name);
  if (!job) return null;
  if (job.made === undefined) await within(job.came, waitMs);
  return job.made || null;
}

// Once every picture a texture waits for is in it: before the first frame. Pictures still to come after
// PAINT_WAIT_MS, and any a texture made during the wait asked for, are painted here. The worker's other pictures
// are let go: a texture made from now on paints its own. It goes on with the shapes it still has to make, and stays for
// the people if it is still at them.
export async function paintsDone(waitMs = PAINT_WAIT_MS) {
  const waiting = [...jobs].filter(([, job]) => job.waiting.length);
  if (waiting.length) await within(Promise.all(waiting.map(([, job]) => job.came)), waitMs);
  next = null;
  letGo((job) => job.picture);
}

// Once the street has all its shapes: those nobody took go, and the worker with them.
export function shapesDone() {
  shaping = false;
  letGo(() => true);
}

function letGo(which) {
  for (const [name, job] of jobs) {
    if (!which(job)) continue;
    if (job.made === undefined) arrive(name, null);
    jobs.delete(name);
  }
  stopWhenIdle();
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
function startShapeWorker() {
  return new Worker(import.meta.resolve("./shape-worker.js"), { type: "module" });
}
