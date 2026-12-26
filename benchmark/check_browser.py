"""Compare WebAssembly recomputations with native MuJoCo on the same fixtures."""

import argparse
import csv
import json
from collections import Counter
from pathlib import Path

import numpy as np
from cases import N, requests
from run_browser import LABELS, inspect
from verify_physics import archived

HERE = Path(__file__).resolve().parent


def success(x, goal=None):
    if x[0] != "intact" or not x[1]:
        return False
    return goal is None or abs(x[2] - goal) <= 0.10


def score(browser, native, goals):
    stats = {}
    for label in LABELS:
        ref = [native["full", i, label] for i in range(N)]
        actual = [browser[i, label] for i in range(N)]
        draws = list(zip(ref, actual, strict=True))
        angle = [abs(a[1] - b[1]) for a, b in draws if a[1] and b[1]]
        carried = [abs(a[2] - b[2]) for a, b in draws if success(a) and success(b)]
        if not angle or not carried:
            raise ValueError(f"No common attempts for {label}")
        stats[label] = dict(
            native=dict(sorted(Counter(a[0] for a in ref).items())),
            wasm=dict(sorted(Counter(a[0] for a in actual).items())),
            attempt_changes=sum(bool(a[1]) != bool(b[1]) for a, b in draws),
            outcome_changes=sum(a[0] != b[0] for a, b in draws),
            intact_changes=sum(success(a) != success(b) for a, b in draws),
            outcome_changed_indices=[i for i, (a, b) in enumerate(draws) if a[0] != b[0]],
            common_attempts=len(angle),
            median_abs_command_change_mrad=float(np.median(angle)),
            commands_within_0_001_mrad=sum(z <= 0.001 for z in angle),
            common_intact=len(carried),
            mean_abs_carry_change_N=float(np.mean(carried)),
            p95_abs_carry_change_N=float(np.quantile(carried, 0.95)),
        )

    def result(get):
        mask = []
        both = []
        for i in range(N):
            row = [get(i, f"target{j}") for j in (0, 1)]
            mask.append(all(r[1] > 0 for r in row))
            both.append(all(success(r, goals[i, j]) for j, r in enumerate(row)))
        return mask, both

    a, b = result(lambda i, k: native["full", i, k])
    c, d = result(lambda i, k: browser[i, k])
    stats["force_pairs"] = dict(
        native_attempted_both=sum(a),
        wasm_attempted_both=sum(c),
        native_hits=int(sum(b)),
        wasm_hits=int(sum(d)),
        hit_changes=sum(s != t for s, t in zip(b, d, strict=True)),
        changed_indices=[i for i in range(N) if b[i] != d[i]],
    )
    return stats


def compare(path):
    done, prefix = inspect(path)
    if done != N or prefix != path.read_text():
        raise ValueError("Provide the complete CSV from run_browser.py")
    with path.open(newline="") as stream:
        measured = {
            (int(r["index"]), r["policy"]): (
                r["outcome"],
                float(r["command_mrad"]),
                float(r["carry_N"]),
                float(r["wall_mm"]),
            )
            for r in csv.DictReader(stream)
        }
    return dict(cases=N, decisions=N * len(LABELS), **score(measured, archived(), requests()))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("path", type=Path, nargs="?", default=HERE / "results/browser.csv")
    args = p.parse_args()
    print(json.dumps(compare(args.path), indent=2, allow_nan=False))
