// fetch for a Node runner that drives against the local server: a path goes to `base`, and every request to
// it has a connection of its own. The server ends a connection that has been idle for 5 s (server.py
// KEEP_ALIVE_SECONDS), and Node can send the next request on one that is just being ended. That request fails,
// and a drive whose re-route fails takes the in-page router's detour instead: another drive, by chance of
// timing (issue #239). Closing beats retrying, which could ask a paid model twice.
export function serverFetch(base, { fetch = globalThis.fetch, token = null } = {}) {
  return (path, options) => {
    if (!String(path).startsWith("/")) return fetch(path, { ...options, redirect: "error" });
    const headers = new Headers(options?.headers);
    headers.set("Connection", "close");
    if (token !== null) headers.set("X-Jev-Token", token);
    return fetch(base + path, { ...options, headers, redirect: "error" });
  };
}
