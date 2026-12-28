"""Calibration trajectories for the wrist tracker and motor observer.

These schedules sample ramps in different orders, different rates and
different combinations. Only the simulator and supervision receive material
settings. There is no weight, material, time or schedule in the model inputs.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from adapt import START, Grip, change
from collect_adapt import COLUMNS
from lift import unpack

SEED = 9692027


def start(spec):
    global arm, initial
    arm = Grip(spec)
    initial = arm.lead()


def simulate(i):
    rng = np.random.default_rng(SEED + i)
    arm.restore(initial)
    force = rng.uniform(1.05, 3.35)
    target = START
    history = []
    # Randomly mix slip-onset, yielding and recovery cases. Epoch boundaries
    # are not provided to the estimator, which sees one rolling window.
    rates = (
        rng.uniform(0.24, 0.70),
        rng.uniform(0.0009, 0.003),
        rng.uniform(0.005, 0.013),
    )
    e1 = int(rng.integers(88, 170))
    e2 = e1 + int(rng.integers(170, 330))
    e3 = e2 + int(rng.integers(155, 310))
    change_at = e2 + int(rng.integers(-135, 144))
    for k in range(e3 + 190):
        if k == e1:
            if i % 4 == 0:
                target = (
                    rng.uniform(82, 160),
                    rng.uniform(0.21, 0.32),
                    rng.uniform(3.35, 4.55),
                )
            elif i % 4 == 1:
                target = (
                    rng.uniform(79, 156),
                    rng.uniform(0.65, 0.94),
                    rng.uniform(1.37, 2.4),
                )
            elif i % 4 == 2:
                target = (
                    rng.uniform(125, 181),
                    rng.uniform(0.42, 0.91),
                    rng.uniform(2.4, 4.6),
                )
            else:
                target = (
                    rng.uniform(80, 180),
                    rng.uniform(0.28, 0.92),
                    rng.uniform(1.37, 4.54),
                )
        if k == change_at:
            force = rng.uniform(0.96, 3.35)
        if k == e2:
            target = (
                rng.uniform(79, 176),
                rng.uniform(0.22, 0.96),
                rng.uniform(1.46, 4.55),
            )
        if k == e3:
            target = (
                rng.uniform(82, 172),
                rng.uniform(0.2, 0.82),
                rng.uniform(1.3, 4.25),
            )
            force = rng.uniform(0.95, 3.25)
        if k > e1 and i % 3 == 0 and history[-1][8] - history[-13][8] > 0.07:
            force = min(force + 0.17, 3.35)
        physical = change(arm.conditions, target, rates)
        p, r = arm.step(k, force, physical)
        if not r["held"] or r["wall"] > 0.012 or r["height"] < 31:
            break
        history.append([*(r[x] for x in COLUMNS), *p])
    if arm.d.warning.number.any():
        raise RuntimeError("Unstable calibration")
    return np.array(history)


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument("--out", type=Path, default=ROOT / "runs/adapt")
    a.add_argument("--count", type=int, default=324)
    a.add_argument("--jobs", type=int, default=4)
    args = a.parse_args()
    base = unpack(args.out / "base.pack")
    records = []
    with ProcessPoolExecutor(args.jobs, initializer=start, initargs=(base,)) as pool:
        for i, row in enumerate(pool.map(simulate, range(args.count)), 1):
            records.append(row)
            if i % 36 == 0:
                print(i, "trajectories", flush=True)
    np.savez_compressed(
        args.out / "observations.npz",
        lengths=[len(h) for h in records],
        history=np.concatenate(records),
        seed=SEED,
        columns=COLUMNS,
    )
