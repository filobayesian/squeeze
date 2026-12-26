"""Recompute the original experiment from materials and commands, then compare.

Workers see fixtures, independent targets and the fitted networks. Only the
parent process reads the archived results. The default is a short check.
"""

import argparse
import csv
import json
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from cases import N, requests, suite
from simulate import Case, Experiment, KIT, Reader, Regrasp, actions

SAMPLE = {"withheld": [0, 803, 244], "full": [0, 27, 164, 196, 872]}
FIELDS = ("command_mrad", "carry_N", "wall_mm")
POLICIES = ("steady", "menu", "whole", "lo", "hi")
RULES = {"inverse": "target", "eight": "eight", "relative": "relative", "whole": "whole"}


def archived():
    records = {}

    def add(key, row, angle="command_mrad"):
        if key in records:
            raise ValueError(f"Duplicate row {key}")
        records[key] = (
            row["outcome"],
            float(row[angle]),
            float(row["carry_N"]),
            float(row["wall_mm"]),
        )

    with (KIT / "data/withheld.csv").open(newline="") as src:
        for r in csv.DictReader(src):
            if r["rule"] in ("steady", "menu"):
                add(("withheld", int(r["index"]), r["rule"]), r, "closure_mrad")
    with (KIT / "data/continuous-test.csv").open(newline="") as src:
        for r in csv.DictReader(src):
            if r["policy"] in POLICIES:
                add(("full", int(r["index"]), r["policy"]), r)
    with (KIT / "data/load-test.csv").open(newline="") as src:
        for r in csv.DictReader(src):
            if r["rule"] in RULES and r["slot"] in ("0", "1"):
                add(("full", int(r["index"]), RULES[r["rule"]] + r["slot"]), r)
    if len(records) != N * 15:
        raise ValueError("Incomplete archived results")
    return records


def initialize(weights=KIT / "results"):
    global ROBOT, READER, WEIGHTS
    WEIGHTS = weights
    ROBOT, READER = Regrasp(), Reader(weights)


def jobs(full):
    rng = np.random.default_rng(65019221)
    low = rng.uniform(0.0, 5.0, N)
    high = low + rng.uniform(0.25, 3.75, N)
    goals = requests()
    for name in ("withheld", "full"):
        spec = suite(name)
        for i in range(N) if full else SAMPLE[name]:
            yield name, i, spec[i], goals[i].tolist(), [low[i], high[i]]


def recompute(job):
    name, i, fixture, goals, offsets = job
    exp = Experiment.probe(Case(**fixture), READER, ROBOT, weights=WEIGHTS)
    full = name == "full"
    plan = actions(exp.choice, exp.curve, goals=goals if full else (), controls=True)
    if full:
        for key, offset in zip(("lo", "hi"), offsets, strict=True):
            plan.append((key, exp.curve.probe + offset, None))
    else:
        plan = plan[:2]
    result = exp.execute(plan)
    return dict(
        suite=name,
        index=i,
        probe_ok=result["probe_ok"],
        release_sha256=exp.fingerprint,
        branches={b["policy"]: [b["outcome"], *[b[k] for k in FIELDS]] for b in result["branches"]},
    )


def summarize(rows, reference, full):
    expected = {(name, i) for name, i, *_ in jobs(full)}
    checked = set()
    changed = Counter()
    errors = np.zeros(3)
    outcomes = Counter()
    misses = []
    attempts = 0
    count = 0
    for row in rows:
        key = row["suite"], row["index"]
        if key in checked or key not in expected:
            raise ValueError(f"Unexpected or duplicate case {key}")
        checked.add(key)
        for name, result in row["branches"].items():
            k = (*key, name)
            r = reference[k]
            attempts += int(result[1] > 0)
            count += 1
            diff = abs(np.array(result[1:]) - r[1:])
            if not np.isfinite(diff).all():
                raise ValueError(f"Invalid numerical result {k}")
            errors = np.maximum(errors, diff)
            if result[0] != r[0] or diff.max() > 1e-6:
                changed[name] += 1
                if len(misses) < 10:
                    misses.append({"key": k, "observed": result, "archived": r})
            if name == "steady" and result[0] == "intact":
                outcomes[key[0]] += 1
    num = sum(2 if s == "withheld" else 13 for s, i in expected)
    if checked != expected or count != num:
        raise ValueError("Missing or repeated experiment")
    return dict(
        probes=len(checked),
        decisions=count,
        executed=attempts,
        declines=count - attempts,
        steady_intact=dict(outcomes),
        max_abs_error=dict(zip(FIELDS, errors, strict=True)),
        differences=dict(changed),
        examples=misses,
    )


def verify(full, workers, log=None, weights=KIT / "results"):
    if not 1 <= workers <= 8:
        raise ValueError("Use 1 to 8 workers")
    ref = archived()
    rows = []
    file = None
    if log is not None:
        log.parent.mkdir(parents=True, exist_ok=True)
        if log.exists():
            rows = [json.loads(line) for line in log.read_text().splitlines() if line.strip()]
        file = log.open("a")
    done = {(r["suite"], r["index"]) for r in rows}
    pending = [job for job in jobs(full) if job[:2] not in done]
    try:
        if pending:
            with ProcessPoolExecutor(
                max_workers=workers, initializer=initialize, initargs=(weights,)
            ) as pool:
                for result in pool.map(recompute, pending):
                    rows.append(result)
                    if file:
                        print(json.dumps(result, allow_nan=False), file=file, flush=True)
                    if len(rows) % 64 == 0:
                        print(f"{len(rows)} probes complete", file=sys.stderr, flush=True)
    finally:
        if file:
            file.close()
    return summarize(rows, ref, full)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--all", action="store_true", help="All 2,048 cartons and 15,360 decisions")
    p.add_argument("--workers", type=int, default=1)
    p.add_argument("--log", type=Path, help="Append and resume JSONL for this run only")
    p.add_argument(
        "--weights",
        type=Path,
        default=KIT / "results",
        help="Recheck the four fitted networks against the published scores.",
    )
    args = p.parse_args()
    if args.weights != KIT / "results" and args.log is not None and args.log.exists():
        p.error("Use a new log with refitted weights to prevent mixing two checkpoints.")
    summary = verify(args.all, args.workers, args.log, args.weights)
    print(json.dumps(summary, indent=2, allow_nan=False))
    if summary["differences"]:
        sys.exit(1)
