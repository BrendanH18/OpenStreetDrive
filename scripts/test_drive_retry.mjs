// Node 22: node --experimental-default-type=module scripts/test_drive_retry.mjs
// A drive begun again on the open page (static/js/main.js startAgain) goes back to the checkpoint kept as it began,
// rather than building its world again. Every challenge, compound drive and road test then drives as it does
// on a page of its own, whoever drove it before and however it went.
import assert, { same } from "./safe_assert.mjs";
import { load } from "./drive_lab_maps.mjs";
import { CHALLENGES, COMPOUND_DRIVES } from "../static/js/lab/challenges.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import { setupChallenge } from "../static/js/lab/evaluation.js";
import { DriveRecorder } from "../static/js/lab/recorder.js";
import { decisionFingerprint, DIGEST_PARTS, worldDigest } from "../static/js/sim/determinism.js";
import { stepWorld } from "../static/js/sim/step.js";
import { setWeather } from "../static/js/sim/weather.js";
import { parseHour, WorldClock } from "../static/js/sim/world-clock.js";

const DT = 1 / 60;
const drives = [...CHALLENGES, ...COMPOUND_DRIVES, ...ROAD_TESTS];

async function run(context, brain, seconds) {
  const { autopilot, world } = context;
  same(autopilot.setBrain(brain), true);
  autopilot.setEnabled(true);
  const seen = [];
  for (let k = 1; k <= seconds * 60; k++) {
    stepWorld(context, DT, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    if (k % 60) continue;
    const { parts } = worldDigest(world);
    seen.push({ ...parts, decision: decisionFingerprint(autopilot.lastDecision) });
  }
  return seen;
}

let checks = 0;
for (const name of new Set(drives.map(({ map }) => map))) {
  const map = load(name);
  for (const challenge of drives.filter((drive) => drive.map === name)) {
    const own = await run(setupChallenge(map, challenge), "rules", 5);
    const context = { ...setupChallenge(map, challenge), clock: new WorldClock(parseHour(challenge.time), 0) };
    context.autopilot.setEnabled(false);
    const start = new DriveRecorder();
    start.record({ ...context, drive: null }, true);
    const before = checks % 2 ? "rules" : "cautious";
    await run(context, before, 6);
    let drive = "kept";
    start.restore(0, {
      ...context,
      setDrive: (restored) => {
        drive = restored;
      },
    });
    setWeather(context.world.weather);
    same(drive, null);
    same(context.world.tick, 0);
    context.world.paused = false;
    const again = await run(context, "rules", 5);
    for (const [second, parts] of own.entries())
      for (const part of [...DIGEST_PARTS, "decision"])
        assert.equal(
          again[second][part],
          parts[part],
          `${challenge.id}, again after ${before}, ${second + 1} s: ${part}`,
        );
    checks++;
  }
}
console.log(`${checks} drives begin again as they began`);
process.exit(0);
