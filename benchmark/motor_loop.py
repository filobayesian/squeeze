"""Close the loop between native MuJoCo and a separate motor-only process.

No future inputs are available to the controller. It returns one request
after each block of 10 motor packets. Rerun at three integration step sizes,
each time producing fresh measurements and decisions.
"""

import argparse
import json
import math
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


def current_reader(kind):
    """Emulate STS current words, then convert their magnitude to training units."""
    previous = None

    def read(effort):
        nonlocal previous
        raw = []
        for torque in effort:
            # The torque constant of 1 N m per amp remains a sim assumption.
            magnitude = math.floor(abs(torque) / 0.0065 + 0.5)
            if magnitude > 0x7FFF:
                raise ValueError("Out of range for STS phase current")
            raw.append(magnitude | (0x8000 if torque < 0 else 0))
        now = [value & 0x7FFF for value in raw]
        past, previous = previous or now, now
        if kind in ("lag", "aligned"):
            return [(13 * a + 10) // 20 for a in past]
        if kind == "mean":
            return [(13 * (a + b) + 20) // 40 for a, b in zip(now, past, strict=True)]
        return [(13 * a + 10) // 20 for a in now]

    return read


def test(task):
    sub, off, events, register = task
    read_register = current_reader(register) if register else None
    aligned = register in ("fresh", "aligned")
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
                options = {"initialJaw": int(arm.read()[0][-1]), "disableSlip": off}
                if aligned:
                    options["alignCurrent"] = True
                result = exchange(process, options)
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
                    "current": (
                        read_register(arm.d.actuator_force[[2, 5]]) if read_register else a.tolist()
                    ),
                    "request": arm.goal,
                }
            )
            # The observer estimates lag without being told how many ticks
            # to buffer. Exchange one packet at a time when this is enabled.
            if len(history) == config["cycle"] or k + 1 == stop or aligned:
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
        **({"register": register} if register else {}),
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
    p.add_argument("--trial", type=int, help="Use one indexed schedule from a stress report")
    p.add_argument(
        "--register",
        choices=("fresh", "lag", "mean", "aligned"),
        help="Emulate fresh, delayed, averaged or delay-corrected STS current readings",
    )
    p.add_argument("--out", type=Path)
    p.add_argument("--jobs", type=int, default=3)
    args = p.parse_args()
    source = json.loads(args.events.read_text())
    if args.trial is not None:
        source = next((r for r in source["trials"] if r["index"] == args.trial), None)
        if source is None:
            p.error("No such trial in the stress report")
    events = source["events"]
    if not events or not events[-1].get("place"):
        p.error("Expected a complete lift ending in a placement command")
    with ProcessPoolExecutor(args.jobs) as pool:
        tests = list(
            pool.map(
                test,
                [(sub, off, events, args.register) for off in (False, True) for sub in (1, 2, 4)],
            )
        )
    text = json.dumps(tests, indent=2, allow_nan=False) + "\n"
    if args.out:
        args.out.write_text(text)
    print(text)
