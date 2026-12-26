"""Inputs for the simulator. The learner receives neither cases nor indices."""

import argparse
import json
import numpy as np

N = 1024
FULL_SEED = 183474624
WITHHELD_SEED = 371265799
REQUEST_SEED = 1104236
FIT_SEED = 84016732
OBSERVER_SEED = 8445931
DOMAIN = ((55.0, 180.0), (0.155, 0.85), (0.90, 6.0))
CALIBRATION = (
    ((55.0, 74.0), (108.0, 131.0), (165.0, 180.0)),
    ((0.155, 0.205), (0.365, 0.515), (0.695, 0.850)),
    ((0.90, 1.15), (2.20, 3.30), (4.80, 6.00)),
)
WITHHELD = (
    ((80.0, 102.0), (137.0, 159.0)),
    ((0.235, 0.335), (0.545, 0.665)),
    ((1.35, 2.0), (3.50, 4.60)),
)


def placement(rng):
    return dict(
        dx=rng.uniform(-1.3, 1.3),
        dy=rng.uniform(-0.45, 0.45),
        yaw=rng.uniform(-0.65, 0.65),
        lane=int(rng.integers(2)),
        seed=int(rng.integers(1 << 32, 1 << 44)),
    )


def draw(rng, intervals=None):
    if intervals is not None:
        values = [rng.uniform(*levels[int(rng.integers(len(levels)))]) for levels in intervals]
    else:
        values = [rng.uniform(*bounds) for bounds in DOMAIN]
    return dict(grams=values[0], mu=values[1], strength=values[2], **placement(rng))


def suite(name="full", n=N, seed=None):
    default, intervals = {
        "full": (FULL_SEED, None),
        "withheld": (WITHHELD_SEED, WITHHELD),
        "fit": (FIT_SEED, CALIBRATION),
        "observer": (OBSERVER_SEED, CALIBRATION),
    }[name]
    rng = np.random.default_rng(default if seed is None else seed)
    return [draw(rng, intervals) for _ in range(n)]


def requests(n=N, seed=REQUEST_SEED):
    rng = np.random.default_rng(seed)
    low = rng.uniform(0.60, 2.50, n)
    return np.column_stack((low, low + rng.uniform(0.30, 0.70, n)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--suite", choices=["full", "withheld", "fit", "observer"], default="full")
    p.add_argument("--seed", type=int)
    p.add_argument("--count", type=int, default=N)
    args = p.parse_args()
    print(json.dumps(suite(args.suite, args.count, args.seed), allow_nan=False))
