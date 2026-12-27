// Run in a browser: await import('/tests/explorer-tests.js').then(m => m.runExplorerTests()).
// The request stub isolates this dialog from the live simulator and real network.
import { Explorer, filterMaps } from "../js/ui/explorer.js";
import { ExplorerRoutePlan } from "../js/ui/explorer-route-plan.js";
import { withMemoryStores } from "./lab-fixtures.js";
import { tick } from "./storage-fixtures.js";

export async function runExplorerTests() {
  const results = [];
  await withMemoryStores((storage) => {
    storage.setItem("jev-fsd-ui-explorer-sort", JSON.stringify("city"));
    return checkExplorer((name, ok) => results.push({ name, ok: !!ok }));
  });
  return results;
}

async function checkExplorer(check) {
  const maps = [
    {
      id: "kitsilano",
      name: "Kitsilano",
      city: "Vancouver",
      province: "British Columbia",
      character: "Residential",
      description: "Leafy avenues.",
      cached: true,
      stats: { roads: 120, signals: 5 },
      accent: "#6ec7a1",
      extent: [0, 0, 1000, 100],
      preview: [
        {
          major: true,
          pts: [
            [0, 50],
            [1000, 50],
          ],
        },
      ],
    },
    {
      id: "downtown",
      name: "Downtown",
      city: "Vancouver",
      province: "British Columbia",
      character: "City centre",
      description: "Busy streets.",
      cached: true,
      stats: { roads: 140, signals: 9 },
      accent: "#8cadde",
    },
    {
      id: "montreal",
      name: "Le Plateau",
      city: "Montréal",
      province: "Québec",
      character: "One-way streets",
      description: "Angled junctions.",
      cached: false,
      stats: {},
      accent: "#c29be2",
    },
  ];
  const matches = (query) =>
    filterMaps(maps, { query })
      .map((m) => m.id)
      .join();
  check(
    "Search accepts accents, region and driving character",
    matches("montreal quebec one-way") === "montreal" && !matches("montreal alberta one-way"),
  );
  check(
    "Search words can span separate fields",
    matches("Vancouver downtown") === "downtown" && !matches("Montreal downtown"),
  );
  const opener = document.createElement("button");
  opener.id = "explore-world";
  document.body.prepend(opener);
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((a, b) => {
      resolve = a;
      reject = b;
    });
    return { promise, resolve, reject };
  };
  const requests = [],
    mapRequests = [deferred()];
  const request = (path, body, options) => {
    if (path === "/api/maps") return mapRequests.at(-1).promise;
    const response = deferred();
    requests.push({ ...response, body, signal: options.signal });
    return response.promise;
  };
  let closeCount = 0,
    pose = { x: 10, y: 20, heading: 0 };
  const left = [];
  const streets = {
    extent: [0, 0, 100, 100],
    routingBbox: [0, 0, 1, 1],
    nearestLane: () => ({ point: [50, 50], heading: 0 }),
  };
  const asked = [];
  const explorer = new Explorer({
    map: { id: "kitsilano", label: "Kitsilano, Vancouver", bbox: [0, 0, 1, 1] },
    streets,
    routePlan: new ExplorerRoutePlan({ build: () => null }),
    loadMap: (id) => {
      const response = deferred();
      asked.push({ id, ...response });
      return response.promise;
    },
    request,
    getStart: () => ({ ...pose }),
    onDrive: () => {},
    onMap: (id, also) => left.push(`${id} ${also.drive}`),
    onOpen: () => {},
    onClose: () => {
      closeCount++;
    },
  });
  const cards = () => [...explorer.mapsView.querySelectorAll("[data-map]")];
  const card = (id) => cards().find((c) => c.dataset.map === id);
  const order = () =>
    cards()
      .map((c) => c.dataset.map)
      .join();
  const select = (control, value) => {
    control.value = value;
    control.dispatchEvent(new Event("change"));
  };
  const fromHere = ({ body: { from } }) => from.x === pose.x && from.y === pose.y && from.heading === pose.heading;
  try {
    const firstOpen = explorer.open();
    check(
      "Explorer opens on the line of neighbourhoods, a step from the search",
      document.activeElement === explorer.mapsView && explorer.search.tabIndex === 0,
    );
    explorer.search.focus();
    explorer.search.value = "Vancouver";
    explorer.search.dispatchEvent(new Event("input"));
    mapRequests[0].resolve({ maps });
    await tick();
    check(
      "Catalog loading preserves search node, focus and text",
      document.activeElement === explorer.search && explorer.search.value === "Vancouver",
    );
    check(
      "Filtered map cards distinguish same-city neighbourhoods",
      explorer.mapsView.querySelectorAll("[data-map]").length === 2 &&
        explorer.mapsView.textContent.includes("Kitsilano") &&
        explorer.mapsView.textContent.includes("Downtown"),
    );
    check(
      "Current map is exposed to assistive technology",
      explorer.mapsView.querySelector('[data-map="kitsilano"]')?.getAttribute("aria-current") === "location",
    );
    check(
      "Catalog summary counts unique cities separately from maps",
      explorer.summary.textContent === "2 of 3 neighbourhoods · 1 city",
    );
    select(explorer.region, "British Columbia");
    select(explorer.character, "Residential");
    check("Driving style narrows Vancouver to one neighbourhood", order() === "kitsilano");
    select(explorer.region, "Québec");
    check("A conflicting region excludes the matching neighbourhood", order() === "");
    explorer.clearFilters();
    const neutralName = () => explorer.mapsView.getAttribute("aria-label") === "Neighbourhoods";
    const cityOrder = "montreal,downtown,kitsilano";
    check(
      "Saved city order has an accurate group name",
      explorer.sortMaps.value === "city" && order() === cityOrder && neutralName(),
    );
    requests[0].reject(new Error("Temporary route failure"));
    await firstOpen;
    check(
      "Drive errors offer a real retry action",
      explorer.driveStatus.textContent.includes("Temporary route failure") &&
        explorer.driveStatus.querySelector("button")?.textContent === "Retry drives",
    );
    pose = { x: 30, y: 40, heading: 1 };
    explorer.driveStatus.querySelector("button").click();
    await tick();
    check("Retry uses the current vehicle position and heading", fromHere(requests[1]) && explorer.loading);
    explorer.close();
    await tick();
    check("Closing the dialog aborts pending drive work", requests[1].signal.aborted);
    pose = { x: 50, y: 60, heading: -1 };
    const reopened = explorer.open();
    const destination = [70, 80];
    const route = { pts: [[30, 40], destination] };
    requests[1].resolve({ drives: [{ id: "stale", title: "Stale route", route, destination }] });
    await tick();
    check("Reopening requests drives from the new position and heading", fromHere(requests[2]));
    check("Late work cannot populate a reopened dialog", explorer.loading && explorer.drives.length === 0);
    requests[2].resolve({ drives: [] });
    await reopened;
    check(
      "An empty drive list has useful next steps",
      explorer.drivesView.textContent.includes("minimap") && !explorer.loading,
    );
    explorer.search.value = "does not exist";
    explorer.search.dispatchEvent(new Event("input"));
    check("Empty searches offer clear filters", explorer.mapsView.textContent.includes("Clear filters"));
    explorer.mapsView.querySelector("button").click();
    check(
      "Clearing filters restores every map and search focus",
      explorer.mapsView.querySelectorAll("[data-map]").length === 3 &&
        explorer.search.value === "" &&
        document.activeElement === explorer.search,
    );
    const previousCloseCount = closeCount;
    explorer.dialog.close(); // Deliberately use native close, then reopen before its queued event.
    const immediateReopen = explorer.open();
    // Deliver the old close event explicitly: background previews may suspend animation
    // frames, but the late-event guard must work regardless of browser painting.
    explorer.dialog.dispatchEvent(new Event("close"));
    await tick();
    check(
      "Reopening reconciles native close exactly once",
      closeCount === previousCloseCount + 1 && explorer.dialog.open,
    );
    check("A queued old close event cannot abort the new session", !requests[3].signal.aborted && explorer.loading);
    requests[3].resolve({ drives: [] });
    await immediateReopen;
    const failedMaps = deferred();
    mapRequests.push(failedMaps);
    const failedRefresh = explorer.loadMaps();
    failedMaps.reject(new Error("Catalog temporarily unavailable"));
    await failedRefresh;
    check(
      "Catalog errors retain maps and offer retry",
      explorer.mapsView.querySelectorAll("[data-map]").length === 3 &&
        explorer.mapStatus.querySelector("button")?.textContent === "Retry maps",
    );
    const recoveredMaps = deferred();
    mapRequests.push(recoveredMaps);
    explorer.mapStatus.querySelector("button").click();
    check(
      "Retry maps exposes the loading state",
      explorer.mapsLoading && explorer.mapsView.getAttribute("aria-busy") === "true",
    );
    explorer.search.focus();
    recoveredMaps.resolve({ maps });
    await tick();
    check(
      "Catalog retry recovers without disturbing search focus",
      !explorer.mapError && !explorer.mapsLoading && document.activeElement === explorer.search,
    );
    const cachedPreview = card("kitsilano").querySelector("canvas");
    const ctx = cachedPreview.getContext("2d");
    const greenAt = (x) => ctx.getImageData(x, cachedPreview.height / 2, 1, 1).data[1];
    const across = cachedPreview.width;
    check(
      "Wide map previews show margin beyond both endpoints",
      greenAt(across * 0.06) > greenAt(across * 0.01) && greenAt(across * 0.94) > greenAt(across * 0.99),
    );
    const changeOrder = (value, expected) => {
      select(explorer.sortMaps, value);
      check(`Neighbourhoods in ${value} order have an accurate group name`, order() === expected && neutralName());
    };
    changeOrder("name", "downtown,kitsilano,montreal");
    check(
      "Changing map order reuses already drawn artwork",
      card("kitsilano").querySelector("canvas") === cachedPreview,
    );
    changeOrder("city", cityOrder);
    changeOrder("catalog", "kitsilano,downtown,montreal");
    card("downtown").focus();
    select(explorer.sortMaps, "name");
    check(
      "Sorting preserves focus on the same neighbourhood",
      document.activeElement.dataset.map === "downtown" && neutralName(),
    );
    card("montreal").click();
    check("A click on a neighbourhood asks for its map at once", asked.length === 1 && asked[0].id === "montreal");
    check(
      "Choosing a neighbourhood shows it, and the street outside stays",
      !left.length &&
        explorer.dialog.open &&
        explorer.place.name.textContent === "Le Plateau" &&
        card("montreal").getAttribute("aria-pressed") === "true" &&
        card("kitsilano").getAttribute("aria-pressed") === "false" &&
        card("kitsilano").getAttribute("aria-current") === "location",
    );
    check("Each neighbourhood says what is hard about it", explorer.place.hard.textContent.includes("The hard part"));
    card("downtown").click();
    check(
      "One without a note of its own still says what it is like",
      explorer.place.known.textContent === "Busy streets." && !explorer.place.hard.textContent,
    );
    const press = (key) =>
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    const canPlan = (ready) =>
      !explorer.planTrip.hidden &&
      explorer.planTrip.disabled === !ready &&
      explorer.atlas.canvas.getAttribute("aria-label").includes("Enter plans a route") === ready;
    card("kitsilano").click();
    card("kitsilano").focus();
    check("The current streets are ready for planning", canPlan(true));
    press("Home");
    press("End");
    check("Planning waits for the selected streets during arrow dwell", canPlan(false));
    await tick();
    const onTheWay = asked.length;
    for (let i = 0; i < 40 && asked.length === onTheWay; i++) await tick(50);
    check(
      "Arrow keys ask only for the map of the neighbourhood they stop on",
      onTheWay === 2 && asked.length === 3 && asked[2].id === "montreal",
    );
    asked[2].reject(new Error("Map unavailable"));
    await tick();
    check("Planning stays unavailable when the streets fail to load", canPlan(false));
    explorer.driveStatus.querySelector("button").click();
    asked[3].resolve({ ...streets });
    await tick();
    check("Planning is available before suggested drives arrive", canPlan(true) && explorer.loading);
    explorer.planTrip.click();
    check(
      "The planner opens for the retried map",
      !explorer.routePlan.view.hidden && explorer.routePlan.city.id === "montreal",
    );
    explorer.leavePlanner();
    requests.at(-1).resolve({ drives: [] });
    explorer.driveHere.click();
    await tick();
    check("Driving there leaves for it", left.join() === "montreal manual" && explorer.driveHere.disabled);
  } finally {
    explorer.close();
    explorer.dialog.remove();
    opener.remove();
  }
}
