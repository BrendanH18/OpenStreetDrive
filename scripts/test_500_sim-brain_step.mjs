import assert, { assertFields } from "./safe_assert.mjs";
import { simulationRoad } from "./straight_roads.mjs";
import { World } from "../static/js/sim/world.js";
import { stepWorld, stepErrorContext } from "../static/js/sim/step.js";
import { FEATURES, SLOTS, hooks, hookOwners } from "../static/js/sim/features/index.js";
import { hookEntries, slotOf } from "../static/js/sim/feature-schema.js";

const map = simulationRoad(120, [-4, 4], [0, 0]);
const make = () => {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  world.placeOnLane(map.lane("road", 0), 20);
  return { world, fleet: { step() {} }, autopilot: { enabled: false } };
};
const DT = 1 / 60;

// 1. Missing parts fail with a TypeError that names the part, before anything moves.
{
  const ctx = make();
  const missing = (parts, message) =>
    assert.throws(
      () => stepWorld(parts, DT, 0),
      (e) => e instanceof TypeError && message.test(e.message),
    );
  missing(undefined, /requires a world with an ego car/);
  missing({ ...ctx, world: null }, /requires a world with an ego car/);
  missing({ ...ctx, fleet: {} }, /requires a traffic fleet/);
  missing({ ...ctx, autopilot: null }, /requires an autopilot/);
  missing({ ...ctx, autopilot: { enabled: true } }, /enabled autopilot that can step/);
  for (const part of ["parked", "crowd"]) {
    const incomplete = make();
    const { world } = incomplete;
    world[part] = undefined;
    world.ego.v = 4;
    const state = () => [world.tick, world.t, world.ego.x, world.ego.y, world.ego.psi, world.ego.v];
    const before = state();
    missing({ ...incomplete, input: {} }, /parked cars and a crowd/);
    assert.deepEqual(state(), before, `missing ${part}`);
  }
  // (a disabled autopilot needs no step function, as the authored tests use it)
  stepWorld(ctx, DT, 0);
  assert.equal(ctx.world.tick, 1);
}

// 2. A thrown error keeps its identity and message and carries where it came from.
const stageOf = (mutate, input = {}) => {
  const ctx = make();
  stepWorld(ctx, DT, 0);
  mutate(ctx);
  const tick = ctx.world.tick,
    t = ctx.world.t;
  let caught = null;
  try {
    stepWorld({ ...ctx, input }, DT, t * 1000);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, "the step should have thrown");
  const context = stepErrorContext(caught);
  assertFields(context, { tick, t });
  assert.equal(Object.keys(caught).includes("stepContext"), false, "the tag stays out of enumerable fields");
  return { error: caught, context };
};
{
  const injected = new Error("Injected parked failure");
  const parked = stageOf(({ world }) => {
    world.parked.step = () => {
      throw injected;
    };
  });
  assert.equal(parked.error, injected);
  assert.equal(parked.error.message, "Injected parked failure");
  assertFields(parked.context, { stage: "parked", feature: null });
  assert.equal(
    stageOf(({ fleet }) => {
      fleet.step = () => {
        throw new Error("traffic");
      };
    }).context.stage,
    "traffic",
  );
  assert.equal(
    stageOf(({ world }) => {
      world.crowd.step = () => {
        throw new Error("crowd");
      };
    }).context.stage,
    "crowd",
  );
  assert.equal(
    stageOf(({ world }) => {
      world.audit = () => {
        throw new Error("audit");
      };
    }).context.stage,
    "audit",
  );
  const pose = stageOf(({ world }) => {
    world.ego.v = Number.NaN;
  }, null);
  assert.match(pose.error.message, /^Invalid ego pose after driver step$/);
  assert.equal(pose.context.stage, "manual");
  // a registered feature's hook that throws is named by its record's key
  const feature = stageOf(({ world }) => {
    Object.defineProperty(world, "ice", {
      get() {
        throw new Error("ice state lost");
      },
    });
  });
  assertFields(feature.context, { stage: "first", feature: "ice" });
  // a decision that failed while waiting fails the next step as "decision", and keeps its first tag
  const decided = make();
  const failure = new Error("decision failed");
  decided.autopilot.stepFailure = { error: failure };
  assert.throws(
    () => stepWorld(decided, DT, 0),
    (e) => e === failure,
  );
  assert.equal(stepErrorContext(failure).stage, "decision");
  decided.world.tick = 5;
  assert.throws(
    () => stepWorld(decided, DT, 0),
    (e) => e === failure,
  );
  assert.equal(stepErrorContext(failure).tick, 0, "a rethrown error keeps the step it first failed at");
  // frozen errors and thrown strings pass through untagged
  const frozen = Object.freeze(new Error("frozen"));
  const strings = make();
  strings.fleet.step = () => {
    throw "plain string";
  };
  assert.throws(
    () => stepWorld(strings, DT, 0),
    (e) => e === "plain string",
  );
  const frozenCtx = make();
  frozenCtx.fleet.step = () => {
    throw frozen;
  };
  assert.throws(
    () => stepWorld(frozenCtx, DT, 0),
    (e) => e === frozen,
  );
  assert.equal(stepErrorContext(frozen), null);
  assert.equal(stepErrorContext("plain string"), null);
}

// 3. Every hook carries its record's key, and hookOwners lists them in registration order.
{
  const keys = new Set(FEATURES.map((f) => f.key));
  let hooksSeen = 0;
  for (const [name, slots] of Object.entries(SLOTS))
    for (const slot of slots) {
      if (name === "metric" || name === "prompt" || name === "notice") continue;
      const expected = FEATURES.flatMap((f) =>
        hookEntries(f[name])
          .filter((hook) => slotOf(hook) === slot)
          .map(() => f.key),
      );
      assert.deepEqual(hookOwners(name, slot), expected, `${name}/${slot}`);
      for (const hook of hooks(name, slot)) {
        hooksSeen++;
        assert.equal(keys.has(hook.feature), true, `${name}/${slot}`);
      }
    }
  assert.ok(hooksSeen > 100);
  assert.deepEqual(hookOwners("stepBeforeTraffic", "first").includes("ice"), true);
  console.log(`✓ ${hooksSeen} hooks name their feature`);
}
