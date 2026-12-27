"""Reproduce the active fragility comparison, including the actual commands and contact checks."""

import argparse
import hashlib
import json
from pathlib import Path

import mujoco as mj
import numpy as np

from export_web import ROOT
from folding import DIMS, DT, GRAMS, LAW, MU, WAIT, Sleeve
from instrument import SOURCE
from sleeve_reader import load, predict

ORIGINAL, FRAGILE = 4.5, 1.8
OUTPUT = ROOT / "runs" / "crush"


def compact(r):
    return {k: v for k, v in r.items() if k != "response"}


def probe(plant, model, strength, out=None):
    trial = plant.probe(strength)
    if out:
        out.mkdir(exist_ok=True, parents=True)
        trial.write(out / "probe.npz")
        np.save(out / "ticks.npy", plant.packet)
    plan = predict(model, plant.packet)
    return dict(
        strength=strength,
        probe=plant.first,
        release=plant.fingerprint,
        encoders_sha256=hashlib.sha256(plant.packet.tobytes()).hexdigest(),
        plan=compact(plan),
    )


def branch(plant, angle, out, scan, control=False):
    first = plant.pick(angle)
    first.write(out)
    step_results = []
    for n in (1, 2, 4, 8) if scan else (1,):
        t = first if n == 1 else plant.pick(angle, sub=n, commands=first.u)
        row = plant.assess(t)
        if not np.array_equal(t.u, first.u):
            raise ValueError("Motor targets changed")
        if row["contact_spike"]:
            raise ValueError("Unstable contact")
        collapsed = np.flatnonzero(t.heights <= 12.1)
        if len(collapsed):
            hit = collapsed[0]
            row["bottomed_s"] = float((hit + 1) * t.dt)
            row["on_white_at_stop"] = bool(t.contact[hit] & SOURCE)
        step_results.append(dict(dt_ms=t.dt * 1000, **row))
    block = dict(
        command_mrad=angle,
        commands_sha256=hashlib.sha256(first.u.tobytes()).hexdigest(),
        steps=step_results,
    )
    if control:
        rigid = plant.pick(angle, commands=first.u, support=False)
        block["without_softening"] = plant.assess(rigid)
    return block


def run(folder=OUTPUT, scan=True):
    model = load()
    sim = Sleeve()
    first = folder / "original"
    changed = folder / "changed"
    a = probe(sim, model, ORIGINAL, first)
    old = a["plan"]["closure_mrad"]
    a["old"] = branch(sim, old, first / "old.npz", scan)
    b = probe(sim, model, FRAGILE, changed)
    fresh = b["plan"]["closure_mrad"]
    b["old"] = branch(sim, old, changed / "old.npz", scan, True)
    b["new"] = branch(sim, fresh, changed / "new.npz", scan)
    # A switched execution order must give the same physical time series.
    repeat = sim.pick(old)
    with np.load(changed / "old.npz", allow_pickle=False) as t:
        if not all(np.array_equal(v, t[k]) for k, v in vars(repeat).items()):
            raise RuntimeError("Branch depends on its predecessor")
    for result in [a["old"], b["new"]]:
        if not all(
            r["outcome"] == "intact" and r["on_green"] and r["final_height_mm"] > 50
            for r in result["steps"]
        ):
            raise RuntimeError("Check delivery")
    for r in b["old"]["steps"]:
        if not (
            r["outcome"] == "crushed"
            and r["both_at_limit"]
            and r["source_at_limit"]
            and r["on_white_at_stop"]
            and r["squeezed_on_white"]
            and r["at_source"]
            and r["highest_mm"] < 1
            and r["final_height_mm"] < 12.1
        ):
            raise RuntimeError("Check collapse")
    if b["old"]["without_softening"]["outcome"] != "intact":
        raise RuntimeError("Control pickup changed")
    result = dict(
        scope="Selected folding sleeve comparison. Separate from the main benchmark. No hardware calibration.",
        mujoco=mj.__version__,
        dims_mm=DIMS,
        grams=GRAMS,
        mu=MU,
        law=LAW,
        timing="Branch seconds start at the stored release after the test lift.",
        start_lift_s=(sim.path.start - sim.skip + WAIT * 5) * DT,
        original=a,
        changed=b,
    )
    (folder / "summary.json").write_text(
        json.dumps(result, indent=2, allow_nan=False) + "\n"
    )
    return result


def sweep(dest):
    """Run the exact set of 52 editable strengths, including every refusal."""
    sim = Sleeve()
    model = load()
    rows = []
    for i in range(9, 61):
        a = probe(sim, model, i / 10)
        value = a["plan"]["closure_mrad"]
        row = dict(strength=i / 10, probe_height_mm=a["probe"]["final_height_mm"])
        if not a["probe"]["safe"]:
            row.update(status="blocked")
        elif value <= 0:
            row.update(status="declined")
        else:
            r = sim.assess(sim.pick(value))
            row.update(
                status=r["outcome"],
                command_mrad=value,
                final_height_mm=r["final_height_mm"],
            )
        rows.append(row)
    dest.write_text(json.dumps(rows, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--out", type=Path, default=OUTPUT)
    cli.add_argument("--quick", action="store_true", help="Skip smaller step sizes")
    cli.add_argument(
        "--sweep",
        action="store_true",
        help="Run all slider marks after the demonstration",
    )
    args = cli.parse_args()
    audit = run(args.out, not args.quick)
    for name, key in [("original", "old"), ("changed", "old"), ("changed", "new")]:
        branch_info = audit[name][key]
        r = branch_info["steps"][0]
        print(
            name,
            key,
            branch_info["command_mrad"],
            "mrad",
            r["outcome"],
            round(r["final_height_mm"], 2),
            "mm",
            flush=True,
        )
    if args.sweep:
        sweep(args.out / "sweep.json")
