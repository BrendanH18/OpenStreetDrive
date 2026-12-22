// The yards planned ahead. Planning a street's gardens and parking lots (yard-plan.js) is about a second of
// arithmetic, so a worker (yard-worker.js) does it while the page builds the rest of the street. The plan is the same
// wherever it is made. Where no worker starts, one fails or one is too long about it, the parts still to come are
// null and the page plans its own yards, in slices (yards.js yardSteps).

// How long the page waits for a part, once it has nothing else to do, before it plans its own (a worker that never
// answers). A slow machine still gets its plan sooner by waiting than by starting it again.
export const YARD_WAIT_MS = 10000;

const PARTS = ["entrances", "front", "back"];

export class YardsAhead {
  constructor({ start = startYardWorker } = {}) {
    this.parts = new Map();
    for (const name of PARTS) {
      let settle;
      const came = new Promise((resolve) => {
        settle = resolve;
      });
      this.parts.set(name, { came, settle, plan: undefined });
    }
    try {
      this.worker = start();
      this.worker.onmessage = ({ data }) =>
        PARTS.includes(data?.part) ? this.arrive(data.part, data.plan) : this.stop();
      this.worker.onmessageerror = () => this.stop();
      this.worker.onerror = (event) => {
        event?.preventDefault?.();
        this.stop();
      };
    } catch {
      this.stop();
    }
  }

  // The map, as soon as the page has it and before anything has changed it, and then what the yards are planned from
  // (yards.js yardInputs).
  send(message) {
    try {
      this.worker?.postMessage(message);
    } catch {
      this.stop();
    }
  }

  arrive(name, plan) {
    const part = this.parts.get(name);
    if (part.plan !== undefined) return;
    part.plan = plan;
    part.settle();
    if ([...this.parts.values()].every((p) => p.plan !== undefined)) {
      this.worker?.terminate(); // (and its planner with it)
      this.worker = null;
    }
  }

  // A part's plan once it has come, or null if the page is to make its own.
  async part(name, waitMs = YARD_WAIT_MS) {
    const part = this.parts.get(name);
    if (part.plan === undefined) {
      const timer = setTimeout(() => this.stop(), waitMs);
      await part.came;
      clearTimeout(timer);
    }
    return part.plan;
  }

  // The same without waiting: undefined while it is still to come.
  now(name) {
    return this.parts.get(name).plan;
  }

  // Lets the plans go once they are drawn (a few megabytes of ground, which the graphics card has by then).
  clear() {
    this.stop();
    for (const part of this.parts.values()) part.plan = null;
  }

  // Nothing more comes from the worker.
  stop() {
    for (const name of PARTS) this.arrive(name, null);
  }
}

// A worker has no import map, so it starts from the address the page's map gives its module: on a page whose
// modules come joined (jev/bundle.py), the joined script's copy, which the browser has kept.
function startYardWorker() {
  return new Worker(import.meta.resolve("./yard-worker.js"), { type: "module" });
}
