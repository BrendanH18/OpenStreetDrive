// Run on /tests: await import('/tests/road-test-tests.js').then(m => m.runRoadTestTests()).
// The Road tests section of the lab library, the examiner's directions in the HUD and the examiner's
// sheet in the drive report. Fixtures never write to browser storage.
import { ExaminerPrompt } from "../js/ui/road-test.js";
import { challengeConfig, challengeById } from "../js/lab/challenges.js";
import { ROAD_TESTS } from "../js/lab/road-tests.js";
import { ROAD_TEST_KEY } from "../js/lab/practice.js";
import { authoredLink, withLab, withMemoryStores } from "./lab-fixtures.js";

export async function runRoadTestTests() {
  const results = [],
    check = (name, ok, detail) => results.push({ name, ok: !!ok, ...(detail ? { detail } : {}) });
  await withLab(async ({ lab, driveReport, storage, removeLab }) => {
    const kits = ROAD_TESTS[0];
    const record = {
      version: kits.version,
      attempts: 2,
      passes: 1,
      best: { pass: true, demerits: 3, fails: 0, at: "2026-11-07T10:00:00Z" },
      last_at: "2026-11-07T11:00:00Z",
    };
    storage.setItem(ROAD_TEST_KEY, JSON.stringify({ [kits.id]: record }));
    lab.challenges();
    const cards = () => [...lab.dialog.querySelectorAll(".road-test-grid [data-road-test]")];
    const card = (test) => cards().find((a) => a.dataset.roadTest === test.id);
    check(
      "The lab library has a Road tests section beside the challenges",
      lab.dialog.querySelector("#road-tests-heading")?.textContent === "Road tests" &&
        cards().length === ROAD_TESTS.length &&
        lab.dialog.querySelectorAll(".challenge-grid [data-challenge]").length > 0,
    );
    check(
      "Road test cards are authored manual links",
      cards().every((a) => authoredLink(a, challengeById(a.dataset.roadTest), "manual")),
    );
    check(
      "A road test card shows how many attempts passed",
      card(kits).dataset.status === "completed" &&
        card(kits).querySelector(".drive-you").textContent === "1 of 2 passed" &&
        card(ROAD_TESTS[1]).querySelector(".drive-you").textContent === "Untried",
    );
    lab.drive(kits.id);
    check(
      "A road test's page names its style and shows the best attempt",
      lab.dialog.querySelector(".detail-kind").textContent.includes("Class 5-style road test") &&
        lab.dialog
          .querySelector(".detail-record")
          .textContent.startsWith("Best: Pass, 3 demerits · 1/2 attempts passed"),
    );
    lab.drive(ROAD_TESTS[1].id);
    check(
      "A road test's page names another province's style",
      lab.dialog.querySelector(".detail-kind").textContent.includes("G2-style road test"),
    );
    lab.challenges();
    lab.challengeDriver.value = "rules";
    lab.challengeDriver.dispatchEvent(new Event("change", { bubbles: true }));
    check(
      "Changing the driver lets an AI take the road test",
      cards().length === ROAD_TESTS.length &&
        cards().every((a) => authoredLink(a, challengeById(a.dataset.roadTest), "rules")),
    );
    const libraryEntry = history.state;
    await removeLab();

    // the examiner's directions, along a straight stand-in route
    const pts = Array.from({ length: 301 }, (_, i) => [i, 0]),
      cum = pts.map((_, i) => i);
    const route = {
      pts,
      cum,
      length: 300,
      edges: [],
      turns: [],
      controls: [{ sRoute: 120, turn: "straight", control: { type: "stop", all_way: false } }],
      zoneMarks: [],
      laneShifts: () => [],
      map: null,
    };
    const prompt = new ExaminerPrompt(kits, route),
      at = (x) => {
        prompt.lastUpdate = -Infinity;
        prompt.update({ ego: { x, y: 0 } }, null, 0);
        return prompt.text.textContent;
      };
    check("The examiner's directions start the test", at(0).startsWith("When you're ready"));
    check(
      "The examiner announces the stop sign ahead before it",
      at(60) === "At the stop sign, come to a complete stop, then carry straight on.",
    );
    check("The examiner asks for parking near the end", at(200).startsWith("Pull up on the right and parallel park"));
    check(
      "Directions announce politely to assistive technology",
      prompt.text.getAttribute("aria-live") === "polite" && prompt.element.textContent.includes(kits.style),
    );
    prompt.lastUpdate = -Infinity;
    prompt.update({ ego: { x: 280, y: 0 } }, { finished: "arrived" }, 0);
    check(
      "The examiner ends the test once the drive is over",
      prompt.text.textContent.startsWith("That's the end of the test"),
    );

    // the examiner's sheet
    const report = {
      title: kits.title,
      map: kits.map,
      driver: "manual",
      status: "arrived",
      qualified: true,
      score: 90,
      grade: "A",
      distance_m: 1600,
      elapsed_s: 250,
      max_kmh: 50,
      categories: { safety: 100, legality: 100, comfort: 90, control: 100 },
      tips: ["Keep scanning ahead."],
      started_at: "2026-11-07T12:00:00Z",
      config: challengeConfig(kits),
      branched: false,
      modified: false,
      collisions: 0,
      red_lights: 0,
      stop_signs: 0,
      failed_to_yield: 0,
      off_road_s: 0,
      resets: 0,
      speeding_s: 0,
      zone_speeding_s: 0,
      close_following_s: 0,
      danger_s: 0,
      hard_brakes: 1,
      practice: { outcome: "passed", saved: true },
      parking: { result: "parked", kerb_m: 0.14, angle_deg: 0.1, within_kerb: true, legs: 3, kerb_strikes: 0 },
      incidents: [
        { type: "hard_brake", message: "Hard braking", at_s: 20, at_m: 200 },
        { type: "turn_no_signal", message: "No signal for the left turn onto Larch Street", at_s: 54, at_m: 391 },
      ],
    };
    const sheet = () => driveReport.dialog.querySelector(".examiner-sheet");
    driveReport.remember();
    driveReport.show(report);
    window.dispatchEvent(new PopStateEvent("popstate", { state: libraryEntry }));
    check(
      "Forward to a library entry cannot reopen a removed lab or close the current report",
      libraryEntry?.lab?.trail.at(-1)?.view === "library" &&
        !lab.dialog.isConnected &&
        lab.view === null &&
        driveReport.dialog.open,
    );
    check(
      "A road test report shows the examiner's sheet instead of the challenge debrief",
      sheet() &&
        !driveReport.dialog.querySelector(".challenge-debrief:not(.examiner-sheet)") &&
        sheet().querySelector(".examiner-verdict")?.textContent === "Pass" &&
        sheet().dataset.result === "pass",
    );
    check(
      "The sheet lists every category with its count",
      sheet().querySelectorAll(".examiner-category").length === 7 &&
        sheet().querySelector('[data-category="speed"] .examiner-count')?.textContent === "1 demerit" &&
        sheet()
          .querySelector('[data-category="right_of_way"]')
          ?.textContent.includes("No signal for the left turn onto Larch Street") &&
        sheet().querySelector('[data-category="observation"] .examiner-count')?.textContent === "0",
    );
    check(
      "The sheet's summary counts violations and demerits against the allowance",
      sheet().querySelector(".examiner-summary")?.textContent ===
        `0 automatic failures · 2 of ${kits.maxDemerits} demerits allowed`,
    );
    check(
      "A recorded manual road test notes the result and the best attempt",
      driveReport.dialog
        .querySelector(".challenge-practice-note")
        ?.textContent.includes("Manual road test passed and recorded") &&
        driveReport.dialog
          .querySelector(".challenge-practice-note")
          ?.textContent.includes("Your best: Pass · 3 demerits") &&
        !driveReport.dialog.querySelector(".report-news")?.textContent.includes("Your first pass"),
    );
    // Both authored tests are still v1. Version zero would be discarded as invalid on read.
    storage.setItem(ROAD_TEST_KEY, JSON.stringify({ [kits.id]: { ...record, version: kits.version + 1 } }));
    driveReport.remember();
    driveReport.show(report);
    check(
      "A pass on another version cannot suppress the first pass of this test",
      driveReport.dialog.querySelector(".report-news")?.textContent.includes("Your first pass of this test") &&
        !driveReport.dialog.querySelector(".challenge-practice-note")?.textContent.includes("Your best:"),
    );
    let replayIndex = null;
    driveReport.onReplay = (index) => {
      replayIndex = index;
    };
    driveReport.getReplayTarget = (_r, incident) => (!incident || incident.at_s === 54 ? 7 : null);
    driveReport.show(report);
    const rewind = sheet().querySelector('[data-category="right_of_way"] .incident-replay');
    check(
      "Examiner remarks reuse the report's rewind links, and expired ones explain why",
      !!rewind &&
        sheet()
          .querySelector('[data-category="speed"] .incident-replay-unavailable')
          ?.textContent.includes("no longer in the replay"),
    );
    rewind?.click();
    check("A remark's rewind link seeks the recording before the event", replayIndex === 7 && !driveReport.dialog.open);
    driveReport.show({
      ...report,
      red_lights: 1,
      incidents: [...report.incidents, { type: "red_lights_run", message: "Red light", at_s: 80, at_m: 600, count: 1 }],
      practice: { outcome: "failed", saved: true },
    });
    check(
      "A violation fails the test, in its category",
      sheet().querySelector(".examiner-verdict")?.textContent === "Fail" &&
        sheet().dataset.result === "fail" &&
        sheet()
          .querySelector('[data-category="right_of_way"] .examiner-remark.fail')
          ?.textContent.includes("Entered the junction on a red light"),
    );
    driveReport.show({ ...report, driver: "rules", practice: { outcome: null, saved: false } });
    check(
      "AI road tests are marked but kept apart from manual attempts",
      sheet()?.querySelector(".examiner-verdict")?.textContent === "Pass" &&
        driveReport.dialog
          .querySelector(".challenge-practice-note")
          ?.textContent.includes("not recorded as your road test attempts"),
    );
    driveReport.show({ ...report, off_road_s: undefined });
    check(
      "Saved reports without audit counters cannot be marked",
      sheet()?.querySelector(".challenge-verdict")?.textContent === "Result unavailable",
    );
  });
  await withMemoryStores(async (outside) => {
    const session = window.sessionStorage;
    const page = [...document.body.children];
    const original = '{"existing":true}';
    outside.setItem(ROAD_TEST_KEY, original);
    for (const method of ["getItem", "setItem"]) {
      const allowed = outside[method];
      outside[method] = () => {
        throw new DOMException("Storage blocked", "SecurityError");
      };
      const interrupted = new Error("Interrupted road test");
      const caught = await withLab(({ storage }) => {
        storage.setItem(ROAD_TEST_KEY, "{}");
        throw interrupted;
      }).catch((error) => error);
      outside[method] = allowed;
      check(
        `A failed fixture leaves progress and the page intact with ${method} blocked`,
        caught === interrupted &&
          window.localStorage === outside &&
          window.sessionStorage === session &&
          outside.getItem(ROAD_TEST_KEY) === original &&
          document.body.children.length === page.length &&
          page.every((node, i) => document.body.children[i] === node),
      );
    }
  });
  return results;
}
