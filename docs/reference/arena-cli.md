# Arena tools: command line, saved runs and the replay player

This page covers the arena additions of the third-thousand batch: the options of
`scripts/arena_node.mjs`, the tools over saved evaluations on the arena page, and the published
replay player. The drive lab itself is in [Drive Lab](../drive-lab.md), and the benchmark tools are in
[benchmarks](benchmarks.md).

## `arena_node.mjs`

Run it under Node 22 against a local server, as `--help` shows:

```sh
PORT=8331 uv run server.py
node --experimental-default-type=module scripts/arena_node.mjs --brain rules --set all --json out.json
```

### Without a server

| Option | What it prints |
|---|---|
| `--sets` | Each set with its number of drives, maps and parking drives, as JSON. |
| `--about` | The evaluation engine label, the label the arena page saves under, the active suite and the Node version. |
| `--explain <id>` | One drive's title, lesson, map, conditions, hazard and the options it turns on. |
| `--list --group-by <field>` | The selection counted by `map`, `region`, `weather`, `hazard` or `difficulty`. |
| `--list --list-format count` | The number of selected drives. |
| `--list --list-format csv` | The selection as CSV, with the columns of the JSON list. |

A mistyped drive ID in `--only`, `--skip`, `--start-at` or `--explain` is answered with the nearest
known IDs.

### Choosing and ordering drives

- `--shard 2/4` runs every fourth selected drive starting at the second. The shards of one
  selection are disjoint and cover it.
- `--order reverse` or `--order shuffle:SEED` changes the run order. The same seed gives the same
  order. Neither works with `--start-at` or `--checkpoint`, which go by the set's order.
- `--resume checkpoint.json` continues a run from the file `--checkpoint` wrote: the finished drives
  are kept in the report and the run starts at the drive the checkpoint names. The driver, set and
  track must match the checkpoint. The cost and failure limits include the saved drives.
  Wall time starts again for each invocation. A combined report omits the manifest because
  the checkpoint cannot establish the source and map versions used for the earlier drives.
  Secondary exports cover only the newly driven attempts.
- `--dry-run` checks the selection, the driver, the maps and any recording, prints the plan as JSON
  and stops before driving.

A run with any of these is a partial selection, so its report is labelled `custom`.

### Several drives at once

`--jobs N` runs up to N drives at a time, each on its own worker thread. Without it, or with
`--jobs 1`, drives run one after another as before. Use one job for each core that is free:

```sh
node --experimental-default-type=module scripts/arena_node.mjs --brain rules --set all --jobs 4 --json out.json
```

The threads are the page's [drive workers](benchmarks.md#drive-workers) under Node, as in
`bench_node.mjs --jobs`. This run loads each map once and hands it to every thread that drives there.
Results are printed and saved in the run's order, and each is the one a run of one drive at a time
gives, decision traces included. Only the timings differ: `wall_ms` and `started_at`, and so
`--slowest` and the times in `--junit`.

- It drives offline drivers only. A model driver's calls share one rate limit and budget, and a
  thread does not have the module `--agent` loads.
- It refuses `--record`, `--replay`, `--reserve`, `--checkpoint`, `--fail-fast`, `--max-failures`,
  `--wall-limit`, `--max-cost` and `--repeat`, which follow one drive after another.
- With `--progress`, a line says when a thread takes a drive.
- Ctrl-C ends the drives under way and keeps every drive already finished, including any that
  finished ahead of an earlier one.

### Stopping early

`--max-failures N`, `--wall-limit SECONDS` and `--max-cost USD` each stop the run before the next
drive. The report keeps the drives finished and says why it stopped, and the exit status is 1, as
for `--fail-fast` and `--reserve`. Ctrl-C stops the run and still writes every report: at once when
the driver is waiting on a model, otherwise before the next drive. A drive cut short is left out. A
second Ctrl-C quits at once.

### Checks

- `--min-pass N` exits with status 1 when fewer than N drives pass.
- `--repeat N` runs each drive N times and compares the results field for field. An unstable
  drive or an interrupted repeat check exits with status 1. The CLI checks spend and time
  before each attempt. Each drive has one verdict row. The summary's `cost_usd` includes
  all attempts, with extra spend shown in `additional_attempt_cost_usd` when positive.
  Repeats are incompatible with `--record`, `--replay`, `--reserve`, `--checkpoint` and `--resume`.

### Reports

| Option | What it writes |
|---|---|
| `--csv <path>` | One row per drive: verdict, failures, time, decisions, hard brakes, collisions, cost and score. |
| `--junit <path>` | A JUnit XML report with one test case per drive. A failed or drifted drive is a failure, a stopped one is skipped. |
| `--evaluation <path[.gz]>` | An export the arena page imports, with decision traces. |
| `--trace-dir <dir>` | Each drive's full result, with its decision trace and events, as `<dir>/<id>.json`. |
| `--annotations` | GitHub Actions error lines for failed drives and warnings for drifted replays, on stdout. |
| `--breakdown` | What failed across the run, most frequent first, on stderr and in `--summary`. |
| `--slowest N` | The N drives that took the longest to compute, on stderr. |
| `--tape-info --tape-drives` | Each recorded drive's verdict and answer counts, without replaying. |

