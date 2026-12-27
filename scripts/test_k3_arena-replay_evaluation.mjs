import { getEventListeners } from "node:events";
import assert, { near } from "./safe_assert.mjs";
import { load } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { canonicalJson, comparableResult, hashText } from "../static/js/brain/recording.js";
import { registerAgent, removeAgent } from "../static/js/brain/registry.js";
import { challengeById } from "../static/js/lab/challenges.js";
import { evaluateChallenge } from "../static/js/lab/evaluation.js";

const challenge = challengeById("four-way-stop");
const map = load(challenge.map);
const sha = (result) => hashText(canonicalJson(comparableResult(result)));

await test("an unknown driver is refused by name before the drive starts", async () => {
  await assert.rejects(
    () => evaluateChallenge(map, challenge, { brain: "nobody" }),
    /Unknown driver "nobody": this drive can use .*rules/,
  );
});

await test("a missing map or challenge is named instead of failing inside the simulation", async () => {
  await assert.rejects(
    () => evaluateChallenge(null, challenge, { brain: "rules" }),
    /needs the challenge's loaded map/,
  );
  await assert.rejects(() => evaluateChallenge({}, challenge, { brain: "rules" }), /needs the challenge's loaded map/);
  await assert.rejects(() => evaluateChallenge(map, null, { brain: "rules" }), /needs a challenge definition/);
  await assert.rejects(() => evaluateChallenge(map, { id: "x" }, { brain: "rules" }), /needs a challenge definition/);
});

const limit = 120;
const plain = await evaluateChallenge(map, challenge, { brain: "rules", limit });

await test("progress reports the drive's time against its limit and leaves the result as it was", async () => {
  const heard = [];
  const { signal } = new AbortController();
  const watched = await evaluateChallenge(map, challenge, {
    brain: "rules",
    limit,
    signal,
    onProgress: (progress) => heard.push(progress),
  });
  assert.equal(getEventListeners(signal, "abort").length, 0);
  assert.equal(plain.pass, true);
  assert.equal(sha(watched), sha(plain));
  assert.ok(heard.length > 5);
  for (const [i, p] of heard.entries()) {
    assert.equal(p.limit_s, limit);
    assert.ok(p.time_s <= limit && p.time_s > (heard[i - 1]?.time_s ?? 0));
  }
  near(heard.at(-1).time_s, plain.time_s, 0.5 + 1e-9, "progress reaches the last half-second");
});

await test("aborting a pending decision cancels it immediately without a Rules fallback", async () => {
  const controller = new AbortController();
  let cancelled = false;
  const decide = (_snap, _eligible, _request, signal) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      queueMicrotask(() => {
        controller.abort();
        cancelled = signal.aborted;
      });
    });
  registerAgent({ id: "pending", label: "Pending", create: () => ({ decide }) });
  const stopped = await evaluateChallenge(map, challenge, { brain: "pending", signal: controller.signal });
  removeAgent("pending");
  assert.equal(cancelled, true);
  assert.deepEqual([stopped.stopped, stopped.pass, stopped.decisions, stopped.fallbacks], [true, false, 0, 0]);
  assert.equal(stopped.events.at(-1).type, "stopped");
});

await test("an aborted signal stops the drive, which is then stopped and not passed", async () => {
  const controller = new AbortController();
  const stopped = await evaluateChallenge(map, challenge, {
    brain: "rules",
    signal: controller.signal,
    onProgress: ({ time_s }) => {
      if (time_s >= 3) controller.abort();
    },
  });
  assert.deepEqual([stopped.stopped, stopped.pass, stopped.arrived], [true, false, false]);
  assert.equal(stopped.time_s >= 3 && stopped.time_s < plain.time_s, true);
  const before = new AbortController();
  before.abort();
  const never = await evaluateChallenge(map, challenge, { brain: "rules", signal: before.signal });
  assert.equal(never.stopped, true);
  assert.equal(never.time_s < 1, true);
  // (shouldStop still works beside a signal that never fires)
  const both = await evaluateChallenge(map, challenge, {
    brain: "rules",
    signal: new AbortController().signal,
    shouldStop: () => true,
  });
  assert.equal(both.stopped, true);
});

process.exit(0);
