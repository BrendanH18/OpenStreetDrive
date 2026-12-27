// Small shared helpers: API calls with the session token, formatting, DOM building.

// (no page in a Node check that only needs the pure helpers: bench/metrics.js loads the feature registry)
const TOKEN = globalThis.document?.querySelector('meta[name="jev-csrf"]')?.content || "";

// `timeoutMs` (optional) gives up on a request that has not answered in time, with an error that says so;
// the caller's own `signal` still cancels it silently. The time is counted in steps: a page that was frozen
// (its first frame can take longer than the limit on a slow device) loses one, then hears the answer.
const TIMEOUT_STEPS = 20;
export async function api(path, body, { signal, timeoutMs = 0 } = {}) {
  if (!(timeoutMs > 0)) return request(path, body, signal);
  const controller = new AbortController();
  const forward = () => controller.abort(signal.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener("abort", forward, { once: true });
  let steps = 0;
  const timer = setInterval(() => {
    if (++steps === TIMEOUT_STEPS) controller.abort(new DOMException("The request timed out.", "TimeoutError"));
  }, timeoutMs / TIMEOUT_STEPS);
  try {
    return await request(path, body, controller.signal);
  } catch (error) {
    if (!signal?.aborted && controller.signal.reason?.name === "TimeoutError")
      throw new Error("The simulator took too long to answer. Try again.", { cause: error });
    throw error;
  } finally {
    clearInterval(timer);
    signal?.removeEventListener("abort", forward);
  }
}

async function request(path, body, signal) {
  if (document.querySelector('meta[name="jev-demo"]')) {
    const { demoApi } = await import("./demo/api.js");
    return demoApi(path, body, { signal });
  }
  const opts =
    body === undefined
      ? { headers: { "X-Jev-Token": TOKEN }, signal }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Jev-Token": TOKEN },
          body: JSON.stringify(body),
          signal,
        };
  let res;
  try {
    res = await fetch(path, opts);
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    throw new Error("Could not reach the simulator server. Check the connection and try again.", { cause: error });
  }
  let data;
  try {
    data = await res.json();
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    if (res.ok) throw new Error("The simulator server returned unreadable JSON.", { cause: error });
  }
  if (!res.ok) {
    const message =
      typeof data?.error === "string" && data.error.trim() ? data.error : `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.jevStatus = data?.jev_status;
    throw err;
  }
  return data;
}

export const ms = (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);
export function usd(v) {
  if (!v) return "$0";
  if (v < 0.0001) return `$${v.toFixed(7)}`;
  if (v < 0.01) return `$${v.toFixed(5)}`;
  return `$${v.toFixed(4)}`;
}
export const num = (v) => Number(v || 0).toLocaleString("en-US");
export const pct = (p) => `${Math.round(p * 100)}%`;
export const r1 = (v) => Math.round(v * 10) / 10;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style" && typeof v === "object") {
      for (const [property, value] of Object.entries(v)) {
        if (property.startsWith("--")) node.style.setProperty(property, value);
        else node.style[property] = value;
      }
    } else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function svgNode(tag, attrs = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  if (children.length) node.append(...children);
  return node;
}

export function actionButton(label, onclick, options = "chip-button") {
  const attrs = typeof options === "string" ? { class: options } : options;
  return h("button", { type: "button", ...attrs, onclick }, label);
}
export function selectInput(attrs, choices, value) {
  const select = h(
    "select",
    attrs,
    choices.map(([id, label]) => h("option", { value: String(id) }, label)),
  );
  if (value !== undefined) select.value = String(value);
  return select;
}
export function tableHead(labels) {
  return h(
    "thead",
    {},
    h(
      "tr",
      {},
      labels.map((label) => h("th", { scope: "col" }, label)),
    ),
  );
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const setText = (node, value) => {
  const text = String(value);
  if (node && node.textContent !== text) node.textContent = text;
};

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// Seeded RNG (mulberry32) so traffic is reproducible.
export function rng(seed) {
  let a = seed >>> 0;
  const random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  random.getState = () => a >>> 0;
  random.setState = (value) => {
    a = value >>> 0;
  };
  random.clone = () => rng(a);
  return random;
}

// A page of the app: its root is the folder above js/, which is the site root locally and the project
// path on the public demo (/OpenStreetDrive/), so links stay inside the demo.
export function appUrl(path = "", params = null) {
  const base = new URL("../", import.meta.url);
  const url = new URL(path.replace(/^\//, ""), base);
  if (params) url.search = new URLSearchParams(params).toString();
  return url.href;
}
