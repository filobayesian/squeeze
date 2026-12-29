"""Learn wall compliance, slip detection and action outcomes from motor traces.

Pose is used ONLY to generate training labels and to evaluate predictions.
The input features have a separate signature matching web/motor-policy.mjs.
"""

import argparse
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "benchmark"))
from export_web import packed
from fit_adapt import ROOT, fit
from free_motor import HISTORY, features, restore, windows
from lift import unpack

SEED = 812451
CYCLE = 10
MOTOR = slice(13, 27)


def residual(pos, target, current, model, net):
    c = target[:, 1:4]
    x = (features(c[None]) - model["xm"]) / model["xs"]
    with torch.no_grad():
        batch = windows(torch.tensor(x, dtype=torch.float32))[0, 59 + 1 - HISTORY :: 10]
        free = net(batch).numpy() * model["ys"] + model["ym"]
    n = len(free)

    def avg(a):
        return a[50 : 50 + n * 10].reshape(-1, 10).mean(1)

    return np.column_stack([avg(current[:, 0]), avg(pos[:, 2] - target[:, 2])]) - free


def samples(pos, target, current, request, load):
    """Features at the end of one full gripper cycle, over the last six cycles."""
    n = len(load)

    def cycle(x):
        return x[: (n + 5) * 10].reshape(-1, 10)

    q = cycle(pos[:, 5])
    u = cycle(target[:, 5])
    a = cycle(current[:, 1])
    f = cycle(request)

    def avg(x):
        return x.mean(1)

    # During the closing half of each pulse, combine current magnitude
    # and commanded position. Nominal 50 Nm/rad P gain in the station.
    proxy = u[:, 5:] + a[:, 5:] * (0.010 / (50 * np.pi / 2048))
    qa, ua, fa = avg(q), avg(u), avg(f)
    cm = avg(a[:, 5:])
    op = avg(a[:, :5])
    qp = avg(proxy)

    def at(x, j=0):
        return x[5 - j : 5 - j + n]

    def delta(x, j):
        return at(x) - at(x, j)

    def smooth(x):
        return (at(x) + at(x, 1) + at(x, 2)) / 3

    def drift(x):
        return smooth(x) - (at(x, 3) + at(x, 4) + at(x, 5)) / 3

    def trend(x):
        return (at(x) + at(x, 1) - at(x, 2) - at(x, 3)) / 2

    series = (fa, qa, ua, cm, op, qp)
    # The first current reading after the reversal may saturate. Compare
    # responses in the last three closing samples over 2 and 3 cycles.
    tails = (avg(proxy[:, 2:]), avg(a[:, 7:]), avg(u[:, 7:]), avg(q[:, 7:]))
    r = np.column_stack(
        [
            at(fa),
            at(qa),
            at(ua),
            at(cm),
            at(op),
            at(qp),
            at(q[:, -1] - q[:, 4]),
            at(proxy[:, -1] - proxy[:, 0]),
            at(f[:, -1] - f[:, 0]),
            *[delta(x, j) for j in (1, 2, 4) for x in (fa, qa, ua, cm, op, qp)],
            at(qp) - smooth(qp),
            at(qp) - at(qa),
            *[drift(x) for x in series],
            *[trend(x) for x in series],
            *[at(x) - smooth(x) for x in series[:5]],
            *[at(x) for x in tails],
            *[drift(x) for x in tails],
            *[trend(x) for x in tails],
            *[delta(x, 1) for x in tails],
            at(u[:, 5:] - q[:, 5:]),
            at(a[:, 5:]),
            at(proxy) - at(qa)[:, None],
        ]
    )
    return r


