"""Replay a browser lift log with native MuJoCo, checking the torque estimator.

Pass either the raw --trace from web/check-lift.mjs or the JSON from the
prediction panel. Reuse its target sequence, including the release timing.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from lift import Plant, network, unpack


def check_branches(spare, source, tick, gap, trials):
    """Run from the reconstructed native state without touching the ongoing lift."""
    saved = source.pack()
    errors = []
    for trial in trials:
        spare.restore(saved)
        slip = peak = wall = 0.0
        held = True
        for i in range(1, spare.cfg["forecast"] + 1):
            _, state = spare.advance(tick + i, trial["target_mrad"], saved[2])
            peak = max(peak, state["peak"])
            slip = max(slip, state["gap"] - gap)
            wall = max(wall, state["wall"])
            held = held and state["held"]
        if held != trial["held"]:
            raise AssertionError(f"Different loss of contact after tick {tick}")
        errors.append(
            [
                abs(peak - trial["peak_N"]),
                abs(slip - trial["slip_mm"]),
                abs(wall - trial["wall_mm"]),
            ]
        )
        assert not spare.d.warning.number.any()
    return errors


def audit(rows, sub=1, interventions=()):
    if not rows:
        raise ValueError("Empty lift")
    model = unpack()
    offset = model["settings"]["start"]
    both = []
    pending = {}
    if sub == 1:
        for record in interventions:
            pending.setdefault(record["k"], []).append(record)
    spare = Plant(model) if pending else None
    deviations = []
    for side in range(2):
        sim = Plant(model)
        peaks = []
        samples = []
        errors = []
        lost = None
        peakwall = 0
        for expected, row in enumerate(rows, offset):
            k = row["k"]
            actual = row["arms"][side]
            if expected != k:
                raise ValueError("Missing control observation")
            packet, r = sim.advance(
                k, actual["goal"], row["grams"], row["finish"], sub=sub
            )
            if k >= 0 and row["finish"] < 0 and side == 1:
                samples.append((packet, row["signal"]))
                for entry in pending.pop(k, []):
                    assert abs(sim.grams - entry["grams"]) < 1e-7
                    deviations.extend(
                        check_branches(spare, sim, k, r["gap"], entry["trials"])
                    )
            if not r["held"] and row["finish"] < 0 and lost is None:
                lost = k
            errors.append(
                [
                    abs(actual["pinch"] - r["pinch"]),
                    abs(actual["bottom"] - r["height"]),
                    abs(actual["wall"] - r["wall"]),
                    abs(actual["jaw"] - r["jaw"]),
                ]
            )
            peaks.append(r["peak"])
            peakwall = max(peakwall, r["wall"])
        limit = np.max(errors, axis=0)
        if sub == 1 and max(limit) > 1e-4:
            raise AssertionError(f"Native disagreement {limit}")
        d = sim.d
        assert (
            not d.warning.number.any()
            and not d.qfrc_applied.any()
            and not d.xfrc_applied.any()
        )
        info = {
            "peak_N": max(peaks),
            "max_retained_mm": peakwall,
            "first_loss": lost,
            "final_y_mm": r["y"],
            "final_height_mm": r["height"],
            "final_contacts": int(r["bits"]),
        }
        if sub == 1:
            info.update(worst_pinch_error_N=limit[0], worst_height_error_mm=limit[1])
            if samples:
                estimate = network(model["elbow"])([p for p, _ in samples])
                error = [
                    abs(f - s["free"])
                    for f, (_, s) in zip(
                        estimate, samples[model["elbow"]["history"] - 1 :]
                    )
                    if s
                ]
                if error:
                    info["worst_elbow_error_mNm"] = max(error)
                    assert max(error) < 1e-4
            if side == 1 and deviations:
                maxima = np.max(deviations, axis=0)
                assert max(maxima) < 1e-4, maxima
                info["branches"] = {
                    "count": len(deviations),
                    "worst_peak_error_N": maxima[0],
                    "worst_slip_error_mm": maxima[1],
                    "worst_wall_error_mm": maxima[2],
                }
        both.append(info)
    if pending:
        raise ValueError("Comparison outside the lift")
    return {
        "control_steps": len(rows),
        "step_ms": 1 / sub,
        "fixed": both[0],
        "adaptive": both[1],
    }


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument("trace", type=Path)
    a.add_argument(
        "--refine",
        action="store_true",
        help="Also replay the logged targets at smaller physical timesteps",
    )
    a.add_argument("--out", type=Path)
    args = a.parse_args()
    f = json.loads(args.trace.read_text())
    rows = f["frames"] if isinstance(f, dict) else f
    tests = f.get("interventions", []) if isinstance(f, dict) else []
    stats = [audit(rows, sub, tests) for sub in ([1, 2, 4] if args.refine else [1])]
    data = json.dumps(stats, indent=2, allow_nan=False)
    print(data)
    if args.out:
        args.out.write_text(data + "\n")
