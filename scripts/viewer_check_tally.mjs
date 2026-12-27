// Tabulates viewer-check answers (files downloaded from /viewer-check) against the recorded key: pairs
// matched and the version preferred per moment, keyword cues per clip, unclear fields and brake-light times.
//
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json
//   node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json --json tally.json
import { fileURLToPath } from "node:url";
import { checkFiles, isMain, readJson, writeArtifact } from "./cli_tools.mjs";
import { scoreExport, tabulate, tallyMarkdown } from "../static/js/ui/viewer-check-score.js";

const KEY = fileURLToPath(new URL("../docs/validation/graphics-2026-12-12/recognition/key.json", import.meta.url));
const MAX_BYTES = 1024 * 1024;
const USAGE = `Usage: node --experimental-default-type=module scripts/viewer_check_tally.mjs FILE... [--key PATH] [--json PATH]
  FILE         a viewer-check-*.json file downloaded from /viewer-check (give several)
  --key PATH   the recorded key (default: docs/validation/graphics-2026-12-12/recognition/key.json)
  --json PATH  also write the scores and the tally as JSON (- for standard output)
  -h, --help   show this help
Prints Markdown tables. A file that is incomplete is listed and left out of the totals; a response
downloaded twice (the same response_id) counts once.`;

export function parseArguments(argv) {
  const files = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") return { help: true, files, options };
    if (token === "--key" || token === "--json") {
      const value = argv[++i];
      if (!value || value.startsWith("--") || value === "-h") throw new Error(`${token} needs a path.`);
      if (options[token.slice(2)]) throw new Error(`Specify ${token} only once.`);
      options[token.slice(2)] = value;
    } else if (token.startsWith("--")) throw new Error(`Unknown option ${token}. Use --help for usage.`);
    else files.push(token);
  }
  if (!files.length) throw new Error("Give at least one answers file. Use --help for usage.");
  return { help: false, files, options };
}

export function tally(files, key) {
  const seen = new Set();
  const scores = [];
  for (const file of files) {
    const score = scoreExport(readJson(file, { maxBytes: MAX_BYTES }), key);
    score.file = file;
    if (!score.problems.length) {
      if (seen.has(score.response_id)) continue;
      seen.add(score.response_id);
    }
    scores.push(score);
  }
  return { scores, tally: tabulate(scores) };
}

function main(argv) {
  const { help, files, options } = parseArguments(argv);
  if (help) {
    console.log(USAGE);
    return;
  }
  const keyPath = options.key || KEY;
  if (options.json && options.json !== "-") {
    const answers = Object.fromEntries(files.map((file, i) => [`answer-${i + 1}`, file]));
    checkFiles({ ...answers, key: keyPath }, { json: options.json }, { allowRepeatedInputs: true });
  }
  const key = readJson(keyPath, { maxBytes: 4 * MAX_BYTES });
  const result = tally(files, key);
  // (with --json - the tables go to standard error, so standard output is only the JSON)
  (options.json === "-" ? process.stderr : process.stdout).write(tallyMarkdown(result.tally));
  if (options.json === "-") console.log(JSON.stringify(result, null, 2));
  else if (options.json) writeArtifact(options.json, `${JSON.stringify(result, null, 2)}\n`);
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
