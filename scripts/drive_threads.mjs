// Worker threads for a Node runner's drives: what static/js/bench/drive-pool.js starts in a page, so that
// `--jobs N` drives N routes at once in one process. Each thread (scripts/drive_worker.mjs) loads the
// simulation and the map once and takes one drive after another, as a browser's drive worker does.
//
//   const pool = new DrivePool(jobs, { start: () => startDriveThread({ base, token }) });
import { Worker } from "node:worker_threads";

// A thread with the few members of a browser Worker that the pool uses. `base` is the server's address
// (http://127.0.0.1:8322) and `token` its session token (scripts/cli_tools.mjs benchPage).
export function startDriveThread({ base, token }) {
  const thread = new Worker(new URL("./drive_worker.mjs", import.meta.url), { workerData: { base, token } });
  const worker = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage: (message) => thread.postMessage(message),
    terminate: () => thread.terminate(),
  };
  thread.on("message", (data) => worker.onmessage?.({ data }));
  thread.on("messageerror", () => worker.onmessageerror?.());
  thread.on("error", (error) => worker.onerror?.({ message: String(error?.message || error) }));
  // (a thread that ends on its own: out of memory, say)
  thread.on("exit", (code) => worker.onerror?.({ message: `A drive thread stopped (exit code ${code}).` }));
  return worker;
}
