"""Compare continuous action selection with direct goal-conditioned regression.

Every arm receives the same attempt mask, probe log and external requests. The
direct policy receives no predicted curve. A separate assisted control also
receives the model's interval. All decisions are fixed before executing any.
"""

import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import csv
import json
from pathlib import Path
import sys
import numpy as np
from cases import FULL_SEED, N, REQUEST_SEED, requests, suite
from direct import Direct
from simulate import Case, Experiment, MENUS, Reader, Regrasp, TOLERANCE_N, preset
from reader import measurements
from stroke import LEFT, RIGHT

SEEDS = {"full": (FULL_SEED, REQUEST_SEED), "fresh": (61120773, 20598113)}
METHODS = ("world", "direct", "guarded", "eight")
BOOT = 661994
RESAMPLES = 20000


def initialize(checkpoint=None):
    global ROBOT, READER, DIRECT
    ROBOT, READER, DIRECT = Regrasp(), Reader(), Direct(checkpoint) if checkpoint else Direct()


def branches(exp, features, requests, direct):
    x = exp.curve
    offsets = direct(features, requests)
    for slot, (goal, offset) in enumerate(zip(requests, offsets, strict=True)):
        selected = x.invert(goal).chosen
        if selected:
            raw = x.probe + float(np.clip(offset, LEFT, RIGHT))
            guarded = float(np.clip(raw, x.low, x.high))
            menu = preset(x, MENUS["force"]["eight"], selected, goal)
            values = (selected, raw, guarded, menu)
        else:
            values = (0.0,) * 4
        for method, value in zip(METHODS, values, strict=True):
            yield method + str(slot), float(value), float(goal)


def trial(job):
    name, index, c, goals = job
    exp = Experiment.probe(Case(**c), READER, ROBOT)
    features = measurements(exp.ticks, c["lane"], READER.steady.obs)[1]
    controls = list(branches(exp, features, goals, DIRECT))
    # Do not integrate two identical pickups twice. Share only exact matches,
    # including target, after all commands for both requests are locked.
    unique = {(f, t): (key, f, t) for key, f, t in controls}
    result = exp.execute(list(unique.values()))
    actual = {(r["command_mrad"], r["target_N"]): r for r in result["branches"]}
    rows = []
    for key, f, t in controls:
        r = actual[f, t]
        rows.append(
            dict(
                suite=name,
                index=index,
                slot=key[-1],
                method=key[:-1],
                goal_N=t,
                command_mrad=f,
                carry_N=r["carry_N"],
                wall_mm=r["wall_mm"],
                outcome=r["outcome"],
                hit=int(r["hit"]),
                release_sha256=exp.fingerprint,
            )
        )
    return rows


def jobs(count):
    for name, (case_seed, goal_seed) in SEEDS.items():
        spec = suite(n=N, seed=case_seed)
        goals = requests(n=N, seed=goal_seed)
        for i in range(count):
            yield name, i, spec[i], goals[i].tolist()


