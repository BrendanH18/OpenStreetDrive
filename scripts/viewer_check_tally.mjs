// Tabulates viewer-check answers (files downloaded from /viewer-check) against the recorded key: pairs
// matched and the version preferred per moment, keyword cues per clip, unclear fields and brake-light times.
//
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json --json tally.json
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json --review timing.md
import { fileURLToPath } from "node:url";
import { checkFiles, isMain, readJson, writeArtifact } from "./cli_tools.mjs";
import { FIELDS, PROTOCOL } from "../static/js/ui/viewer-check-data.js";
import { momentClips, scoreExport, tabulate, tallyMarkdown } from "../static/js/ui/viewer-check-score.js";

const KEY = fileURLToPath(new URL("../docs/validation/graphics-2026-12-12/recognition/key.json", import.meta.url));
const MAX_BYTES = 1024 * 1024;
const USAGE = `Usage: node --experimental-default-type=module scripts/viewer_check_tally.mjs FILE... [--key PATH] [--json PATH] [--review PATH]
  FILE           a viewer-check-*.json file downloaded from /viewer-check (give several)
  --key PATH     the recorded key (default: docs/validation/graphics-2026-12-12/recognition/key.json)
  --json PATH    also write the scores and the tally as JSON (- for standard output)
  --review PATH  write a Markdown worksheet for crossing lights needing manual timing review (file only)
  -h, --help     show this help
Prints Markdown tables including matches by playback history and unclear answers by field and version.
Incomplete responses and older viewing protocols are listed and left out. A response
downloaded twice (the same response_id) counts once. A failed clip excludes its answers and its
moment's pairing and preference. The worksheet includes only brake_time.to_review answers.
Check the viewer's own words for personal details before sharing it.`;

export function parseArguments(argv) {
  const files = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") return { help: true, files, options };
    if (token === "--key" || token === "--json" || token === "--review") {
      const value = argv[++i];
      if (!value || value.startsWith("--") || value === "-h") throw new Error(`${token} needs a path.`);
      if (token === "--review" && value === "-") throw new Error("--review needs a file path.");
      if (options[token.slice(2)]) throw new Error(`Specify ${token} only once.`);
      options[token.slice(2)] = value;
    } else if (token.startsWith("--")) throw new Error(`Unknown option ${token}. Use --help for usage.`);
    else files.push(token);
  }
  if (!files.length) throw new Error("Give at least one answers file. Use --help for usage.");
  return { help: false, files, options };
}

function clipCounts() {
  const unclear = Object.fromEntries(FIELDS.map((field) => [field, 0]));
  return { played: 0, restarted: 0, interruption_unknown: 0, unanswered: 0, unclear };
}

function collectEvidence(evidence, score, data) {
  // Validation fixes the clip order. The export retains the names of the unclear fields and
  // distinguishes an explicit false from a missing interruption flag.
  for (const [i, clip] of score.clips.entries()) {
    const answer = data.clips[i];
    if (typeof answer.interrupted !== "boolean") clip.interrupted = null;
    if (!clip.played) continue;
    const counts = evidence[clip.drive][clip.revision];
    counts.played++;
    if (clip.interrupted === null) counts.interruption_unknown++;
    else if (clip.interrupted) counts.restarted++;
    if (clip.blank && !clip.unclear) counts.unanswered++;
    for (const field of answer.unclear) counts.unclear[field]++;
  }

  // Group by the recorded pair even when the viewer put its clips in different pairs.
  for (const [drive, { matches_by_playback: groups }] of Object.entries(evidence)) {
    if (score.excluded_moments.includes(drive)) continue;
    const clips = score.clips.filter((clip) => clip.drive === drive);
    let group = groups.uninterrupted;
    if (clips.some((clip) => clip.interrupted)) group = groups.restarted;
    else if (clips.some((clip) => clip.interrupted === null)) group = groups.unknown;
    group.total++;
    if (score.pairs.some((pair) => pair.drive === drive)) group.hits++;
  }
}

export function tally(files, key) {
  // A bad key invalidates the entire run. Stop before writing a report or rejecting any viewers.
  const evidence = {};
  for (const drive of Object.keys(momentClips(key))) {
    evidence[drive] = {
      matches_by_playback: {
        uninterrupted: { hits: 0, total: 0 },
        restarted: { hits: 0, total: 0 },
        unknown: { hits: 0, total: 0 },
      },
      original: clipCounts(),
      revised: clipCounts(),
    };
  }
  const seen = new Set();
  const scores = [];
  for (const file of files) {
    const data = readJson(file, { maxBytes: MAX_BYTES });
    const score = scoreExport(data, key);
    if (!score.problems.length && data.protocol !== PROTOCOL)
      score.problems.push("This viewing protocol cannot confirm the answers were locked before replays.");
    score.file = file;
    if (!score.problems.length) {
      if (seen.has(score.response_id)) continue;
      seen.add(score.response_id);
      collectEvidence(evidence, score, data);
    }
    scores.push(score);
  }
  const summary = tabulate(scores);
  for (const [drive, moment] of Object.entries(summary.moments)) moment.evidence = evidence[drive];
  return { scores, tally: summary };
}

