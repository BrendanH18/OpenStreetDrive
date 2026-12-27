// Readings of an arena evaluation beyond the table's filters (lab/arena-view.js): outcome counts, a
// drives-by-agents matrix, what a decision trace mostly chose and where two agents first chose
// differently, an attempt against its baseline, time estimates, a shareable setup, and exports.
// Pure functions of saved results; the arena page (lab/arena.js) draws them.
import { r1, rng } from "../common.js";
import { arenaOutcome } from "./arena-view.js";
import { fold } from "./text.js";

// How many attempts ended each way, for the chips above the table.
export function outcomeCounts(results) {
  const counts = { pass: 0, fail: 0, stopped: 0, error: 0 };
  for (const r of results) counts[arenaOutcome(r)]++;
  return counts;
}

// One row per drive and track, one cell per agent (its latest attempt, or null), in first-seen
// order. `split` marks a drive on which one agent passed and another, not stopped, did not.
export function resultMatrix(results) {
  const agents = [...new Set(results.map((r) => r.brain))];
  const rows = new Map();
  for (const r of results) {
    const track = r.track ?? "guarded",
      key = `${r.challenge}|${track}`;
    if (!rows.has(key)) rows.set(key, { challenge: r.challenge, track, cells: new Map() });
    rows.get(key).cells.set(r.brain, r);
  }
  return {
    agents,
    rows: [...rows.values()].map((row) => {
      const verdicts = [...row.cells.values()].filter((r) => !r.stopped).map((r) => r.pass);
      return {
        ...row,
        cells: agents.map((id) => row.cells.get(id) ?? null),
        split: verdicts.includes(true) && verdicts.includes(false),
      };
    }),
  };
}

// The table columns a person has hidden (by index; the first column always stays).
export const ARENA_COLUMNS_KEY = "jev-fsd-arena-columns-v1";
export function readHiddenColumns(columns, storage) {
  try {
    const raw = JSON.parse((storage ?? globalThis.localStorage)?.getItem(ARENA_COLUMNS_KEY) || "[]");
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((index) => Number.isInteger(index) && index > 0 && index < columns));
  } catch {
    return new Set();
  }
}
export function writeHiddenColumns(hidden, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(ARENA_COLUMNS_KEY, JSON.stringify([...hidden].sort((a, b) => a - b)));
    return true;
  } catch {
    return false;
  }
}

// The notification shown when an evaluation ends while its tab is in the background.
export const ARENA_NOTIFY_KEY = "jev-fsd-arena-notify-v1";
export function finishNotice(run) {
  const total = run.plan?.attempts?.length ?? run.results.length;
  const title = { complete: "Evaluation complete", error: "Evaluation failed" }[run.status] ?? "Evaluation stopped";
  const done = run.results.length < total ? ` · ${run.results.length} of ${total} attempts driven` : "";
  return { title, body: `${run.results.filter((r) => r.pass).length}/${run.results.length} passes${done}` };
}

// The rows shown as a Markdown table, for an issue or a pull request.
export function arenaMarkdown(headers, rows) {
  const cell = (value) =>
    value == null
      ? "—"
      : String(value)
          .replaceAll("\\", "\\\\")
          .replaceAll("|", "\\|")
          .replace(/\s*\n\s*/g, " ");
  return `${[headers, headers.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n")}\n`;
}

// One attempt in the page address (`attempt`), so a link opens its run details.
// (encodeURIComponent leaves "~" alone, and an agent ID may hold one)
export const attemptParam = (r) =>
  [r.brain, r.challenge, r.track ?? "guarded"].map((part) => encodeURIComponent(part).replaceAll("~", "%7E")).join("~");
export function findAttempt(results, value) {
  if (!value) return null;
  const parts = String(value)
    .split("~")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return null;
      }
    });
  if (parts.length !== 3 || parts.includes(null)) return null;
  const [brain, challenge, track] = parts;
  return (
    results.find((r) => r.brain === brain && r.challenge === challenge && (r.track ?? "guarded") === track) ?? null
  );
}

// (a compact record stands for `repeats` decisions with the same choice: lab/trace.js)
const weight = (d) => Math.max(1, d.repeats || 0);
const tally = (trace, keyOf) => {
  const counts = new Map();
  let total = 0;
  for (const d of trace) {
    counts.set(keyOf(d), (counts.get(keyOf(d)) ?? 0) + weight(d));
    total += weight(d);
  }
  return [...counts]
    .sort(([a, m], [b, n]) => n - m || String(a).localeCompare(String(b)))
    .map(([key, n]) => ({ key, count: n, share: total ? n / total : 0 }));
};

