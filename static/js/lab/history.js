import { failures, DECIDED_BY, decidedByTotals, decidedByCounts } from "../bench/metrics.js";
import { compatibleSuiteVersions, CUSTOM_SUITE, LEGACY_SUITE } from "../bench/suite-version.js";
import { FEATURE_METRICS } from "../sim/features/index.js";
import { hashText } from "../brain/recording.js";
import { MAX_ARENA_ATTEMPTS, validateArenaPlan } from "./arena-plan.js";

// (v3: decisions no event links to are compact, and repeats are folded together: lab/trace.js)
export const EVALUATION_SCHEMA = "jev-agent-evaluation-v3";
const SCHEMAS = ["jev-agent-evaluation-v1", "jev-agent-evaluation-v2", EVALUATION_SCHEMA];
// The label arena evaluations are saved and compared under (the browser arena and arena_node.mjs
// --evaluation both use it). 4: time limits start when driving begins.
export const HISTORY_ENGINE_VERSION = "drive-lab-4";
export const EVALUATION_HISTORY_KEY = "jev-fsd-evaluations-v2";
// Saved history, counted as UTF-16 (two bytes a character, see saveEvaluation): about 4.7 million
// characters of JSON, room for a baseline and a new run of every challenge (some 0.98 million each with
// 26 challenges and two drivers, now that compact decisions are folded together), inside the 5 million
// or so characters of ASCII that browsers allow an origin. A browser that allows less reports
// QuotaExceededError, and older runs are dropped.
const MAX_HISTORY_BYTES = 9 * 1024 * 1024;
const CONDITIONS = {
  version: "challenge version",
  map: "map",
  pack: "map-pack version",
  seed: "seed",
  weather: "weather",
  time: "time of day",
  car: "vehicle",
  mode: "decision clock",
  limit_s: "time limit",
};
const COUNTERS = ["collisions", "red_lights", "stop_signs", "failed_to_yield", "hard_brakes"];
const MEASUREMENTS = ["time_s", "off_road_s", "cost_usd"];
const DECISION_SHARES = ["model_share", "local_share", "fallback_share"];
const DECISION_FIELDS = [...DECIDED_BY, ...DECISION_SHARES];
const text = (value) => typeof value === "string" && value.trim().length > 0 && value.length <= 240;
const finite = (value) => Number.isFinite(value) && value >= 0;
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const optional = (value, valid) => value === undefined || valid(value);
// The thresholded audits measure metres or seconds. The others count individual violations.
const AUDITS = new Map([
  ["deadlocks", count],
  ...FEATURE_METRICS.map(({ name, threshold }) => [name, threshold === undefined ? count : finite]),
]);

// A recorded decision's flags, error and snapshots. Up to v2 every decision has them all (`state` and
// `candidates` null only when no event links to it). From v3 one no event links to may instead be a
// compact choice record (lab/trace.js), with no `context_recorded` or snapshots, its flags and error
// only when it has them, and, standing for a run of the same choice, how many it stands for and when
// the last was made.
function validDecision(d, compactAllowed) {
  if (compactAllowed && d.context_recorded === undefined) {
    return (
      d.state === undefined &&
      d.candidates === undefined &&
      (d.chosen_check === undefined || (d.motion !== "stop" && d.chosen_id !== null && text(d.chosen_check))) &&
      (d.error === undefined || text(d.error)) &&
      (d.flags === undefined ||
        (Array.isArray(d.flags) && d.flags.length > 0 && d.flags.length <= 20 && d.flags.every(text))) &&
      (d.repeats === undefined
        ? d.until_s === undefined
        : Number.isSafeInteger(d.repeats) && d.repeats > 1 && finite(d.until_s) && d.until_s >= d.at_s)
    );
  }
  return (
    d.chosen_check === undefined &&
    d.repeats === undefined &&
    d.until_s === undefined &&
    Array.isArray(d.flags) &&
    d.flags.length <= 20 &&
    d.flags.every(text) &&
    (d.error == null || typeof d.error === "string") &&
    typeof d.context_recorded === "boolean" &&
    (d.state === null ? !d.context_recorded : record(d.state)) &&
    (d.candidates === null
      ? !d.context_recorded
      : Array.isArray(d.candidates) &&
        d.candidates.length <= 100 &&
        d.candidates.every(
          (c) =>
            record(c) &&
            text(c.id) &&
            typeof c.eligible === "boolean" &&
            (c.reject === null || text(c.reject)) &&
            (c.target_mps === null || finite(c.target_mps)),
        ))
  );
}

const lastDecisionId = (d) => d.id - 1 + (d.repeats ?? 1);

function validEventLink(e, contextTimes, schema) {
  if (e.decision_id === null)
    return e.decision_age_s === null || (schema !== EVALUATION_SCHEMA && finite(e.decision_age_s));
  const at = contextTimes.get(e.decision_id);
  if (at === undefined || at > e.at_s) return false;
  if (e.decision_age_s === null) return schema !== EVALUATION_SCHEMA;
  // The writer rounds the event time and decision age separately to milliseconds.
  return finite(e.decision_age_s) && Math.abs(e.at_s - at - e.decision_age_s) <= 0.001 + 1e-9;
}

// A name a person gave a saved evaluation: one line of at most 80 characters.
export const MAX_LABEL_LENGTH = 80;
export function cleanLabel(label) {
  if (label == null) return null;
  if (typeof label !== "string") throw new Error("An evaluation's name must be text.");
  const clean = label.replace(/\s+/g, " ").trim();
  if (clean.length > MAX_LABEL_LENGTH)
    throw new Error(`An evaluation's name can have at most ${MAX_LABEL_LENGTH} characters.`);
  return clean || null;
}

