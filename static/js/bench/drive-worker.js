// A worker that drives for /bench and /arena (bench/drive-pool.js starts a few; bench/drive-host.js is
// what each does). The page's first message brings what a worker cannot read from a document: the
// session token, and whether this is the public demo. The modules load after it, because common.js reads
// the token as it loads.

let host = null;

addEventListener("message", ({ data }) => {
  if (data?.type !== "hello") {
    host?.then((ready) => ready?.receive(data));
    return;
  }
  const { token = "", demo = false } = data;
  globalThis.document = {
    querySelector: (selector) =>
      selector.includes("jev-csrf") ? { content: token } : demo && selector.includes("jev-demo") ? {} : null,
  };
  host = import("./drive-host.js").then(
    ({ DriveHost }) => {
      postMessage({ type: "ready" });
      return new DriveHost((reply) => postMessage(reply));
    },
    (error) => {
      postMessage({ type: "failed", message: String(error?.message || error) });
      return null;
    },
  );
});