const fraction = (hits, total) => (total ? `${hits}/${total}` : "–");

function evidenceMarkdown({ valid, moments }) {
  if (!valid) return "\nNo valid responses to review.\n";
  const lines = [
    "",
    "## Playback and uncertain answers",
    "",
    "| Moment | Both played | Matched without restart | Matched after restart | Matched, restart unknown | Unclear preference |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const { title, pairs, preferred, evidence } of Object.values(moments)) {
    const { uninterrupted, restarted, unknown } = evidence.matches_by_playback;
    const groups = [uninterrupted, restarted, unknown].map(({ hits, total }) => fraction(hits, total));
    lines.push(
      `| ${title} | ${fraction(pairs.total, valid)} | ${groups.join(" | ")} | ${fraction(preferred.unclear, pairs.hits)} |`,
    );
  }
  lines.push(
    "",
    "“Both played” uses all valid responses. Each match fraction uses only the pairs in that playback group.",
    "A restart of either clip counts once. “Unclear preference” uses only correct matches. A dash means no data.",
  );
  const gaps = Object.values(moments).filter(({ evidence }) => !evidence.matches_by_playback.uninterrupted.total);
  if (gaps.length)
    lines.push(`No confirmed uninterrupted viewing of both clips for ${gaps.map(({ title }) => title).join(", ")}.`);
  lines.push(
    "",
    "| Moment | Version | Played | Restarted | Restart unknown | Who unclear | Risk unclear | Lights unclear | No answers |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const { title, evidence } of Object.values(moments)) {
    for (const version of ["original", "revised"]) {
      const { played, restarted, interruption_unknown, unclear, unanswered } = evidence[version];
      const counts = [restarted, interruption_unknown, ...FIELDS.map((field) => unclear[field]), unanswered];
      const shares = counts.map((count) => fraction(count, played));
      lines.push(`| ${title} | ${version} | ${fraction(played, valid)} | ${shares.join(" | ")} |`);
    }
  }
  lines.push(
    "",
    "“Played” uses all valid responses. The other columns use completed plays of that version.",
    "“No answers” means all three fields were blank and none was marked unclear.",
    "",
  );
  return lines.join("\n");
}

// Keep the wording in one table cell. Only our own line breaks can introduce HTML.
function lightWording(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[|\\`*_[\]~$@#]/g, (c) => `&#${c.charCodeAt(0)};`)
    .replaceAll("://", "&#58;//")
    .replace(/\b(www)\./gi, "$1&#46;")
    .replace(/\r\n|[\r\n\u2028\u2029]/g, "<br>");
}

function reviewMarkdown({ scores, tally }) {
  const title = "# Crossing brake-light timing review";
  const rows = [];
  let response = 0;
  for (const score of scores) {
    if (score.problems.length) continue;
    response++;
    for (const clip of score.clips) {
      // Match tabulate's per-clip count even when the other half of the pair failed to play.
      if (!clip.played || clip.time_error_s !== null || clip.brake_onset_s === null || !clip.lights.trim()) continue;
      const unclear = clip.lights_unclear ? "yes" : "no";
      const interrupted = clip.interrupted === null ? "unknown" : clip.interrupted ? "yes" : "no";
      rows.push(`| ${response} | ${clip.clip} | ${unclear} | ${interrupted} | ${lightWording(clip.lights)} | |`);
    }
  }
  if (rows.length !== tally.brake_time.to_review) throw new Error("Review count differs from the timing tally.");
  if (!rows.length) return `${title}\n\nNo crossing light answers need manual review.\n`;
  return [
    title,
    "",
    `The automatic timing totals exclude ${rows.length} ${rows.length === 1 ? "answer" : "answers"} for manual review.`,
    "Numbers follow the input order of valid, unique responses, including those with no rows here.",
    "",
    "Record when the viewer says the blue car’s brake lights first brightened, in seconds from the start",
    "of the clip, or explain why the wording leaves that unclear.",
    "",
    "| Response | Clip | Lights marked unclear | Playback interrupted | Viewer’s words | Reviewer’s judgement |",
    "| ---: | --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

function main(argv) {
  const { help, files, options } = parseArguments(argv);
  if (help) {
    console.log(USAGE);
    return;
  }
  const keyPath = options.key || KEY;
  const outputs = { json: options.json === "-" ? null : options.json, review: options.review };
  if (outputs.json || outputs.review) {
    const answers = Object.fromEntries(files.map((file, i) => [`answer-${i + 1}`, file]));
    checkFiles({ ...answers, key: keyPath }, outputs, { allowRepeatedInputs: true });
  }
  const key = readJson(keyPath, { maxBytes: 4 * MAX_BYTES });
  const result = tally(files, key);
  if (outputs.review) writeArtifact(outputs.review, reviewMarkdown(result));
  // (with --json - the tables go to standard error, so standard output is only the JSON)
  const markdown = tallyMarkdown(result.tally) + evidenceMarkdown(result.tally);
  (options.json === "-" ? process.stderr : process.stdout).write(markdown);
  if (options.json === "-") console.log(JSON.stringify(result, null, 2));
  else if (outputs.json) writeArtifact(outputs.json, `${JSON.stringify(result, null, 2)}\n`);
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