// The first thing wrong with one result, for the import error: the field's name, so a hand-edited or
// truncated export can be repaired. Null when the simple per-field rules find nothing (the result
// may still fail a rule such as its trace's ordering).
export function resultProblem(r) {
  if (!record(r)) return "not an object";
  for (const k of ["challenge", "map", "brain", "weather", "time", "car"]) if (!text(r[k])) return k;
  if (!["lockstep", "realtime"].includes(r.mode)) return "mode";
  if (!Number.isSafeInteger(r.version) || r.version < 1) return "version";
  if (!Number.isSafeInteger(r.seed)) return "seed";
  if (!(Number.isSafeInteger(r.pack) && r.pack >= 0) && !text(r.pack)) return "pack";
  for (const k of COUNTERS) if (!count(r[k])) return k;
  for (const k of MEASUREMENTS) if (!finite(r[k])) return k;
  for (const [k, valid] of AUDITS) if (!optional(r[k], valid)) return k;
  for (const k of ["arrived", "stopped"]) if (typeof r[k] !== "boolean") return k;
  if (r.latency_p50_ms !== null && !finite(r.latency_p50_ms)) return "latency_p50_ms";
  if (!record(r.report)) return "report";
  if (!finite(r.report.score) || r.report.score > 100) return "report.score";
  if (typeof r.report.qualified !== "boolean") return "report.qualified";
  if (!Array.isArray(r.report.incidents)) return "report.incidents";
  if (!Number.isSafeInteger(r.report.model_version) || r.report.model_version < 1) return "report.model_version";
  if (r.report.status !== (r.simulation_error ? "error" : r.stopped ? "stopped" : r.arrived ? "arrived" : "timeout"))
    return "report.status";
  return null;
}

const verdict = (r) => {
  const f = failures(r);
  return { failures: f, pass: !r.stopped && f.length === 0 };
};

// Imports are data only. Validate before replacing the current view or saved history.
export function validateEvaluation(value) {
  if (!value || !SCHEMAS.includes(value.schema))
    throw new Error("Choose a Jev agent evaluation JSON export (v1, v2 or v3).");
  const status = ["complete", "stopped", "error", "imported"].includes(value.status) ? value.status : "imported";
  if (
    !Number.isSafeInteger(value.challenge_version) ||
    value.challenge_version < 1 ||
    !Array.isArray(value.results) ||
    (!value.results.length && (!value.plan || !["stopped", "error"].includes(status))) ||
    value.results.length > MAX_ARENA_ATTEMPTS ||
    !text(value.created_at) ||
    !Number.isFinite(Date.parse(value.created_at))
  )
    throw new Error("The evaluation has invalid dates, versions or results.");
  if (value.suite_version !== undefined && ![LEGACY_SUITE, CUSTOM_SUITE].includes(value.suite_version))
    throw new Error("The evaluation has an unknown suite version.");
  const results = value.results.map((r, index) => {
    if (r?.suite_version !== value.suite_version) throw new Error("The evaluation disagrees on suite version.");
    const problem = resultProblem(r);
    if (
      problem ||
      !optional(r.parked, (parked) => typeof parked === "boolean") ||
      !optional(r.trace_truncated, (truncated) => typeof truncated === "boolean") ||
      // (who decided, reported for every driver but Rules: bench/metrics.js)
      (DECISION_FIELDS.some((k) => r[k] !== undefined) &&
        !(
          DECIDED_BY.every((k) => count(r[k])) &&
          r.partial_decisions <= r.model_decisions &&
          DECISION_SHARES.every((k) => r[k] === null || (finite(r[k]) && r[k] <= 1))
        )) ||
      (r.simulation_error !== undefined && !text(r.simulation_error)) ||
      // (an open-track drive, brain/tracks.js: bench/metrics.js trackFields)
      (r.track === undefined
        ? r.flagged_choices !== undefined || r.flagged_by_check !== undefined
        : !(
            r.track === "open" &&
            count(r.flagged_choices) &&
            record(r.flagged_by_check) &&
            Object.keys(r.flagged_by_check).every(text) &&
            Object.values(r.flagged_by_check).every(count) &&
            Object.values(r.flagged_by_check).reduce((a, n) => a + n, 0) === r.flagged_choices
          )) ||
      r.report.incidents.length > 100 ||
      r.report.incidents.some((e) => !record(e) || !finite(e.at_s) || !text(e.type) || !text(e.message))
    ) {
      throw new Error(
        `The export contains an invalid evaluation result at attempt ${index + 1}${problem ? ` (${problem})` : ""}.`,
      );
    }
    if (value.schema !== SCHEMAS[0] && (!finite(r.limit_s) || r.limit_s === 0 || !text(r.engine_version)))
      throw new Error(`The export is missing its evaluation conditions at attempt ${index + 1}.`);
    if (
      r.decisions_trace !== undefined &&
      (!Array.isArray(r.decisions_trace) ||
        r.decisions_trace.length > 600 ||
        r.decisions_trace.some(
          (d, i, trace) =>
            !record(d) ||
            !finite(d.at_s) ||
            (i > 0 && d.at_s < (trace[i - 1].until_s ?? trace[i - 1].at_s)) ||
            !Number.isSafeInteger(d.id) ||
            (i > 0 && d.id <= lastDecisionId(trace[i - 1])) ||
            d.id < 1 ||
            !text(d.source) ||
            !["drive", "stop", "reverse"].includes(d.motion) ||
            !(d.chosen_id === null || text(d.chosen_id)) ||
            !optional(d.headlights, text) ||
            !validDecision(d, value.schema === EVALUATION_SCHEMA) ||
            !Number.isSafeInteger(lastDecisionId(d)),
        ))
    )
      throw new Error(`The export contains an invalid decision trace at attempt ${index + 1}.`);
    const contextTimes = new Map(
      (r.decisions_trace || []).filter((d) => d.context_recorded).map((d) => [d.id, d.at_s]),
    );
    if (
      r.events !== undefined &&
      (!Array.isArray(r.events) ||
        r.events.length > 1000 ||
        r.events.some(
          (e, i, events) =>
            !record(e) ||
            !finite(e.at_s) ||
            (i > 0 && e.at_s < events[i - 1].at_s) ||
            !text(e.type) ||
            !text(e.message) ||
            !validEventLink(e, contextTimes, value.schema) ||
            !optional(e.count, (n) => count(n) && n > 0),
        ))
    )
      throw new Error(`The export contains an invalid incident timeline at attempt ${index + 1}.`);
    // (an import's shares are derived from its validated counts, so a row and the summary agree)
    const decided =
      r.model_decisions === undefined
        ? {}
        : decidedByCounts({
            model: r.model_decisions,
            partial: r.partial_decisions,
            local: r.local_decisions,
            fallback: r.fallback_decisions,
          });
    return { ...r, ...decided, ...verdict(r) };
  });
  const label = cleanLabel(value.label);
  return {
    schema: value.schema,
    ...(value.suite_version === undefined ? {} : { suite_version: value.suite_version }),
    challenge_version: value.challenge_version,
    created_at: value.created_at,
    ...(label ? { label } : {}),
    status,
    ...(value.plan === undefined ? {} : { plan: validateArenaPlan(value.plan, results, status, text) }),
    results,
  };
}