def load_rows(dest, files, free, period=1):
    net = restore(free)
    groups = []
    rng = np.random.default_rng(SEED)
    for file in files:
        with np.load(dest / file, allow_pickle=False) as d:
            h, edges = d["history"], np.cumsum(d["lengths"])
        for i, row in enumerate(np.split(h, edges[:-1])):
            if len(row) < 60:
                continue
            # This split keeps every sample from an episode together.
            train = i % 7 != 2
            motors = row[:, MOTOR]
            pos, target, current = motors[:, :6], motors[:, 6:12], motors[:, 12:]

            # A slower sensor reports its last value between refreshes.
            # Sample only past values, with one random phase per trace.
            def measured(a):
                if period == 1:
                    return a
                phase = int(rng.integers(period))
                tick = np.arange(len(a))
                return a[np.maximum(tick - (tick - phase) % period, 0)]

            reported = measured(current)
            err = residual(pos, target, reported, free, net)
            x = samples(pos, target, reported, row[:, 4], err)
            end = np.arange(59, len(row), 10)

            def mean(v, end=end):
                return np.mean(v[end[:, None] - np.arange(10)], axis=1)

            truth = np.column_stack(
                [
                    row[end, 1:4],
                    mean(row[:, 9]),
                    row[end, 8] - row[end - 10, 8],
                    row[end, 8],
                    end == 59,
                ]
            )
            groups.append((x, truth, err, np.full(len(x), train), np.zeros(len(x), dtype=bool)))
            # Perturb the actual digital packets. All copies stay on the
            # training side of an episode-level split.
            if train:
                for size in (1, 2) if period == 1 else (0, 1, 1):
                    gain = rng.uniform(0.93, 1.07, size=2) if rng.random() < 0.5 else 1
                    extra = measured(
                        np.maximum(
                            0,
                            np.rint(current * gain)
                            + rng.integers(-size, size + 1, size=current.shape),
                        )
                        if size
                        else current
                    )
                    changed = err.copy()
                    changed[:, 0] += mean(extra[:, 0] - reported[:, 0])
                    vector = samples(pos, target, extra, row[:, 4], changed)
                    groups.append(
                        (vector, truth, changed, np.full(len(x), True), np.full(len(x), True))
                    )
    return [np.concatenate(col) for col in zip(*groups, strict=True)]


def metrics(p, t, ok, threshold):
    true = (t > 0.25) & ok
    guess = (p >= threshold) & ok
    return {
        "n": int(ok.sum()),
        "moving": int(true.sum()),
        "hits": int((guess & true).sum()),
        "false": int((guess & ~true).sum()),
    }


def observer(dest, free, period=1):
    x, y, res, train, aug = load_rows(
        dest,
        ["observations.npz", "interventions.npz", "transitions.npz", "pulses.npz"],
        free,
        period,
    )
    # Supervision for weight and compliance comes from supported grasps.
    # Sliding windows through an actual loss are included for detection.
    still = (y[:, 5] < 11.65) & (np.abs(y[:, 4]) < 0.20)
    scales = []
    for i in [0, 1]:
        t = train & still & ~aug
        coeff = np.polyfit(res[t, i], y[t, 0], 1)
        err = np.abs(y[~train & still, 0] - np.polyval(coeff, res[~train & still, i])).mean()
        print("Current/position calibration", coeff, err, flush=True)
        scales.append({"coeff": coeff, "mae": err})
    models = []
    for index in range(2):
        torch.manual_seed(SEED + index * 100)
        at_encoder = np.polyval(scales[1]["coeff"], res[:, 1])
        current = np.polyval(scales[0]["coeff"], res[:, 0])
        calibrated = at_encoder + np.clip(current - at_encoder, -12, 12) * 0.8
        mass = np.clip(calibrated if index == 0 else at_encoder, 76, 185)
        fields = (
            list(range(x.shape[1]))
            if index == 0
            else [
                0,
                1,
                2,
                6,
                8,
                9,
                10,
                11,
                15,
                16,
                17,
                21,
                22,
                23,
                29,
                30,
                31,
                35,
                36,
                37,
                41,
                42,
                43,
                48,
                49,
                52,
                53,
                56,
                57,
                60,
                61,
                62,
                63,
                64,
                65,
                66,
            ]
        )
        keep = ~aug if index else np.ones(len(x), dtype=bool)
        models.append(
            fit_observer(x[keep][:, fields], y[keep], train[keep], still[keep], mass[keep], fields)
        )
    return {"scales": scales, "full": models[0], "encoder": models[1]}


def fit_observer(x, y, train, still, mass, fields):
    v = np.column_stack([mass, x])
    wall, _ = fit(v[still, :30], y[still, 2:4], train[still], hidden=36, epochs=48, batch=1536)
    a = y[:, 4]
    slip = np.clip((a - 0.08) / 0.34, 0, 1)
    # Oversample slipping windows in the training split only.
    moving = train & (a > 0.12)
    ids = np.r_[np.arange(len(v)), np.repeat(np.where(moving)[0], 5)]
    detect, p = fit(v[ids], slip[ids, None], train[ids], hidden=56, epochs=65, batch=1536)
    raw = np.clip(p[: len(v), 0], 0, 1)
    # Reset the two-window filter at every episode boundary. The last
    # column of y only labels boundaries and never enters a network.
    p = 0.65 * raw + 0.35 * np.where(y[:, 6], 0, np.roll(raw, 1))
    for threshold in [0.2, 0.3, 0.4, 0.5, 0.6, 0.7]:
        print("detection", threshold, metrics(p, a, ~train, threshold), flush=True)
    mask = (a > 0.15) & (y[:, 5] < 20.0)
    # Relative movement is supervision, never an input or a trigger here.
    traction, _ = fit(v[mask, :30], y[mask, 1:2], train[mask], hidden=24, epochs=85, batch=256)
    return {
        "fields": fields,
        "wall": wall,
        "detect": detect,
        "traction": traction,
        "raw_check": metrics(raw, a, ~train, 0.55),
        "calibration_check": metrics(p, a, ~train, 0.55),
    }


