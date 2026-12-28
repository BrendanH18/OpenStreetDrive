// Tabulates viewer-check answers (files downloaded from /viewer-check) against the recorded key: pairs
// matched and the version preferred per moment, keyword cues per clip, unclear fields and brake-light times.
//
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json --json tally.json
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json --review timing.md
import { fileURLToPath } from "node:url";
import { checkFiles, isMain, readJson, writeArtifact } from "./cli_tools.mjs";
import { PROTOCOL } from "../static/js/ui/viewer-check-data.js";
import { momentClips, scoreExport, tabulate, tallyMarkdown } from "../static/js/ui/viewer-check-score.js";

const KEY = fileURLToPath(new URL("../docs/validation/graphics-2026-12-12/recognition/key.json", import.meta.url));
const MAX_BYTES = 1024 * 1024;
const USAGE = `Usage: node --experimental-default-type=module scripts/viewer_check_tally.mjs FILE... [--key PATH] [--json PATH] [--review PATH]
  FILE           a viewer-check-*.json file downloaded from /viewer-check (give several)
  --key PATH     the recorded key (default: docs/validation/graphics-2026-12-12/recognition/key.json)
  --json PATH    also write the scores and the tally as JSON (- for standard output)
  --review PATH  write a Markdown worksheet for crossing lights needing manual timing review (file only)
  -h, --help     show this help
Prints Markdown tables. Incomplete responses and older viewing protocols are listed and left out. A response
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

export function tally(files, key) {
  // A bad key invalidates the entire run. Stop before writing a report or rejecting any viewers.
  momentClips(key);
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
    }
    scores.push(score);
  }
  return { scores, tally: tabulate(scores) };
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
      const interrupted = clip.interrupted ? "yes" : "no";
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
  (options.json === "-" ? process.stderr : process.stdout).write(tallyMarkdown(result.tally));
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
