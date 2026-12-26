"""Paired delivery comparisons on the ordinary, single-pickup tests."""

import csv
import json
from pathlib import Path
import numpy as np
from cases import N

DATA = Path(__file__).resolve().parents[1] / "Squeeze/data"
SEED = 79051234
REPS = 20000


def compare(a, b, rng):
    # For binary scores a paired bootstrap need only sample the frequencies
    # of world-only successes, preset-only successes, and ties.
    diff = a.astype(int) - b.astype(int)
    wins = int((diff > 0).sum())
    losses = int((diff < 0).sum())
    x = rng.multinomial(
        len(diff), np.array([wins, losses, len(diff) - wins - losses]) / len(diff), size=REPS
    )
    interval = np.percentile((x[:, 0] - x[:, 1]) * 100 / len(diff), [2.5, 97.5])
    return dict(
        control_intact=int(b.sum()),
        world_only=wins,
        control_only=losses,
        difference_pp=round(100 * (wins - losses) / len(diff), 3),
        ci95_pp=interval.round(3).tolist(),
    )


def analyze():
    rng = np.random.default_rng(SEED)
    summary = {}
    for suite, file, name, controls in [
        ("withheld", "withheld.csv", "rule", ["menu"]),
        ("full", "continuous-test.csv", "policy", ["menu", "whole"]),
    ]:
        records = {}
        with (DATA / file).open(newline="") as stream:
            for r in csv.DictReader(stream):
                if r[name] not in ("steady", *controls):
                    continue
                key = (r[name], int(r["index"]))
                if key in records or not 0 <= key[1] < N:
                    raise ValueError(f"Bad case {key}")
                records[key] = r

        def intact(label):
            return np.array([records[label, i]["outcome"] == "intact" for i in range(N)])

        a = intact("steady")
        for rule in controls:
            angle = "closure_mrad" if suite == "withheld" else "command_mrad"
            if any(
                (float(records[rule, i][angle]) > 0) != (float(records["steady", i][angle]) > 0)
                for i in range(N)
            ):
                raise ValueError("Attempt mask changed")
        summary[suite] = dict(
            world_intact=int(a.sum()),
            controls={rule: compare(a, intact(rule), rng) for rule in controls},
        )
    return dict(
        cartons_per_suite=N, bootstrap_unit="carton", resamples=REPS, seed=SEED, suites=summary
    )


if __name__ == "__main__":
    print(json.dumps(analyze(), indent=2, allow_nan=False))
