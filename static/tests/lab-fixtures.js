import { challengeConfig } from "../js/lab/challenges.js";
import { DriveLab } from "../js/ui/lab.js";
import { DriveReport } from "../js/ui/drive-report.js";
import { memoryStorage } from "./storage-fixtures.js";

export function authoredLink(anchor, challenge, driver) {
  if (anchor?.tagName !== "A") return false;
  const url = new URL(anchor.href),
    expected = challengeConfig(challenge);
  return (
    url.searchParams.get("drive") === driver &&
    ["challenge", "map", "seed", "weather", "time", "traffic", "car", "clock"].every(
      (key) => url.searchParams.get(key) === String(expected[key]),
    )
  );
}

// Keep both stores private to this visit. Even reading a native storage getter can throw.
export async function withMemoryStores(run) {
  const saved = ["localStorage", "sessionStorage"].map((key) => [key, Object.getOwnPropertyDescriptor(window, key)]);
  try {
    for (const [key] of saved) Object.defineProperty(window, key, { configurable: true, value: memoryStorage() });
    await run(window.localStorage);
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(window, key, descriptor);
      else Reflect.deleteProperty(window, key);
    }
  }
}

export async function closeLab(lab) {
  if (lab.dialog.open) {
    const closed = new Promise((done) => lab.dialog.addEventListener("close", done, { once: true }));
    lab.dialog.close();
    await closed;
  }
  await lab.walked;
}

export function withLab(run) {
  return withMemoryStores(async (storage) => {
    const fixture = document.createElement("div");
    fixture.innerHTML =
      '<div class="hud-top-left"></div><div id="hud-right"></div><div id="hud-left"></div><div id="settings"></div>';
    const events = new AbortController();
    const noop = () => {};
    let lab, driveReport;
    const removeLab = async () => {
      try {
        if (lab) await closeLab(lab);
      } finally {
        events.abort();
        lab?.dialog.remove();
        lab?.replay.remove();
        lab = null;
      }
    };
    document.body.prepend(fixture);
    try {
      lab = new DriveLab({
        city: { city: "Vancouver" },
        demo: true,
        signal: events.signal,
        onScenic: noop,
        onPause: noop,
        onSeek: noop,
        onBranch: noop,
        onLive: noop,
        onAgent: noop,
        onPerception: noop,
      });
      driveReport = new DriveReport({ onFinish: noop, onNewDrive: noop });
      await run({ lab, driveReport, storage, removeLab });
    } finally {
      driveReport?.dialog.close();
      driveReport?.dialog.remove();
      fixture.remove();
      await removeLab();
    }
  });
}

export function captureDownloads(action) {
  const createURL = URL.createObjectURL;
  const blobs = new Map(),
    clicks = [];
  const observe = (event) => {
    const link = event.target.closest?.("a[download]");
    if (!link) return;
    event.preventDefault();
    clicks.push(link);
  };
  document.addEventListener("click", observe, true);
  try {
    URL.createObjectURL = (blob) => {
      const url = createURL.call(URL, blob);
      blobs.set(url, blob);
      return url;
    };
    action();
    return { files: clicks.map((link) => blobs.get(link.href)), clicks };
  } finally {
    document.removeEventListener("click", observe, true);
    URL.createObjectURL = createURL;
  }
}
