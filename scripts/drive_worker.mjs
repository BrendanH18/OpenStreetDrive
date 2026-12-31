// A worker thread that drives for a Node runner (scripts/drive_threads.mjs starts them): the Node side
// of static/js/bench/drive-worker.js. `workerData` brings what a page would have: the server's address
// and its session token. What it does with a drive is static/js/bench/drive-host.js, as in a browser.
import { parentPort, workerData } from "node:worker_threads";
import { serverFetch } from "./server_fetch.mjs";

const { base, token } = workerData;
globalThis.document = { querySelector: (selector) => (selector.includes("jev-csrf") ? { content: token } : null) };
globalThis.fetch = serverFetch(base);

const { DriveHost } = await import("../static/js/bench/drive-host.js");
const host = new DriveHost((reply) => parentPort.postMessage(reply));
parentPort.on("message", (message) => host.receive(message));
parentPort.postMessage({ type: "ready" });
