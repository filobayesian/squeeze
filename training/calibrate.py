"""Calibrate the grip reserve and both eight-position baselines without test data."""

import json

import numpy as np
from forecast import Forecast
from gentle import Boundaries, choose
from steady import decide
from stroke import Stroke


def centers(samples):
    x = np.asarray(samples, dtype=float)
    a = np.quantile(x, (np.arange(8) + 0.5) / 8)
    for _ in range(200):
        labels = np.argmin(abs(x[:, None] - a), axis=1)
        b = np.array([x[labels == j].mean() if np.any(labels == j) else a[j] for j in range(8)])
        if np.array_equal(a, b):
            break
        a = b
    if not np.all(np.diff(a) > 0):
        raise ValueError("Degenerate menu")
    return a.tolist()


def calibrate(folder):
    with (
        np.load(folder / "band-input.npz", allow_pickle=False) as d,
        np.load(folder / "gentle-labels.npz", allow_pickle=False) as targets,
    ):
        split = int(targets["train"])
        assert split == 2100
        x = d["x"]
        good = targets["mask"][:, 0]
        offset = targets["labels"][:, 0]
    lower = Boundaries(folder / "gentle.npz")
    model = Forecast(folder / "stroke-world.npz")
    errors = []
    for i in np.flatnonzero(good & (np.arange(len(x)) >= split)):
        curve = Stroke(x[i], model)
        if curve.plan().chosen:
            f = choose(lower(x[i]), curve)["estimated_start_mrad"]
            errors.append(curve.probe + float(offset[i]) - f)
    # This empirical cushion reuses the 300 histories used to select checkpoints.
    reserve = max(errors)
    if not 0 < reserve < 5:
        raise ValueError("Unexpected grip reserve")
    np.savez_compressed(folder / "steady.npz", reserve=reserve)

    # Fit the ordinary menu to chosen positions. Fit the force menus to the
    # inverses of two external and two within-forecast calibration requests.
    rng = np.random.default_rng(4102247)
    low = rng.uniform(0.60, 2.50, split)
    high = low + rng.uniform(0.30, 0.70, split)
    asks = np.column_stack(
        (low, high, rng.uniform(0.15, 0.30, split), rng.uniform(0.70, 0.85, split))
    )
    ordinary, absolute, relative = [], [], []
    for row, ask in zip(x[:split], asks, strict=True):
        curve = Stroke(row, model)
        u = decide(curve, choose(lower(row), curve), reserve)["closure_mrad"]
        if u:
            ordinary.append(u)
        selected = (curve.grid > curve.low) & (curve.grid < curve.high)
        values = curve.mu[selected, 5]
        goals = list(ask[:2])
        if u and len(values) and np.ptp(values) >= 0.60:
            goals.extend(values.min() + np.ptp(values) * ask[2:])
        for target in goals:
            angle = curve.invert(target).chosen
            if angle:
                absolute.append(angle)
                relative.append(angle - curve.probe)
    report = dict(
        delivery=centers(ordinary),
        force=dict(n=len(absolute), eight=centers(absolute), relative=centers(relative)),
    )
    (folder / "menus.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    print(f"Reserve {reserve:.6f} mrad from {len(errors)} validation cases")
    return report
