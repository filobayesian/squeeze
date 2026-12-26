"""Audit matched material interventions and estimate paired differences."""

import argparse
import csv
import json
import math
import re
from collections import Counter
from pathlib import Path

import numpy as np

from twins import AXES, N_BLOCKS, SEED, design

HERE = Path(__file__).resolve().parent
REPS = 20000
BOOT_SEED = 508120
OUTCOMES = {
    "returned",
    "bad probe",
    "intact",
    "dented",
    "divider",
    "other contact",
    "slipped",
    "no lift",
    "clearance",
    "still held",
    "off target",
    "lost contact",
    "early opening",
    "contact spike",
}


def need(ok, message):
    if not ok:
        raise ValueError(message)


def read(path, blocks):
    rows = {}
    with path.open(newline="") as stream:
        for r in csv.DictReader(stream):
            g, i, j = (int(r[k]) for k in ("group", "corner", "donor"))
            key = g, i, j
            need(0 <= g < len(blocks) and 0 <= i < 8 and 0 <= j < 8, f"Bad fixture {key}")
            need(key not in rows and i ^ j in {0, 1, 2, 4}, f"Invalid edge {key}")
            case = blocks[g]["cases"][i]
            other = blocks[g]["cases"][j]
            diff = [k for k in case if case[k] != other[k]]
            need(diff == ([] if i == j else [r["changed"]]), f"Confounded pair {key}")
            need(i != j or r["changed"] == "own", f"Mislabeled self arm {key}")
            need(all(float(r[k]) == case[k] for k in AXES), f"Material mismatch {key}")
            need(re.fullmatch(r"[a-f0-9]{64}", r["release_sha256"]), f"Invalid state hash {key}")
            need(r["probe_ok"] in {"0", "1"} and r["outcome"] in OUTCOMES, f"Unknown outcome {key}")
            need(bool(r["predicted_N"]) == bool(r["predicted_mm"]), f"Incomplete forecast {key}")
            for k in ["command_mrad", "carry_N", "wall_mm", "predicted_N", "predicted_mm"]:
                if not r[k] and k.startswith("predicted"):
                    continue
                r[k] = float(r[k])
                need(math.isfinite(r[k]), f"Nonfinite {k} at {key}")
            f = r["command_mrad"]
            need(f == 0 or 5 <= f <= 56, f"Command outside domain {key}")
            need(
                r["outcome"] == "bad probe"
                if r["probe_ok"] == "0"
                else (r["outcome"] == "returned") == (f == 0) and r["outcome"] != "bad probe",
                f"Outcome inconsistent with selection {key}",
            )
            if r["outcome"] == "intact":
                need(r["wall_mm"] < 1 and r["carry_N"] > 0, f"Invalid intact branch {key}")
            rows[key] = r
    need(len(rows) == 32 * len(blocks), "Missing branches")
    for (g, i, j), r in rows.items():
        own, donor = rows[g, i, i], rows[g, j, j]
        need(
            own["release_sha256"] == r["release_sha256"] and own["probe_ok"] == r["probe_ok"],
            f"Different physical start at {g}/{i}",
        )
        need(r["command_mrad"] == donor["command_mrad"], f"Changed donor angle {g}/{j}")
    return rows


def ok(row):
    return int(row["outcome"] == "intact")


def compare(matches, samples):
    n = len(matches)
    need(n > 0, "Empty comparison")
    base, swap = (Counter(r[side]["outcome"] for r in matches) for side in [0, 1])
    counts = np.zeros((samples.shape[1], 2), dtype=int)
    for a, b in matches:
        counts[int(a["group"])] += (ok(a) - ok(b), 1)
    draws = counts[samples].sum(axis=1)
    draws = draws[draws[:, 1] > 0]
    ci = np.percentile(100 * draws[:, 0] / draws[:, 1], [2.5, 97.5])
    return dict(
        deliveries=n,
        own=dict(sorted(base.items())),
        swapped=dict(sorted(swap.items())),
        won=sum(ok(a) > ok(b) for a, b in matches),
        lost=sum(ok(a) < ok(b) for a, b in matches),
        difference_pp=round(100 * (base["intact"] - swap["intact"]) / n, 3),
        ci95_pp=np.round(ci, 3).tolist(),
    )


def analyze(rows, n=N_BLOCKS, seed=SEED):
    boot = np.random.default_rng(BOOT_SEED).integers(n, size=(REPS, n))
    result = dict(
        blocks=n,
        seed=seed,
        bootstrap_seed=BOOT_SEED,
        resamples=REPS,
        bootstrap_unit="8-carton block",
        axes={},
    )
    for d, key in enumerate(AXES):
        all_matches, mutual, deltas = [], [], []
        for g in range(n):
            for i in range(8):
                j = i ^ (1 << d)
                a, b, donor = rows[g, i, i], rows[g, i, j], rows[g, j, j]
                all_matches.append((a, b))
                if all(t["command_mrad"] > 0 and t["probe_ok"] == "1" for t in (a, donor)):
                    mutual.append((a, b))
                    if i < j:
                        deltas.append(donor["command_mrad"] - a["command_mrad"])
        need(len(mutual) == 2 * len(deltas), "Unpaired comparisons")
        all_stats = compare(all_matches, boot)
        matched_stats = compare(mutual, boot)
        result["axes"][key] = dict(
            all=all_stats,
            both_chosen=matched_stats,
            paired_cartons=len(deltas),
            median_high_minus_low_mrad=round(float(np.median(deltas)), 4),
            median_abs_change_mrad=round(float(np.median(np.abs(deltas))), 4),
            more_closure_at_high=sum(x > 0 for x in deltas),
            less_closure_at_high=sum(x < 0 for x in deltas),
        )
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("path", nargs="?", type=Path, default=HERE / "results/twins.csv")
    p.add_argument("--blocks", type=int, default=N_BLOCKS)
    p.add_argument("--seed", type=int, default=SEED)
    args = p.parse_args()
    data = read(args.path, design(args.blocks, args.seed))
    print(json.dumps(analyze(data, args.blocks, args.seed), indent=2, allow_nan=False))
