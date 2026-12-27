// Run on /tests: await import('/tests/practice-tests.js').then(m => m.runPracticeTests()).
// Mount a minimal HUD fixture; manual-progress fixtures never write to browser storage.
import { CHALLENGES, challengeConfig } from "../js/lab/challenges.js";
import { PRACTICE_KEY } from "../js/lab/practice.js";
import { authoredLink, captureDownloads, closeLab, withLab } from "./lab-fixtures.js";

export async function runPracticeTests() {
  const results = [],
    check = (name, ok) => results.push({ name, ok: !!ok });
  const previousFocus = document.activeElement;
  const completed = CHALLENGES[0],
    attempted = CHALLENGES.find((c) => c.id === "rain-crossing");
  const record = (challenge, clean) => ({
    version: challenge.version || 1,
    attempts: 1,
    completed: clean,
    best_score: clean ? 95 : null,
    last_at: "2026-11-07T10:00:00Z",
  });
  await withLab(async ({ lab, driveReport, storage, removeLab }) => {
    storage.setItem(
      PRACTICE_KEY,
      JSON.stringify({ [completed.id]: record(completed, true), [attempted.id]: record(attempted, false) }),
    );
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
      "The title counts the authored challenges from the catalog",
      lab.dialog.querySelector('[data-way="challenges"]')?.textContent.includes(`${CHALLENGES.length} situations`),
    );
    lab.challenges();
    const cards = () => [...lab.dialog.querySelectorAll(".challenge-grid [data-challenge]")];
    const card = (challenge) => cards().find((anchor) => anchor.dataset.challenge === challenge.id);
    const control = (label) => lab.dialog.querySelector(`[aria-label="${label}"]`);
    const skill = (name) => lab.dialog.querySelector(`.library-skills [data-skill="${name}"]`);
    const search = () => control("Search challenges");
    const nextLink = () => lab.dialog.querySelector(".challenge-next");
    const type = (value) => {
      search().value = value;
      search().dispatchEvent(new Event("input", { bubbles: true }));
    };
    const choose = (label, value) => {
      const node = control(`Filter by ${label}`);
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const count = lab.dialog.querySelector(".library-count");
    check(
      "Practice library initially exposes every challenge and clean completion count",
      cards().length === CHALLENGES.length &&
        count.textContent === `${CHALLENGES.length} challenges` &&
        skill("all").getAttribute("aria-label") === `All skills: ${CHALLENGES.length} challenges, 1 clean`,
    );
    check(
      "Challenge cards distinguish manual attempts and clean completions",
      card(completed).dataset.status === "completed" &&
        card(completed).querySelector(".drive-you").textContent === "Clean 95" &&
        card(attempted).dataset.status === "attempted" &&
        card(attempted).querySelector(".drive-you").textContent === "Not clean yet",
    );
    check(
      "A clean challenge's card shows its stars, and one not clean yet has none",
      card(completed).querySelector(".drive-stars .sr-only")?.textContent === "3 of 3 stars" &&
        !card(attempted).querySelector(".drive-stars"),
    );
    check(
      "The Practice tab opens with your licence, a drive that fills it and the clean count",
      !!lab.dialog.querySelector(".practice-licence .licence")?.dataset.stage &&
        lab.dialog.querySelectorAll(".practice-licence .licence-skill").length === 7 &&
        new URL(lab.dialog.querySelector(".practice-licence .report-next-main").href).searchParams.get("drive") ===
          "manual" &&
        lab.dialog
          .querySelector(".library-progress-count")
          ?.textContent.startsWith(`1 of ${CHALLENGES.length} challenges completed cleanly`),
    );
    check(
      "Practise next prioritizes an attempted challenge before an untried one",
      authoredLink(nextLink(), attempted, "manual") && nextLink().textContent === `Continue: ${attempted.title}`,
    );
    const authoredCards = (driver) =>
      cards().every((anchor) =>
        authoredLink(
          anchor,
          CHALLENGES.find((c) => c.id === anchor.dataset.challenge),
          driver,
        ),
      );
    check("Challenge cards are authored manual links", authoredCards("manual"));
    lab.challengeDriver.value = "rules";
    lab.challengeDriver.dispatchEvent(new Event("change", { bubbles: true }));
    check(
      "Changing the challenge driver updates card and next links",
      authoredCards("rules") && authoredLink(nextLink(), attempted, "rules"),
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
    const library = lab.library.element;
    lab.dialog.querySelector("#library-tab-tests").click();
    await closeLab(lab);
    lab.challengeFilters = null; // Read the saved filters again, as on a new page.
    lab.challenges();
    check(
      "Reopening the library restores the selected tab, search and filters on fresh controls",
      lab.dialog.open &&
        lab.library.element !== library &&
        !library.isConnected &&
        lab.dialog.querySelector("#library-tab-tests").getAttribute("aria-selected") === "true" &&
        search() !== input &&
        search().value === "montreal" &&
        control("Filter by city").value === "Montréal" &&
        skill(attempted.difficulty).getAttribute("aria-pressed") === "true" &&
        control("Filter by weather").value === attempted.weather &&
        control("Filter by progress").value === "attempted" &&
        cards().length === 1 &&
        cards()[0].dataset.challenge === attempted.id,
    );
    lab.dialog.querySelector("#library-tab-challenges").click();
    type("no matching challenge qvzt");
    const empty = lab.dialog.querySelector(".challenge-empty");
    check(
      "Empty challenge searches expose recovery and hide the stale next drive",
      cards().length === 0 && !empty.hidden && nextLink().closest(".library-next").hidden,
    );
    empty.querySelector("button").click();
    check(
      "Clearing empty-search filters restores the catalog and search focus",
      cards().length === CHALLENGES.length &&
        [search(), ...lab.dialog.querySelectorAll("#library-filters select")].every((node) => node.value === "") &&
        skill("all").getAttribute("aria-pressed") === "true" &&
        document.activeElement === search() &&
        empty.hidden,
    );
    choose("progress", "completed");
    check(
      "Completed progress filter shows only clean manual completions",
      cards().length === 1 && cards()[0].dataset.challenge === completed.id,
    );
    choose("progress", "");
    const announced = lab.dialog.querySelector(".library-count");
    check(
      "Challenge result counts announce changes to assistive technology",
      announced.getAttribute("role") === "status" && announced.getAttribute("aria-live") === "polite",
    );
    await removeLab();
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
    check("Report next links select the remaining attempted drive", authoredLink(next, attempted, "manual"));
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
    const unsaved = { ...clean, score: 92, tips: ["Leave more room."] };
    driveReport.show(unsaved, false);
    const problem = driveReport.dialog.querySelector(".report-storage");
    const button = problem?.querySelector("button");
    const { files, clicks } = captureDownloads(() => button?.click());
    check(
      "The storage warning exports the unsaved report as JSON",
      problem?.textContent.includes("not kept. Export the report") &&
        button?.textContent === "Export the report" &&
        clicks.length === 1 &&
        clicks[0].download.endsWith(".json") &&
        files[0]?.type.startsWith("application/json") &&
        JSON.stringify(JSON.parse(await files[0].text())) === JSON.stringify(unsaved),
    );
    const rain = {
      ...clean,
      title: attempted.title,
      map: attempted.map,
      config: challengeConfig(attempted),
      started_at: "2026-11-07T12:00:00Z",
      practice: { outcome: "completed", saved: true },
    };
    const newsAfter = (version) => {
      const earlier = { ...record(attempted, true), version, best_score: 75 };
      storage.setItem(PRACTICE_KEY, JSON.stringify({ [attempted.id]: earlier }));
      driveReport.remember();
      driveReport.show(rain);
      return driveReport.dialog.querySelector(".report-news")?.textContent;
    };
    const news = newsAfter(1);
    check(
      "An older Rain check completion leaves the current version's first clean arrival intact",
      news?.includes("Your first clean arrival here") &&
        !news.includes("New best") &&
        !driveReport.dialog.querySelector(".debrief-attempt"),
    );
    check(
      "A current Rain check completion still counts toward best score and attempts",
      newsAfter(attempted.version)?.includes("New best, 20 points above 75") &&
        driveReport.dialog.querySelector(".debrief-attempt")?.textContent.includes("1 recorded attempt"),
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
          ?.textContent.includes("no longer in the replay") &&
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
  }).finally(() => {
    if (previousFocus?.isConnected) previousFocus.focus();
  });
  return results;
}
