# Continuous integration

What each GitHub Actions workflow runs, when, and what to do when one fails. The workflows are in
`.github/workflows/`; [development](development.md) has the commands they run and how to run them
on Boat.

## The workflows

This table is generated from the workflow files. After changing a workflow, refresh it with
`node scripts/workflow_tools.mjs --doc --write`; the `ci-doc` [repository rule](development.md#repository-rules)
fails the Lint job when it is out of date. "Legs" is the number of matrix legs a job can run (the
benchmark's fog, rain and snow legs run only on the schedule and on manual runs).

<!-- workflows:start -->
| Workflow | Runs on | Job | Legs | Limit | Waits for |
|---|---|---|---|---|---|
| [Seeded benchmark](../../.github/workflows/bench.yml) | push to main; pull request; Monday at 09:17 UTC; manual run | `suite` | 6 | varies | — |
|  |  | Full device check drive | 1 | 10 min | — |
|  |  | Benchmark passed (required) | 1 | 5 min | suite, device |
| [CodeQL](../../.github/workflows/codeql.yml) | push to main; pull request; Monday at 08:29 UTC; manual run | `analyze` | 3 | 30 min | — |
| [Browser demo](../../.github/workflows/demo.yml) | push to main; pull request; manual run | Python checks and Jev fixtures | 1 | 30 min | — |
|  |  | `node` | 3 | 30 min | — |
|  |  | `browser` | 14 | 30 min | — |
|  |  | Build the browser demo | 1 | 10 min | — |
|  |  | Demo checks passed (required) | 1 | 5 min | python, node, browser, build |
|  |  | Deploy the demo to GitHub Pages | 1 | 20 min | demo-passed |
| [Lint](../../.github/workflows/lint.yml) | push to main; pull request; manual run | Lint and format | 1 | 10 min | — |
| [Published recording replay drift](../../.github/workflows/replay-drift.yml) | Tuesday at 09:34 UTC; manual run | List the published tapes | 1 | 5 min | — |
|  |  | `replay` (report-only) | variable | 90 min | tapes |
|  |  | Replay evidence | 1 | 5 min | tapes, replay |
| [City interaction soak](../../.github/workflows/soak.yml) | Thursday at 09:43 UTC; manual run | `soak` (report-only) | 8 | 60 min | — |
|  |  | `other-maps` (report-only) | 8 | 60 min | — |
|  |  | `park-night` (report-only) | 4 | 60 min | — |
|  |  | Soak summary | 1 | 5 min | soak, other-maps, park-night |
<!-- workflows:end -->

Print the same facts in a terminal:

```sh
node scripts/workflow_tools.mjs --map              # triggers, jobs, legs, limits and needs
node scripts/workflow_tools.mjs --schedule         # the scheduled runs in week order (UTC)
node scripts/workflow_tools.mjs --required         # the gate jobs and what each waits for
node scripts/workflow_tools.mjs --actions          # every pinned action with its version and users
node scripts/workflow_tools.mjs --legs soak.yml    # one workflow's legs with the command each runs
node scripts/workflow_tools.mjs --job demo.yml:node --leg 2  # one job's steps as a script, with that leg's values
```

## Required checks

The main ruleset requires three checks: `Lint and format` (`lint.yml`), `Demo checks passed`
(`demo.yml`) and `Benchmark passed` (`bench.yml`). The last two are gate jobs. A job that a failed
job `needs` is skipped, and a skipped required check counts as passing, so each gate runs
`if: always()`, reads `toJSON(needs)` and passes only when every job it waits for succeeded.

A new check job must be in its gate's `needs`, or the gate passes whatever the job does. The
`gate-needs` rule fails the Lint job when a gate misses a job, and
`node scripts/workflow_tools.mjs --required` shows what each gate waits for.

### How to measure the wait

Time a passing pull request from the first required check to start until the last required check
finishes. In the logs, use the first runner line of `Lint and format` and the last line of the
later gate when those are the first and last jobs. Keep the queue before the first check and the
Pages deployment on main separate. The three checks overlap, so adding their durations gives a
different measure.

On PRs #227 through #230 the wait was 18m35s, 11m59s, 13m38s and 16m35s by those timestamps.
The median was 15m06s. The same browser job finished last each time. To keep the wait under half
that median (7m33s), independent [browser groups](development.md#browser-checks) run side by side.
The three Node shards each run up to three checks at once, longest first. The yard and lawn
timing checks each get their runner to themselves and print their measurements in the job log.
`scripts/test_ci_shard.mjs` compares the Node runner's selection with the shard plan and checks
the browser matrix for omitted or repeated groups. A failed case fails its gate, and the other
matrix jobs keep running so one run shows all the failures.

Four things lengthen the wait without any check getting slower:

- **Uneven Node shards.** `scripts/ci_test_times.json` holds CPU seconds. `test_drive_lab.mjs` starts
  four threads and slows the checks beside it, so shards balanced by elapsed time finished two
  minutes apart. Each `node-checks-*` artifact records every check's CPU time as `cpu_s`. When the
  same shard keeps finishing well after the others, pass the three files of a passing run to
  `node scripts/ci_shard.mjs --shards 3 --from-run A,B,C --timings` and update the table.
- **A busy account.** GitHub ran at most 40 jobs at once across all of the owner's repositories. A
  run here starts 29. When another repository's CI overlapped it, jobs queued for up to three and a
  half minutes. Rerun a timing measurement that overlapped one. To need fewer runners, a browser leg
  can list several short scripts, one to a line.
- **A slow runner.** Hosted runners come in two speeds: some take about 1.5 times as long over the same
  Node shard, and use as much more CPU time doing it. Refresh the timing table only when the same shard
  is slowest in several runs. `--from-run` allows for each runner's speed.
- **Downloads in every leg.** One slow mirror holds up the whole run, and each browser leg is another
  chance to meet it. The legs take Chromium from the Actions cache and install no Ubuntu packages.

The benchmark gate includes the full ten-minute simulated device drive around Kitsilano. The
Node suite also checks a short route that forces an early switch to the next lap. Reproduce
the long drive with `scripts/boat-check.sh -- "DEVICE_CHECK_FULL=1 node --experimental-default-type=module scripts/test_device_check.mjs"`.

## The week

| Day (UTC) | Workflow | What to do with it |
|---|---|---|
| Monday | Seeded benchmark, with the city world in fog, rain and snow | A failed leg fails the run. Triage it the same day ([weekly triage](development.md#weekly-triage)) |
| Monday | CodeQL | Findings appear under the repository's Security tab |
| Tuesday | Published recording replay drift | Report-only. Read the run summary for tapes that no longer replay |
| Thursday | City interaction soak | Report-only. The `Soak summary` job lists the failed routes and writes the week's triage |

The benchmark and the soak run on different days because two benchmark workflows at once slow each
other; the `schedule-spread` rule keeps it so.

## When a run fails

1. Open the failed job. Node checks, the benchmark and the repository rules write a summary at the
   top of the run page; findings from Lint annotate the lines of the pull request.
2. Find the artifact. Each job that produces a report uploads it:

   | Job | Artifact | Holds |
   |---|---|---|
   | Node checks, shard N | `node-checks-N` | `checks.json`: every check's verdict, time and output |
   | Benchmark legs | `benchmark-<world>-<weather>`, `hard-city` | The run report with every route |
   | Any job that starts the server | `server-log-...` (on failure) | The whole server log |
   | City soak legs | `soak-N`, `city <label>` | `soak.json` or `run.json` |
   | Soak summary | `soak-summary` | The legs' verdicts, the week's triage and a ready issue body |

3. Reproduce the one failing check on Boat, not the whole suite:

   ```sh
   scripts/boat-check.sh -- node scripts/node_checks.mjs --rerun checks.json         # the failed Node checks of a shard
   scripts/boat-check.sh -- node scripts/node_checks.mjs --shard 2 --shards 3 --jobs 3  # a whole shard, as CI ran it
   node scripts/triage.mjs --bench benchmark.json --format issue                     # each failed route with its Boat command
   ```

4. Fix it, add or extend the check that would have caught it, and push. CI runs the full suite on
   the pushed commit.

## Rules a workflow change must keep

`node scripts/check_repo.mjs --group ci` runs these in a second. Each is described in the
[repository rules](development.md#repository-rules) table.

- Every action is pinned to a full commit SHA with a `# vX.Y.Z` comment, one commit per action
  across the workflows (`action-versions`). Dependabot proposes updates monthly.
- Every workflow grants read-only permissions at the top; a job that writes names its own scopes
  (`workflow-permissions`).
- No `run:` script holds a `${{ }}` expression. Pass the value through the step's `env:` and use
  `"$NAME"`, so it can never be read as shell (`run-expressions`).
- A script that pipes sets `set -o pipefail` (`run-pipefail`).
- A matrix job names its artifacts for the leg (`artifact-names`), every job has a time limit
  (`workflow-timeouts`) and a name (`required-checks`).
- A report-only job (`continue-on-error: true`) is read by a later job that lists what failed
  (`report-only-jobs`).

Workflows run on GitHub-hosted standard runners (`ubuntu-24.04`) with Node 22.
