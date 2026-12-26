"""Translate a requested mean load per finger into a single simulated jaw position.

Only NumPy and the frozen forward model are required. The request is applied after
the observation has been encoded. Zero position means the model declined.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from reader import csv_ticks, load_batch
from stroke import Direct


def solve(model, ticks, lane, goals):
    values = np.asarray(goals, dtype=float)
    if values.ndim != 1 or not values.size or not np.isfinite(values).all() or np.any(values <= 0):
        raise ValueError("Supply positive finite numeric targets in newtons.")
    curve = model.read(ticks, lane)
    solutions = [curve.invert(v) for v in values]
    return dict(
        goal_N=values,
        closure_mrad=np.array([p.chosen for p in solutions]),
        predicted_N=np.array([p.force for p in solutions]),
        predicted_wall_mm=np.array([p.wall for p in solutions]),
    )


def batch(model, path, goals, out):
    if out.resolve() in (path.resolve(), goals.resolve()) or out.suffix != ".npz":
        raise ValueError("Choose a separate .npz output file.")
    q, lane = load_batch(path)
    targets = np.loadtxt(goals, delimiter=",", ndmin=2)
    if targets.shape != (len(q), 2) or not len(q):
        raise ValueError("Supply two targets per probe.")
    rows = [solve(model, q[i], int(lane[i]), targets[i]) for i in range(len(q))]
    np.savez_compressed(out, **{k: np.stack([v[k] for v in rows]) for k in rows[0]})


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("--lane", type=int, choices=(0, 1), default=0)
    query = p.add_mutually_exclusive_group(required=True)
    query.add_argument("--target", type=float, nargs="+")
    query.add_argument("--goals", type=Path)
    p.add_argument("--batch-out", type=Path)
    args = p.parse_args()
    model = Direct()
    if args.goals:
        if not args.batch_out:
            p.error("Use --batch-out for a file of goals.")
        batch(model, args.input, args.goals, args.batch_out)
    else:
        if args.batch_out:
            p.error("Use --goals for batch mode.")
        results = solve(model, csv_ticks(args.input), args.lane, args.target)

        def entry(i):
            return {
                k: float(v[i]) if k == "goal_N" or results["closure_mrad"][i] else None
                for k, v in results.items()
            }

        print(
            json.dumps(
                dict(simulation_only=True, requests=[entry(i) for i in range(len(args.target))]),
                indent=2,
                allow_nan=False,
            )
        )