// Which run an evaluation is, as a hash: all of it but its name, which can change after it is saved, and its
// verdicts, which are worked out from the rest. Before suite labels, legacy runs omitted the label
// on the run and every attempt. An outline (below) carries the hash of its whole run.
export function runDigest(run) {
  if (run.digest) return run.digest;
  const suite_version = run.suite_version === LEGACY_SUITE ? undefined : run.suite_version;
  return hashText(
    JSON.stringify({
      ...run,
      suite_version,
      label: undefined,
      results: run.results.map((r) => ({ ...r, suite_version, failures: undefined, pass: undefined })),
    }),
  );
}

// A saved run without its recordings and measurements, some 2% of it: what the arena's saved list, pickers,
// trend, estimate and baseline suggestion use. It is kept as text in the run's index entry, so the page
// opens without reading a run. The verdicts are worked out when it is listed, by the same rules as a whole
// run's, so it keeps every field failures() reads (scripts/test_arena_storage.mjs checks that). Raise the
// version when an outline must keep more: an entry with another version is outlined again from its run.
// Version 1 could outlive a same-size rename by a tab that wrote only the byte count.
// Version 2 hashed an explicitly labelled legacy export differently from its pre-label original.
const OUTLINE_VERSION = 3;
const OUTLINE_FIELDS = [
  ...Object.keys(CONDITIONS),
  ...["challenge", "brain", "track", "suite_version", "engine_version", "wall_ms"],
  ...["arrived", "stopped", "simulation_error", "parked", "flagged_choices"],
];
const OUTLINE_COUNTS = [...COUNTERS, ...AUDITS.keys(), "off_road_s"]; // (left out when 0)
function outlineOf(run, bytes) {
  const pick = (r, keys) => Object.fromEntries(keys.map((k) => [k, r[k]]));
  const results = run.results.map((r) => ({
    ...pick(r, OUTLINE_FIELDS),
    ...pick(
      r,
      OUTLINE_COUNTS.filter((k) => r[k]),
    ),
    report: { model_version: r.report.model_version },
  }));
  // Only the label can change under the same id. Keep it handy for a page that has listed the run before.
  const { label, ...fields } = run;
  return {
    version: OUTLINE_VERSION,
    bytes,
    label,
    text: JSON.stringify({ ...fields, digest: runDigest(run), results }),
  };
}
// The outline an index entry holds, or null when it needs rebuilding from the saved run.
function listedRun({ outline, bytes }) {
  if (outline?.version !== OUTLINE_VERSION || outline.bytes !== bytes) return null;
  try {
    const run = JSON.parse(outline.text);
    if (outline.label) run.label = outline.label;
    return { ...run, results: run.results.map((r) => ({ ...r, ...verdict(r) })) };
  } catch {
    return null;
  }
}

function evaluationKey(value) {
  try {
    return JSON.stringify(validateEvaluation(value));
  } catch {
    return null;
  }
}

const LOCAL_RUNS = 10;
const fallbackBytes = (json) => Math.max(json.length * 2, new Blob([json]).size);
const RENAME_TOO_LARGE = "This name would exceed the browser history limit. Choose a shorter name or free up space.";
const HISTORY_CHANGED = "Saved evaluations changed. Review the list and confirm again.";

function parseFallback(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const valid = [];
  for (const run of parsed) {
    try {
      valid.push(validateEvaluation(run));
    } catch {
      continue;
    }
    if (valid.length === LOCAL_RUNS) break;
  }
  return valid;
}