None of these changes a drive or its saved result.

## Saved evaluations on the arena page

`/arena` is three steps (drivers, drives, run) and the result under them. The result opens with a
verdict and one mark per drive for each driver, in the same order, which fill in while the evaluation
runs; then the drives that tell the drivers apart, each outcome opening its run details; then a card
per driver and the table. Options most runs leave alone are folded: track, clock and notifications
under **Options**, the further filters, columns and exports under **More filters, columns and
exports**, and the rest of the saved-run tools under **Manage saved evaluations**. An address that
sets a folded filter opens its fold.

**Saved evaluations** lists each run with its drivers' passes, and buttons to show it or compare with
it. Its tools can:

- name a saved run, and remove the name;
- delete every saved run after a second press;
- show how many runs and bytes are saved against the limits, and ask the browser to keep them;
- export one run compressed (`.json.gz`), every saved run in one bundle, or only the attempts the
  table shows;
- import several files at once, compressed files and bundles, skipping the runs of a bundle that are
  already saved, keeping its runs in their order, and noting when a single file is a second copy;
- suggest the baseline that shares the most attempts with the run shown;
- merge the run shown with the baseline into one evaluation, when both used the same clock, track
  and suite;
- show each agent's passes across saved runs and the verdicts that changed between runs made under
  the same conditions.

A saved run is marked when its challenge set or simulation label is older than the current one.

The page opens from the history's index. Each entry holds an outline of its run (`outlineOf` in
`static/js/lab/history.js`): the conditions, counts and times of every attempt, without decisions, events
or report measurements, some 2% of the run. `list()` gives the outlines, and `read(run)` the whole run
behind one, which the page asks for when a run is shown, compared with or exported. The verdicts are not
kept but worked out by the current rules, as a whole run's are. The runs of an earlier version of the app
are read once, the first time the page lists them, and outlined. The `localStorage` fallback lists whole
runs.

IndexedDB version 3 keeps each name and its outline together when a run is renamed. Opening the
updated arena closes earlier versions' database connections. Reload any older arena tabs before
saving or renaming runs there.

- What reads the saved list (`savedRunSummary`, the trend, the time estimate, the suggested baseline)
  may use only what an outline keeps. To use another field, add it to `OUTLINE_FIELDS` or
  `OUTLINE_COUNTS` and raise `OUTLINE_VERSION`: every run is then read once more and outlined again.
- `scripts/test_arena_storage.mjs` fails when `failures()` reads a field the outline leaves out, and
  `scripts/test_k3_arena-replay_history.mjs` when the list's tools read an outline otherwise than its run.

The table has outcome chips, a drives-by-agents matrix view, a column chooser, a Markdown copy and
a totals row with flagged choices and the mean ranking score. The address keeps the saved run, the
open attempt and the matrix view, so a copied link reopens them. Copy setup link puts the agents,
clock, track and drives in a link that sets the evaluation up again.

Run details add how fast the attempt was computed, what its decisions chose most, who answered,
where it first chose differently from another agent on the same drive, the baseline attempt side by
side, a strip of events along the drive, and CSV downloads of decisions and events. **Set up this
attempt again** selects that agent and drive on the same clock and track.

Before a run, the page estimates the time from saved wall times and asks for a second press when
20 or more attempts would call a paid model. With **Notify me when an evaluation finishes in a
background tab** ticked, the browser shows a notification when a run ends while the tab is hidden.

## The replay player

The published replay player (`static/js/ui/published-replay.js`, readings in
`static/js/ui/replay-tools.js`) adds:

- a strip under the time slider coloured by the motion in force (drive, stop, reverse);
- the drive in numbers, with buttons to its top speed and hardest braking;
- what the flagged choices were flagged for, and a list of the stops;
- a line that follows the cursor: the next event and the vehicles within 30 m;
- how long each logged decision was held, and a search over the log;
- Go to time, which accepts `83.5`, `1:23` or `40%`;
- Skip stops, which passes over the time the car stands still (not in a paired review);
- Loop around here, which replays the six seconds around the cursor;
- Describe this moment, which puts the frame into words (this and the tools around it are under
  **More tools and keys**);
- Copy decision, Download path CSV and Download events CSV;
- a speed unit (km/h or mph) and a playback speed remembered in the browser;
- in a paired review, how much earlier one car reached the point the other is at.

Keys with the player focused: `e` and `f` go to the next event and flag (Shift for the previous),
`<` and `>` step one frame, `l` turns looping on or off, and `g` moves to the Go to time field.
