"""Direct position planning using only the probe record and a world model of jaw motion.

Angles here are milliradians of closure from the known reference opening. They are
absolute jaw commands, not physical measurements of the object.
"""

import argparse
import csv
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from forecast import Forecast
from probe import HOME
from reader import ENTRY, csv_ticks, load_batch, measurements

LEFT, RIGHT = -8.0, 9.5
SAMPLES = 141
MIN_WIDTH = 0.6
OFFSET = 5.3


@dataclass(frozen=True)
class Plan:
    probe: float
    low: float
    high: float
    chosen: float
    force: float
    wall: float
    bridge: float

    def plain(self):
        return dict(
            probe_mrad=self.probe,
            closure_mrad=self.chosen,
            low_mrad=self.low,
            high_mrad=self.high,
            predicted_N=self.force,
            peak_mm=self.wall,
            bridge_mm=self.bridge,
        )


def score(members):
    mean = members.mean(0)
    sigma = members.std(0)
    guard = 0.40 * sigma
    low = mean - guard
    upper = mean + guard
    margin = np.min(
        np.stack(
            [
                (low[:, 4] - 51.0) / 8.0,
                (low[:, 7] - 140.0) / 20.0,
                (0.74 - upper[:, 6]) / 0.6,
                (low[:, 5] - 0.25) / 0.25,
                (low[:, 3] - 2.0) / 3.0,
            ]
        ),
        axis=0,
    )
    return mean, margin


def largest(grid, margin):
    positive = np.flatnonzero(margin > 0.0)
    if not len(positive):
        return 0.0, 0.0

    def root(i, j):
        if j < 0 or j >= len(grid):
            return float(grid[i])
        return float(grid[i] + margin[i] / (margin[i] - margin[j]) * (grid[j] - grid[i]))

    spans = np.split(positive, np.flatnonzero(np.diff(positive) > 1) + 1)
    return max(
        ((root(s[0], s[0] - 1), root(s[-1], s[-1] + 1)) for s in spans),
        key=lambda pair: pair[1] - pair[0],
    )


class Stroke:
    def __init__(self, x, model):
        if x.shape != (280,) or not np.isfinite(x).all():
            raise ValueError("Invalid probe summary")
        self.probe = float((ENTRY + 0.003) * 1e3 - float(x[200]))
        self.model = model.condition(x)
        delta = np.linspace(LEFT, RIGHT, SAMPLES)
        self.grid = self.probe + delta
        self.mu, self.margin = score(self.model.members(delta))
        self.low, self.high = largest(self.grid, self.margin)

    def evaluate(self, closure):
        if closure == 0:
            return Plan(self.probe, self.low, self.high, 0.0, 0.0, 0.0, 0.0)
        predicted = self.model([closure - self.probe])[0]
        return Plan(
            self.probe,
            self.low,
            self.high,
            float(closure),
            float(predicted[5]),
            float(predicted[6]),
            float(predicted[4]),
        )

    def plan(self):
        width = self.high - self.low
        if width < MIN_WIDTH:
            return self.evaluate(0.0)
        # Stay inside the widest viable interval. Limit extra squeeze over the low boundary.
        return self.evaluate(self.low + min(4.0, 0.42 * width))

    def invert(self, requested):
        """For a requested normal load, invert the forecast only inside its viable interval."""
        if not np.isfinite(requested) or requested <= 0.0:
            raise ValueError("Use a positive requested load")
        if self.high - self.low < MIN_WIDTH:
            return self.evaluate(0.0)
        center = (self.low + self.high) / 2.0
        inside = (self.grid > self.low) & (self.grid < self.high)
        values = self.mu[inside, 5]
        grid = self.grid[inside]
        cand = []
        for i in np.flatnonzero((values[:-1] - requested) * (values[1:] - requested) <= 0):
            if values[i + 1] == values[i]:
                cand.append(grid[i])
            else:
                z = (requested - values[i]) / (values[i + 1] - values[i])
                cand.append(grid[i] + z * (grid[i + 1] - grid[i]))
        return self.evaluate(min(cand, key=lambda q: abs(q - center)) if cand else 0.0)

    def menu(self, levels):
        # The same predictions and same go/stop decisions, limited to a finite menu.
        p = self.plan()
        if not p.chosen:
            return p
        levels = np.asarray(levels)
        viable = levels[(levels >= p.low) & (levels <= p.high)]
        available = viable if len(viable) else levels
        k = np.argmin(abs(available - p.chosen))
        return self.evaluate(available[k])


class Direct:
    def __init__(self, folder=HOME):
        self.model = Forecast(folder / "stroke-world.npz")
        self.obs = folder / "band-observer.npz"

    def read(self, ticks, lane):
        _, x, _, _, _ = measurements(ticks, lane, self.obs)
        return Stroke(x, self.model)


def batch(path, out, model):
    if path.resolve() == out.resolve():
        raise ValueError("Choose a separate output file")
    ticks, lanes = load_batch(path)
    with out.open("w", newline="") as stream:
        writer = None
        for q, side in zip(ticks, lanes, strict=True):
            result = model.read(q, int(side)).plan().plain()
            if writer is None:
                writer = csv.DictWriter(stream, fieldnames=list(result))
                writer.writeheader()
            writer.writerow(result)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("--out", type=Path, default=HOME, help="Directory of model weights")
    p.add_argument("--lane", type=int, choices=[0, 1], default=0)
    p.add_argument("--request", type=float, help="Try to achieve this force in newtons per finger")
    p.add_argument("--batch-out", type=Path)
    a = p.parse_args()
    model = Direct(a.out)
    if a.batch_out:
        batch(a.input, a.batch_out, model)
    else:
        curve = model.read(csv_ticks(a.input), a.lane)
        answer = {"simulation_only": True, "model": curve.plan().plain()}
        if a.request is not None:
            answer["request_N"] = a.request
            answer["inverse_plan"] = curve.invert(a.request).plain()
        print(json.dumps(answer, indent=2, allow_nan=False))