export function readEvaluations(storage) {
  try {
    storage ||= globalThis.localStorage;
    return parseFallback(storage.getItem(EVALUATION_HISTORY_KEY));
  } catch {
    return [];
  }
}

// Saves `run` first in the history, dropping the oldest runs to fit; `keep` (a saved run, such as the
// chosen baseline) is dropped only when nothing else is left to drop.
export function saveEvaluation(run, storage, keep = null) {
  const validated = validateEvaluation(run);
  storage ||= globalThis.localStorage;
  const old = parseFallback(storage.getItem(EVALUATION_HISTORY_KEY)),
    runs = [validated, ...old],
    keepJson = evaluationKey(keep),
    kept = old.find((r) => keepJson !== null && JSON.stringify(r) === keepJson);
  const drop = () => {
    const i = runs.findLastIndex((r, k) => k > 0 && r !== kept);
    runs.splice(i > 0 ? i : runs.length - 1, 1);
  };
  if (runs.length > LOCAL_RUNS) drop();
  let json = JSON.stringify(runs);
  while (runs.length > 1 && fallbackBytes(json) > MAX_HISTORY_BYTES) {
    drop();
    json = JSON.stringify(runs);
  }
  if (fallbackBytes(json) > MAX_HISTORY_BYTES)
    throw new Error("This evaluation is too large for browser history. Export it to keep a copy.");
  for (;;) {
    try {
      storage.setItem(EVALUATION_HISTORY_KEY, json);
      break;
    } catch (error) {
      if (!["QuotaExceededError", "NS_ERROR_DOM_QUOTA_REACHED"].includes(error?.name) || runs.length === 1) throw error;
      drop();
      json = JSON.stringify(runs);
    }
  }
  return runs;
}

// Saved arena history lives in IndexedDB, where a run of every challenge (some 3.7 MB each with 60
// challenges and two drivers) is not bound by localStorage's few megabytes. The newest
// MAX_SAVED_RUNS runs are kept within MAX_SAVED_BYTES of JSON; older ones are dropped first, and a
// browser quota (QuotaExceededError) drops more. Where IndexedDB is missing or throws (private
// windows, blocked storage, Node), the store falls back to localStorage and its 9 MB cap above.
// History saved in localStorage before is moved into IndexedDB once, and its key removed.
export const EVALUATION_DB = "jev-fsd-arena";
export const MAX_SAVED_RUNS = 20;
export const MAX_SAVED_BYTES = 200 * 1024 * 1024;
// The largest file Import JSON reads, compressed or not: every saved run in one bundle, with room for the
// bundle's own text and the suite labels an export states on older attempts.
export const MAX_IMPORT_BYTES = MAX_SAVED_BYTES + 1024 * 1024;
const RUNS = "evaluations",
  INDEX = "evaluation-index", // (the index holds { id, created_at, bytes, outline, ... }, cheap to list)
  META = "metadata",
  LAST_ID = "last-id",
  MIGRATED = "migrated-fallback-copies";
const OPEN_TIMEOUT_MS = 5000;
const request = (r) =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // A request error bubbles before the transaction aborts and sets tx.error.
    tx.onabort = () => reject(tx.error || new DOMException("The transaction was aborted.", "AbortError"));
  });
const sameSummary = (a, b) =>
  a.created_at === b.created_at && a.status === b.status && a.count === b.count && a.bytes === b.bytes;
const summary = (run, bytes) => ({
  created_at: run.created_at,
  status: run.status,
  count: run.results.length,
  bytes,
  outline: outlineOf(run, bytes),
});
// Where an index entry sits in the history: the `order` a migration gave it (ids are never reused, so
// they cannot place a moved run among older saved ones), or else its id. Orders stay below later ids.
const position = (entry) => (Number.isFinite(entry.order) ? entry.order : entry.id);

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    // Version 3 closes old writers before outlining runs. Every rename now replaces the outline in
    // the same transaction, even when the old and new names have the same byte count.
    const open = indexedDB.open(EVALUATION_DB, 3);
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new Error("IndexedDB did not open."));
    }, OPEN_TIMEOUT_MS);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(RUNS)) db.createObjectStore(RUNS);
      if (!db.objectStoreNames.contains(INDEX)) db.createObjectStore(INDEX, { keyPath: "id" });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    open.onsuccess = () => {
      clearTimeout(timer);
      const db = open.result;
      if (late) {
        db.close();
        return;
      } // (the page went on with the localStorage history)
      db.onversionchange = () => db.close();
      resolve(db);
    };
    open.onerror = () => {
      clearTimeout(timer);
      reject(open.error);
    };
    open.onblocked = () => {
      clearTimeout(timer);
      late = true;
      reject(new Error("IndexedDB is blocked."));
    };
  });
}

// An origin-wide lock keeps a fallback tab's read and write together during migration.
function withFallbackLock(operation) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(EVALUATION_HISTORY_KEY, operation) : operation();
}