// What an attempt's decisions chose, most frequent first: the manoeuvre, or the motion when a
// decision had no manoeuvre.
export const choiceHistogram = (trace) => tally(trace, (d) => d.chosen_id || d.motion);
// Who answered: the driver, a local answer, a Rules fallback.
export const sourceCounts = (trace) => tally(trace, (d) => d.source);
export const tallyText = (entries, limit = 4) =>
  entries
    .slice(0, limit)
    .map(({ key, count, share }) => `${String(key).replaceAll("_", " ")} ${Math.round(share * 100)}% (${count})`)
    .join(" · ") + (entries.length > limit ? ` · ${entries.length - limit} more` : "");

// The decision trace and the event timeline as spreadsheet rows.
export function decisionsCsv(trace) {
  return {
    headers: ["Decision", "Time s", "Until s", "Repeats", "Source", "Motion", "Manoeuvre", "Flags", "Error"],
    rows: trace.map((d) => [
      d.id,
      d.at_s,
      d.until_s ?? null,
      weight(d),
      d.source,
      d.motion,
      d.chosen_id,
      (d.flags ?? []).join("; ") || null,
      d.error || null,
    ]),
  };
}
export function eventsCsv(events) {
  return {
    headers: ["Time s", "Type", "Message", "Count", "Decision", "Decision age s"],
    rows: events.map((e) => [e.at_s, e.type, e.message, e.count ?? 1, e.decision_id ?? null, e.decision_age_s ?? null]),
  };
}

const finishEvent = (result) =>
  result.events?.findLast((e) => ["arrived", "timeout", "stopped", "simulation_error"].includes(e.type));

// Older exports kept signal cues in the trace clock. The cues and drive durations use tenths
// of a second. In lockstep the first decision is made at the start or one tick later.
export function elapsedAttempt(result) {
  const finish = finishEvent(result);
  const excessMs = Math.round((finish?.at_s - result.time_s) * 1000);
  if (!(excessMs > 50)) return result;
  // Arrival is reported before the last step increments the drive clock.
  const offset = (excessMs + (finish.type === "arrived" ? Math.round(1000 / 60) : 0)) / 1000;
  const first = result.decisions_trace?.[0]?.at_s;
  const origin = r1(result.mode === "lockstep" && Math.abs(first - offset) < 0.1 ? first : offset);
  if (origin > first || origin > result.events[0].at_s) return result;
  const elapsed = (time) => Math.round((time - origin) * 1000) / 1000;
  return {
    ...result,
    events: result.events.map((e) => ({ ...e, at_s: elapsed(e.at_s) })),
    decisions_trace: result.decisions_trace?.map((d) => ({
      ...d,
      at_s: elapsed(d.at_s),
      ...(d.until_s === undefined ? {} : { until_s: elapsed(d.until_s) }),
    })),
  };
}

// Where each event sits along the drive, as a percentage of its duration, for the timeline strip.
export function timelineMarks(events, duration) {
  const end = Math.max(duration || 0, ...events.map((e) => e.at_s), 0);
  return events.map((e, index) => ({
    index,
    type: e.type,
    at_s: e.at_s,
    left: end > 0 ? Math.max(0, Math.min(100, (e.at_s / end) * 100)) : 0,
    label: `${e.at_s} s · ${e.message}${e.count > 1 ? ` ×${e.count}` : ""}`,
  }));
}

// An attempt against its matched baseline attempt: each measurement with both values and the
// change, and the failures that came or went.
const DIFF_FIELDS = [
  ["Time", "time_s", "s"],
  ["Hard brakes", "hard_brakes", ""],
  ["Collisions", "collisions", ""],
  ["Red lights", "red_lights", ""],
  ["Missed stops", "stop_signs", ""],
  ["Failed yields", "failed_to_yield", ""],
  ["Off road", "off_road_s", "s"],
  ["Flagged choices", "flagged_choices", ""],
  ["Decisions", "decisions", ""],
  ["Cost", "cost_usd", "USD"],
];
export function attemptDiff(r, before) {
  const rows = DIFF_FIELDS.filter(([, key]) => Number.isFinite(r[key]) && Number.isFinite(before[key])).map(
    ([label, key, unit]) => ({
      label,
      unit,
      before: before[key],
      after: r[key],
      delta: Number((r[key] - before[key]).toFixed(6)),
    }),
  );
  const was = new Set(before.failures ?? []),
    now = new Set(r.failures ?? []);
  return {
    outcome: { before: arenaOutcome(before), after: arenaOutcome(r) },
    rows,
    changed: rows.filter((row) => row.delta !== 0).length,
    added: [...now].filter((failure) => !was.has(failure)),
    removed: [...was].filter((failure) => !now.has(failure)),
  };
}

