// The loading page: the neighbourhood it is opening, how far the street has got and which step is running, a
// note when startup is slow, and on failure a hint for the likely cause and a copyable report. Pure parts are
// checked under Node (scripts/test_k2_hud-ui_loading.mjs); start.js and main.js bind them to the page.

// main.js's loading messages, in order; a message counts as the step whose start it matches.
export const LOADING_STEPS = Object.freeze([
  "Checking simulator status",
  "Loading streets",
  "Building",
  "Starting 3D graphics",
  "Building the neighbourhood",
  "Preparing the drive",
]);
export const SLOW_START_MS = 15000;
// How far the street has got as each piece of it is finished, by the time each takes (the line that
// scripts/startup_times.py writes: Kitsilano and Ottawa on High). The rest is the graphics card's: the shaders it
// has yet to finish, then the first picture.
export const STREET_DONE = Object.freeze({
  map: 0.05,
  scene: 0.15,
  buildings: 0.33,
  plans: 0.345,
  walls: 0.38,
  signs: 0.39,
  trees: 0.415,
  ground: 0.425,
  parks: 0.435,
  furniture: 0.455,
  surroundings: 0.5,
  shore: 0.505,
  sky: 0.51,
  roads: 0.59,
  yards: 0.605,
  world: 0.645,
  features: 0.66,
  parked: 0.735,
  actors: 0.775,
  controls: 0.8,
  shaders: 0.97,
});
const LEAVE_MS = 200; // the fade off the street (css/app.css .overlay[data-leaving])

// What the page says about the place on its way: { name, where, about }, each "" when there is nothing to say.
// `map` is the status's (server.py; static/js/demo/api.js for the static demo).
export function placeLines(map) {
  if (map?.synthetic) return { name: "Practice grid", where: "", about: "" };
  const { label = "", city = "", province = "", description = "" } = map ?? {};
  const name = city && label.endsWith(`, ${city}`) ? label.slice(0, -city.length - 2) : label;
  return { name, where: [city, province].filter(Boolean).join(", "), about: description };
}

// The street's first picture is up: the loading page fades off it, or goes at once (`fade` false).
export function leaveLoading(page, { fade = true, wait = setTimeout } = {}) {
  const gone = () => {
    page.hidden = true;
    page.querySelector("#loading-streets")?.replaceChildren();
  };
  if (!fade) return gone();
  page.dataset.leaving = "";
  wait(gone, LEAVE_MS);
}

// The step number (1-based) a loading message belongs to, or 0 for one that is not a step.
export function loadingStep(text) {
  const message = String(text ?? "").trim();
  let step = 0;
  // (the longest matching start wins, so "Building the neighbourhood" is not "Building")
  let best = 0;
  LOADING_STEPS.forEach((start, i) => {
    if (message.startsWith(start) && start.length > best) {
      best = start.length;
      step = i + 1;
    }
  });
  return step;
}

// What the driver can try for a startup error: { text, href?, label? }, or null when nothing applies.
export function startupHint(error, location = globalThis.location, online = globalThis.navigator?.onLine) {
  const message = [error?.message, ...causesOf(error)].join(" ").toLowerCase();
  // (a device that says it is offline cannot reach the public demo; a server on this machine needs no
  // network, so its errors keep their own hints)
  if (online === false && !onThisMachine(location) && !/3d graphics|webgl|gpu|unknown challenge/.test(message))
    return { text: "This device is offline. Reconnect to the network, then retry." };
  if (/3d graphics|webgl|gpu/.test(message)) {
    const url = new URL(location?.href ?? "http://localhost/");
    url.searchParams.set("quality", "low");
    return {
      text: "Low graphics needs less of the graphics device and can start where High cannot.",
      href: `${url.pathname}${url.search}`,
      label: "Try Low graphics",
    };
  }
  if (/failed to fetch|networkerror|load failed|connection|unreachable|could not reach/.test(message))
    return {
      text: onThisMachine(location)
        ? "The page cannot reach the simulator server. Check that the server (uv run server.py) is still running, then retry."
        : "The connection may have dropped. Check it, then retry.",
    };
  if (/unknown challenge/.test(message)) {
    // (the page without a query opens on the drive lab)
    const home = new URL(location?.href ?? "http://localhost/").pathname;
    return {
      text: "In Drive Lab, choose “Take a challenge” to browse them all.",
      href: home,
      label: "Open Drive Lab",
    };
  }
  return null;
}

// Whether the page came from a server on the same machine (server.py listens on loopback only).
export function onThisMachine(location) {
  try {
    return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(location?.href).hostname);
  } catch {
    return false;
  }
}

export function causesOf(error, limit = 4) {
  const causes = [];
  for (let cause = error?.cause; cause && causes.length < limit; cause = cause.cause)
    causes.push(String(cause?.message || cause));
  return causes;
}

// A plain-text report for "Copy details": the message, its causes, the page and the browser.
export function startupReport(
  error,
  { href = globalThis.location?.href, userAgent = globalThis.navigator?.userAgent } = {},
) {
  const lines = [`Could not start the simulator: ${error?.message || "loading failed"}`];
  for (const cause of causesOf(error)) lines.push(`Cause: ${cause}`);
  if (href) lines.push(`Page: ${href}`);
  if (userAgent) lines.push(`Browser: ${userAgent}`);
  return lines.join("\n");
}

// The slow-start note, naming the step still running: "Still loading streets (step 2 of 6). …".
// `elapsedS` adds how long startup has run so far ("after 30 s").
export function slowNote(n, elapsedS = null) {
  const start = LOADING_STEPS[n - 1];
  const doing = start
    ? ` ${start.charAt(0).toLowerCase()}${start.slice(1)} (step ${n} of ${LOADING_STEPS.length})`
    : "";
  const after = Number.isFinite(elapsedS) && elapsedS >= 1 ? ` after ${Math.round(elapsedS)} s` : "";
  // (the first two steps wait for the network, the rest for this machine)
  const why =
    n === 1 || n === 2
      ? "A slow connection, or a place not opened before, can take a minute."
      : "Large maps and software graphics can take a minute to start.";
  return `Still${doing ? doing : " working"}${after}. ${why}`;
}

// Follows the loading message: "Step n of 6", then a note once startup runs slow.
// Returns a function that stops following (start.js calls it on success or failure).
export function followLoading({
  text,
  step,
  slow,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = () => globalThis.performance?.now() ?? Date.now(),
}) {
  if (!text) return () => {};
  let current = 0;
  const started = now();
  const elapsed = () => (now() - started) / 1000;
  const sync = () => {
    const n = loadingStep(text.textContent);
    if (!n) return;
    current = n;
    if (step) step.textContent = `Step ${n} of ${LOADING_STEPS.length}`;
    // (the slow note names the step still running, and follows it to the next)
    if (slow && !slow.hidden) slow.textContent = slowNote(n, elapsed());
  };
  sync();
  const Observer = globalThis.MutationObserver;
  const observer = Observer ? new Observer(sync) : null;
  observer?.observe(text, { childList: true, characterData: true, subtree: true });
  const timer = setTimer(() => {
    if (!slow) return;
    // (how long startup has run so far, so "still working" has a figure to judge by)
    slow.textContent = slowNote(current, elapsed());
    slow.hidden = false;
  }, SLOW_START_MS);
  return () => {
    observer?.disconnect();
    clearTimer(timer);
    if (slow) slow.hidden = true;
  };
}