// The pre-IndexedDB history, newest first, as a store with the same interface. It lists whole runs: they
// are all in one value, so there is nothing to put off reading.
function localHistory(storage) {
  const local = () => storage || globalThis.localStorage;
  return {
    kind: "localStorage",
    limit: LOCAL_RUNS,
    sameRun: (a, b) => a.created_at === b.created_at && runDigest(a) === runDigest(b),
    async list() {
      return readEvaluations(storage);
    },
    async read(run) {
      return run;
    },
    async save(run, keep = null) {
      return withFallbackLock(() => saveEvaluation(run, storage, keep));
    },
    async remove(run) {
      return withFallbackLock(() => {
        const runs = parseFallback(local().getItem(EVALUATION_HISTORY_KEY)),
          json = evaluationKey(run),
          at = json === null ? -1 : runs.findIndex((r) => JSON.stringify(r) === json);
        if (at === -1) return runs;
        const remaining = runs.filter((_, k) => k !== at);
        if (!remaining.length) local().removeItem(EVALUATION_HISTORY_KEY);
        else local().setItem(EVALUATION_HISTORY_KEY, JSON.stringify(remaining));
        return remaining;
      });
    },
    // Removes every saved run.
    async clear(confirmed = null) {
      return withFallbackLock(() => {
        if (confirmed) {
          const current = parseFallback(local().getItem(EVALUATION_HISTORY_KEY));
          if (JSON.stringify(current) !== JSON.stringify(confirmed)) throw new Error(HISTORY_CHANGED);
        }
        local().removeItem(EVALUATION_HISTORY_KEY);
        return [];
      });
    },
    // How much is saved against the limits, counting both UTF-16 and encoded bytes as on save.
    async usage() {
      let raw = null;
      try {
        raw = local().getItem(EVALUATION_HISTORY_KEY);
      } catch {
        /* unavailable storage holds nothing */
      }
      return {
        kind: "localStorage",
        runs: parseFallback(raw).length,
        bytes: raw ? fallbackBytes(raw) : 0,
        limit_runs: LOCAL_RUNS,
        limit_bytes: MAX_HISTORY_BYTES,
      };
    },
    // Names a saved run (null or "" removes the name), leaving its place in the history.
    async rename(run, label) {
      return withFallbackLock(() => {
        const runs = parseFallback(local().getItem(EVALUATION_HISTORY_KEY)),
          json = evaluationKey(run),
          at = json === null ? -1 : runs.findIndex((r) => JSON.stringify(r) === json);
        if (at === -1) throw new Error("That evaluation is no longer saved.");
        runs[at] = validateEvaluation({ ...runs[at], label: cleanLabel(label) ?? undefined });
        const updated = JSON.stringify(runs);
        if (fallbackBytes(updated) > MAX_HISTORY_BYTES) throw new Error(RENAME_TOO_LARGE);
        local().setItem(EVALUATION_HISTORY_KEY, updated);
        return runs;
      });
    },
  };
}

