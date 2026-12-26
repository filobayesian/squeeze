"""Use a validation-derived reserve to reduce slips while keeping a continuous jaw command."""

import argparse
import csv
import json
from pathlib import Path

import numpy as np
from gentle import Gentle, choose
from probe import HOME
from reader import csv_ticks, load_batch, measurements
from stroke import Stroke


def decide(curve, light, reserve):
    direct = curve.plan()
    # Use exactly the direct planner's attempt gate. Aim below its normal grip
    # only if there is room above the learned lower limit for the full reserve.
    floor = light["estimated_start_mrad"]
    grip = 0.0
    if direct.chosen:
        grip = min(direct.chosen, max(light["closure_mrad"], floor + reserve))
    estimate = curve.evaluate(grip)
    return dict(
        closure_mrad=grip,
        predicted_N=estimate.force,
        wall_mm=estimate.wall,
        bridge_mm=estimate.bridge,
        estimated_minimum_N=light["estimated_minimum_N"],
        estimated_start_mrad=floor,
        previous_mrad=direct.chosen,
        gentle_mrad=light["closure_mrad"],
    )


class Steady(Gentle):
    def __init__(self, folder=HOME):
        super().__init__(folder)
        with np.load(folder / "steady.npz", allow_pickle=False) as d:
            self.reserve = float(d["reserve"])

    def read(self, ticks, lane):
        x = measurements(ticks, lane, self.obs)[1]
        curve = Stroke(x, self.forward)
        return decide(curve, choose(self.regression(x), curve), self.reserve)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("--lane", type=int, choices=(0, 1), default=0)
    p.add_argument("--batch-out", type=Path)
    a = p.parse_args()
    model = Steady()
    if not a.batch_out:
        print(json.dumps(model.read(csv_ticks(a.input), a.lane), indent=2, allow_nan=False))
    else:
        if a.input.resolve() == a.batch_out.resolve():
            raise ValueError("Choose different output and input paths")
        counts, sides = load_batch(a.input)
        with a.batch_out.open("w", newline="") as stream:
            for i, (q, lane) in enumerate(zip(counts, sides, strict=True)):
                record = model.read(q, int(lane))
                if i == 0:
                    writer = csv.DictWriter(stream, fieldnames=record)
                    writer.writeheader()
                writer.writerow(record)
