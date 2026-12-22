// Run on /tests: await import('/tests/practice-tests.js').then(m => m.runPracticeTests()).
// Mount a minimal HUD fixture; manual-progress fixtures never write to browser storage.
import { DriveLab } from "../js/ui/lab.js";
import { DriveReport } from "../js/ui/drive-report.js";
import { CHALLENGES, challengeConfig } from "../js/lab/challenges.js";
import { readPractice, practiceStatus } from "../js/lab/practice.js";

export async function runPracticeTests() {
  const results = [],
    check = (name, ok) => results.push({ name, ok: !!ok });
  const fixture = document.createElement("div");
  fixture.innerHTML =
    '<div class="hud-top-left"></div><div id="hud-right"></div><div id="hud-left"></div><div id="settings"></div>';
  document.body.prepend(fixture);
  const noop = () => {},
    previousFocus = document.activeElement;
  let lab, driveReport;
  const completed = CHALLENGES[0],
    attempted = CHALLENGES.find((c) => c.id === "rain-crossing");
  const record = (challenge, clean) => ({
    version: challenge.version || 1,
    attempts: 1,
    completed: clean,
    best_score: clean ? 95 : null,
    last_at: "2026-11-07T10:00:00Z",
  });
  const authoredLink = (anchor, challenge, driver) => {
    if (anchor?.tagName !== "A") return false;
    const url = new URL(anchor.href),
      expected = challengeConfig(challenge);
    return (
      url.searchParams.get("drive") === driver &&
      ["challenge", "map", "seed", "weather", "time", "traffic", "car", "clock"].every(
        (key) => url.searchParams.get(key) === String(expected[key]),
      )
    );
  };
  try {
    lab = new DriveLab({
      city: { city: "Vancouver" },
      demo: true,
      onScenic: noop,
      onPause: noop,
      onSeek: noop,
      onBranch: noop,
      onLive: noop,
      onAgent: noop,
      onPerception: noop,
    });
    lab.practice = {
      records: { [completed.id]: record(completed, true), [attempted.id]: record(attempted, false) },
      available: false,
    };
    lab.home();
    const crossing = [...lab.dialog.querySelectorAll(".title-crossing a")].map(
      (link) => new URL(link.href).searchParams,
    );
    check(
      "The two West 8th links open matching drives in daylight and wet night",
      crossing.length === 2 &&
        crossing.every(
          (params) => params.get("showcase") === "crossing" && !params.has("challenge") && !params.has("watch"),
        ) &&
        crossing[0].get("time") === "afternoon" &&
        crossing[0].get("weather") === "dry" &&
        crossing[1].get("time") === "night" &&
        crossing[1].get("weather") === "rain",
    );
    check(
      "The title's count follows the authored catalog",
      lab.dialog.textContent.includes(`${CHALLENGES.length} situations`),
    );
    lab.challenges();
    const cards = () => [...lab.dialog.querySelectorAll("[data-challenge]")];
    const control = (label) => lab.dialog.querySelector(`[aria-label="${label}"]`);
    const search = () => control("Search challenges");
    const type = (value) => {
      search().value = value;
      search().dispatchEvent(new Event("input", { bubbles: true }));
    };
    const skill = (value) => lab.dialog.querySelector(`[data-skill="${value}"]`);
    const card = (challenge) => lab.dialog.querySelector(`[data-challenge="${challenge.id}"]`);
    const choose = (label, value) => {
      const node = control(`Filter by ${label}`);
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    };
    check(
      "Practice library initially exposes every challenge and clean completion count",
      cards().length === CHALLENGES.length &&
        lab.dialog.querySelector(".library-count")?.textContent === `${CHALLENGES.length} challenges` &&
        lab.dialog
          .querySelector(".library-progress-count")
          ?.textContent.startsWith(`1 of ${CHALLENGES.length} challenges completed cleanly`),
    );
    check(
      "Library cards distinguish manual attempts and clean completions",
      card(completed)?.dataset.status === "completed" &&
        card(completed).querySelector(".drive-you")?.textContent === "Clean 95" &&
        card(completed).querySelector(".drive-stars .sr-only")?.textContent === "3 of 3 stars" &&
        card(attempted)?.dataset.status === "attempted" &&
        card(attempted).querySelector(".drive-you")?.textContent === "Not clean yet" &&
        !card(attempted).querySelector(".drive-stars"),
    );
    check(
      "The Practice tab opens with your licence and a drive that fills it",
      !!lab.dialog.querySelector(".practice-licence .licence")?.dataset.stage &&
        lab.dialog.querySelectorAll(".practice-licence .licence-skill").length === 7 &&
        new URL(lab.dialog.querySelector(".practice-licence .report-next-main").href).searchParams.get("drive") ===
          "manual",
    );
    check(
      "Practise next prioritizes an attempted challenge before an untried one",
      authoredLink(lab.dialog.querySelector(".challenge-next"), attempted, "manual"),
    );
    check(
      "Challenge cards are authored manual links",
      cards().every((anchor) =>
        authoredLink(
          anchor,
          CHALLENGES.find((c) => c.id === anchor.dataset.challenge),
          "manual",
        ),
      ),
    );
    lab.challengeDriver.value = "rules";
    lab.challengeDriver.dispatchEvent(new Event("change", { bubbles: true }));
    check(
      "Changing the challenge driver updates card and next links",
      cards().every((anchor) =>
        authoredLink(
          anchor,
          CHALLENGES.find((c) => c.id === anchor.dataset.challenge),
          "rules",
        ),
      ) && authoredLink(lab.dialog.querySelector(".challenge-next"), attempted, "rules"),
    );
    check(
      "City filters group Vancouver neighbourhoods once",
      [...control("Filter by city").options].filter((option) => option.value === "Vancouver").length === 1,
    );
    const input = search();
    input.focus();
    type("mOnTrÉaL");
    // Search includes lessons: Calgary's right-on-red lesson also discusses Montréal.
    const montrealIds = CHALLENGES.filter((c) => c.map === "montreal" || c.id === "right-on-red")
      .map((c) => c.id)
      .sort()
      .join();
    const foundIds = () =>
      cards()
        .map((anchor) => anchor.dataset.challenge)
        .sort()
        .join();
    check(
      "Practice search ignores case while preserving its node and focus",
      foundIds() === montrealIds &&
        search() === input &&
        document.activeElement === input &&
        input.value === "mOnTrÉaL",
    );
    type("montreal");
    check(
      "Practice search finds accented cities and lesson references without typing accents",
      foundIds() === montrealIds,
    );
    choose("city", "Montréal");
    skill(attempted.difficulty).click();
    choose("weather", attempted.weather);
    choose("progress", "attempted");
    check(
      "Practice search, city, skill, weather and progress filters combine",
      cards().length === 1 && cards()[0].dataset.challenge === attempted.id,
    );
    lab.dialog.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    lab.challenges();
    check(
      "Reopening the library preserves search and filter choices",
      search().value === "montreal" &&
        control("Filter by city").value === "Montréal" &&
        skill(attempted.difficulty).getAttribute("aria-pressed") === "true" &&
        control("Filter by weather").value === attempted.weather &&
        control("Filter by progress").value === "attempted" &&
        cards().length === 1,
    );
    type("no matching challenge qvzt");
    check(
      "Empty challenge searches expose recovery and hide stale next links",
      cards().length === 0 &&
        !lab.dialog.querySelector(".challenge-empty").hidden &&
        lab.dialog.querySelector(".library-next").hidden,
    );
    lab.dialog.querySelector(".challenge-empty button").click();
    check(
      "Clearing empty-search filters restores the catalog and search focus",
      cards().length === CHALLENGES.length &&
        [...lab.dialog.querySelectorAll(".library-find input, .library-find select")].every(
          (node) => node.value === "",
        ) &&
        skill("all").getAttribute("aria-pressed") === "true" &&
        document.activeElement === search() &&
        lab.dialog.querySelector(".challenge-empty").hidden,
    );
    choose("progress", "completed");
    check(
      "Completed progress filter shows only clean manual completions",
      cards().length === 1 && cards()[0].dataset.challenge === completed.id,
    );
    choose("progress", "");
    check(
      "Challenge result counts announce changes to assistive technology",
      lab.dialog.querySelector(".library-count")?.getAttribute("role") === "status" &&
        lab.dialog.querySelector(".library-count")?.getAttribute("aria-live") === "polite",
    );
    lab.dialog.close();

    driveReport = new DriveReport({ onFinish: noop, onNewDrive: noop });
    const report = {
      title: completed.title,
      map: completed.map,
      driver: "rules",
      status: "arrived",
      qualified: true,
      score: 95,
      grade: "A",
      distance_m: 200,
      elapsed_s: 30,
      max_kmh: 40,
      categories: { safety: 100, legality: 100, comfort: 90, control: 100 },
      tips: ["Keep scanning ahead."],
      incidents: [],
      started_at: "2026-11-07T10:00:00Z",
      config: { ...challengeConfig(completed), seed: 9999, weather: "snow", car: "sport" },
      practice: { outcome: null, saved: false },
    };
    driveReport.show(report);
    const links = () => [...driveReport.dialog.querySelectorAll("a")];
    const retry = links().find((anchor) => anchor.textContent.startsWith("Drive it yourself"));
    check(
      "Report retry restores authored conditions and manual driving after an AI drive",
      authoredLink(retry, completed, "manual"),
    );
    const next = links().find((anchor) => anchor.textContent.startsWith("Practise next:"));
    const records = readPractice().records;
    const remaining = CHALLENGES.some((c) => c.id !== completed.id && practiceStatus(c, records) !== "completed");
    const nextChallenge = next && CHALLENGES.find((c) => c.id === new URL(next.href).searchParams.get("challenge"));
    check(
      "Report next links select remaining authored manual practice",
      remaining
        ? !!nextChallenge &&
            nextChallenge.id !== completed.id &&
            practiceStatus(nextChallenge, records) !== "completed" &&
            authoredLink(next, nextChallenge, "manual")
        : !next,
    );
    check(
      "AI reports explain their separation from manual practice",
      driveReport.dialog
        .querySelector(".challenge-practice-note")
        ?.textContent.includes("do not change your manual practice progress"),
    );
    driveReport.show({ ...report, driver: "manual", practice: { outcome: "attempted", saved: true } });
    check(
      "Saved manual attempts explain how to complete the challenge",
      driveReport.dialog.querySelector(".challenge-practice-note")?.textContent.includes("Retry for a clean arrival"),
    );
    driveReport.show({ ...report, driver: "manual", practice: { outcome: "attempted", saved: false } });
    check(
      "Unsaved manual attempts explain why progress is unavailable",
      driveReport.dialog.querySelector(".challenge-practice-note")?.textContent ===
        "Manual attempt was not saved because browser storage is unavailable.",
    );

    const clean = {
      ...report,
      driver: "manual",
      config: challengeConfig(completed),
      branched: false,
      modified: false,
      collisions: 0,
      red_lights: 0,
      stop_signs: 0,
      failed_to_yield: 0,
      off_road_s: 0,
      resets: 0,
    };
    const verdict = () => driveReport.dialog.querySelector(".challenge-verdict")?.textContent;
    driveReport.show({ ...clean, qualified: false });
    check(
      "Challenge debrief shows clean arrival independently of coaching qualification",
      verdict() === "Clean arrival" &&
        driveReport.dialog.querySelector(".challenge-lesson")?.textContent === completed.lesson,
    );
    const number = () => driveReport.dialog.querySelector(".report-number")?.textContent;
    driveReport.show(clean);
    check(
      "The report opens with its verdict, its one number, its stars and one main action",
      number() === "95out of 100Grade A" &&
        driveReport.dialog.querySelector(".report-stars .sr-only")?.textContent === "3 of 3 stars" &&
        driveReport.dialog.querySelectorAll(".button.primary").length === 1 &&
        document.activeElement === driveReport.dialog.querySelector(".challenge-verdict") &&
        [...driveReport.dialog.querySelectorAll("details")].every((fold) => !fold.open),
    );
    driveReport.show(clean, false);
    check(
      "A report that could not be saved says so and offers its export",
      driveReport.dialog.querySelector(".report-storage")?.textContent.includes("not kept. Export the report"),
    );
    driveReport.show({ ...clean, score: 100, red_lights: 1, pothole_hits: 1, status: "finished" });
    check(
      "High scores cannot hide incomplete arrivals or specific safety failures",
      verdict() === "Not clean yet" &&
        [...driveReport.dialog.querySelectorAll(".challenge-failures li")].map((li) => li.textContent).join("|") ===
          "Destination not reached.|red light|hit a pothole too fast",
    );
    const parking = CHALLENGES.find((c) => c.park);
    driveReport.show({
      ...clean,
      config: challengeConfig(parking),
      parking: { result: "parked", within_kerb: false, kerb_m: 0.6 },
    });
    check(
      "Parking debrief explains why reaching the destination was insufficient",
      verdict() === "Not clean yet" &&
        driveReport.dialog.querySelector(".challenge-failures")?.textContent.includes("Not parked within 30 cm"),
    );
    driveReport.show({ ...clean, resets: 1 });
    check(
      "Debrief explains why a reset prevents manual completion",
      verdict() === "Not clean yet" &&
        driveReport.dialog.querySelector(".challenge-failures")?.textContent.includes("Retry without resetting"),
    );
    driveReport.show({ ...clean, off_road_s: undefined });
    check("Saved reports without audit counters cannot claim clean completion", verdict() === "Completion unavailable");
    driveReport.show({ ...clean, config: undefined });
    check(
      "Free-drive reports keep coaching without an authored challenge verdict",
      !driveReport.dialog.querySelector(".challenge-debrief") &&
        verdict() === "Clean drive" &&
        number() === "95out of 100Grade A" &&
        driveReport.dialog.querySelector(".report-next-main")?.textContent.startsWith("Choose your next drive"),
    );

    let replayIndex = null,
      target = 0;
    driveReport.onReplay = (index) => {
      replayIndex = index;
    };
    driveReport.getReplayTarget = (_r, incident) => (!incident || incident.at_s === 5 ? target : null);
    const events = [
      { at_s: 5, at_m: 10, message: "Hard braking" },
      { at_s: 1, at_m: 2, message: "Earlier event" },
    ];
    driveReport.show({ ...clean, incidents: events });
    check(
      "Retained incidents are rewind buttons and expired events retain their text with an explanation",
      driveReport.dialog.querySelectorAll(".incident-replay").length === 1 &&
        driveReport.dialog
          .querySelector(".incident-replay-unavailable")
          ?.textContent.includes("outside the current recording") &&
        driveReport.dialog.querySelector(".report-events")?.textContent.includes("Earlier event"),
    );
    driveReport.dialog.querySelector(".incident-replay").click();
    check(
      "An incident link can seek checkpoint zero and closes the report",
      replayIndex === 0 && !driveReport.dialog.open,
    );
    driveReport.show({ ...clean, incidents: events });
    target = null;
    replayIndex = null;
    driveReport.dialog.querySelector(".incident-replay").click();
    check(
      "Incident links revalidate recording availability before seeking",
      replayIndex === null &&
        driveReport.dialog.open &&
        driveReport.dialog.querySelectorAll(".incident-replay").length === 0,
    );
  } finally {
    lab?.dialog.close();
    lab?.dialog.remove();
    lab?.replay.remove();
    driveReport?.dialog.close();
    driveReport?.dialog.remove();
    fixture.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
  }
  return results;
}
