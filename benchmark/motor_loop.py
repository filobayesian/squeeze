"""Close the loop between native MuJoCo and a separate motor-only process.

No future inputs are available to the controller. It returns one request
after each block of 10 motor packets. Rerun at three integration step sizes,
each time producing fresh measurements and decisions.
"""

import argparse
import json
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from adapt import START, change
from export_web import ROOT
from lift import unpack
from motor import ASSET, Motor


def exchange(process, packet):
    process.stdin.write(json.dumps(packet, allow_nan=False) + "\n")
    process.stdin.flush()
    reply = process.stdout.readline()
    if not reply:
        raise RuntimeError("Motor-only process failed")
    return json.loads(reply)


def test(task):
    sub, off, events = task
    arm = Motor(unpack(ASSET))
    config = arm.cfg
    stop = events[-1]["k"]
    changes = {r["k"]: r["target"] for r in events if "target" in r}
    goal = config["initial"]
    target = START
    history = []
    warning = loss = onset = None
    previous = []
    peak = 0.0
    with subprocess.Popen(
        ["node", str(ROOT / "web/replay-motors.mjs"), "--stream"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as process:
        for k in range(config["start"], stop + arm.delivery_steps):
            target = changes.get(k, target)
            _, row = arm.step(k, goal, change(arm.conditions, target), max(-1, k - stop), sub=sub)
            peak = max(peak, row["peak"])
            if not row["held"] and loss is None and k < stop:
                loss = k
            if k == -1:
                result = exchange(
                    process, {"initialJaw": int(arm.read()[0][-1]), "disableSlip": off}
                )
                assert result["goal"] == goal
            if k < 0 or k >= stop:
                continue
            previous.append(row["gap"])
            if k >= 10 and row["gap"] - previous[-11] > 0.25 and onset is None and loss is None:
                onset = k
            q, u, a = arm.read()
            history.append(
                {
                    "position": q.tolist(),
                    "target": u.tolist(),
                    "current": a.tolist(),
                    "request": arm.goal,
                }
            )
            if len(history) == config["cycle"]:
                result = exchange(process, history)
                if result.get("slipping") and warning is None and loss is None:
                    warning = {
                        "k": k,
                        "score": result["score"],
                        "prior": goal,
                        "request": result["goal"],
                        "slip_100ms": row["gap"] - previous[-11],
                    }
                goal = result["goal"]
                history.clear()
        assert not history and not arm.d.warning.number.any()
        assert not arm.d.qfrc_applied.any() and not arm.d.xfrc_applied.any()
        process.stdin.close()
        if process.wait(timeout=10):
            raise RuntimeError("Replay error")
    return {
        "step_ms": 1 / sub,
        "disableSlip": off,
        "verified_commands": stop,
        "onset": onset,
        "warning": warning,
        "loss_before_crossing": loss,
        "peak_N": float(peak),
        "permanent_mm": float(row["wall"]),
        "final_y_mm": float(row["y"]),
        "final_contact_bits": int(row["bits"]),
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--events", type=Path, default=ROOT / "benchmark/results/motor.json")
    p.add_argument("--out", type=Path)
    p.add_argument("--jobs", type=int, default=3)
    args = p.parse_args()
    events = json.loads(args.events.read_text())["events"]
    with ProcessPoolExecutor(args.jobs) as pool:
        tests = list(
            pool.map(test, [(sub, off, events) for off in (False, True) for sub in (1, 2, 4)])
        )
    text = json.dumps(tests, indent=2, allow_nan=False) + "\n"
    if args.out:
        args.out.write_text(text)
    print(text)
