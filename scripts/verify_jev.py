#!/usr/bin/env python3
"""Send saved decision snapshots to the live model and check expectations.

    uv run scripts/verify_jev.py                      # committed realism cases + saved snapshots
    uv run scripts/verify_jev.py --offline             # request/expectation validation, no model calls
    uv run scripts/verify_jev.py data/snapshots/red_light.json
    uv run scripts/verify_jev.py --offline data/snapshots/        # every snapshot in a directory
    uv run scripts/verify_jev.py --offline --json      # the offline report as JSON
    uv run scripts/verify_jev.py --list                # what each snapshot asks and expects (offline)
    uv run scripts/verify_jev.py --estimate            # about how many tokens and dollars a live run costs

Each snapshot is {name, state, questions, expect?}. `expect` may contain:
    {"motion": "stop", "motion_min_p": 0.7, "vector_in": ["keep_lane_hold", "keep_lane_limit"], "vector_not_in": [...]}
Needs TYPESAFE_API_KEY in .env or the environment. Prints choices, top probabilities, latency, tokens, cost.
Every snapshot is checked offline first; a live run makes no paid call while any of them is invalid.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev.client import PRICE_PER_INPUT_TOKEN_USD, JevClient, JevError, _probability, ranked  # noqa: E402
from jev.config import SNAPSHOTS_DIR  # noqa: E402
from jev.decide import (  # noqa: E402
    INSTRUCTION_BUDGET_CHARS,
    MAX_STATE_BYTES,
    snapshot_notes,
    validate_expect,
    validate_request,
)
from jev.decision import _choice_answer  # noqa: E402

FIXTURES_DIR = Path(__file__).resolve().parent.parent / "static/tests/fixtures/jev"
# A rough rule for English and JSON text: about four characters per input token.
CHARS_PER_TOKEN = 4
# ROADMAP 2.2 target ceiling for Jev input tokens on a single decision.
TOKEN_BUDGET_CEILING = 5500


def check(expect: dict, answers: dict) -> list:
    problems = []
    if "motion" in expect:
        a = answers.get("motion")
        if not isinstance(a, dict) or not isinstance(a.get("choice"), str):
            problems.append("missing or invalid motion answer")
        else:
            probs = a.get("probabilities", {})
            default = None if "motion_min_p" in expect else 0.0
            p = _probability(probs.get(expect["motion"], default)) if isinstance(probs, dict) else None
            if a["choice"] != expect["motion"]:
                shown = "%.2f" % p if p is not None else "missing"
                problems.append("motion=%s (wanted %s, p=%s)" % (a["choice"], expect["motion"], shown))
            elif p is None:
                problems.append("motion probability missing (wanted at least %.2f)" % expect.get("motion_min_p", 0.0))
            elif p < expect.get("motion_min_p", 0.0):
                problems.append("motion p=%.2f below %.2f" % (p, expect["motion_min_p"]))
    if expect.get("motion_absent") and "motion" in answers:
        problems.append("motion was asked but should have been resolved locally")
    vector = answers.get("vector")
    choice = vector.get("choice") if isinstance(vector, dict) else None
    if "vector" in answers and not isinstance(choice, str):
        problems.append("missing or invalid vector answer")
    elif "vector_in" in expect and choice not in expect["vector_in"]:
        problems.append("vector=%s not in %s" % (choice, expect["vector_in"]))
    elif "vector_not_in" in expect and choice in expect["vector_not_in"]:
        problems.append("vector=%s should not be in %s" % (choice, expect["vector_not_in"]))
    return problems


def checked_answers(questions: dict, answers: dict) -> tuple:
    """Require an offered choice for each question, including any route or headlights question."""
    valid, problems = {}, []
    for qid, question in questions.items():
        raw = answers.get(qid)
        answer, error = _choice_answer(raw, list(question["criteria"]), qid)
        if error:
            problems.append(error)
            continue
        probabilities = raw.get("probabilities", {})
        if not isinstance(probabilities, dict) or len(answer["probabilities"]) != len(probabilities):
            problems.append("invalid probabilities for %s" % qid)
        elif "confidence" in raw and answer["confidence"] is None:
            problems.append("invalid confidence for %s" % qid)
        else:
            valid[qid] = answer
    return valid, problems


def _unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate field %r" % key[:40])
        obj[key] = value
    return obj


def load_snapshot(path: Path) -> dict:
    """A snapshot file as UTF-8 JSON without repeated fields: a repeated field would silently keep one copy."""
    snap = json.loads(path.read_bytes().decode("utf-8-sig"), object_pairs_hook=_unique_object)
    if not isinstance(snap, dict):
        raise ValueError("a snapshot must be a JSON object")
    return snap


def validate_snapshot(snap: dict) -> dict:
    """The offline checks: a valid decision request whose expectations name options it asks."""
    request = validate_request(snap)
    expect, questions = validate_expect(snap.get("expect")), request["questions"]
    motions = questions.get("motion", {}).get("criteria", {})
    if "motion" in expect and expect["motion"] not in motions:
        raise ValueError("expected motion is not an asked option")
    if expect.get("motion_absent") and "motion" in questions:
        raise ValueError("motion should have been resolved locally")
    options = set(questions.get("vector", {}).get("criteria", {}))
    allowed = options.intersection(expect.get("vector_in", options))
    if "vector_in" in expect and not allowed:
        raise ValueError("no expected vector is an asked option")
    allowed.difference_update(expect.get("vector_not_in", ()))
    if options and not allowed:
        raise ValueError("vector_not_in excludes every allowed vector option")
    # Admission needs an expectation that can fail on an offered choice or its probability.
    checks_motion = "motion" in expect and (len(motions) > 1 or expect.get("motion_min_p", 0) > 0)
    return {**snap, **request, "expect": expect, "has_model_expectation": checks_motion or allowed != options}


def notes(snap: dict) -> list:
    """Things a valid snapshot gets wrong without failing (jev.decide.snapshot_notes)."""
    return snapshot_notes(snap["questions"], snap.get("expect") or {}, snap.get("state"))


def duplicate_names(snapshots: dict) -> dict:
    """{path: note} for snapshots that share a `name` with an earlier file (results are reported by file)."""
    seen, out = {}, {}
    for path, snap in snapshots.items():
        name = snap.get("name")
        if not isinstance(name, str):
            continue
        if name in seen:
            out[path] = "name %r is also used by %s" % (name[:40], seen[name].name)
        else:
            seen[name] = path
    return out


def estimate(snap: dict) -> int:
    """About how many input tokens a live call for this snapshot sends (state and questions as JSON)."""
    text = json.dumps({"state": snap["state"], "questions": snap["questions"]}, ensure_ascii=False)
    return -(-len(text) // CHARS_PER_TOKEN)


def describe(snap: dict) -> str:
    """One line on what a snapshot asks and what it expects."""
    asked = ", ".join("%s (%d options)" % (q, len(v["criteria"])) for q, v in snap["questions"].items())
    expect = snap.get("expect") or {}
    parts = []
    if "motion" in expect:
        parts.append(
            "motion %s%s" % (expect["motion"], " p>=%.2f" % expect["motion_min_p"] if "motion_min_p" in expect else "")
        )
    if expect.get("motion_absent"):
        parts.append("no motion question")
    if "vector_in" in expect:
        parts.append("vector in %s" % ", ".join(expect["vector_in"]))
    if "vector_not_in" in expect:
        parts.append("vector not in %s" % ", ".join(expect["vector_not_in"]))
    return "asks %s; expects %s" % (asked, "; ".join(parts) if parts else "nothing")


def snapshot_paths(arguments: list) -> list:
    """Each file once in argument order, expanding directories to their sorted JSON files."""
    if not arguments:
        return sorted(FIXTURES_DIR.glob("*.json")) + sorted(SNAPSHOTS_DIR.glob("*.json"))
    paths = {}
    for argument in arguments:
        path = Path(argument)
        for file in sorted(path.glob("*.json")) if path.is_dir() else [path]:
            paths.setdefault(os.path.realpath(file), file)
    return list(paths.values())


def validated_snapshots(paths: list):
    """Yield each path with its normalized snapshot or the error that prevents verification."""
    for path in paths:
        try:
            snap = validate_snapshot(load_snapshot(path))
        except (ValueError, OSError, RecursionError) as err:
            yield path, None, str(err)
        else:
            yield path, snap, None


def preflight(paths: list) -> tuple:
    """({path: snapshot} for the valid ones, number invalid), printing a line for each invalid file."""
    valid, failures = {}, 0
    for path, snap, err in validated_snapshots(paths):
        if err is not None:
            print("%-28s INVALID %s" % (path.name, err))
            failures += 1
        else:
            valid[path] = snap
    return valid, failures


def report_json(paths: list) -> int:
    """`--offline --json`: one record per file, valid or not, with its notes, and the totals."""
    records, snapshots = [], {}
    for path, snap, err in validated_snapshots(paths):
        if snap is not None:
            snapshots[path] = snap
        records.append(
            {
                "file": path.name,
                "valid": err is None,
                "error": err,
                "notes": notes(snap) if snap is not None else [],
                "has_model_expectation": snap is not None and snap["has_model_expectation"],
            }
        )
    duplicates = duplicate_names(snapshots)
    for record, path in zip(records, paths):
        if path in duplicates:
            record["notes"].append(duplicates[path])
    invalid = sum(not r["valid"] for r in records)
    print(json.dumps({"snapshots": records, "total": len(records), "invalid": invalid}, indent=2))
    return 1 if invalid else 0


def budget_report(paths: list) -> dict:
    """Offline check of each snapshot against AGENTS.md / ROADMAP 2.2 character, token and state ceilings."""
    records = []
    breaches = 0
    for path, snap, err in validated_snapshots(paths):
        if err is not None:
            breaches += 1
            records.append({"file": path.name, "ok": False, "error": err, "breaches": [err]})
            continue
        state_bytes = len(json.dumps(snap["state"], allow_nan=False).encode("utf-8"))
        max_instr = max((len(q.get("instructions", "")) for q in snap["questions"].values()), default=0)
        tokens = estimate(snap)
        file_breaches = []
        if max_instr >= INSTRUCTION_BUDGET_CHARS:
            file_breaches.append(f"instructions {max_instr} chars >= {INSTRUCTION_BUDGET_CHARS}")
        if tokens >= TOKEN_BUDGET_CEILING:
            file_breaches.append(f"estimated {tokens} input tokens >= {TOKEN_BUDGET_CEILING}")
        if file_breaches:
            breaches += 1
        records.append(
            {
                "file": path.name,
                "ok": not file_breaches,
                "error": None,
                "state_bytes": state_bytes,
                "max_instruction_chars": max_instr,
                "approx_input_tokens": tokens,
                "breaches": file_breaches,
            }
        )
    return {
        "ok": breaches == 0,
        "total": len(records),
        "breaches": breaches,
        "ceilings": {
            "instruction_chars": INSTRUCTION_BUDGET_CHARS,
            "input_tokens": TOKEN_BUDGET_CEILING,
            "state_bytes": MAX_STATE_BYTES,
        },
        "snapshots": records,
    }


def corpus_summary(paths: list) -> dict:
    """Offline statistical summary of a snapshot corpus without making any model calls."""
    valid_snaps = {}
    invalid = 0
    by_question: dict[str, int] = {}
    by_expect: dict[str, int] = {}
    state_sizes = []
    max_instr_list = []
    token_counts = []
    for path, snap, err in validated_snapshots(paths):
        if err is not None:
            invalid += 1
            continue
        valid_snaps[path] = snap
        for qid, q in snap["questions"].items():
            by_question[qid] = by_question.get(qid, 0) + 1
            max_instr_list.append(len(q.get("instructions", "")))
        for field in snap.get("expect") or {}:
            by_expect[field] = by_expect.get(field, 0) + 1
        state_sizes.append(len(json.dumps(snap["state"], allow_nan=False).encode("utf-8")))
        token_counts.append(estimate(snap))
    dups = duplicate_names(valid_snaps)
    total_tokens = sum(token_counts)
    return {
        "total": len(paths),
        "valid": len(valid_snaps),
        "invalid": invalid,
        "duplicate_names": len(dups),
        "questions": dict(sorted(by_question.items())),
        "expectations": dict(sorted(by_expect.items())),
        "state_bytes": {
            "min": min(state_sizes) if state_sizes else 0,
            "mean": round(sum(state_sizes) / len(state_sizes), 1) if state_sizes else 0.0,
            "max": max(state_sizes) if state_sizes else 0,
        },
        "instruction_chars_max": max(max_instr_list) if max_instr_list else 0,
        "approx_total_input_tokens": total_tokens,
        "approx_live_cost_usd": round(total_tokens * PRICE_PER_INPUT_TOKEN_USD, 6),
    }


def main(argv: list) -> int:
    parser = argparse.ArgumentParser(
        prog=Path(argv[0]).name if argv else "verify_jev.py",
        description="Send saved decision snapshots to the live model and check their expectations.",
        allow_abbrev=False,
    )
    parser.add_argument("--offline", action="store_true", help="validate requests and expectations, no model calls")
    parser.add_argument("--json", action="store_true", help="with --offline, --budget-check or --summary, print JSON")
    parser.add_argument(
        "--list", action="store_true", help="print what each snapshot asks and expects (no model calls)"
    )
    parser.add_argument(
        "--estimate", action="store_true", help="estimate a live run's input tokens and cost (no model calls)"
    )
    parser.add_argument(
        "--budget-check",
        action="store_true",
        help="check every snapshot against instruction, token and state size ceilings (no model calls)",
    )
    parser.add_argument(
        "--summary",
        action="store_true",
        help="print corpus-wide question, expectation and size statistics (no model calls)",
    )
    parser.add_argument("snapshots", nargs="*", metavar="SNAPSHOT", help="snapshot files or directories")
    args = parser.parse_args(argv[1:])
    if args.json and not (args.offline or args.budget_check or args.summary):
        parser.error("--json needs --offline, --budget-check or --summary")
    if sum((args.offline, args.list, args.estimate, args.budget_check, args.summary)) > 1:
        parser.error("choose one of --offline, --list, --estimate, --budget-check and --summary")
    paths = snapshot_paths(args.snapshots)
    if not paths:
        print("No snapshots. Save some from the app's JSON panel first.")
        return 1
    if args.budget_check:
        report = budget_report(paths)
        if args.json:
            print(json.dumps(report, indent=2))
        else:
            for item in report["snapshots"]:
                if item["ok"]:
                    print(
                        "%-28s OK    %5d state B  %4d instr ch  ~%4d tok"
                        % (
                            item["file"],
                            item["state_bytes"],
                            item["max_instruction_chars"],
                            item["approx_input_tokens"],
                        )
                    )
                else:
                    print("%-28s OVER  %s" % (item["file"], "; ".join(item["breaches"])))
            print("\n%d snapshot(s), %d over budget; no model was called." % (report["total"], report["breaches"]))
        return 0 if report["ok"] else 1
    if args.summary:
        summary = corpus_summary(paths)
        if args.json:
            print(json.dumps(summary, indent=2))
        else:
            print(
                "%d snapshot(s) (%d valid, %d invalid, %d duplicate names)"
                % (summary["total"], summary["valid"], summary["invalid"], summary["duplicate_names"])
            )
            print("  questions: %s" % ", ".join("%s=%d" % kv for kv in summary["questions"].items()))
            print("  expectations: %s" % ", ".join("%s=%d" % kv for kv in summary["expectations"].items()))
            print(
                "  state bytes: min %d, mean %.1f, max %d; max instructions %d chars"
                % (
                    summary["state_bytes"]["min"],
                    summary["state_bytes"]["mean"],
                    summary["state_bytes"]["max"],
                    summary["instruction_chars_max"],
                )
            )
            print(
                "  approx live cost: ~%d input tokens ($%.6f); no model was called."
                % (summary["approx_total_input_tokens"], summary["approx_live_cost_usd"])
            )
        return 1 if summary["invalid"] else 0
    if args.json:
        return report_json(paths)
    snapshots, invalid = preflight(paths)
    duplicates = duplicate_names(snapshots)
    if args.list:
        for path, snap in snapshots.items():
            print("%-28s %s" % (path.name, describe(snap)))
        return 1 if invalid else 0
    if args.estimate:
        total = 0
        for path, snap in snapshots.items():
            tokens = estimate(snap)
            total += tokens
            print("%-28s about %5d input tokens" % (path.name, tokens))
        print(
            "\n%d snapshot(s): about %d input tokens, about $%.5f at $%.3f per million input tokens; no model was called."
            % (len(snapshots), total, total * PRICE_PER_INPUT_TOKEN_USD, PRICE_PER_INPUT_TOKEN_USD * 1e6)
        )
        return 1 if invalid else 0
    if args.offline:
        for path, snap in snapshots.items():
            print("%-28s VALID (offline)" % path.name)
            for note in notes(snap) + ([duplicates[path]] if path in duplicates else []):
                print("    note: %s" % note)
        print("\n%d snapshot(s), %d invalid; live model behavior was not tested." % (len(paths), invalid))
        return 1 if invalid else 0
    if invalid:
        print(
            "\n%d of %d snapshot(s) are invalid; fix them before a live run. No model was called."
            % (invalid, len(paths))
        )
        return 1
    client = JevClient()
    if not client.configured:
        print("No TYPESAFE_API_KEY configured.")
        return 1
    failures = 0
    total_cost = 0.0
    model = "unknown"
    for path, snap in snapshots.items():
        try:
            result = client.system_one(snap["state"], snap["questions"])
        except JevError as err:
            print("%-28s ERROR %s" % (path.name, err))
            failures += 1
            continue
        meta = result.meta()
        model = result.model
        total_cost += meta["cost_usd"]
        answers, problems = checked_answers(snap["questions"], result.answers)
        if not problems:
            problems = check(snap["expect"], answers)
        parts = []
        for qid, a in answers.items():
            top = ", ".join("%s %.0f%%" % (r["value"], r["prob"] * 100) for r in ranked(a, 3))
            parts.append("%s: %s [%s]" % (qid, a.get("choice"), top))
        status = "PASS" if not problems else "FAIL"
        if problems:
            failures += 1
        print(
            "%-28s %s  %4.0f ms  %5d tok  $%.6f"
            % (path.name, status, meta["latency_ms"], meta["input_tokens"], meta["cost_usd"])
        )
        for p in parts:
            print("    " + p)
        for p in problems:
            print("    ! " + p)
    print("\n%d snapshot(s), %d failure(s), total cost $%.5f, model %s" % (len(paths), failures, total_cost, model))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
