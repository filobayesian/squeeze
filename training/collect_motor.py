"""Calibration and counterfactual data for the motor-only grip challenge.

None of the exploration commands react to carton motion. Ground truth
positions and material values are recorded separately for supervision.
"""

import argparse
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
import collect_adapt as data
from adapt import START, change
from collect_adapt import COLUMNS, run
from motor import Motor, prepare

SEED = 941631
BRANCH_SEED = 564302
SLIDE_SEED = 734282
PULSE_SEED = 1643032


def moving(i, seed=SLIDE_SEED):
    """Fork a supported, moving grasp. Only offline collection sees the slip."""
    rng = np.random.default_rng(seed + i)
    arm = data.plant
    for attempt in range(40):
        g = rng.uniform(80, 169)
        b = rng.uniform(3.28, 4.52)
        f = rng.uniform(max(1.38, 0.011 * g), 2.48)
        threshold = rng.uniform(0.25, 1.15)
        low = rng.uniform(0.195, 0.24)
        onset = int(rng.integers(170, 386))
        rate = tuple(rng.uniform([0.28, 0.0015, 0.005], [0.66, 0.0026, 0.011]))
        arm.restore(data.initial)
        history = []
        for k in range(onset + 520):
            target = START if k < 63 else (g, 0.7 if k < onset else low, b)
            p, r = arm.step(k, f, change(arm.conditions, target, rate))
            if not r["held"] or r["wall"] > 1e-6 or r["gap"] > 17.5:
                break
            history.append([*(r[x] for x in COLUMNS), *arm.training_packet(p)])
            if k > onset and k % 10 == 9 and r["gap"] - history[-11][8] > threshold:
                return np.array(history), data.branches(arm, k + 1, arm.conditions, r["gap"])
    raise RuntimeError(f"No supported slide for {i}")


def start(spec):
    global arm, initial
    arm = Motor(spec)
    initial = arm.lead()


def episode(i, *, extra=False):
    rng = np.random.default_rng(SEED + i + (50000 if extra else 0))
    arm.restore(initial)
    force = rng.uniform(1.05, 3.35)
    target = START
    history = []
    rates = tuple(rng.uniform([0.25, 0.0013, 0.005], [0.75, 0.0028, 0.012]))
    a = int(rng.integers(80, 190))
    b = a + int(rng.integers(200, 340))
    c = b + int(rng.integers(120, 260))
    # Cover quiet intervals, drops, stiffening, changes in load, and
    # changes in pressure unrelated to any intervention.
    family = i % 9
    changes = {}
    commands = {}
    if extra:
        # Keep high loads, changing requests, quiet contacts and slow
        # slides in the training mix. No reaction to measured motion.
        m = rng.uniform(80, 182)
        b0 = rng.uniform(3.55, 4.52)
        mu = rng.uniform(0.55, 0.95)
        force = round(rng.uniform(1.7, 2.4) * 20) / 20
        changes[a] = (m, mu, b0)
        if i % 4 == 0:
            changes[b] = (rng.uniform(85, 180), rng.uniform(0.52, 0.9), rng.uniform(3.55, 4.53))
            for t in range(int(rng.integers(30, 120)), c + 120, int(rng.integers(45, 133))):
                commands[t] = round(rng.uniform(1.72, 3.4) * 20) / 20
        elif i % 4 == 1:
            commands[int(rng.integers(a + 20, b))] = round(rng.uniform(2.5, 3.4) * 20) / 20
            changes[b] = (rng.uniform(117, 181), mu, b0)
            changes[c] = (rng.uniform(80, 154), mu, b0)
        elif i % 4 == 2:
            changes[b] = (m, rng.uniform(0.205, 0.31), b0)
            commands[b - 100] = round(rng.uniform(1.6, 2.55) * 20) / 20
            commands[b + int(rng.integers(75, 300))] = round(rng.uniform(2.8, 3.36) * 20) / 20
        else:
            m = rng.uniform(80, 120)
            changes[a] = (m, mu, rng.uniform(1.47, 2.08))
            tt = int(rng.integers(a + 35, a + 80))
            for t, f in enumerate(np.linspace(force, rng.uniform(1.1, 1.5), 4)):
                commands[tt + t * 20] = round(f * 20) / 20
            changes[b] = (m, mu, b0)
            tt = int(rng.integers(b + 45, b + 100))
            for t, f in enumerate(np.linspace(rng.uniform(1.32, 1.72), rng.uniform(1.95, 2.6), 4)):
                commands[tt + t * 30] = round(f * 20) / 20
            changes[c] = (m, rng.uniform(0.2, 0.37), b0)
    elif family in (0, 1, 2, 3):
        mass = rng.uniform(81, 172)
        wall = rng.uniform(3.4, 4.55)
        force = rng.uniform(1.35, 2.50)
        changes[a] = (mass, rng.uniform(0.63, 0.91), wall)
        changes[b] = (mass, rng.uniform(0.19, 0.27), wall)
        if family == 2:
            changes[b] = (rng.uniform(95, 182), rng.uniform(0.20, 0.36), wall)
        if family == 3:
            commands[b + int(rng.integers(20, 227))] = rng.uniform(1.32, 3.35)
    elif family in (4, 5):
        force = rng.uniform(1.18, 2.15)
        mass = rng.uniform(80, 126)
        mu = rng.uniform(0.6, 0.95)
        changes[a] = (mass, mu, rng.uniform(1.41, 2.40))
        commands[a + int(rng.integers(36, 171))] = rng.uniform(1.03, 1.56)
        changes[b] = (mass, mu, rng.uniform(3.1, 4.58))
        commands[b + int(rng.integers(50, 210))] = rng.uniform(1.62, 2.48)
        if family == 5:
            changes[c] = (mass, rng.uniform(0.20, 0.35), 4.0)
    else:
        changes[a] = (rng.uniform(80, 180), rng.uniform(0.40, 0.9), rng.uniform(1.55, 4.56))
        changes[b] = (rng.uniform(81, 183), rng.uniform(0.25, 0.97), rng.uniform(1.47, 4.41))
        changes[c] = (rng.uniform(78, 180), rng.uniform(0.22, 0.96), rng.uniform(1.47, 4.57))
        for t in rng.integers(27, c + 80, size=family - 5):
            commands[int(t)] = rng.uniform(1.0, 3.38)
    for k in range(c + 235):
        force = commands.get(k, force)
        target = changes.get(k, target)
        _, row = arm.step(k, force, change(arm.conditions, target, rates))
        if not row["held"] or row["wall"] > 0.03 or row["height"] < 30:
            break
        history.append([*(row[x] for x in COLUMNS), *np.concatenate(arm.read())])
    if arm.d.warning.number.any():
        raise RuntimeError("Physics warning")
    return np.asarray(history)