function databaseHistory(db, { maxRuns, maxBytes }) {
  let entries = []; // { id, run }, newest first, each run an outline
  const ids = new WeakMap();
  const unreadable = new Set(); // (ids whose record turned out damaged when it was read)
  const runs = () => entries.map((e) => e.run);
  let started = 0,
    rendered = 0;
  const sorted = (index) =>
    index
      .filter((entry) => Number.isSafeInteger(entry?.id) && entry.id > 0)
      .sort((a, b) => position(b) - position(a) || b.id - a.id);
  const usedBytes = (index) => index.reduce((sum, entry) => sum + (finite(entry.bytes) ? entry.bytes : 0), 0);

  async function list() {
    const sequence = ++started;
    const outlined = [];
    try {
      const tx = db.transaction([INDEX, RUNS], "readonly");
      const done = finished(tx);
      const loaded = (async () => {
        const index = sorted(await request(tx.objectStore(INDEX).getAll()));
        const known = new Map(entries.map((e) => [e.id, e.run]));
        const bare = index.filter((entry) => {
          const previous = known.get(entry.id);
          if (previous && (entry.outline?.version !== OUTLINE_VERSION || entry.outline.label === previous.label))
            return false;
          const run = listedRun(entry);
          if (run) known.set(entry.id, run);
          return !run;
        });
        // (the runs an earlier version saved are read this once, for their outlines)
        const store = tx.objectStore(RUNS);
        const records = await Promise.all(bare.map((entry) => request(store.get(entry.id))));
        bare.forEach((entry, k) => {
          try {
            if (!records[k]) return;
            const outline = outlineOf(validateEvaluation(records[k]), entry.bytes);
            known.set(entry.id, listedRun({ outline, bytes: entry.bytes }));
            outlined.push({ id: entry.id, outline });
          } catch {
            /* a damaged record is left out */
          }
        });
        return index
          .filter((i) => known.has(i.id) && !unreadable.has(i.id))
          .map((i) => ({ id: i.id, run: known.get(i.id) }));
      })();
      const [snapshot] = await Promise.all([loaded, done]);
      if (sequence >= rendered) {
        rendered = sequence;
        entries = snapshot;
        for (const e of entries) ids.set(e.run, e.id);
      }
    } catch {
      /* a temporary read failure leaves the last successful snapshot visible */
    }
    if (outlined.length) await keepOutlines(outlined);
    return runs();
  }

  // Adds the outlines made for an earlier version's entries to the index, changing nothing else in them. A
  // browser that refuses the write keeps its history as it is, and the next opening tries again.
  async function keepOutlines(outlined) {
    try {
      const tx = db.transaction(INDEX, "readwrite"),
        index = tx.objectStore(INDEX),
        done = finished(tx);
      const writes = outlined.map(async ({ id, outline }) => {
        const entry = await request(index.get(id));
        // (another tab may have deleted the run, or renamed it, since it was read)
        if (entry?.bytes === outline.bytes && !listedRun(entry)) index.put({ ...entry, outline });
      });
      await Promise.all([done, ...writes]);
    } catch {
      /* as above */
    }
  }

  const keepId = (keep) => {
    if (!keep) return null;
    if (ids.has(keep)) return ids.get(keep);
    try {
      const copy = keep.digest ? keep : validateEvaluation(keep),
        digest = runDigest(copy);
      return entries.find(({ run }) => run.digest === digest && run.label === copy.label)?.id ?? null;
    } catch {
      return null;
    }
  };
  return {
    kind: "indexedDB",
    limit: maxRuns,
    sameRun: (a, b) => ids.has(a) && ids.get(a) === ids.get(b),
    list,
    // The whole run behind a listed one. Null when it is no longer saved, or its record is damaged: it then
    // leaves the list too.
    async read(run) {
      const id = keepId(run);
      if (id == null) return null;
      const tx = db.transaction(RUNS, "readonly");
      const [record] = await Promise.all([request(tx.objectStore(RUNS).get(id)), finished(tx)]);
      try {
        const whole = validateEvaluation(record);
        ids.set(whole, id);
        return whole;
      } catch {
        unreadable.add(id);
        entries = entries.filter((entry) => entry.id !== id);
        return null;
      }
    },
    // Saves `run` as the newest, dropping the oldest runs to keep within the limits; `keep` (a saved
    // run, such as the chosen baseline) is dropped only when nothing else is left to drop. Drops and
    // the write are one transaction, so a failed save leaves the history as it was.
    async save(run, keep = null) {
      const validated = validateEvaluation(run),
        json = JSON.stringify(validated),
        bytes = new Blob([json]).size;
      if (bytes > maxBytes)
        throw new Error("This evaluation is too large for browser history. Export it to keep a copy.");
      const kept = keepId(keep),
        entry = summary(validated, bytes);
      for (let extra = 0; ; extra++) {
        const tx = db.transaction([RUNS, INDEX, META], "readwrite"),
          store = tx.objectStore(RUNS),
          index = tx.objectStore(INDEX),
          metadata = tx.objectStore(META),
          done = finished(tx);
        done.catch(() => {
          /* reported below */
        });
        let after,
          left = 0;
        try {
          const [stored, lastId] = await Promise.all([request(index.getAll()), request(metadata.get(LAST_ID))]);
          const old = sorted(stored);
          // (never an id used before, even after the newest run is deleted: another tab may still map the
          // old id to the run it named, and would delete the new one in its place)
          const id = old.reduce((max, i) => Math.max(max, i.id), count(lastId) ? lastId : 0) + 1;
          if (!Number.isSafeInteger(id)) throw new Error("Evaluation history has exhausted its record IDs.");
          const drop = new Set();
          const droppable = () =>
            old.findLast((i) => !drop.has(i.id) && i.id !== kept) || old.findLast((i) => !drop.has(i.id));
          const total = () => old.reduce((sum, i) => sum + (drop.has(i.id) ? 0 : i.bytes), bytes);
          while (old.length > drop.size && (old.length - drop.size + 1 > maxRuns || total() > maxBytes))
            drop.add(droppable().id);
          // (after the browser's quota refused the write `extra` times, as many more of the oldest)
          for (let k = 0; k < extra && old.length > drop.size; k++) drop.add(droppable().id);
          left = old.length - drop.size;
          for (const key of drop) {
            store.delete(key);
            index.delete(key);
          }
          store.put(validated, id);
          index.put({ id, ...entry });
          metadata.put(id, LAST_ID);
          after = [{ id }, ...old.filter((i) => !drop.has(i.id))];
          await done;
        } catch (error) {
          try {
            tx.abort();
          } catch {
            /* already finished */
          }
          await done.catch(() => {});
          if (error?.name === "QuotaExceededError" && left > 0) continue;
          throw error;
        }
        rendered = started + 1;
        const saved = { id: after[0].id, run: listedRun(entry) };
        ids.set(saved.run, saved.id);
        entries = [saved, ...entries.filter((e) => after.some((i) => i.id === e.id))];
        return list();
      }
    },
    async remove(run) {
      const id = keepId(run);
      if (id != null) {
        const tx = db.transaction([RUNS, INDEX, META], "readwrite"),
          metadata = tx.objectStore(META),
          done = finished(tx);
        await Promise.all([
          request(metadata.get(LAST_ID)).then((lastId) => {
            tx.objectStore(RUNS).delete(id);
            tx.objectStore(INDEX).delete(id);
            // Version 1 histories may still contain ids that predate the counter.
            if (!count(lastId) || id > lastId) metadata.put(id, LAST_ID);
          }),
          done,
        ]);
        rendered = started + 1;
        entries = entries.filter((entry) => entry.id !== id);
      }
      return list();
    },
    // Removes every saved run in one transaction. The id counter stays, so no id is ever reused.
    async clear(confirmed = null) {
      const expected = confirmed && new Set(confirmed.map((run) => ids.get(run)));
      const tx = db.transaction([RUNS, INDEX, META], "readwrite"),
        store = tx.objectStore(RUNS),
        index = tx.objectStore(INDEX),
        metadata = tx.objectStore(META),
        done = finished(tx);
      await Promise.all([
        Promise.all([request(index.getAll()), request(metadata.get(LAST_ID))]).then(([stored, lastId]) => {
          if (expected && (stored.length !== expected.size || stored.some(({ id }) => !expected.has(id))))
            throw new Error(HISTORY_CHANGED);
          let last = count(lastId) ? lastId : 0;
          for (const entry of stored) {
            if (Number.isSafeInteger(entry?.id)) last = Math.max(last, entry.id);
            store.delete(entry.id);
            index.delete(entry.id);
          }
          if (last > 0) metadata.put(last, LAST_ID);
        }),
        done,
      ]);
      rendered = started + 1;
      entries = [];
      return list();
    },
    // How much is saved against the limits, from the index alone (no run is read).
    async usage() {
      const tx = db.transaction(INDEX, "readonly");
      const [stored] = await Promise.all([request(tx.objectStore(INDEX).getAll()), finished(tx)]);
      const index = sorted(stored);
      return {
        kind: "indexedDB",
        runs: index.length,
        bytes: usedBytes(index),
        limit_runs: maxRuns,
        limit_bytes: maxBytes,
      };
    },
    // Names a saved run (null or "" removes the name), leaving its id and place in the history.
    async rename(run, label) {
      const id = keepId(run);
      if (id == null) throw new Error("That evaluation is no longer saved.");
      const tx = db.transaction([RUNS, INDEX], "readwrite"),
        store = tx.objectStore(RUNS),
        index = tx.objectStore(INDEX),
        done = finished(tx);
      done.catch(() => {
        /* reported below */
      });
      let renamed;
      try {
        const [saved, stored] = await Promise.all([request(store.get(id)), request(index.getAll())]);
        const old = stored.find((entry) => entry.id === id);
        if (!saved || !old) throw new Error("That evaluation is no longer saved.");
        const whole = validateEvaluation({ ...saved, label: cleanLabel(label) ?? undefined }),
          digest = listedRun(old)?.digest, // (a name does not change which run it is)
          entry = { ...old, ...summary({ ...whole, digest }, new Blob([JSON.stringify(whole)]).size) };
        if (usedBytes(stored) - old.bytes + entry.bytes > maxBytes) throw new Error(RENAME_TOO_LARGE);
        store.put(whole, id);
        index.put(entry);
        renamed = listedRun(entry);
        await done;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* already finished */
        }
        await done.catch(() => {});
        throw error;
      }
      rendered = started + 1;
      ids.set(renamed, id);
      entries = entries.map((entry) => (entry.id === id ? { id, run: renamed } : entry));
      return list();
    },
  };
}