def branch_data(dest, name):
    with np.load(dest / name, allow_pickle=False) as d:
        y = d["outcomes"]
        stops = d["history"][np.cumsum(d["lengths"]) - 1]
        actions = d["actions"]
    return stops, y, actions


def branches(dest):
    steady, s, actions = branch_data(dest, "interventions.npz")
    moving, m0, alt = branch_data(dest, "slides.npz")
    np.testing.assert_array_equal(actions, alt)
    stops = np.concatenate([steady, moving])
    y = np.concatenate([s, m0])
    active = np.repeat(np.r_[np.zeros(len(s)), np.ones(len(m0))], len(actions))
    m, mu, b, prev = np.repeat(stops[:, 1:5], len(actions), axis=0).T
    a = np.tile(actions, len(y))
    demand = 0.004905 * m / mu
    x = np.column_stack([demand, mu, b, prev, a, demand - a, a - b, prev - a, active])
    slip, set_mm, peak, lost, mean = y.reshape(-1, 5).T
    target = np.column_stack([np.log1p(20 * slip), np.log1p(100 * set_mm), peak, lost, mean])
    train = np.repeat(np.r_[np.arange(len(s)), np.arange(len(m0))] % 7 != 2, len(actions))
    model, p = fit(x, target, train, epochs=190, hidden=48, batch=256)

    def ok(s, w, l):
        return (s <= 1.8) & (w <= 0.015) & (l < 0.18)

    actual = ok(slip, set_mm, lost)
    predicted = ok(np.expm1(p[:, 0]) / 20, np.expm1(p[:, 1]) / 100, p[:, 3])
    heldout = ~train
    stats = {
        "supported": len(s),
        "sliding": len(m0),
        "origin_states": len(y),
        "branches": len(y) * len(actions),
        "held_out": int(heldout.sum()),
        "correct": int(((actual == predicted) & heldout).sum()),
        "false_safe": int((predicted & ~actual & heldout).sum()),
        "predicted_safe": int((predicted & heldout).sum()),
        "false_unsafe": int((~predicted & actual & heldout).sum()),
    }
    print(stats, flush=True)
    return model, stats


def main(dest, reuse=False, only=False, period=1):
    torch.manual_seed(SEED)
    torch.use_deterministic_algorithms(True)
    torch.set_num_threads(1)
    if period != 1:
        # Keep the default weights frozen. Refit only the observation
        # model so a slower current stream can be tested independently.
        plan = unpack(dest / "motor.pack")
        plan["observer"] = observer(dest, plan["empty"], period)
        packed(dest / f"motor-{100 // period}.pack", plan)
        return
    scene = unpack(dest / "base.pack")
    # Keep the entire scene, trajectory and physical parameters out of
    # the file used for standalone motor replay.
    packed(dest / "motor-scene.pack", scene)
    plan = {
        "settings": {
            k: scene["settings"][k]
            for k in ("initial", "max_slew", "cycle", "stop_count", "actions")
        }
    }
    plan["empty"] = unpack(dest / "free.pack")
    if not reuse:
        packed(dest / "observer.pack", observer(dest, plan["empty"]))
    if only:
        return
    plan["observer"] = unpack(dest / "observer.pack")
    torch.manual_seed(SEED + 1)
    plan["response"], plan["validation"] = branches(dest)
    packed(dest / "motor.pack", plan)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=ROOT / "runs/motor")
    p.add_argument("--reuse", action="store_true")
    p.add_argument("--observer-only", action="store_true")
    p.add_argument("--current-hz", type=int, choices=[100, 50, 25, 20, 10], default=100)
    args = p.parse_args()
    main(args.out, args.reuse, args.observer_only, 100 // args.current_hz)
