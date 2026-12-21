// Node 22: node --experimental-default-type=module scripts/test_checkpoint_sharing.mjs
// The rewind recorder's copies (static/js/lab/checkpoint-copier.js): each is what cloneState makes of the same
// state, though it keeps the parts of the copy before that have not changed; nothing that happens later alters
// one that is stored; and rewinding to one, twice, drives on exactly as the drive did from there.
import assert, { same } from "./safe_assert.mjs";
import { CheckpointCopier } from "../static/js/lab/checkpoint-copier.js";
import { cloneState, DriveRecorder } from "../static/js/lab/recorder.js";
import { DriveScore } from "../static/js/sim/drive-score.js";
import { worldDigest } from "../static/js/sim/determinism.js";
import { stepWorld } from "../static/js/sim/step.js";
import { WorldClock } from "../static/js/sim/world-clock.js";
import { rng } from "../static/js/common.js";
import { drive as cityDrive } from "./k2_sim_brain_fixture.mjs";

const held = (value) => value !== null && (typeof value === "object" || typeof value === "function");

// Where two object graphs first differ, in shape, values, key order, kinds of property or which references
// are to the same object, as text; null when they are alike. `shared`: objects both must hold themselves.
function difference(a, b, shared = new Set()) {
  const there = new Map([[a, b]]),
    back = new Map([[b, a]]),
    queue = [[a, b, "root"]];
  let problem = null;
  const meet = (x, y, path) => {
    if (problem) return;
    if (!held(x) || !held(y) || shared.has(x)) {
      if (!Object.is(x, y))
        problem = `${path}: ${held(x) ? "an object" : String(x)} / ${held(y) ? "an object" : String(y)}`;
      return;
    }
    if (there.has(x) || back.has(y)) {
      if (there.get(x) !== y || back.get(y) !== x) problem = `${path}: not the same object as before`;
      return;
    }
    there.set(x, y);
    back.set(y, x);
    queue.push([x, y, path]);
  };
  for (let i = 0; i < queue.length && !problem; i++) {
    const [x, y, path] = queue[i];
    if (Object.getPrototypeOf(x) !== Object.getPrototypeOf(y)) return `${path}: prototype`;
    if (typeof x === "function") {
      if (x !== y && x.getState?.() !== y.getState?.()) return `${path}: random stream`;
      continue;
    }
    if (x instanceof Map || x instanceof Set) {
      const p = [...x.entries()].flat(),
        q = [...y.entries()].flat();
      if (p.length !== q.length) return `${path}: size`;
      for (let k = 0; k < p.length; k++) meet(p[k], q[k], `${path}{${k >> 1}}`);
      continue;
    }
    if (x.length !== y.length) return `${path}: length`;
    const keys = Object.keys(x);
    if (keys.join("\n") !== Object.keys(y).join("\n")) return `${path}: keys`;
    for (const key of keys) {
      const p = Object.getOwnPropertyDescriptor(x, key),
        q = Object.getOwnPropertyDescriptor(y, key);
      if (p.get !== q.get || p.set !== q.set) return `${path}.${key}: getter`;
      if (!p.get && !p.set) meet(p.value, q.value, `${path}.${key}`);
    }
  }
  return problem;
}

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

// (an array with nothing at all at `at`, not even undefined)
function withHole(list, at) {
  delete list[at];
  return list;
}

await test("the comparison used here tells graphs apart", () => {
  const loop = () => {
    const a = { n: 0, list: withHole([1, 2, 3], 1) };
    a.self = a;
    return a;
  };
  same(difference(loop(), loop()), null);
  for (const edit of [
    (a) => (a.n = -0),
    (a) => (a.list[1] = undefined),
    (a) => (a.self = loop()),
    (a) => Object.setPrototypeOf(a, null),
    (a) => {
      delete a.n;
      a.n = 0;
    },
    (a) => Object.defineProperty(a, "n", { get: () => 0, enumerable: true, configurable: true }),
  ]) {
    const a = loop();
    edit(a);
    assert.ok(difference(loop(), a), String(edit));
  }
});

await test("an unchanged part keeps its copy, and a changed one takes a new one with all that holds it", () => {
  const copier = new CheckpointCopier(),
    shared = new Set();
  const bay = { car: null },
    car = { x: 1, bay },
    other = { x: 2 };
  bay.car = car; // (a loop, as a parked car and its bay are)
  const root = { cars: [car, other], byId: new Map([["a", car]]), still: { seen: new Set([other]) } };
  const first = copier.copy(root, shared);
  same(copier.copy(root, shared) === first, true);
  car.x = 5;
  const second = copier.copy(root, shared);
  same(difference(first, second) !== null, true);
  same(first.cars[0].x, 1);
  same(second.cars[0].x, 5);
  same(second.cars[0].bay.car === second.cars[0], true);
  same(second.byId.get("a") === second.cars[0], true);
  same(second.cars[0].bay === first.cars[0].bay, false);
  same(second.cars[1] === first.cars[1], true);
  same(second.still === first.still, true);
});

