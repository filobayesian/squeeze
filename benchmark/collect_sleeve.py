"""Collect motor-response curves for the deformable carton, independent of the test pairs.

All training resistances are between the user-selectable slider marks. The
curves include failures, and are conditioned exclusively on encoder packets.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np

from export_web import ROOT
from folding import Sleeve

DATA = ROOT / "runs" / "sleeve.npz"
# Denser coverage near the onset of collapse. Every selectable resistance
# (multiples of 0.1 N) is held out, including the original carton.
MATERIALS = np.r_[np.arange(925, 3000, 50), np.arange(3050, 6000, 100)] / 1000
ACTIONS = np.arange(120, 381, 10, dtype=float)  # closing torque caps in mN m
COLUMNS = ["held_N", "wall_mm", "bridge_mm", "min_width_mm", "pinch_N", "intact"]
_plant = None


def collect(value):
    global _plant
    if _plant is None:
        _plant = Sleeve()
    s = _plant
    s.probe(float(value))
    if not s.first["safe"]:
        return None
    curve = []
    for command in ACTIONS:
        t = s.pick(float(command))
        r = s.assess(t)
        r["intact"] = float(
            r["outcome"] == "intact" and r["wall_mm"] < 0.1 and r["overload_s"] is None
        )
        curve.append([r[c] for c in COLUMNS])
    return s.packet, curve


def train(output: Path, jobs: int):
    if (np.isclose(MATERIALS * 10, np.round(MATERIALS * 10))).any():
        raise ValueError("Training on a slider mark")
    examples = []
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        for index, (strength, sample) in enumerate(
            zip(MATERIALS, pool.map(collect, MATERIALS)), 1
        ):
            if sample is not None:
                examples.append((strength, *sample))
            print(
                f"{index}/{len(MATERIALS)}  {strength:.3f} N  {len(examples)} usable probes",
                flush=True,
            )
    tested, ticks, response = zip(*examples)
    output.parent.mkdir(exist_ok=True, parents=True)
    np.savez_compressed(
        output,
        ticks=ticks,
        response=response,
        resistance=tested,
        command=ACTIONS,
        columns=COLUMNS,
    )
    print(f"Saved {len(ticks) * len(ACTIONS)} pickups in {output.name}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--jobs", type=int, default=4)
    cli.add_argument("--output", type=Path, default=DATA)
    args = cli.parse_args()
    train(args.output, args.jobs)
