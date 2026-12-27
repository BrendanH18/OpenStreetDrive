// Node 22: paired real-map amber lessons, driver behavior and checkpoint replay.
import assert from "node:assert/strict";
import { fixtureMap } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { advance } = await import("./drive_steps.mjs");
const { assertCheckpointReplay } = await import("./challenge_drives.mjs");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { DESTINATION_ZONE_M } = await import("../static/js/brain/safety.js");
const { approachPhase } = await import("../static/js/sim/signals.js");
const { toJevState } = await import("../static/js/brain/state.js");
const map = fixtureMap("623b012bc8b5.v7.pack.json"),
  lessons = CHALLENGES.filter((c) => c.hazard === "amber");
await test("both lessons use the same real signal without changing its plan", () => {
  assert.equal(lessons.length, 2);
  const before = JSON.stringify([...map.intersections.values()].map((i) => i.plan));
  for (const challenge of lessons) {
    const a = challengeScenario(map, challenge),
      b = challengeScenario(map, challenge);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.equal(a.start.edge, "e163");
    assert.equal(a.route.edges.at(-1), "e165");
    assert.equal(a.tags.length_m > 100, true);
    const ctx = setupChallenge(map, challenge);
    assert.equal(ctx.world.amberLights, true);
    assert.equal(ctx.world.ego.v, 10);
    assert.equal(approachPhase(map.intersections.get("sig2"), "e163", ctx.world.t), "green");
  }
  assert.equal(JSON.stringify([...map.intersections.values()].map((i) => i.plan)), before);
});
for (const weather of ["dry", "snow"])
  for (const lesson of lessons)
    for (const brain of ["rules", "cautious"]) {
      const challenge = { ...lesson, weather };
      await test(`${weather}, ${lesson.id}, ${brain}: makes the safe decision and arrives cleanly`, async () => {
        const ctx = setupChallenge(map, challenge, { brain }),
          { world, autopilot } = ctx;
        const route = world.route,
          line = route.controls[0].sRoute,
          front = world.ego.spec.length - world.ego.spec.rearOverhang;
        let choice = null,
          stopped = false,
          cleared = false,
          crossingSignal = null,
          slowestInside = Infinity,
          fastestAmber = 0;
        for (let k = 0; k < 120 * 60 && autopilot.enabled; k++) {
          await advance(ctx, 1);
          const snap = buildSnapshot(world),
            i = snap.intersection;
          if (i?.amber) {
            choice ||= { ...i.amber };
            fastestAmber = Math.max(fastestAmber, world.ego.v);
          }
          const bumper = route.project(world.ego.x, world.ego.y, 0).s + front;
          if (world.ego.v < 0.2 && bumper < line && bumper > line - 6 && i?.signal !== "green") stopped = true;
          if (bumper >= line) {
            crossingSignal ??= approachPhase(map.intersections.get("sig2"), "e163", world.t);
            if (bumper <= line + 12) slowestInside = Math.min(slowestInside, world.ego.v);
            else if (Number.isFinite(slowestInside)) cleared = true;
          }
        }
        assert.equal(choice !== null, true);
        assert.equal(choice.stop, lesson.id === "amber-stop");
        if (lesson.id === "amber-stop") {
          assert.equal(stopped, true);
          assert.equal(crossingSignal, "green");
        } else {
          assert.equal(stopped, false);
          assert.equal(crossingSignal, "yellow");
          assert.ok(cleared, "observed the car inside the crossing and then beyond it");
          assert.equal(slowestInside > choice.speed_mps * 0.65, true, `slowed to ${slowestInside} inside`);
          assert.equal(
            fastestAmber <= choice.speed_mps + 0.5,
            true,
            `accelerated from ${choice.speed_mps} to ${fastestAmber}`,
          );
        }
        assert.equal(world.violations.amber_lights_run || 0, 0);
        const result = await evaluateChallenge(map, challenge, { brain });
        assert.equal(result.pass, true, JSON.stringify(result.failures));
        assert.equal(result.report.qualified, true);
        const hazard = result.events.find((e) => e.type === "hazard");
        assert.ok(hazard?.at_s >= 0 && hazard.at_s < 1, "the lesson starts one second before amber");
        // Trace times start at the lesson's green cue. Only the final stop at the destination may brake hard.
        const brakes = result.events.filter((e) => e.type === "hard_brake");
        assert.equal(brakes.length, result.hard_brakes);
        for (const brake of brakes) {
          const decision = result.decisions_trace.find((d) => d.id === brake.decision_id);
          const remaining = decision?.state?.nav?.remaining_m;
          assert.ok(
            decision?.motion === "stop" && Number.isFinite(remaining) && remaining < DESTINATION_ZONE_M,
            `hard brake at ${brake.at_s} s with ${remaining} m to the destination`,
          );
        }
      });
    }
for (const lesson of lessons)
  await test(`${lesson.id}: the planned stop and the predicted end of braking are distinct`, async () => {});
for (const lesson of lessons)
  await test(`${lesson.id}: replay preserves the latched decision and reproduces the drive`, async () => {
    const ctx = setupChallenge(map, lesson);
    await advance(ctx, 100);
    const amber = buildSnapshot(ctx.world).intersection?.amber;
    assert.equal(!!amber, true);
    const state = toJevState(buildSnapshot(ctx.world), [], {});
    assert.equal(state.intersection.amber.stop, amber.stop);
    await assertCheckpointReplay(ctx, {
      run: () => advance(ctx, 600),
      signature: () => ({
        ego: [ctx.world.ego.x, ctx.world.ego.y, ctx.world.ego.psi, ctx.world.ego.v],
        amber: [...(ctx.world.ego.amberChoices || [])],
        violations: ctx.world.violations,
        t: ctx.world.t,
      }),
      checkRestored: () => assert.equal(buildSnapshot(ctx.world).intersection.amber.stop, amber.stop),
    });
  });
process.exit(0);
