// Offline drives on the machine's other cores. /bench and /arena give their drives to a few workers
// (bench/drive-worker.js), each with a simulation of its own, and take each result as the page would
// have computed it: a suite then takes about as long as its slowest drives rather than their sum, and
// the page stays free to show it. Only a drive that goes the same anywhere is handed over: by a driver
// every worker has (Rules, the cautious starter), on the lockstep clock, with no recording. A model
// driver stays on the page, because its calls are paced and paid for, and so does an agent loaded by
// hand, which no worker has.
//
// The page keeps the maps: it asks the server for each one once, as it always did, and hands a worker
// the map before the first drive it gives it there (`load`). A runner with no page to keep them leaves
// each worker to ask for its own (scripts/drive_threads.mjs).
//
// `?jobs=N` in the page's address sets how many drive at once (1: every drive on the page, as before).

import { driverKind } from "../brain/recording.js";
import { isBundledAgent } from "../brain/registry.js";

// The most workers started unasked. Each holds a map and a world of its own: a few hundred megabytes
// between them. A phone or tablet, whose browser ends a page that takes much more than a gigabyte, gets
// fewer.
const MOST = 12;
const MOST_HANDHELD = 4;

// How many workers this device has the memory for.
function room() {
  // (Chromium only: the device's gigabytes, rounded down to a power of two and never over 8)
  const gigabytes = globalThis.navigator?.deviceMemory;
  if (gigabytes > 0) return Math.max(1, Math.floor(gigabytes * 2));
  return globalThis.matchMedia?.("(pointer: coarse)")?.matches ? MOST_HANDHELD : MOST;
}
// How long a worker may take to load its modules (with `?modules=1` over a slow link it fetches each file).
const START_MS = 120_000;

export const drivesAnywhere = (brain, mode) => mode === "lockstep" && isBundledAgent(brain) && !driverKind(brain);

function askedJobs() {
  const value = new URLSearchParams(globalThis.location?.search ?? "").get("jobs");
  const jobs = value === null || value.trim() === "" ? Number.NaN : Number(value);
  return Number.isInteger(jobs) && jobs >= 1 && jobs <= 64 ? jobs : null;
}

// How many of `drives` drives to run at once here: 1 leaves them all to the page.
export function poolSize(
  drives,
  {
    cores = globalThis.navigator?.hardwareConcurrency,
    asked = askedJobs(),
    workers = typeof globalThis.Worker === "function",
    fits = room(),
  } = {},
) {
  if (!workers) return 1;
  return Math.max(1, Math.min(drives, asked ?? Math.min(Math.floor(cores) || 1, MOST, fits)));
}

// A drive worker, told who the page is. A worker has no import map, so it is started from the address
// the page's own map gives its module: on a page whose modules come joined in one script
// (jev/bundle.py), that is the script's copy, and the worker takes the script from the browser's cache,
// where the page's load left it.
function startWorker() {
  const meta = (name) => document.querySelector(`meta[name="${name}"]`);
  const worker = new Worker(import.meta.resolve("./drive-worker.js"), { type: "module" });
  worker.postMessage({ type: "hello", token: meta("jev-csrf")?.content || "", demo: !!meta("jev-demo") });
  return worker;
}

export class DrivePool {
  // `load(path)` promises the map pack a drive names (its `map`). It is asked once for each worker that
  // drives there, so it keeps what it promised.
  constructor(size, { start = startWorker, startMs = START_MS, load = null } = {}) {
    this.size = size;
    this.start = start;
    this.startMs = startMs;
    this.load = load;
    this.seats = new Set(); // a worker each: { worker, ready, job, timer, maps }
    this.queue = []; // drives no worker has taken yet
    this.given = 0;
    this.spent = false; // no more workers are started: one could not load, or the pool was stopped or closed
    this.stopped = false;
  }

  // How many drives are under way.
  get driving() {
    let count = 0;
    for (const seat of this.seats) if (seat.job) count++;
    return count;
  }

  // One drive's result: null for a drive the pool was stopped before starting. Rejects when no worker
  // can give it; the caller then drives it on the page, which also reports whatever is wrong with it.
  // `drive` is the message of bench/drive-host.js without its type and id. `onStart` hears when a
  // worker takes the drive. `weight` says how long the drive is beside the others (a route's metres).
  run(drive, { onStart = null, weight = 0 } = {}) {
    return new Promise((resolve, reject) => {
      if (this.stopped) return resolve(null);
      const message = { ...drive, type: "drive", id: this.given++ };
      this.queue.push({ message, onStart, weight, resolve, reject, tries: 0 });
      this.deal();
    });
  }