// Moves the localStorage history into the database, leaving out runs already there (a move interrupted
// before the key was removed), then removes the key. The fallback runs and the saved ones are put in the
// order they were created, so the limits drop the oldest runs, not the moved ones. Each kept run's
// `order` records its place, leaving every saved run's id as it is; later saves take higher ids.
async function migrate(db, storage, { maxRuns, maxBytes }) {
  let raw;
  try {
    storage ||= globalThis.localStorage;
    raw = storage.getItem(EVALUATION_HISTORY_KEY);
  } catch {
    return;
  }
  if (raw == null) return;
  const legacy = parseFallback(raw);
  if (legacy.length) {
    if (legacy.some((run) => new Blob([JSON.stringify(run)]).size > maxBytes))
      throw new Error("A saved evaluation exceeds the IndexedDB history budget.");
    const tx = db.transaction([RUNS, INDEX, META], "readwrite"),
      store = tx.objectStore(RUNS),
      index = tx.objectStore(INDEX),
      metadata = tx.objectStore(META),
      done = finished(tx);
    done.catch(() => {
      /* reported below */
    });
    try {
      const [old, lastId, migrated] = await Promise.all([
        request(index.getAll()),
        request(metadata.get(LAST_ID)),
        request(metadata.get(MIGRATED)),
      ]);
      const pending = [...legacy].reverse().map((run) => {
        const json = JSON.stringify(run);
        return { run, key: hashText(json), entry: summary(run, new Blob([json]).size) };
      });
      const matching = old.filter((entry) => pending.some((p) => sameSummary(p.entry, entry)));
      const copies = new Map();
      for (const saved of await Promise.all(matching.map((entry) => request(store.get(entry.id))))) {
        if (!saved) continue;
        const key = hashText(JSON.stringify(saved));
        copies.set(key, (copies.get(key) ?? 0) + 1);
      }
      // A fallback tab may still hold copies that were deleted or evicted in IndexedDB.
      if (Array.isArray(migrated))
        for (const pair of migrated)
          if (Array.isArray(pair) && text(pair[0]) && count(pair[1]))
            copies.set(pair[0], Math.max(copies.get(pair[0]) ?? 0, pair[1]));
      const previous = old.reduce((max, i) => Math.max(max, i.id), count(lastId) ? lastId : 0);
      const occurrences = new Map();
      const moving = [];
      for (const { run, key, entry } of pending) {
        occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
        const count = copies.get(key) ?? 0;
        if (count) {
          copies.set(key, count - 1);
          continue;
        }
        moving.push({ run, entry });
      }
      // Oldest first by creation time (a tie keeps the saved runs' order, then the fallback runs' order).
      const created = (item) => {
        const time = Date.parse((item.saved ?? item.entry).created_at);
        return Number.isFinite(time) ? time : -Infinity;
      };
      const saved = old.sort((a, b) => position(a) - position(b) || a.id - b.id);
      const combined = [...saved.map((entry) => ({ saved: entry })), ...moving].sort(
        (a, b) => created(a) - created(b) || 0,
      );
      let bytes = combined.reduce((total, item) => total + (item.saved ?? item.entry).bytes, 0);
      let first = 0;
      while (first < combined.length && (combined.length - first > maxRuns || bytes > maxBytes)) {
        const item = combined[first++];
        bytes -= (item.saved ?? item.entry).bytes;
        if (item.saved) {
          store.delete(item.saved.id);
          index.delete(item.saved.id);
        }
      }
      const kept = combined.slice(first);
      // (each kept run's rank is its position, so repeated moves never need fractions)
      let id = previous;
      kept.forEach((item, rank) => {
        const order = rank + 1;
        if (item.saved) {
          if (position(item.saved) !== order) index.put({ ...item.saved, order });
          return;
        }
        id++;
        if (!Number.isSafeInteger(id)) throw new Error("Evaluation history has exhausted its record IDs.");
        store.put(item.run, id);
        index.put({ id, ...item.entry, order });
      });
      if (id > previous) metadata.put(id, LAST_ID);
      metadata.put([...occurrences], MIGRATED);
      await done;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* already finished */
      }
      throw error;
    }
  }
  try {
    // A tab that fell back to localStorage may have saved another run during the move.
    if (storage.getItem(EVALUATION_HISTORY_KEY) === raw) {
      storage.removeItem(EVALUATION_HISTORY_KEY);
      if (storage.getItem(EVALUATION_HISTORY_KEY) === null) {
        const tx = db.transaction(META, "readwrite");
        const done = finished(tx);
        tx.objectStore(META).delete(MIGRATED);
        await done;
      }
    }
  } catch {
    /* moved; the next open skips what is there */
  }
}

