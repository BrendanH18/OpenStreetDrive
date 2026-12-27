// Victoria's slow diagonal walker can still be in the crossing when the light turns green. Dry weather
// masked this failure to yield (ROADMAP 1.8).
import assert from "./safe_assert.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { load } = await import("./drive_lab_maps.mjs");
const { challengeById } = await import("../static/js/lab/challenges.js");
const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { alongCrossing, crossingSweep, CROSSWALK_YIELD_M, CROSSWALK_YIELD_MPS } = await import(
  "../static/js/sim/world.js"
);

const lesson = challengeById("scramble"),
  map = load(lesson.map);
const SLOW = "challenge_walker_2"; // the one still crossing as the light turns green
const round = (x) => Math.round(x * 100) / 100;

// One drive of the challenge in `weather`. `pace` sets the slow walker's own pace (m/s; 0.45 as authored), and
// `pause` has them stand still on the crossing for that many seconds from the moment sensing drops them as past
// the car's lane. Returned: the verdict, and how near the slow walker the car's front was, along their crossing,
// when it crossed it with them still on it (the audit's own measure), with the car's speed then.
async function drive({ weather = lesson.weather, brain = "rules", pace = null, pause = 0 } = {}) {
  let front = null,
    sensed = false,
    dropped = null,
    crossed = null,
    movedWhilePaused = 0;
  const result = await evaluateChallenge(
    map,
    { ...lesson, weather },
    {
      brain,
      onStep: ({ world, autopilot }) => {
        const walker = world.crowd.list.find((p) => p.id === SLOW);
        if (front === null && pace !== null) walker.speed = pace;
        const now = world.ego.front;
        if (front && walker?.crossing) {
          const sweep = crossingSweep(front, now, walker.crossing);
          if (sweep && world.ego.v >= CROSSWALK_YIELD_MPS)
            crossed = {
              gap_m: Math.abs(sweep.at - alongCrossing(walker.crossing, sweep.len, walker.x, walker.y)),
              v: world.ego.v,
              t: world.t,
            };
        }
        front = now;
        // (sensing reported the walker as in the car's way, and then no longer: they are past its lane)
        const reported = autopilot.snap?.pedestrian?.id === SLOW;
        if (reported) sensed = true;
        if (sensed && !reported && dropped === null && walker?.crossing) {
          dropped = world.t;
          if (pause) walker.frozen = pause;
        }
        if (pause && dropped !== null && world.t < dropped + pause - 0.2)
          movedWhilePaused = Math.max(movedWhilePaused, world.ego.v);
      },
    },
  );
  return {
    pass: result.pass,
    failures: result.failures.join("; "),
    status: result.report.status,
    yields: result.failed_to_yield,
    time_s: result.time_s,
    dropped,
    crossed,
    movedWhilePaused,
  };
}
const line = (label, r) =>
  console.log(
    `  ${label}: ${r.pass ? "PASS" : `FAIL (${r.failures})`} in ${r.time_s} s, crossed ${r.crossed ? `${round(r.crossed.gap_m)} m behind the walker at ${round(r.crossed.t)} s, ${round(r.crossed.v)} m/s` : "after the walker had left the crossing"}`,
  );
// The drive passed, and the car's front crossed the diagonal with the slow walker still on it, no nearer them than
// the audit allows: the situation arose, and the car left them their room.
function yielded(label, r) {
  assert.equal(r.status, "arrived", label);
  assert.equal(r.yields, 0, `${label}: failed to yield`);
  assert.equal(r.pass, true, `${label}: ${r.failures}`);
  assert.ok(r.dropped !== null, `${label}: sensing did not report then drop the slow walker during the crossing`);
  assert.ok(r.crossed, `${label}: the walker had left the crossing before the car crossed it`);
  assert.ok(r.crossed.gap_m >= CROSSWALK_YIELD_M, `${label}: crossed ${round(r.crossed.gap_m)} m from the walker`);
}

for (const brain of ["rules", "cautious"]) {
  await test(`${brain} yields to the slow walker in dry weather, rain, fog and snow`, async () => {
    for (const weather of ["dry", "rain", "fog", "snow"]) {
      const r = await drive({ weather, brain });
      line(`${brain}, ${weather}`, r);
      yielded(`${brain}, ${weather}`, r);
    }
  });
}

// (the weather only moved where the car stopped: a walker a little slower than authored was not yielded to in the
// dry either)
await test("a slower walker is yielded to on a dry road", async () => {
  const r = await drive({ pace: 0.35 });
  line("rules, dry, a walker at 0.35 m/s", r);
  yielded("rules, dry, a walker at 0.35 m/s", r);
});

// (someone who stops on the crossing just past the car's lane is still within a lane's width of its line, however
// long they stand there: the car waits, where it used to drive across behind them)
await test("the car waits for a walker who stops on the crossing just past its lane", async () => {
  const r = await drive({ pause: 3 });
  line("rules, dry, the walker stops for 3 s", r);
  assert.ok(r.movedWhilePaused < CROSSWALK_YIELD_MPS, `it moved at ${round(r.movedWhilePaused)} m/s while they stood`);
  yielded("rules, dry, the walker stops for 3 s", r);
  assert.ok(r.crossed.t > r.dropped + 3, "it crossed only after they walked on");
});

process.exit(0);
