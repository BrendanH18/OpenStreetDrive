// Catch module-download failures as well as map/WebGL startup errors.
document.querySelector("[data-page-stuck]")?.remove(); // (this script arrived)
const retry = document.querySelector("#retry-start");
const freeDrive = document.querySelector("#start-free-drive");
const loading = document.querySelector("#loading");
const mark = document.querySelector(".loading-mark");
const message = document.querySelector("#loading-text");
retry.addEventListener("click", () => location.reload());
// (the remembered HUD theme and size before anything draws, so a light HUD does not start dark)
import("./ui/hud-look.js").then(({ applyStoredLook }) => applyStoredLook()).catch(() => {});
// (which step is running, and a note if startup runs slow; ui/loading.js)
let settled = false;
let stopFollowing;
const loadingHelpers = import("./ui/loading.js")
  .then((helpers) => {
    if (settled) return helpers;
    stopFollowing = helpers.followLoading({
      text: message,
      step: document.querySelector("#loading-step"),
      slow: document.querySelector("#loading-slow"),
    });
    return helpers;
  })
  .catch(() => null);

import("./main.js")
  .then(({ boot }) => boot())
  .finally(() => {
    settled = true;
    stopFollowing?.();
  })
  .catch(async (error) => {
    console.error(error);
    // (the modules come as one script, so a mistake in one of them is reported against that script)
    if (error instanceof SyntaxError) console.info("Open the page with ?modules=1 to see which file this is in.");
    document.querySelector("#loading-meter").hidden = true;
    document.querySelector("#loading-step").hidden = true;
    loading.hidden = false;
    loading.dataset.failed = "";
    delete loading.dataset.leaving;
    // (the menu opens before the street is built: what went wrong is on the page under it)
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    mark.hidden = true;
    document.querySelector("#hud").hidden = true;
    document.querySelector("#view").inert = true;
    message.setAttribute("role", "alert");
    message.textContent = `Could not start the simulator: ${error?.message || "loading failed"}`;
    // (the underlying cause, such as the WebGL error behind "3D graphics could not start", for bug reports)
    const causes = [];
    for (let cause = error?.cause; cause && causes.length < 4; cause = cause.cause)
      causes.push(String(cause?.message || cause));
    const details = document.querySelector("#loading-details");
    if (details && causes.length) {
      document.querySelector("#loading-details-text").textContent = causes.join("\n");
      details.hidden = false;
    }
    retry.hidden = false;
    const url = new URL(location.href);
    if (url.search) {
      for (const key of ["challenge", "replay", "showcase", "check", "explore", "trip", "bbox", "map"])
        url.searchParams.delete(key);
      url.searchParams.set("drive", "manual");
      freeDrive.href = url;
      freeDrive.hidden = false;
    }
    retry.focus({ preventScroll: true });
    // (what to try for the likely cause, and the whole report for a bug)
    const helpers = await loadingHelpers;
    if (!helpers) return;
    const hint = helpers.startupHint(error);
    if (hint) {
      document.querySelector("#loading-hint-text").textContent = hint.text;
      const link = document.querySelector("#loading-hint-link");
      if (hint.href) {
        link.href = hint.href;
        link.textContent = hint.label;
        link.hidden = false;
      }
      document.querySelector("#loading-hint").hidden = false;
    }
    const copy = document.querySelector("#copy-startup-details");
    copy.hidden = false;
    copy.addEventListener("click", async () => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(helpers.startupReport(error));
        copied = true;
      } catch {
        copied = false;
      }
      copy.textContent = copied ? "Details copied" : "Copying is blocked; select the details instead";
    });
  });