const recordedUntil = (trace) => trace.at(-1).until_s ?? trace.at(-1).at_s;

// The first different choices in force in the shared interval. With no known drive end,
// stop at the earlier last recorded decision.
export function firstDivergence(mine, theirs, end) {
  if (!mine?.length || !theirs?.length) return null;
  const at = (trace, time) => trace.findLast((d) => d.at_s <= time) ?? null;
  end ??= Math.min(recordedUntil(mine), recordedUntil(theirs));
  const times = [...new Set([...mine, ...theirs].map((d) => d.at_s))].filter((t) => t <= end).sort((a, b) => a - b);
  for (const time of times) {
    const a = at(mine, time),
      b = at(theirs, time);
    if (!a || !b) continue;
    if (a.chosen_id !== b.chosen_id || a.motion !== b.motion)
      return {
        at_s: time,
        mine: { chosen_id: a.chosen_id, motion: a.motion },
        theirs: { chosen_id: b.chosen_id, motion: b.motion },
      };
  }
  return null;
}
export const choiceText = (choice) => `${(choice.chosen_id || "no manoeuvre").replaceAll("_", " ")} (${choice.motion})`;

export function traceComparisonText(result, other, name) {
  const mine = result.decisions_trace,
    theirs = other.decisions_trace;
  if (!mine?.length || !theirs?.length) return `No decision trace to compare with ${name}.`;
  const through = (r) => {
    const last = recordedUntil(r.decisions_trace);
    if (r.trace_truncated) return last;
    const finish = finishEvent(r);
    return Math.max(last, finish?.at_s ?? r.time_s ?? 0);
  };
  const start = Math.max(mine[0].at_s, theirs[0].at_s),
    end = Math.min(through(result), through(other));
  const note = result.trace_truncated || other.trace_truncated ? " A trace was truncated." : "";
  if (start > end) return `No overlapping recorded decisions with ${name}.${note}`;
  const split = firstDivergence(mine, theirs, end);
  if (split)
    return `First differs from ${name} at ${split.at_s} s: chose ${choiceText(split.mine)}, ${name} chose ${choiceText(split.theirs)}.${note}`;
  const span = start === end ? `at ${start} s` : `from ${start} s to ${end} s`;
  return `Recorded choices matched ${name} ${span}.${note}`;
}

// What an agent's passes cost: dollars per clean arrival, or null when it paid nothing or passed none.
export function costPerPass(rows) {
  const passes = rows.filter((r) => r.pass && !r.stopped).length;
  const cost = rows.reduce((sum, r) => sum + (Number.isFinite(r.cost_usd) ? r.cost_usd : 0), 0);
  return passes && cost > 0 ? cost / passes : null;
}

// An agent's slowest clean arrival and its attempt with the most incidents (null when it had none).
export function agentExtremes(rows, incidents) {
  const clean = rows.filter((r) => r.pass && !r.stopped && Number.isFinite(r.time_s));
  const slowest = clean.reduce((worst, r) => (!worst || r.time_s > worst.time_s ? r : worst), null);
  const most = rows.reduce((worst, r) => (incidents(r) > (worst ? incidents(worst) : 0) ? r : worst), null);
  return { slowest, most };
}

// The drives no agent passed, and those every agent passed (each counted once per track, among
// the attempts that finished).
export function driveDifficulty(results) {
  const { rows } = resultMatrix(results);
  const finished = (row) => row.cells.filter((r) => r && !r.stopped);
  const judged = rows.filter((row) => finished(row).length);
  return {
    drives: judged.length,
    none: judged.filter((row) => finished(row).every((r) => !r.pass)).map((row) => row.challenge),
    all: judged.filter((row) => finished(row).every((r) => r.pass)).map((row) => row.challenge),
  };
}

// How long a planned evaluation should take to compute, from the wall time of the latest saved
// attempt by the same agent at the same drive on the same clock. Attempts never run before take the
// mean of those that were. Null when none was.
export function estimatePlanSeconds(plan, saved) {
  const latest = new Map();
  for (const run of [...saved].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)))
    for (const r of run.results)
      if (!r.stopped && r.mode === plan.mode && Number.isFinite(r.wall_ms))
        latest.set(JSON.stringify([r.challenge, r.brain]), r.wall_ms);
  const known = plan.attempts.map((pair) => latest.get(JSON.stringify(pair))).filter(Number.isFinite);
  if (!known.length) return null;
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  return {
    seconds: (known.reduce((a, b) => a + b, 0) + mean * (plan.attempts.length - known.length)) / 1000,
    known: known.length,
    total: plan.attempts.length,
  };
}

