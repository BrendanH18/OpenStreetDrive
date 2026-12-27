#!/bin/bash
# Run from the repository root. Inputs are in repeat order (see the record's table).
# Create the output directory before opening any reports. A reused OUT must leave every file intact.
if [[ -n ${OUT:-} ]]; then
  out=$OUT
  mkdir -p -- "$(dirname -- "$out")" || exit 1
  mkdir -- "$out" || exit 1
else
  out=$(mktemp -d) || exit 1
fi
echo "writing to $out"
status=0
for v in v3 v2 v1; do
  node --experimental-default-type=module scripts/separation_report.mjs --set "data/judgment/$v.json" --markdown --json "$out/separation-$v.json" \
    data/results/2026-12-07/rules-open.json data/results/2026-12-10/rules-compound-open.json data/runs/20261211-024137-rules.json data/runs/20261211-024156-rules.json data/runs/20261211-024206-rules.json data/runs/20261211-024212-rules.json data/runs/20261211-024258-rules.json \
    data/results/2026-12-07/jev-open-1.json data/results/2026-12-07/jev-open-2.json data/results/2026-12-07/jev-open-3.json data/results/2026-12-07/claude-haiku-open-1.json data/results/2026-12-07/claude-haiku-open-2.json data/results/2026-12-07/claude-haiku-open-3.json \
    data/results/2026-12-11/jev-compound-open-1.json data/results/2026-12-11/jev-compound-open-2.json data/results/2026-12-11/jev-compound-open-3.json \
    data/results/2026-12-11/claude-haiku-compound-open-1.json data/results/2026-12-11/claude-haiku-compound-open-2.json data/results/2026-12-11/claude-haiku-compound-open-3.json \
    data/runs/20261211-082937-jev.json data/runs/20261211-082717-jev.json data/runs/20261211-082741-jev.json data/runs/20261211-082830-jev.json data/runs/20261211-083015-jev.json data/runs/20261211-082730-jev.json data/runs/20261211-083706-jev.json data/runs/20261211-083159-jev.json data/runs/20261211-082810-jev.json data/runs/20261211-083411-jev.json data/runs/20261211-083412-jev.json data/runs/20261211-083952-jev.json data/runs/20261211-083343-jev.json data/runs/20261211-083339-jev.json data/runs/20261211-083909-jev.json  \
    data/runs/20261211-085914-llmclaudehaiku55.json data/runs/20261211-090709-llmclaudehaiku55.json data/runs/20261211-085942-llmclaudehaiku55.json data/runs/20261211-090905-llmclaudehaiku55.json data/runs/20261211-093017-llmclaudehaiku55.json data/runs/20261211-091645-llmclaudehaiku55.json data/runs/20261211-094404-llmclaudehaiku55.json data/runs/20261211-093303-llmclaudehaiku55.json data/runs/20261211-091049-llmclaudehaiku55.json data/runs/20261211-100228-llmclaudehaiku55.json data/runs/20261211-095155-llmclaudehaiku55.json data/runs/20261211-101252-llmclaudehaiku55.json data/runs/20261211-094807-llmclaudehaiku55.json data/runs/20261211-095307-llmclaudehaiku55.json data/runs/20261211-102408-llmclaudehaiku55.json \
    > "$out/separation-$v.md"
  rc=$?
  echo "$v exit $rc"
  [ "$rc" -eq 0 ] || status=$rc
done
exit "$status"
