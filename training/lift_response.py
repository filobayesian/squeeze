"""Restore an in-flight grasp, intervene on jaw target and score the future.

Only robot motor histories (through the frozen unloaded LSTM), the jaw and
pitch encoders, and hypothetical actions index the response curves.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from export_web import packed
from lift import Plant, approach, checkpoint, network, unpack

SEED = 862012
ACTIONS = np.arange(9.0, 21.1, 0.5)
SCENES = 132
COLUMNS = ["slip_mm", "wall_mm", "peak_N", "held_N", "lost"]
world = None


def start(spec):
    global world, init
    world = Plant(spec)
    for k in range(world.cfg["start"], 0):
        world.advance(k, world.cfg["initial"], 100.0)
    init = world.pack()


def collect(params):
    _index, mass, angle, when = params
    arm = world
    arm.restore(init)
    history = []
    # Vary when in the rise we branch. Extra low-altitude cycles use the
    # identical weighing motion so every release starts with a settled load.
    for j in range(max(260, when)):
        k = when - max(260, when) + j
        if k < 0:
            k %= arm.cfg["period"]
        g = approach(arm.grams, mass, 0.5)
        goal = arm.cfg["initial"] + (angle - arm.cfg["initial"]) * min(
            1, (j + 1) / max(1, abs(100 - mass) * 2)
        )
        packet, before = arm.advance(k, goal, g)
        history.append(packet)
    if (
        not before["held"]
        or before["height"] < 41
        or before["wall"] > 1e-6
        or abs(mass - g) > 1e-6
    ):
        raise RuntimeError(f"Bad prefix {params} {before}")
    saved = arm.pack()
    branch = []
    for action in ACTIONS:
        arm.restore(saved)
        if not np.array_equal(arm.pack()[0], saved[0]):
            raise RuntimeError("Branch reset failed")
        slip = peak = 0.0
        lost = False
        loads = []
        for j in range(arm.cfg["forecast"]):
            _, out = arm.advance(when + j, action, mass)
            slip = max(slip, out["gap"] - before["gap"])
            peak = max(peak, out["peak"])
            lost = lost or not out["held"]
            loads.append(out["pinch"])
        if arm.d.warning.number.any():
            raise RuntimeError("Unstable branch")
        branch.append([slip, out["wall"], peak, np.mean(loads[-20:]), float(lost)])
    return np.array(history[-50:]), before["jaw"], branch


def cases():
    rng = np.random.default_rng(SEED)
    for idx in range(SCENES):
        # Half-gram starting points hold out the integer test settings.
        mass = 76.5 + (idx * 41) % 111
        # A scripted data-collection grip keeps the carton airborne while
        # exploring different preloads. It is never a label or a policy.
        angle = max(13.0, 17 - 0.05 * (mass - 100) + rng.uniform(-1.2, 0.25))
        yield idx, mass, angle, int(rng.integers(65, 565))


def collect_all(spec, jobs, output):
    params = list(cases())
    with ProcessPoolExecutor(jobs, initializer=start, initargs=(spec,)) as pool:
        rows = []
        for i, rec in enumerate(pool.map(collect, params)):
            rows.append(rec)
            if (i + 1) % 5 == 0:
                print(f"{i + 1}/{len(params)} restored states", flush=True)
    history, jaw, y = zip(*rows)
    np.savez_compressed(
        output, history=history, jaw=jaw, y=y, params=params, actions=ACTIONS
    )


def build(spec, file):
    with np.load(file, allow_pickle=False) as d:
        history, y, jaw, actions = d["history"], d["y"], d["jaw"], d["actions"]
    if not np.array_equal(actions, ACTIONS) or not np.isfinite(y).all():
        raise ValueError("Check action data")
    f = network(spec["elbow"])
    coords = []
    for angle, h in zip(jaw, history):
        free = f(h)
        signals = h[-len(free) :]
        residual = free - signals[:, 9]
        v = signals[:, 4]
        old = v - signals[:, 7]
        usable = (np.abs(v) > 0.003) & (np.abs(old) > 0.003) & (old * v > 0)
        load = np.median(residual[-20:][usable[-20:]])
        coords.append([load, angle, h[-1, 1]])
    return {
        "x": np.round(coords, 7),
        "y": y.round(7),
        "actions": actions,
        "columns": COLUMNS,
        "widths": [7.0, 2.8, 0.12],
        "branches": len(y) * len(actions),
    }


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument("--out", type=Path, default=ROOT / "runs/lift")
    a.add_argument("--jobs", type=int, default=6)
    a.add_argument("--reuse", action="store_true")
    args = a.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    spec = checkpoint()
    file = args.out / "branches.npz"
    if not args.reuse:
        collect_all(spec, args.jobs, file)
    spec["elbow"] = unpack(args.out / "elbow.pack")
    spec["response"] = build(spec, file)
    packed(args.out / "lift.pack", spec)