await test("every kind of change is noticed, and the copy before it stays as it was", () => {
  class Thing {}
  class Other {}
  const make = () => {
    const root = {
      n: 0,
      nan: Number.NaN,
      text: "a",
      none: null,
      nothing: undefined,
      list: withHole([1, { v: 1 }, 2, undefined], 2),
      map: new Map([
        ["a", { v: 1 }],
        ["b", 2],
      ]),
      set: new Set([1, 2]),
      thing: Object.assign(new Thing(), { v: 1 }),
      named: [{}, { "": { v: 1 } }],
      random: rng(7),
      plain: () => 1,
      instances: { handle: 1 },
      asset: { big: 1 },
      get twice() {
        return this.n * 2;
      },
    };
    root.self = root;
    return root;
  };
  const edits = {
    "a sign": (r) => (r.n = -0),
    "a value": (r) => (r.text = "b"),
    "null to undefined": (r) => (r.none = undefined),
    "an object for a number": (r) => (r.n = { v: 0 }),
    "a number for an object": (r) => (r.thing = 3),
    "another object like it": (r) => (r.thing = Object.assign(new Thing(), { v: 1 })),
    "a key added": (r) => (r.thing.w = undefined),
    "a key removed": (r) => delete r.thing.v,
    "a key moved to the end": (r) => {
      delete r.text;
      r.text = "a";
    },
    "another prototype": (r) => Object.setPrototypeOf(r.thing, Other.prototype),
    "an element": (r) => (r.list[1].v = 2),
    "what an empty name holds": (r) => (r.named[1][""].v = 2),
    "a hole filled with undefined": (r) => (r.list[2] = undefined),
    "undefined made a hole": (r) => delete r.list[3],
    "a longer list": (r) => r.list.push(undefined),
    "a shorter list": (r) => (r.list.length = 3),
    "a map's value": (r) => (r.map.get("a").v = 2),
    "a map's order": (r) => {
      const a = r.map.get("a");
      r.map.delete("a");
      r.map.set("a", a);
    },
    "a map's key": (r) => r.map.set("c", 3) && r.map.delete("b"),
    "a set's member": (r) => r.set.add(3) && r.set.delete(1),
    "a random number drawn": (r) => r.random(),
    "two names for one object": (r) => (r.list[1] = r.map.get("a")),
    "what a getter reads": (r) => (r.n = 4),
    "nothing at all": () => {},
  };
  for (const [name, edit] of Object.entries(edits)) {
    const root = make(),
      shared = new Set([root.asset]),
      copier = new CheckpointCopier();
    const before = copier.copy(root, shared),
      reference = cloneState(root, shared);
    same(difference(reference, before, shared), null, `${name}: the first copy`);
    edit(root);
    const after = copier.copy(root, shared);
    same(difference(cloneState(root, shared), after, shared), null, `${name}: the copy after`);
    same(difference(reference, before, shared), null, `${name}: the copy before`);
    same(after.asset === root.asset && after.instances === root.instances, true);
  }
});

await test("a copy that throws part way leaves nothing behind for the next", () => {
  const copier = new CheckpointCopier();
  const bad = Object.assign(() => 0, {
    clone: () => {
      throw new Error("no copy");
    },
  });
  const root = { a: { v: 1 }, bad: null };
  copier.copy(root, new Set());
  root.a.v = 2;
  root.bad = bad;
  assert.throws(() => copier.copy(root, new Set()), /no copy/);
  root.bad = null;
  same(difference(cloneState(root), copier.copy(root, new Set())), null);
});

await test("2,000 rounds of random edits to a tangled graph: every copy is cloneState's, and stays so", () => {
  const random = rng(20261219),
    pick = (list) => list[Math.floor(random() * list.length)];
  const nodes = Array.from({ length: 60 }, (_, id) => ({ id, x: random(), to: null, list: [], map: new Map() }));
  for (const n of nodes) {
    n.to = pick(nodes);
    n.list.push(pick(nodes), random());
    n.map.set(pick(nodes), pick(nodes));
  }
  const root = { nodes, t: 0 },
    copier = new CheckpointCopier(),
    shared = new Set(),
    kept = [];
  for (let round = 0; round < 2000; round++) {
    for (let k = Math.floor(random() * 4); k > 0; k--) {
      const n = pick(nodes);
      pick([
        () => (n.x = random()),
        () => (n.x = pick([0, -0, Number.NaN, 1])),
        () => (n.to = pick([null, undefined, pick(nodes), { x: random(), to: n }])),
        () => n.list.push(pick(nodes)),
        () => n.list.pop(),
        () => n.map.set(pick(nodes), random()),
        () => n.map.delete(pick(nodes)),
        () => (n[pick(["p", "q"])] = pick(nodes)),
        () => delete n[pick(["p", "q"])],
        () => (nodes[Math.floor(random() * nodes.length)] = { id: round, x: 0, to: n, list: [], map: new Map() }),
      ])();
    }
    kept.push([copier.copy(root, shared), cloneState(root, shared)]);
    if (kept.length > 60) kept.splice(Math.floor(random() * 60), 1);
    if (round % 20 === 0)
      for (const [copy, reference] of kept) same(difference(reference, copy), null, `round ${round}`);
  }
});

