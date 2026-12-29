"""Replay a live or Node grip challenge in native MuJoCo, including saved forks."""

import argparse
import json
from pathlib import Path

import numpy as np
from adapt import ASSET, Grip
from lift import unpack
from motor import ASSET as MOTOR_ASSET
from motor import Motor
from motor_loop import current_reader


def branch(spare, a, trial, k, before):
    expected = trial["actual"]
    spare.restore(a.pack())
    held = True
    peak = slip = 0.0
    for j in range(1, spare.cfg["forecast"] + 1):
        _, out = spare.step(k + j, expected["action"], a.conditions)
        peak = max(peak, out["peak"])
        slip = max(slip, out["gap"] - before)
        held = held and out["held"]
    if held != expected["held"] or spare.d.warning.number.any():
        raise AssertionError(f"Different loss of contact at {k}")
    return [
        abs(peak - expected["peak"]),
        abs(slip - expected["slip"]),
        abs(out["wall"] - expected["set"]),
    ]


def audit(data, sub=1):
    motor = data.get("protocol") == "motor-v1"
    spec = unpack(MOTOR_ASSET if motor else ASSET)
    arm_type = Motor if motor else Grip
    register = data.get("currentProfile")
    if register is not None and (not motor or register not in ("lag", "fresh", "aligned")):
        raise ValueError("Invalid motor current profile")
    read_register = current_reader(register) if register else None
    checks = {}
    if sub == 1:
        for record in data.get("comparisons", []):
            checks.setdefault(record["k"], []).extend(record["trials"])
    spare = arm_type(spec)
    tests = []
    result = []
    trace = data["trace"]
    if not trace:
        raise ValueError("Empty trace")
    labels = [
        "command_rad",
        "separation_mm",
        "pinch_N",
        "wall_mm",
        "bottom_mm",
        "y_mm",
        "peak_N",
    ]
    for side in range(3):
        a = arm_type(spec)
        dev = []
        loss = dent = crush = None
        peak = permanent = 0.0
        for k, r in enumerate(trace, spec["settings"]["start"]):
            if k != r["k"]:
                raise ValueError("Missing or repeated control tick")
            _, out = a.step(k, r["requests"][side], r["physical"], r["finish"], sub=sub)
            actual = [
                out[key] for key in ["command", "gap", "pinch", "wall", "height", "y", "peak"]
            ]
            dev.append(np.abs(np.subtract(actual, r["measured"][side])))
            peak = max(peak, out["peak"])
            permanent = max(permanent, out["wall"])
            if r["finish"] < 0 and not out["held"] and loss is None:
                loss = k
            if permanent >= 0.5 and dent is None:
                dent = k
            if permanent >= 11.0 and crush is None:
                crush = k
            if side == 1:
                if motor and sub == 1:
                    observed = r["reading"]
                    q, u, current = a.read()
                    if read_register:
                        if k == 0:
                            read_register = current_reader(register)
                        current = read_register(a.d.actuator_force[[2, 5]])
                    for key, reg in zip(
                        ("position", "target", "current"), (q, u, current), strict=True
                    ):
                        if not np.array_equal(reg, observed[key]):
                            raise AssertionError(f"Different {key} reading at {k}")
                    if abs(observed["request"] - a.goal) > 1e-10:
                        raise AssertionError(f"Different servo request at {k}")
                for trial in checks.pop(k, []):
                    tests.append(branch(spare, a, trial, k, out["gap"]))
        assert not a.d.warning.number.any()
        assert not a.d.qfrc_applied.any() and not a.d.xfrc_applied.any()
        item = {
            "peak_N": peak,
            "permanent_mm": permanent,
            "loss_before_crossing": loss,
            "dent_tick": dent,
            "crush_tick": crush,
            "final_y_mm": out["y"],
            "final_bottom_mm": out["height"],
            "final_contact_bits": int(out["bits"]),
        }
        if sub == 1:
            error = np.max(dev, axis=0)
            item["max_abs_error"] = dict(zip(labels, error.tolist(), strict=True))
            if np.max(error) > 1e-4:
                print("Error by column", item["max_abs_error"], "arm", side)
                print(
                    "First difference",
                    int(np.argmax(np.max(dev, axis=1) > 1e-4)) + a.cfg["start"],
                )
                raise AssertionError("Native replay diverged")
        result.append(item)
    if checks:
        raise ValueError("Missing counterfactual state")
    report = {"steps": len(trace), "step_ms": 1 / sub, "arms": result}
    if motor and sub == 1:
        report["verified_motor_packets"] = len(trace)
    if tests:
        error = np.max(tests, axis=0)
        assert np.max(error) < 1e-4, error
        report.update(
            branches=len(tests),
            max_branch_error=dict(
                zip(["peak_N", "slip_mm", "wall_mm"], error.tolist(), strict=True)
            ),
        )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trace", type=Path)
    parser.add_argument(
        "--refine",
        action="store_true",
        help="Repeat recorded requests with 0.5 and 0.25 ms integration",
    )
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    data = json.loads(args.trace.read_text())
    stats = [audit(data, s) for s in ([1, 2, 4] if args.refine else [1])]
    text = json.dumps(stats, indent=2, allow_nan=False)
    print(text)
    if args.out:
        args.out.write_text(text + "\n")
