#!/usr/bin/env bash
# Matched before-and-after render profiles: this checkout against a base commit, each with its own
# server, measured by scripts/render_profile.py. Run it in a Boat sandbox, never on the Pi or Mac:
#
#   scripts/boat-check.sh -- scripts/render_compare.sh 52461513 --case high:dry --case high:rain \
#       --pose pedestrian --out data/runs/render-compare.json --shots data/runs/render-shots
#
# The first argument is the base commit (or any git revision); the rest go to render_profile.py.
# `scripts/render_compare.sh c69d21fe --pose pedestrian --matrix` profiles all twelve quality and weather
# cases from the matched pedestrian pose (render_profile.py's --matrix).
# The base tree is extracted with git archive into a temporary directory and served on port 8323,
# this checkout on 8322 (BASE_PORT and HEAD_PORT choose others, so a server already running on the
# default port is left alone). Both servers stop when the script ends.
set -euo pipefail
usage="usage: render_compare.sh BASE_REV [render_profile.py arguments]
  BASE_REV   the commit (or any git revision) to compare this checkout against
  the rest   go to scripts/render_profile.py: --case high:dry, --pose pedestrian, --matrix, --inspect,
             --cameras, --csv FILE, --fail-pass shadow=90, --fail-increase 5, --out FILE, --shots DIR
  BASE_PORT and HEAD_PORT choose the two servers' ports (8323 and 8322)."
case "${1:-}" in
-h | --help)
    echo "$usage"
    exit 0
    ;;
"")
    echo "$usage" >&2
    exit 2
    ;;
-*)
    echo "render_compare.sh: the first argument is the base revision, not an option ($1)" >&2
    echo "$usage" >&2
    exit 2
    ;;
esac
base=$1
shift
command -v sfw >/dev/null || { echo "render_compare: Socket Firewall (sfw) is required" >&2; exit 1; }
root=$(cd "$(dirname "$0")/.." && pwd)
playwright=${PLAYWRIGHT:-playwright==1.65.3}
work=$(mktemp -d)
pids=()
cleanup() {
    # Each server runs in its own process group (uv, then Python): stop the whole group.
    for pid in "${pids[@]}"; do kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true; done
    rm -rf "$work"
}
trap cleanup EXIT

git -C "$root" cat-file -e "$base^{commit}" 2>/dev/null || { git -C "$root" fetch --quiet origin "$base" 2>/dev/null || git -C "$root" fetch --quiet origin; }
git -C "$root" archive "$base" | tar -x -C "$work"
serve() { # DIR PORT
    # setsid: a process group to stop as one. 9>&-: never hold boat-check's lock open, or a later
    # check would wait on a server this script left behind.
    setsid bash -c 'cd "$1" && PORT=$2 exec sfw uv run --quiet server.py' _ "$1" "$2" >"$work/server-$2.log" 2>&1 9>&- &
    local pid=$!
    pids+=("$pid")
    for _ in $(seq 120); do
        kill -0 "$pid" 2>/dev/null || break
        curl -fs "http://127.0.0.1:$2/" >/dev/null && return 0
        sleep 1
    done
    cat "$work/server-$2.log" >&2
    return 1
}
base_port=${BASE_PORT:-8323}
head_port=${HEAD_PORT:-8322}
[ "$base_port" != "$head_port" ] || { echo "render_compare: BASE_PORT and HEAD_PORT must differ" >&2; exit 2; }
for port in "$base_port" "$head_port"; do
    ! curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1 || { echo "render_compare: port $port is already serving" >&2; exit 2; }
done
serve "$work" "$base_port"
serve "$root" "$head_port"
cd "$root"
echo "render_compare: Playwright's Chromium and OS dependency downloads are outside the uv package check" >&2
sfw uv run --quiet --with "$playwright" python -m playwright install --with-deps chromium >&2
sfw uv run --quiet --with "$playwright" python scripts/render_profile.py \
    --url "base=http://127.0.0.1:$base_port" --url "head=http://127.0.0.1:$head_port" "$@"
