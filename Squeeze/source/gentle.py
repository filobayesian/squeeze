"""Estimate the smallest useful hold directly from the first grasp. No simulator imports."""

import argparse
import csv
import json
from pathlib import Path

import numpy as np
from forecast import Forecast, silu
from probe import HOME


class Boundaries:
    def __init__(self, path=HOME / "gentle.npz"):
        with np.load(path, allow_pickle=False) as d:
            self.data = dict(d)

    @staticmethod
    def from_weights(weights, x):
        if x.shape != (280,) or not np.isfinite(x).all():
            raise ValueError("Invalid joint record")
        g = weights
        v = np.clip((x - g["loc"]) / g["scale"], -4.0, 4.0).astype("float32").reshape(1, -1, 1)
        for i in range(4):
            w = np.asarray(g["w" + str(i)])
            bias = np.asarray(g["b" + str(i)])[:, :, None]
            v = w @ v + bias
            if i < 3:
                v = silu(v)
        return v[:, :, 0] * g["units"]

    def __call__(self, x):
        return self.from_weights(self.data, x).astype(float)


def choose(ensemble, curve):
    mu = ensemble.mean(0)
    sd = ensemble.std(0)
    # Combine two continuous estimates of the minimum. The forward curve
    # supplies a transport interval. The second model learns the onset from
    # finer counterfactual searches and the load change per milliradian.
    raw = curve.probe + float(mu[0])
    ceiling = min(curve.grid[-1], curve.probe + float(mu[1]))
    slope = float(np.clip(mu[3], 0.06, 0.23))
    spread = float(sd[0])
    direct = curve.plan()
    stable = direct.chosen > 0
    peak = float(curve.grid[curve.margin.argmax()])
    alternate = bool(
        curve.margin.max() > -0.25
        and mu[4] < 0.88
        and mu[5] - mu[0] < 1.0
        and spread < 0.50
        and ceiling - raw > 2.0
        and mu[3] > 0.02
    )
    floor = 0.60 * curve.low + 0.40 * raw if stable else raw
    # Convert a small load reserve into position, adding uncertainty in the lower edge.
    reserve = float(np.clip(0.12 / slope + 0.30 * spread, 0.95, 2.4))
    if stable:
        # Keep a buffer below the original upper limit, especially for narrow windows.
        position = min(floor + reserve, curve.high - 0.10 * (curve.high - curve.low))
        position = max(
            position,
            curve.low + 0.15 * (curve.high - curve.low)
            if curve.high - curve.low < 4
            else curve.low,
        )
    elif alternate:
        # An alternative requires agreement on attainable lift and wall travel.
        position = min(0.55 * (floor + reserve) + 0.45 * peak, ceiling - 0.45)
    else:
        position = 0.0
    position = float(np.clip(position, curve.grid[0], curve.grid[-1])) if position else 0.0
    return dict(
        closure_mrad=position,
        estimated_start_mrad=float(floor),
        estimated_limit_mrad=float(ceiling),
        estimated_minimum_N=float(max(0.0, mu[2])),
        estimated_slope_N_mrad=slope,
        reserve_mrad=reserve,
        force_N=float(max(0.0, mu[2] + slope * (position - raw))) if position else 0.0,
    )


class Gentle:
    def __init__(self, folder=HOME):
        self.obs = folder / "band-observer.npz"
        self.forward = Forecast(folder / "stroke-world.npz")
        self.regression = Boundaries(folder / "gentle.npz")

    def read(self, ticks, lane):
        from reader import measurements
        from stroke import Stroke

        x = measurements(ticks, lane, self.obs)[1]
        curve = Stroke(x, self.forward)
        return choose(self.regression(x), curve)


def main():
    from reader import csv_ticks, load_batch

    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("--lane", type=int, choices=(0, 1), default=0)
    p.add_argument("--batch-out", type=Path)
    a = p.parse_args()
    model = Gentle()
    if not a.batch_out:
        print(json.dumps(model.read(csv_ticks(a.input), a.lane), indent=2, allow_nan=False))
        return
    if a.input.resolve() == a.batch_out.resolve():
        raise ValueError("Choose different output and input paths")
    q, lanes = load_batch(a.input)
    with a.batch_out.open("w", newline="") as out:
        for i, (r, lane) in enumerate(zip(q, lanes, strict=True)):
            record = model.read(r, int(lane))
            if i == 0:
                writer = csv.DictWriter(out, fieldnames=record)
                writer.writeheader()
            writer.writerow(record)


if __name__ == "__main__":
    main()
