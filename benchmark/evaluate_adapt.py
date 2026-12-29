"""Fresh, sensor-only assessment after freezing the deployed network.

Replay matched observations from grasps with seeds not used to fit or
validate the models. Score all 27 predictions and simulate the chosen
target (which can fall halfway between two sampled targets) from the
exact same state. The selector receives no labels.
"""

import argparse
import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "training"))
import collect_adapt as data
from adapt import ASSET, Grip
from motor import ASSET as MOTOR_ASSET, Motor
from collect_motor import BRANCH_SEED
from lift import unpack

FIRST = 300_000
FIRST_MOTOR = 510_000
KINDS = ("lower friction", "weaker walls", "mixed")


def test(i):
    arm = data.plant
    if isinstance(arm, Motor):
        h, outcomes = data.collect(i, BRANCH_SEED, align=10)
        # Match the motor log exactly. The JS process sees no supervision.
        records = {
            "readings": [
                dict(
                    position=row[13:19].tolist(),
                    target=row[19:25].tolist(),
                    current=row[25:27].tolist(),
                    request=row[4],
                )
                for row in h
            ]
        }
        cmd = ["node", str(ROOT / "web/replay-motors.mjs"), "--choice"]
    else:
        h, outcomes = data.collect(i)
        records = np.column_stack((h[:, 4:9], h[:, 13:])).tolist()
        cmd = ["node", str(ROOT / "web/evaluate-adapt.mjs")]
    raw = subprocess.check_output(
        cmd,
        input=json.dumps(records, allow_nan=False),
        text=True,
    )
    response = json.loads(raw)
    assert response["actions"] == arm.cfg["actions"][::2]
    arm.restore(data.initial)
    for k, row in enumerate(h):
        p, r = arm.step(k, row[4], row[1:4])
        np.testing.assert_allclose([r[x] for x in data.COLUMNS], row[:13], rtol=0, atol=1e-8)
    np.testing.assert_allclose(arm.training_packet(p), h[-1, 13:], rtol=0, atol=1e-8)
    before = r["gap"]
    # Retain the collection command as a privileged reference. Generation
    # already used the true material to choose a supported starting grasp.
    before_state = arm.pack()
    prior_ok = True
    for j in range(arm.cfg["forecast"]):
        _, old = arm.step(len(h) + j, h[-1, 4], h[-1, 1:4])
        prior_ok = prior_ok and old["held"] and old["gap"] - before <= 1.8 and old["wall"] <= 0.015
    arm.restore(before_state)
    peak_slip = 0.0
    held = True
    for j in range(arm.cfg["forecast"]):
        _, out = arm.step(len(h) + j, response["choice"], h[-1, 1:4])
        peak_slip = max(peak_slip, out["gap"] - before)
        held = held and out["held"]
    if arm.d.warning.number.any():
        raise RuntimeError("Unstable world")
    safe = (outcomes[:, 0] <= 1.8) & (outcomes[:, 1] <= 0.015) & (outcomes[:, 3] == 0)
    idx = arm.cfg["actions"].index(response["choice"])
    assert safe[idx] == (held and peak_slip <= 1.8 and out["wall"] <= 0.015)
    prediction = np.array(response["possible"])
    return {
        "index": i,
        "kind": KINDS[i % 3],
        "conditions": h[-1, 1:4].round(5).tolist(),
        "estimate": np.round(response["estimate"], 5).tolist(),
        "actual": safe[::2].tolist(),
        "fixed_ok": safe.tolist(),
        "collection_N": float(h[-1, 4]),
        "collection_ok": bool(prior_ok),
        "predicted": prediction.tolist(),
        "choice_N": response["choice"],
        "choice_predicted": response["choice_ok"],
        "choice_ok": bool(held and peak_slip <= 1.8 and out["wall"] <= 0.015),
        "slip_mm": round(float(peak_slip), 5),
        "permanent_mm": round(float(out["wall"]), 5),
        "held": bool(held),
    }


def summarize(rows):
    a = np.array([r["actual"] for r in rows])
    p = np.array([r["predicted"] for r in rows])
    return {
        "grasps": len(rows),
        "actions": a.size,
        "within_limits": int(a.sum()),
        "predicted_within": int(p.sum()),
        "correct": int((a == p).sum()),
        "false_safe": int((p & ~a).sum()),
        "false_unsafe": int((~p & a).sum()),
        "chosen_within": sum(r["choice_ok"] for r in rows),
        "chosen_held": sum(r["held"] for r in rows),
        "collection_within": sum(r["collection_ok"] for r in rows),
        "with_band": sum(r["choice_predicted"] for r in rows),
        "with_band_success": sum(r["choice_predicted"] and r["choice_ok"] for r in rows),
    }


def run(jobs, motor=False):
    plan = unpack(MOTOR_ASSET if motor else ASSET)
    plan["settings"]["actions"] = [round(0.8 + 0.05 * i, 2) for i in range(53)]
    first = FIRST_MOTOR if motor else FIRST
    with ProcessPoolExecutor(
        jobs, initializer=data.start, initargs=(plan, Motor if motor else Grip)
    ) as pool:
        rows = list(pool.map(test, range(first, first + 90)))
    groups = {name: summarize([r for r in rows if r["kind"] == name]) for name in KINDS}
    return {
        "counts": summarize(rows),
        "groups": groups,
        "seed": BRANCH_SEED if motor else data.SEED,
        "actions_N": plan["settings"]["actions"][::2],
        "fixed_N": plan["settings"]["actions"],
        "fixed_within": np.array([r["fixed_ok"] for r in rows]).sum(axis=0).tolist(),
        "tests": rows,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--motor", action="store_true")
    args = parser.parse_args()
    report = run(args.jobs, args.motor)
    print(report["counts"])
    print(report["groups"])
    if args.out:
        args.out.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