  // The next drive to hand out. The earliest one, when nothing asked for before it is under way: a page
  // reads the results in the order it asked, so the one it waits for is always being driven. Otherwise
  // the longest, so that the long drives do not start last and finish alone. Drives of one weight go in
  // the order they were asked for.
  take() {
    const queue = this.queue;
    let first = 0,
      longest = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].message.id < queue[first].message.id) first = i;
      const more = queue[i].weight - queue[longest].weight;
      if (more > 0 || (more === 0 && queue[i].message.id < queue[longest].message.id)) longest = i;
    }
    let waitedFor = true;
    for (const seat of this.seats) if (seat.job && seat.job.message.id < queue[first].message.id) waitedFor = false;
    return queue.splice(waitedFor ? first : longest, 1)[0];
  }

  deal() {
    for (const seat of this.seats) {
      if (!this.queue.length) return;
      if (seat.ready && !seat.job) this.give(seat);
    }
    let waiting = 0; // (workers still loading will each take a drive)
    for (const seat of this.seats) if (!seat.ready) waiting++;
    while (!this.spent && this.seats.size < this.size && this.queue.length > waiting++) this.seat();
    if (this.spent && !this.seats.size) this.refuse("No drive worker could start.");
  }

  // A seat's next drive, after the map it is on when this worker has not had it yet. A drive that
  // waits for its map as the pool is stopped is dropped once the map is here, as the page drops one.
  give(seat) {
    const job = this.take();
    seat.job = job;
    const path = job.message.map;
    if (!this.load || seat.maps.has(path)) return this.send(seat, job);
    const mine = () => this.seats.has(seat) && seat.job === job;
    new Promise((resolve) => resolve(this.load(path))).then(
      (pack) => {
        if (!mine()) return;
        if (this.stopped) {
          seat.job = null;
          return job.resolve(null);
        }
        seat.maps.add(path);
        seat.worker.postMessage({ type: "pack", path, pack });
        this.send(seat, job);
      },
      (error) => {
        if (!mine()) return;
        seat.job = null;
        job.reject(error);
        this.deal();
      },
    );
  }

  send(seat, job) {
    seat.worker.postMessage(job.message);
    job.onStart?.();
  }

  seat() {
    const seat = { worker: null, ready: false, job: null, timer: null, maps: new Set() };
    try {
      seat.worker = this.start();
    } catch (error) {
      this.spent = true;
      this.failure = error;
      return;
    }
    this.seats.add(seat);
    seat.timer = setTimeout(() => this.lose(seat, "A drive worker took too long to load."), this.startMs);
    seat.worker.onmessage = ({ data }) => this.hear(seat, data);
    seat.worker.onerror = (event) => {
      event?.preventDefault?.();
      this.lose(seat, event?.message || "A drive worker failed.");
    };
    seat.worker.onmessageerror = () => this.lose(seat, "A drive worker sent an unreadable reply.");
  }

  hear(seat, data) {
    if (!this.seats.has(seat)) return;
    if (data?.type === "ready") {
      clearTimeout(seat.timer);
      seat.ready = true;
      if (this.stopped) seat.worker.postMessage({ type: "stop" });
      return this.deal();
    }
    if (data?.type === "failed") return this.lose(seat, data.message);
    const job = seat.job;
    if (!job || data?.id !== job.message.id) return;
    seat.job = null;
    if (data.type === "result") job.resolve(data.result);
    else job.reject(new Error(data.message || "The drive failed in its worker."));
    this.deal();
  }

  // A worker is gone. One that never loaded means no other will; its drive, if it had one, gets one more try.
  lose(seat, message) {
    if (!this.seats.delete(seat)) return;
    clearTimeout(seat.timer);
    seat.worker.terminate();
    if (!seat.ready) this.spent = true;
    this.failure = new Error(message || "A drive worker failed.");
    const job = seat.job;
    if (job && ++job.tries < 2 && !this.stopped) this.queue.unshift(job);
    else job?.reject(this.failure);
    this.deal();
  }

  refuse(message) {
    const error = this.failure ?? new Error(message);
    for (const job of this.queue.splice(0)) job.reject(error);
  }

  // Ends the drives under way where they are (each reports a stopped result) and drops the rest.
  stop() {
    if (this.stopped) return;
    this.stopped = this.spent = true;
    for (const job of this.queue.splice(0)) job.resolve(null);
    for (const seat of this.seats) if (seat.ready) seat.worker.postMessage({ type: "stop" });
  }

  // Ends the workers. A drive still under way reports nothing: its promise resolves to null.
  close() {
    this.stopped = this.spent = true;
    for (const job of this.queue.splice(0)) job.resolve(null);
    for (const seat of this.seats) {
      clearTimeout(seat.timer);
      seat.worker.terminate();
      seat.job?.resolve(null);
    }
    this.seats.clear();
  }
}

// The results of `drives` (each what DrivePool.run takes) in their order, as { result } or, for a
// drive no worker could give, { error }: settled, so a refusal waits quietly for whoever reads it.
export const driveAll = (pool, drives, options = () => ({})) =>
  drives.map((drive, index) =>
    pool.run(drive, options(index)).then(
      (result) => ({ result }),
      (error) => ({ error }),
    ),
  );