def extra_episode(i):
    return episode(i, extra=True)


def pulse_episode(i):
    """Cover slowly failing grasps, stable holds and motor transients.

    Random schedules are fixed before rollout. The policy never supplies
    the actions. Include controls with benign changes to weight or walls.
    """
    rng = np.random.default_rng(PULSE_SEED + i)
    arm.restore(initial)
    g = rng.uniform(80, 181)
    mu = rng.uniform(0.59, 0.93)
    b = rng.uniform(3.35, 4.55)
    u = round(rng.uniform(max(1.48, 0.011 * g), 2.56) * 20) / 20
    f = round(rng.uniform(1.4, 2.38) * 20) / 20
    rates = tuple(rng.uniform([0.28, 0.0015, 0.006], [0.68, 0.0029, 0.0115]))
    a = int(rng.integers(63, 138))
    t = a + int(rng.integers(155, 294))
    changes = {a: (g, mu, b)}
    commands = {a + int(rng.integers(-42, 87)): u}
    if i % 6 < 4:
        # Draw on either side of the nominal Coulomb limit. Real
        # sliding depends on pulse, state, oscillation and deformation.
        threshold = 0.004905 * g / u
        changes[t] = (g, float(np.clip(threshold * rng.uniform(0.74, 1.34), 0.191, 0.5)), b)
        if i % 6 == 0:
            commands[t + int(rng.integers(45, 241))] = round(rng.uniform(1.5, 3.35) * 20) / 20
    elif i % 6 == 4:
        changes[t] = (rng.uniform(82, 181), mu, b)
        for k in range(t - 40, t + 180, int(rng.integers(25, 92))):
            commands[k] = round(rng.uniform(1.84, 2.7) * 20) / 20
    else:
        g = rng.uniform(82, 125)
        f = round(rng.uniform(1.15, 1.49) * 20) / 20
        commands.clear()
        changes[a] = (g, mu, rng.uniform(1.47, 2))
        t += 131
        changes[t] = (g, mu, b)
        for j in range(1, 7):
            commands[t + 27 * j] = round((f + (u - f) * j / 6) * 20) / 20
    history = []
    target = START
    for k in range(t + int(rng.integers(332, 545))):
        target = changes.get(k, target)
        f = commands.get(k, f)
        packet, row = arm.step(k, f, change(arm.conditions, target, rates))
        if not row["held"] or row["wall"] > 0.03 or row["height"] < 30:
            break
        history.append([*(row[x] for x in COLUMNS), *arm.training_packet(packet)])
    if arm.d.warning.number.any():
        raise RuntimeError("Physics warning")
    return np.asarray(history)


def calibration(dest, jobs, n, extra=False, pulses=False):
    name = "pulses" if pulses else ("transitions" if extra else "observations")
    sample = pulse_episode if pulses else (extra_episode if extra else episode)
    seed = PULSE_SEED if pulses else SEED + (50000 if extra else 0)
    dest.mkdir(parents=True, exist_ok=True)
    records = []
    with ProcessPoolExecutor(jobs, initializer=start, initargs=(prepare(),)) as pool:
        for i, row in enumerate(pool.map(sample, range(n)), 1):
            records.append(row)
            if i % 50 == 0 or i == n:
                print(i, "of", n, "motor traces", flush=True)
            if i % 200 == 0 or i == n:
                np.savez_compressed(
                    dest / f"{name}.tmp.npz",
                    history=np.concatenate(records),
                    lengths=[len(x) for x in records],
                    seed=seed,
                    columns=COLUMNS,
                )
                (dest / f"{name}.tmp.npz").replace(dest / f"{name}.npz")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=ROOT / "runs/motor")
    p.add_argument("--jobs", type=int, default=5)
    p.add_argument("--branches", type=int, default=0)
    p.add_argument("--calibrate", type=int, default=0)
    p.add_argument("--transitions", type=int, default=0)
    p.add_argument("--slides", type=int, default=0)
    p.add_argument("--pulses", type=int, default=0)
    opt = p.parse_args()
    if opt.pulses:
        calibration(opt.out, opt.jobs, opt.pulses, pulses=True)
    if opt.slides:
        run(opt.out, opt.jobs, opt.slides, Motor, prepare, SLIDE_SEED, moving, "slides")
    if opt.transitions:
        calibration(opt.out, opt.jobs, opt.transitions, True)
    if opt.branches:
        run(opt.out, opt.jobs, opt.branches, Motor, prepare, BRANCH_SEED)
    if opt.calibrate:
        calibration(opt.out, opt.jobs, opt.calibrate)