// How fast an attempt was computed: wall seconds, and simulated seconds per wall second.
export function simRate(r) {
  if (!Number.isFinite(r?.wall_ms) || r.wall_ms <= 0 || !Number.isFinite(r.time_s)) return null;
  return { wall_s: r.wall_ms / 1000, rate: (r.time_s * 1000) / r.wall_ms };
}

// The drives whose title, ID, map, place, hazard, difficulty or weather has every search word.
export function matchDrives(drives, query, place = () => "") {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...drives];
  return drives.filter((drive) => {
    const text = fold(
      [drive.title, drive.id, drive.map, place(drive), drive.hazard, drive.difficulty, drive.weather, drive.time].join(
        " ",
      ),
    );
    return terms.every((term) => text.includes(term));
  });
}

// A whole setup in a link: the agents, the decision clock, the track and the drives.
export const ARENA_SETUP_KEYS = ["setup_agents", "setup_clock", "setup_track", "setup_drives"];
const idList = (value, limit) =>
  [
    ...new Set(
      String(value ?? "")
        .split(",")
        .map((id) => id.trim()),
    ),
  ]
    .filter((id) => id && id.length <= 200)
    .slice(0, limit);
export function writeArenaSetup(params, { agents, mode, track, drives }) {
  params.set("setup_agents", agents.join(","));
  params.set("setup_clock", mode);
  params.set("setup_track", track);
  params.set("setup_drives", drives.join(","));
  return params;
}
export function readArenaSetup(params) {
  if (!params.has("setup_agents") || !params.has("setup_drives")) return null;
  const agents = idList(params.get("setup_agents"), 50),
    drives = idList(params.get("setup_drives"), 300);
  if (!agents.length || !drives.length) return null;
  return {
    agents,
    drives,
    mode: params.get("setup_clock") === "realtime" ? "realtime" : "lockstep",
    track: params.get("setup_track") === "open" ? "open" : "guarded",
  };
}

// An evaluation with this many paid attempts starts only on a second press.
export const PAID_CONFIRMATION_ATTEMPTS = 20;
export const needsPaidConfirmation = (paidAttempts, threshold = PAID_CONFIRMATION_ATTEMPTS) =>
  Number.isFinite(paidAttempts) && paidAttempts >= threshold;

// What each of the core failures means, for the outcome cell's tooltip. A failure a registered
// feature words gets the general line.
const FAILURE_HELP = {
  timeout: "The time limit ran out before the car arrived.",
  stuck: "The car stopped making progress, deadlock recovery did not free it, and the time limit ran out.",
  collision: "The car touched a vehicle, a person or an object.",
  "red light": "The car crossed a stop line on red.",
  "stop sign": "The car passed a stop line without stopping.",
  "failed to yield": "The car went when another road user had the right of way.",
  "off road": "The car spent a second or more off the road surface.",
  "simulation error": "A simulation step threw an error, which fails the drive.",
};
export const failureHelp = (failure) =>
  FAILURE_HELP[failure] ?? "A road-rule audit that applies to this drive counted a violation.";
export const failuresHelp = (failures) => (failures ?? []).map((f) => `${f}: ${failureHelp(f)}`).join("\n");

// A sample of drive IDs, the same for the same seed, in the order the list gives them.
export function sampleDrives(ids, count, seed) {
  const random = rng(seed);
  const pool = ids.map((id, index) => ({ id, index }));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool
    .slice(0, Math.max(0, Math.min(count, pool.length)))
    .sort((a, b) => a.index - b.index)
    .map(({ id }) => id);
}

// The footer's extra totals: flagged choices and the mean ranking score of the rows shown.
export function tableTotalsExtra(rows, scoreOf) {
  const scores = rows.map(scoreOf).filter(Number.isFinite);
  return {
    flagged: rows.some((r) => r.flagged_choices != null)
      ? rows.reduce((n, r) => n + (Number.isFinite(r.flagged_choices) ? r.flagged_choices : 0), 0)
      : null,
    mean_score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
  };
}

// The plan's attempts that have a saved baseline attempt to be compared with afterwards: the same
// agent at the same drive on the same clock and track.
export function comparableAttempts(plan, baseline) {
  if (!baseline?.results?.length) return 0;
  const saved = new Set(
    baseline.results
      .filter((r) => !r.stopped && r.mode === plan.mode && (r.track ?? "guarded") === plan.track)
      .map((r) => JSON.stringify([r.challenge, r.brain])),
  );
  return plan.attempts.filter((pair) => saved.has(JSON.stringify(pair))).length;
}

