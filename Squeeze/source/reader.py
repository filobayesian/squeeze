"""Reconstruct force choices from an unlabeled first-probe encoder log. Simulation only."""

import argparse
import csv
import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from observer import TICK
from pressure import PRESSURE, Curves
from probe import HOME, OBS, Probe
from retouch import scale_of
from withdrawal import extend

# The commanded starting angle and the fixed sampling schedule in the reference scene.
ENTRY = 0.02689490101978241
LENGTH = 280
LATER = HOME / "late.npz"


def measurements(ticks, lane, observer=OBS):
    """The entire sensor interface. Later samples cannot enter the early decision."""
    ticks = np.asarray(ticks)
    if ticks.shape != (LENGTH, 6) or not np.issubdtype(ticks.dtype, np.integer):
        raise ValueError(f"Expected {LENGTH} rows of six integer encoder readings.")
    if ticks.min() < -4096 or ticks.max() > 4096 or type(lane) is not int or lane not in (0, 1):
        raise ValueError("Invalid lane or encoder count.")
    q = ticks.astype(np.float64) * TICK
    sensor = Probe(lane, ENTRY, observer)
    for i, angles in enumerate(q):
        if sensor.advance(i, angles):
            break
    else:
        raise ValueError("Incomplete recording")
    memory = sensor.features()
    estimate = np.asarray(sensor.readings[-8:]).mean(0)
    scale = scale_of(SimpleNamespace(estimate=estimate))
    # The probe controller waits 620 ms before opening in this particular case.
    delay = 62 if i < 185 and sensor.reason == "lift" else 0
    if i + delay + 32 >= LENGTH:
        raise ValueError("Insufficient opening observations")
    late_x = extend(memory, q, i, delay)
    return memory, late_x, scale, i + 1, i + delay + 33


def infer(ticks, lane, observer=OBS, early=PRESSURE, late=LATER):
    memory, late_x, scale, end, stop = measurements(ticks, lane, observer)
    return Curves(memory, scale, early), Curves(late_x, scale, late), end, stop


def describe(curve, requested=None):
    p = curve.plan()
    f = requested if requested is not None else p.force
    result = dict(
        target_N=p.force if p.support else None,
        decision="attempt" if p.support else "decline",
        predicted_range_N=[p.lo, p.hi] if p.support else None,
    )
    if f:
        y = curve.predict([f])[0]
        domain = curve.grid()
        result["forecast_with_virtual_pads"] = dict(
            at_N=f,
            inside_search=bool(domain[0] <= f <= domain[-1]),
            mean_carry_N=float(y[5]),
            peak_wall_mm=float(y[6]),
            lift_at_crossing_mm=float(y[4]),
        )
    return result


def csv_ticks(path):
    # Reject fractional sensor counts rather than silently truncating them.
    q = np.loadtxt(path, delimiter=",")
    if not np.isfinite(q).all() or not np.array_equal(q, np.rint(q)) or np.max(abs(q)) > 4096:
        raise ValueError("Use signed integer ticks from the simulated reference path.")
    return q.astype(np.int32)


def single(path, lane, requested):
    a, b, end, stop = infer(csv_ticks(path), lane)
    return dict(
        model="Simulated SO-101 reference carton. No hardware control.",
        lane=lane,
        early_samples=end,
        release_samples=stop,
        early=describe(a, requested),
        release=describe(b, requested),
    )


def load_batch(path):
    with np.load(path, allow_pickle=False) as d:
        if set(d.files) != {"lane", "ticks"}:
            raise ValueError("Only lane and ticks are permitted.")
        ticks = d["ticks"]
        lanes = d["lane"]
    if lanes.shape != (len(ticks),) or not np.issubdtype(lanes.dtype, np.integer):
        raise ValueError("Need one pickup side per probe.")
    return ticks, lanes


def batch(path, out):
    if path.resolve() == out.resolve():
        raise ValueError("Choose a separate output file.")
    ticks, lanes = load_batch(path)
    values = []
    for i, (q, lane) in enumerate(zip(ticks, lanes, strict=True)):
        a, b, _, _ = infer(q, int(lane))
        values.append([a.plan().force, b.plan().force])
        if (i + 1) % 256 == 0:
            print("Read", i + 1, "probes", flush=True)
    with out.open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["early_N", "release_N"])
        writer.writerows(values)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path, help="A 280 by 6 CSV of encoder counts or a batch npz")
    p.add_argument(
        "--lane", type=int, choices=(0, 1), default=0, help="Known pickup side, 0 left or 1 right"
    )
    p.add_argument("--force", type=float, help="Forecast a particular grip in N per finger")
    p.add_argument(
        "--batch-out", type=Path, help="Write the two targets for each recording in a batch"
    )
    args = p.parse_args()
    if args.force is not None and not 0.435 <= args.force <= 7.25:
        p.error("Supply a grip from 0.435 to 7.25 N.")
    if args.batch_out:
        if args.force is not None or args.lane:
            p.error("Batch predictions use the side in each recording and the model's own targets.")
        batch(args.input, args.batch_out)
    else:
        print(json.dumps(single(args.input, args.lane, args.force), indent=2, allow_nan=False))