// Real drives, recorded as the app records them.
const DT = 1 / 60;
async function recorded({ weather, seconds, capacity = 120, against = 4 }) {
  const ctx = cityDrive({ weather, npcs: 40 });
  const clock = new WorldClock(15.5),
    recorder = new DriveRecorder({ seconds: capacity });
  let score = new DriveScore(ctx.world, { route: ctx.world.route });
  const target = { ...ctx, clock, setDrive: (value) => (score = value) };
  const context = () => ({ ...ctx, clock, drive: score });
  const references = new Map(); // a checkpoint -> what cloneState made of the same state
  const step = async () => {
    const road = stepWorld(ctx, DT, ctx.world.t * 1000);
    score.record(ctx.world, road, DT);
    clock.update(ctx.world.t);
    const frames = recorder.frames.length,
      last = recorder.frames.at(-1);
    recorder.record(context());
    const frame = recorder.frames.at(-1);
    if (frame !== last && frames % against === 0) {
      const { world, fleet, autopilot } = ctx;
      const pilot = { ...autopilot, inFlight: null, firing: null, rerouting: false };
      if (autopilot.detourRouting !== undefined) pilot.detourRouting = null;
      references.set(frame, cloneState({ world, fleet, drive: score, clock, pilot }, new Set(frame.shared)));
    }
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
    if (ctx.autopilot.detourRouting) await ctx.autopilot.detourRouting;
  };
  for (let k = 0; k < seconds * 60; k++) await step();
  return { ctx, recorder, references, target, step, score: () => score };
}
const intact = (run, label) => {
  for (const [frame, reference] of run.references)
    same(difference(reference, frame.state, frame.shared), null, `${label}: the checkpoint at ${frame.t.toFixed(1)} s`);
};
const digest = (run) =>
  JSON.stringify([worldDigest(run.ctx.world).parts, run.ctx.fleet.random.getState(), run.score().snapshot()]);

for (const weather of ["dry", "snow"]) {
  const run = await recorded({ weather, seconds: 24 });
  const { recorder, target, ctx, step } = run;
  await test(`${weather}: each checkpoint of a drive is cloneState's, after driving on`, () => {
    assert.ok(run.references.size >= 10);
    intact(run, "driven on");
  });
  await test(`${weather}: checkpoints share what did not change and nothing with the live drive`, () => {
    const objects = (root, shared) => {
      const seen = new Set(),
        queue = [root];
      while (queue.length) {
        const value = queue.pop();
        if (!held(value) || shared.has(value) || seen.has(value)) continue;
        if (typeof value === "function" && !value.clone) continue;
        seen.add(value);
        if (value instanceof Map || value instanceof Set) queue.push(...[...value.entries()].flat());
        else
          for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(value)))
            if (key !== "instances") queue.push(d.value);
      }
      return seen;
    };
    const [a, b] = recorder.frames.slice(-2).map((frame) => objects(frame.state, frame.shared));
    const { world, fleet } = ctx,
      live = objects({ world, fleet }, recorder.frames.at(-1).shared);
    const share = [...b].filter((value) => a.has(value)).length / b.size;
    assert.ok(share > 0.5, `only ${(share * 100).toFixed(0)}% is shared`);
    same([...b].filter((value) => live.has(value)).length, 0);
  });
  await test(`${weather}: a checkpoint keeps clear of the decision before it, and hardly waits`, () => {
    const { frames } = recorder;
    let near = 0,
      late = 0;
    for (const [i, { t, state }] of frames.entries()) {
      if (t - state.pilot.lastStart / 1000 < 3 / 60 - 1e-9) near++;
      if (i && t - frames[i - 1].t > 0.5 + 3 / 60) late++;
    }
    assert.equal(near, 0);
    assert.equal(late, 0);
  });
  await test(`${weather}: rewinding twice drives on as the drive did, and alters no checkpoint`, async () => {
    const from = recorder.frames.length - 17,
      steps = 8 * 60;
    const start = recorder.frames[from];
    const replay = async () => {
      recorder.restore(from, target);
      recorder.branch(from);
      ctx.world.paused = false;
      same(ctx.world.t, start.t);
      const digests = [];
      for (let k = 0; k < steps; k++) {
        await step();
        digests.push(digest(run));
      }
      intact(run, "rewound");
      return digests;
    };
    const first = await replay(),
      second = await replay();
    same(
      first.findIndex((value, i) => value !== second[i]),
      -1,
    );
    // (and the drive as it went before it was ever rewound)
    const fresh = await recorded({ weather, seconds: 0 });
    while (fresh.ctx.world.tick < start.state.world.tick) await fresh.step();
    const original = [];
    for (let k = 0; k < steps; k++) {
      await fresh.step();
      original.push(JSON.stringify(worldDigest(fresh.ctx.world).parts));
    }
    same(
      first.findIndex((value, i) => JSON.stringify(JSON.parse(value)[0]) !== original[i]),
      -1,
    );
  });
}

console.log(`${checks} checkpoint sharing checks passed`);
process.exit(0);