// The evaluation as one mark per drive for each agent, for the arena's strips: { columns, agents }, the
// columns in the plan's order and each agent's marks in theirs. A planned attempt that has not finished
// waits ("wait"), or is under way ("now") for the next one of a run still going.
export function runMarks(run, { running = false } = {}) {
  const results = run?.results ?? [];
  const planned = (run?.plan?.attempts ?? []).map(([challenge, brain]) => ({
    challenge,
    brain,
    track: run.plan.track ?? "guarded",
  }));
  const keyOf = (r) => `${r.challenge}|${r.track ?? "guarded"}`;
  const columns = new Map();
  for (const entry of [...planned, ...results])
    if (!columns.has(keyOf(entry)))
      columns.set(keyOf(entry), { challenge: entry.challenge, track: entry.track ?? "guarded" });
  const next = running ? planned[results.length] : null;
  const agents = [...new Set([...planned, ...results].map((entry) => entry.brain))].map((id) => {
    const mine = new Map(results.filter((r) => r.brain === id).map((r) => [keyOf(r), r]));
    const waiting = new Set(planned.filter((entry) => entry.brain === id).map(keyOf));
    const marks = [...columns.keys()].map((key) => {
      const result = mine.get(key);
      if (result && !result.stopped) {
        const outcome = arenaOutcome(result);
        return { state: outcome === "pass" ? (result.flagged_choices ? "flag" : "pass") : "fail", result };
      }
      if (result) return { state: "wait", result };
      if (!waiting.has(key)) return null;
      return { state: next?.brain === id && keyOf(next) === key ? "now" : "wait", result: null };
    });
    const done = marks.filter((mark) => mark?.result && !mark.result.stopped);
    return {
      id,
      marks,
      planned: marks.filter(Boolean).length,
      done: done.length,
      passed: done.filter((mark) => mark.result.pass).length,
    };
  });
  return { columns: [...columns.values()], agents };
}

// A split needs two different outcomes. A shared failure needs a finished attempt from every driver.
export function outcomeDifferences(results) {
  const { rows } = resultMatrix(results);
  const out = { split: [], failed: [], partial: [], drives: 0 };
  for (const { challenge, track, cells, split } of rows) {
    const finished = cells.filter((r) => r && !r.stopped);
    if (!finished.length) continue;
    const entry = { challenge, track, results: finished };
    out.drives++;
    if (split) out.split.push(entry);
    if (finished.length < cells.length) out.partial.push(entry);
    else if (finished.every((r) => !r.pass)) out.failed.push(entry);
  }
  return out;
}

// The result in a sentence, differences first: "Rules passed 4 of 4 and Cautious starter 3 of 4. They
// disagree on 1 drive." Only finished attempts count.
export function verdictText(results, label = (id) => id) {
  const { agents } = runMarks({ results });
  const done = agents.filter((agent) => agent.done);
  if (!done.length) return "No attempt finished.";
  const tally = (agent, i) => `${label(agent.id)}${i ? "" : " passed"} ${agent.passed} of ${agent.done}`;
  const names = done.map(tally);
  const all = names.length < 2 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  if (done.length < 2) return `${all} drives.`;
  const { split, failed, partial, drives } = outcomeDifferences(results);
  const s = (n) => `${n} drive${n === 1 ? "" : "s"}`;
  if (split.length) {
    const coverage = partial.length ? ` Only some drivers finished ${s(partial.length)}.` : "";
    return `${all}. They disagree on ${s(split.length)}.${coverage}`;
  }
  if (partial.length === drives) return `${all}. No drive has a result from every driver.`;
  if (partial.length)
    return `${all}. They finished ${s(drives - partial.length)} in common and failed ${failed.length} of those.`;
  return `${all}. ${failed.length ? `They failed the same ${s(failed.length)}` : "No drive tells them apart"}.`;
}

// One saved evaluation for the list of them: when it was made, who drove and how each did.
export function savedRunSummary(run, label = (id) => id) {
  const { columns, agents } = runMarks(run);
  const made = Date.parse(run.created_at);
  const track = run.plan?.track ?? (run.results.some((r) => r.track === "open") ? "open" : "guarded");
  return {
    title: run.label || (Number.isFinite(made) ? new Date(made).toLocaleString() : "Evaluation"),
    made: run.label && Number.isFinite(made) ? new Date(made).toLocaleString() : null,
    drives: columns.length,
    track: `${track} track`,
    status: run.status && run.status !== "complete" ? run.status : null,
    agents: agents.map((agent) => ({ name: label(agent.id), passed: agent.passed, done: agent.done })),
  };
}