// Opens the saved arena history: { kind, limit, list(), read(run), save(run, keep), remove(run), ... }, all
// async, with runs newest first. IndexedDB lists outlines (outlineOf above) and read() gives the whole run.
// Never rejects: without a working IndexedDB it is the localStorage history.
export async function openEvaluationHistory({
  indexedDB,
  storage,
  maxRuns = MAX_SAVED_RUNS,
  maxBytes = MAX_SAVED_BYTES,
} = {}) {
  let db;
  try {
    indexedDB ??= globalThis.indexedDB;
    if (!indexedDB) return localHistory(storage);
    maxRuns = count(maxRuns) && maxRuns > 0 ? Math.min(maxRuns, MAX_SAVED_RUNS) : MAX_SAVED_RUNS;
    maxBytes = finite(maxBytes) && maxBytes >= 1 ? Math.min(Math.floor(maxBytes), MAX_SAVED_BYTES) : MAX_SAVED_BYTES;
    db = await openDatabase(indexedDB);
    await withFallbackLock(() => migrate(db, storage, { maxRuns, maxBytes }));
    return databaseHistory(db, { maxRuns, maxBytes });
  } catch {
    try {
      db?.close();
    } catch {
      /* closing is best effort */
    }
    return localHistory(storage);
  }
}

// Local history accepts the mutually compatible legacy and custom suites. The comparison
// still checks suite compatibility and rejects missing conditions even on matching keys.
export const observationKey = (r) =>
  JSON.stringify([
    r.brain,
    r.challenge,
    ...Object.keys(CONDITIONS).map((key) => r[key]),
    r.engine_version,
    r.track ?? "guarded",
    r.report?.model_version,
  ]);

export function conditionDifferences(a, b) {
  const differences = Object.entries(CONDITIONS)
    .filter(([k]) => a[k] == null || b[k] == null || a[k] !== b[k])
    .map(([, label]) => label);
  if (!compatibleSuiteVersions(a, b)) differences.push("suite version");
  if (!a.engine_version || !b.engine_version || a.engine_version !== b.engine_version)
    differences.push("simulation version");
  // (the guarded and open tracks are different conditions: brain/tracks.js)
  if ((a.track ?? "guarded") !== (b.track ?? "guarded")) differences.push("track");
  if (
    a.report?.model_version == null ||
    b.report?.model_version == null ||
    a.report.model_version !== b.report.model_version
  )
    differences.push("scoring version");
  return differences;
}

export function compareResult(result, baseline, brain) {
  if (!Array.isArray(baseline?.results)) return { reasons: ["no baseline results"] };
  const candidates = baseline.results.filter((r) => r.challenge === result.challenge && r.brain === brain);
  if (!candidates.length) return { reasons: ["challenge absent from baseline"] };
  const conditions = candidates.map((r) => ({ before: r, reasons: conditionDifferences(result, r) }));
  const matches = conditions.filter(({ reasons }) => !reasons.length);
  if (matches.length > 1) return { reasons: ["duplicate baseline results"] };
  if (!matches.length) {
    return { reasons: conditions.sort((a, b) => a.reasons.length - b.reasons.length)[0].reasons };
  }
  const { before } = matches[0];
  if (result.stopped || before.stopped) return { reasons: ["stopped attempt"] };
  if (result.simulation_error || before.simulation_error) return { reasons: ["simulation error"] };
  return { before, reasons: [] };
}

export const incidentCount = (r) => r.collisions + r.red_lights + r.stop_signs + r.failed_to_yield;
export function summarizeResults(results) {
  const mean = (key) => {
    const values = results.map((r) => r[key]).filter(Number.isFinite);
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  };
  return {
    count: results.length,
    pass_rate: results.length ? results.filter((r) => r.pass && !r.stopped).length / results.length : 0,
    incidents: results.reduce((sum, r) => sum + incidentCount(r), 0),
    hard_brakes: results.reduce((sum, r) => sum + r.hard_brakes, 0),
    latency_p50_ms: mean("latency_p50_ms"),
    cost_usd: results.reduce((sum, r) => sum + r.cost_usd, 0),
    ...decidedByTotals(results),
  };
}
