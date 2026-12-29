"""Collect matched in-air interventions and unlabeled motor/tracker histories.
Run from the root with benchmark requirements installed. All 27 alternatives
from a given example restore the same physical state and force-servo memory.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from adapt import START, Grip, change, prepare
from export_web import packed

SEED = 803152
COUNT = 432
COLUMNS = [
    "k",
    "grams",
    "mu",
    "strength",
    "goal",
    "jaw",
    "speed",
    "motor",
    "gap",
    "pinch",
    "wall",
    "held",
    "peak",
]
BRANCH = ["max_slip_mm", "set_mm", "peak_N", "contact_loss", "mean_grip_N"]
plant = None


def start(spec, plant_type=Grip):
    global plant, initial
    plant = plant_type(spec)
    initial = plant.lead()


def collect(i, seed=SEED, align=1):
    rng = np.random.default_rng(seed + i)
    arm = plant
    # Mix ordinary grasps with near-limit holds. Some draws cannot be
    # reached safely from a supported initial grasp and are re-sampled.
    for attempt in range(50):
        arm.restore(initial)
        g = rng.uniform(76, 186)
        if i % 3 == 0:
            mu = rng.uniform(0.22, 0.62)
            b = rng.uniform(3.35, 4.7)
        elif i % 3 == 1:
            mu = rng.uniform(0.53, 0.98)
            b = rng.uniform(1.43, 3.55)
        else:
            mu = rng.uniform(0.21, 0.98)
            b = rng.uniform(1.4, 4.65)
        minimum = 0.0049 * g / mu
        low = max(0.9, minimum + rng.uniform(-0.12, 0.32))
        high = min(3.38, b - 0.14)
        if high <= low:
            continue
        f = rng.uniform(low, high)
        stop = max(int(rng.integers(300, 505)), int(abs(4 - b) / 0.009) + 92)
        stop += -stop % align
        t0 = int(rng.integers(45, 95))
        # A collection command, never supervised as the desired grip.
        stage = float(rng.uniform(1.25, 2.95))
        history = []
        for k in range(stop):
            conditions = change(arm.conditions, (g, mu, b) if k >= t0 else START)
            p, r = arm.step(k, stage if k < t0 - 30 else f, conditions)
            history.append([*(r[x] for x in COLUMNS), *arm.training_packet(p)])
            if not r["held"] or r["wall"] > 1e-6 or r["height"] < 32 or arm.d.warning.number.any():
                break
        else:
            break
    else:
        raise RuntimeError(f"No valid starting state {i}")
    return np.array(history), branches(arm, stop, conditions, r["gap"])


def branches(arm, stop, conditions, before):
    snapshots = arm.pack()
    result = []
    for action in arm.cfg["actions"]:
        arm.restore(snapshots)
        if not np.array_equal(arm.pack()[0][0], snapshots[0][0]):
            raise RuntimeError("Branch state mismatch")
        peak = slip = lost = 0.0
        grip = []
        for j in range(arm.cfg["forecast"]):
            _, out = arm.step(stop + j, action, conditions)
            peak = max(peak, out["peak"])
            slip = max(slip, out["gap"] - before)
            lost = max(lost, float(not out["held"]))
            grip.append(out["pinch"])
        if arm.d.warning.number.any():
            raise RuntimeError("Numerical warning")
        result.append([slip, out["wall"], peak, lost, np.mean(grip[-20:])])
    return np.asarray(result)


def run(
    dest,
    workers,
    count,
    plant_type=Grip,
    setup=prepare,
    seed=SEED,
    sample=collect,
    name="interventions",
):
    dest.mkdir(parents=True, exist_ok=True)
    spec = setup()
    packed(dest / "base.pack", spec)
    with ProcessPoolExecutor(workers, initializer=start, initargs=(spec, plant_type)) as pool:
        data = []
        for i, record in enumerate(pool.map(sample, range(count), [seed] * count), 1):
            data.append(record)
            if i % 12 == 0 or i == count:
                print(i, "of", count, "airborne states", flush=True)
            if i % 48 == 0 or i == count:
                history, y = zip(*data, strict=True)
                np.savez_compressed(
                    dest / f"{name}.partial.npz",
                    lengths=[len(h) for h in history],
                    history=np.concatenate(history),
                    outcomes=y,
                    actions=spec["settings"]["actions"],
                    columns=COLUMNS,
                    branch_columns=BRANCH,
                    seed=seed,
                )
                (dest / f"{name}.partial.npz").replace(dest / f"{name}.npz")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=ROOT / "runs/adapt")
    p.add_argument("--jobs", type=int, default=5)
    p.add_argument("--count", type=int, default=COUNT)
    opts = p.parse_args()
    run(opts.out, opts.jobs, opts.count)