def run(path, count, workers, checkpoint=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    with (
        path.open("x", newline="") as out,
        ProcessPoolExecutor(workers, initializer=initialize, initargs=(checkpoint,)) as pool,
    ):
        for i, rows in enumerate(pool.map(trial, jobs(count))):
            if not i:
                writer = csv.DictWriter(out, fieldnames=rows[0].keys(), lineterminator="\n")
                writer.writeheader()
            writer.writerows(rows)
            if (i + 1) % 64 == 0:
                print(i + 1, "cartons completed", file=sys.stderr, flush=True)
                out.flush()


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def summarize(path, count=N):
    with path.open(newline="") as f:
        rows = list(csv.DictReader(f))
    lookup = {(r["suite"], int(r["index"]), int(r["slot"]), r["method"]): r for r in rows}
    require(
        len(lookup) == len(rows) == len(SEEDS) * count * 2 * len(METHODS),
        "Incomplete or repeated trials",
    )
    report = {
        "cartons_per_suite": count,
        "tolerance_N": TOLERANCE_N,
        "resamples": RESAMPLES,
        "bootstrap_unit": "carton",
        "bootstrap_seed": BOOT,
        "suites": {},
    }
    rng = np.random.default_rng(BOOT)
    for name, (case_seed, goal_seed) in SEEDS.items():
        goals = requests(n=N, seed=goal_seed)
        data = {m: [] for m in METHODS}
        mask = np.zeros((count, 2), dtype=bool)
        for i in range(count):
            anchor = lookup[name, i, 0, "world"]["release_sha256"]
            for slot in (0, 1):
                mask[i, slot] = float(lookup[name, i, slot, "world"]["command_mrad"]) > 0
                for m in METHODS:
                    row = lookup[name, i, slot, m]
                    f = float(row["command_mrad"])
                    goal = float(row["goal_N"])
                    load = float(row["carry_N"])
                    wall = float(row["wall_mm"])
                    require(np.isfinite([goal, f, load, wall]).all(), "Non-finite measurement")
                    require(f == 0 or 5 <= f <= 56, "Invalid command")
                    require((f > 0) == mask[i, slot], "Different attempt mask")
                    require(
                        goal == goals[i, slot] and row["release_sha256"] == anchor, "Unmatched test"
                    )
                    if row["outcome"] == "intact":
                        require(wall < 1 and f > 0 and load > 0, "Invalid success")
                    hit = row["outcome"] == "intact" and abs(goal - load) <= TOLERANCE_N
                    require(int(row["hit"]) == int(hit), "Incorrect hit")
                    data[m].append((int(hit), row["outcome"], abs(goal - load)))
        summary = dict(
            case_seed=case_seed,
            goal_seed=goal_seed,
            attempted_both=int(mask.all(1).sum()),
            attempted_goals=int(mask.sum()),
            methods={},
        )
        wins = {}
        for m, v in data.items():
            hits = np.array([a for a, _, _ in v]).reshape(count, 2)
            won = hits.all(axis=1)
            wins[m] = won
            delta = wins["world"].astype(int) - won.astype(int)
            outcomes = Counter(r for _, r, _ in v)
            gaps = np.array([e for _, _, e in v])[mask.ravel()]
            summary["methods"][m] = dict(
                both_hit=int(won.sum()),
                goals_hit=int(hits.sum()),
                outcomes=dict(sorted(outcomes.items())),
                mean_abs_error_attempted_N=round(float(gaps.mean()), 6) if len(gaps) else None,
                world_only=int((delta == 1).sum()),
                control_only=int((delta == -1).sum()),
                difference_pp=round(100 * float(delta.mean()), 3),
            )
        # Multinomial sampling is equivalent to resampling the paired carton
        # records with replacement for this {-1, 0, 1} difference statistic.
        for m in METHODS[1:]:
            record = summary["methods"][m]
            up, down = record["world_only"], record["control_only"]
            draws = rng.multinomial(
                count, [up / count, down / count, 1.0 - (up + down) / count], size=RESAMPLES
            )
            record["ci95_pp"] = np.round(
                np.percentile(100 * (draws[:, 0] - draws[:, 1]) / count, [2.5, 97.5]), 3
            ).tolist()
        report["suites"][name] = summary
    return report


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/inverse.csv"))
    p.add_argument("--workers", type=int, default=1)
    p.add_argument(
        "--count",
        type=int,
        default=N,
        help="Use the first k cartons from each of the two frozen sets",
    )
    p.add_argument("--score-only", action="store_true")
    p.add_argument("--checkpoint", type=Path, help="Custom Direct parameter file for a new run")
    args = p.parse_args()
    if args.score_only and args.checkpoint:
        p.error("--checkpoint only applies to new simulations")
    if not 1 <= args.count <= N or not 1 <= args.workers <= 8:
        p.error("Use 1–8 workers and 1–1024 cartons per suite")
    if not args.score_only:
        run(args.out, args.count, args.workers, args.checkpoint)
    print(json.dumps(summarize(args.out, args.count), indent=2, allow_nan=False))
