"""Score within-carton changes in force under two independently chosen grips."""

import argparse
import csv
import json
from pathlib import Path
import numpy as np
from simulate import KIT, Reader
from forecast import Forecast
from reader import ENTRY, load_batch, measurements

HOME = Path(__file__).resolve().parent
N = 1024
ORDER = np.random.default_rng(30861815).permutation(N)
MODELS = ("single", "doubles", "ten", "dense", "paired")
SEED = 740118
REPS = 20000


def queries():
    data = KIT / "data"
    ticks, lanes = load_batch(data / "blind-continuous.npz")
    offsets = np.loadtxt(data / "continuous-offsets.csv", delimiter=",")
    if len(ticks) != N or offsets.shape != (N, 2):
        raise ValueError("Check blind logs")
    with (data / "continuous-test.csv").open(newline="") as f:
        rows = {
            (int(r["index"]), r["policy"]): r
            for r in csv.DictReader(f)
            if r["policy"] in {"lo", "hi"}
        }
    obs = Reader().steady.obs
    for j, i in enumerate(ORDER):
        x = measurements(ticks[j], int(lanes[j]), obs)[1]
        probe = (ENTRY + 0.003) * 1e3 - float(x[200])
        outcomes = [rows[i, k] for k in ("lo", "hi")]
        actual = np.array([float(a["command_mrad"]) for a in outcomes])
        np.testing.assert_allclose(actual, probe + offsets[j], atol=1.0e-3, rtol=0.0)
        forces = [float(r["carry_N"]) for r in outcomes]
        yield i, x, offsets[j], actual, forces


def predict(folder, path):
    models = {k: Forecast(folder / (k + ".npz")) for k in MODELS[:-1]}
    models["paired"] = Forecast(KIT / "results/stroke-world.npz")
    rows = []
    for i, x, offsets, commands, forces in queries():
        row = {
            "index": i,
            "low_mrad": commands[0],
            "high_mrad": commands[1],
            "low_N": forces[0],
            "high_N": forces[1],
        }
        for k, m in models.items():
            f = m.condition(x)(offsets)[:, 5]
            row[k + "_low_N"], row[k + "_high_N"] = f
        rows.append(row)
    path.parent.mkdir(exist_ok=True, parents=True)
    with path.open("x", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0].keys(), lineterminator="\n")
        writer.writeheader()
        writer.writerows(sorted(rows, key=lambda a: a["index"]))


def summarize(path):
    with path.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    if [int(a["index"]) for a in rows] != list(range(N)):
        raise ValueError("Missing or repeated fixtures")

    def series(key):
        a = np.array([float(r[key]) for r in rows])
        if not np.isfinite(a).all():
            raise ValueError("Non-finite measurement")
        return a

    if not (series("high_mrad") > series("low_mrad")).all():
        raise ValueError("Grip order reversed")
    errors = {}
    report = {
        "cartons": N,
        "bootstrap_seed": SEED,
        "resamples": REPS,
        "bootstrap_unit": "carton",
        "errors": {},
        "contrasts": {},
    }
    actual = np.column_stack([series(k + "_N") for k in ["low", "high"]])
    for key in MODELS:
        forecast = np.column_stack([series(key + "_" + k + "_N") for k in ["low", "high"]])
        delta = forecast - actual
        e = abs(delta[:, 1] - delta[:, 0])
        errors[key] = e
        report["errors"][key] = dict(
            level_mae_N=round(float(abs(delta).mean()), 6),
            change_mae_N=round(float(e.mean()), 6),
            median_abs_change_error_N=round(float(np.median(e)), 6),
            p95_abs_change_error_N=round(float(np.percentile(e, 95)), 6),
        )
    rng = np.random.default_rng(SEED)
    contrasts = [("single", "doubles"), ("single", "ten"), ("single", "dense"), ("dense", "paired")]
    for a, b in contrasts:
        e = errors[a] - errors[b]
        diffs = np.concatenate(
            [e[rng.integers(N, size=(250, N))].mean(axis=1) for _ in range(REPS // 250)]
        )
        report["contrasts"][a + "_minus_" + b] = dict(
            difference_N=round(float(e.mean()), 6),
            ci95_N=np.round(np.percentile(diffs, [2.5, 97.5]), 6).tolist(),
        )
    return report


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--models",
        type=Path,
        help="Directory from training/fit_ablations.py. Omit to rescore a CSV.",
    )
    p.add_argument(
        "--out",
        type=Path,
        help="An existing CSV for scoring or a new predictions file with --models",
    )
    a = p.parse_args()
    file = a.out or (Path("runs/effects.csv") if a.models else HOME / "results/effects.csv")
    if a.models:
        predict(a.models, file)
    print(json.dumps(summarize(file), indent=2, allow_nan=False))
