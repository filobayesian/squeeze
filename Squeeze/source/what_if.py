"""Choose a continuous grip from a probe, then forecast other positions from the same log.

Requires only NumPy. The planner makes its choice before it sees the query positions.
A zero choice means decline. Alternative forecasts are unfiltered physical predictions.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from gentle import choose
from probe import HOME
from reader import csv_ticks, load_batch, measurements
from steady import Steady, decide
from stroke import LEFT, RIGHT, Stroke


class Reader:
    def __init__(self, folder=HOME):
        self.steady = Steady(folder)

    def plan(self, ticks, lane):
        net = self.steady
        x = measurements(ticks, lane, net.obs)[1]
        curve = Stroke(x, net.forward)
        result = decide(curve, choose(net.regression(x), curve), net.reserve)
        result.update(
            probe_mrad=curve.probe,
            low_mrad=curve.low,
            high_mrad=curve.high,
            query_range_mrad=[float(curve.grid[0]), float(curve.grid[-1])],
        )
        return result, curve


def predict(curve, delta):
    delta = np.asarray(delta, dtype=float)
    if delta.ndim != 1 or not delta.size or not np.isfinite(delta).all():
        raise ValueError("Provide a list of positions in milliradians.")
    if delta.min() < LEFT - 1e-10 or delta.max() > RIGHT + 1e-10:
        raise ValueError(
            f"Outside prediction range {curve.grid[0]:.6f} to {curve.grid[-1]:.6f} mrad."
        )
    return curve.model(delta)[:, [5, 6, 4]]


def single(reader, ticks, lane, positions):
    choice, curve = reader.plan(ticks, lane)
    if not positions:
        return choice
    y = predict(curve, np.asarray(positions) - curve.probe)
    alternatives = [
        dict(
            closure_mrad=float(u),
            predicted_N=float(v[0]),
            wall_mm=float(v[1]),
            bridge_mm=float(v[2]),
        )
        for u, v in zip(positions, y, strict=True)
    ]
    info = dict(choice=choice, alternatives=alternatives)
    if len(positions) == 2:
        info.update(
            force_change_N=float(y[1, 0] - y[0, 0]), wall_change_mm=float(y[1, 1] - y[0, 1])
        )
    return info


def batch(reader, path, queries, target):
    if target.resolve() in (path.resolve(), queries.resolve()) or target.suffix != ".npz":
        raise ValueError("Choose a separate .npz output file.")
    q, lane = load_batch(path)
    offsets = np.loadtxt(queries, delimiter=",", ndmin=2)
    if offsets.shape != (len(q), 2):
        raise ValueError("Expected two query offsets per probe.")
    rows = []
    for i, t in enumerate(q):
        choice, curve = reader.plan(t, int(lane[i]))
        estimates = predict(curve, offsets[i])
        rows.append(
            dict(
                closure_mrad=choice["closure_mrad"],
                predicted_N=choice["predicted_N"],
                wall_mm=choice["wall_mm"],
                bridge_mm=choice["bridge_mm"],
                actions=offsets[i] + curve.probe,
                future=estimates,
            )
        )
    np.savez_compressed(target, **{k: np.stack([r[k] for r in rows]) for k in rows[0]})


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("--lane", type=int, choices=(0, 1), default=0)
    p.add_argument(
        "--at", type=float, nargs="+", help="Query one or more absolute closures in mrad"
    )
    p.add_argument(
        "--offsets", type=Path, help="Batch CSV with two offsets from probe closure per row"
    )
    p.add_argument("--batch-out", type=Path)
    args = p.parse_args()
    model = Reader()
    if args.batch_out or args.offsets:
        if not (args.batch_out and args.offsets) or args.at:
            p.error("Batch mode requires --offsets and --batch-out together.")
        batch(model, args.input, args.offsets, args.batch_out)
    else:
        print(
            json.dumps(
                single(model, csv_ticks(args.input), args.lane, args.at), indent=2, allow_nan=False
            )
        )
