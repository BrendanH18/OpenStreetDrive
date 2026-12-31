// The Node runners' fetch (scripts/server_fetch.mjs) never sends a request on a connection the server may be ending.
// node --experimental-default-type=module scripts/test_server_fetch.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { serverFetch } from "./server_fetch.mjs";

const seen = [];
const sockets = new Set();
const server = createServer((request, response) => {
  sockets.add(request.socket);
  let body = "";
  request.on("data", (part) => (body += part));
  request.on("end", () => {
    seen.push({ method: request.method, url: request.url, headers: request.headers, body });
    response.end("ok");
  });
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const base = `http://127.0.0.1:${server.address().port}`;

const get = serverFetch(base);
for (let i = 0; i < 4; i++) assert.equal(await (await get(`/api/route?n=${i}`)).text(), "ok");
assert.equal(sockets.size, 4, "each request has its own connection");
assert.ok(seen.every((r) => r.headers.connection === "close"));
assert.ok(!("x-jev-token" in seen[0].headers));

// The caller's method, headers and body go through, with the session's token when there is one.
const post = serverFetch(base, { token: "session" });
await (
  await post("/api/decide", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
).text();
const sent = seen.at(-1);
assert.equal([sent.method, sent.url, sent.body].join(" "), "POST /api/decide {}");
assert.equal(sent.headers["content-type"], "application/json");
assert.equal(sent.headers["x-jev-token"], "session");

// Anything else is left alone, and never gets the token.
const calls = [];
const other = serverFetch(base, { token: "session", fetch: async (...args) => calls.push(args) });
await other("https://example.com/x", { headers: { A: "1" } });
assert.equal(JSON.stringify(calls), '[["https://example.com/x",{"headers":{"A":"1"},"redirect":"error"}]]');

server.close();
console.log("server fetch: one connection a request");
