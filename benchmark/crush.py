"""Paired force, deformation and release experiments on the Cyberwave SO-101."""

import argparse
import hashlib
import json
from pathlib import Path
import mujoco as mj
import numpy as np
from export_web import ROOT
from folding import DIMS, GRAMS, LAW, MU, WAIT, WIDTH, Sleeve
from instrument import PADS, SOURCE
from sleeve_reader import load, predict

ORIGINAL, FRAGILE = 6.0, 2.4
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


def audit_set(t, strength, initial):
    """Check all six local retained widths and the support at the overload."""
    shortened = np.any(
        np.diff(t.rest, axis=0, prepend=initial[None, :]) < -1e-10, axis=1
    )
    if np.any(shortened & ((t.pinch <= strength) | ((t.contact & PADS) != PADS))):
        raise AssertionError("Permanent compression without an overloaded pinch")
    if (np.diff(t.rest, axis=0) > 1e-10).any():
        raise AssertionError("Plastic set reversed")
    if np.any(shortened):
        times = np.flatnonzero(shortened)
        tip = int(np.argmax(t.pinch))
        return dict(
            first_set_s=float(times[0] * t.dt),
            last_set_s=float(times[-1] * t.dt),
            updates=len(times),
            least_force_during_set_N=float(t.pinch[shortened].min()),
            on_white_throughout_set=bool(np.all(t.contact[shortened] & SOURCE)),
            at_peak_N=t.normal[tip].tolist(),
            peak_at_s=float(tip * t.dt),
        )
    return dict(updates=0)


def branch(plant, cap, out, scan, control=False):
    first = plant.pick(cap)
    first.write(out)
    step_results = []
    original = plant.saved[plant.side] * 1000 + 2 * LAW["radius_mm"]
    for n in (1, 2, 4, 8) if scan else (1,):
        t = first if n == 1 else plant.pick(cap, sub=n, commands=first.u)
        row = plant.assess(t)
        if not np.array_equal(t.u, first.u) or row["contact_spike"]:
            raise ValueError("Check replay commands or contact")
        extra = audit_set(t, plant.strength, original)
        if n > 1:
            row["opened_s"] = step_results[0]["opened_s"]
        step_results.append(dict(dt_ms=t.dt * 1000, **row, material=extra))
    block = dict(
        torque_mNm=cap,
        commands_sha256=hashlib.sha256(first.u.tobytes()).hexdigest(),
        steps=step_results,
    )
    if control:
        cases = {}
        for name, options in (
            ("opened", dict(open_after=0)),
            ("early", dict(open_after=LAW["early"])),
            ("elastic", dict(commands=first.u, plastic=False)),
        ):
            t = plant.pick(cap, **options)
            t.write(out.with_name(name + ".npz"))
            row = plant.assess(t)
            row["material"] = audit_set(t, plant.strength, original)
            if name == "early":
                end = t.opening * round(0.01 / t.dt)
                if not all(
                    np.array_equal(getattr(t, k)[:end], getattr(first, k)[:end])
                    for k in ("normal", "q", "rest", "vertices")
                ):
                    raise RuntimeError("Trajectories diverged before opening")
            cases[name] = row
        if not (
            cases["opened"]["pinch_N"] < 0.01
            and cases["opened"]["material"]["updates"] == 0
            and cases["elastic"]["material"]["updates"] == 0
            and cases["elastic"]["final_width_mm"] > 21
            and 0.5 < cases["early"]["wall_mm"] < first.wall[-1]
            and cases["early"]["final_width_mm"] > first.width[-1] + 1
        ):
            raise RuntimeError("Check release controls")
        block["controls"] = cases
    return block


def run(folder=OUTPUT, scan=True):
    model = load()
    sim = Sleeve()
    first = folder / "original"
    changed = folder / "changed"
    a = probe(sim, model, ORIGINAL, first)
    old = a["plan"]["torque_mNm"]
    a["old"] = branch(sim, old, first / "old.npz", scan)
    b = probe(sim, model, FRAGILE, changed)
    fresh = b["plan"]["torque_mNm"]
    b["old"] = branch(sim, old, changed / "old.npz", scan, True)
    b["new"] = branch(sim, fresh, changed / "new.npz", scan)
    repeat = sim.pick(old)
    with np.load(changed / "old.npz", allow_pickle=False) as t:
        if not all(np.array_equal(v, t[k]) for k, v in vars(repeat).items()):
            raise RuntimeError("Branch depends on execution order")
    for result in [a["old"], b["new"]]:
        if not all(
            r["outcome"] == "intact"
            and r["on_green"]
            and r["material"]["updates"] == 0
            and r["final_width_mm"] > 21
            for r in result["steps"]
        ):
            raise RuntimeError("Expected uninterrupted intact delivery")
    for r in b["old"]["steps"]:
        if not (
            r["outcome"] == "crushed"
            and r["both_at_crush"]
            and r["source_at_crush"]
            and r["squeezed_on_white"]
            and r["at_source"]
            and r["highest_mm"] < 1
            and r["final_width_mm"] < WIDTH / 2
            and r["material"]["on_white_throughout_set"]
            and r["material"]["least_force_during_set_N"] > FRAGILE
        ):
            raise RuntimeError("Check force-dependent crush")
    result = dict(
        scope="Selected flex comparison. Separate from the main benchmark. No hardware calibration.",
        mujoco=mj.__version__,
        dims_mm=DIMS,
        grams=GRAMS,
        mu=MU,
        law=LAW,
        timing="Branch seconds since the stored release after the test lift. Each row samples the start of a solver interval.",
        start_lift_s=(sim.path.start - sim.skip + WAIT * 5) * 0.002,
        original=a,
        changed=b,
    )
    (folder / "summary.json").write_text(
        json.dumps(result, indent=2, allow_nan=False) + "\n"
    )
    return result


def sweep(dest):
    """All slider settings, including abstentions and prediction errors."""
    sim = Sleeve()
    model = load()
    rows = []
    for i in range(9, 61):
        a = probe(sim, model, i / 10)
        value = a["plan"]["torque_mNm"]
        row = dict(strength=i / 10, probe_width_mm=a["probe"]["final_width_mm"])
        if not a["probe"]["safe"]:
            row.update(status="blocked")
        elif value <= 0:
            row.update(status="declined")
        else:
            t = sim.pick(value)
            r = sim.assess(t)
            audit_set(
                t, sim.strength, sim.saved[sim.side] * 1000 + 2 * LAW["radius_mm"]
            )
            row.update(
                status=r["outcome"],
                torque_mNm=value,
                final_width_mm=r["final_width_mm"],
                pinch_N=r["pinch_N"],
                overload_s=r["overload_s"],
            )
        rows.append(row)
        print(row, flush=True)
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
        result = audit[name][key]
        r = result["steps"][0]
        print(
            name,
            key,
            result["torque_mNm"],
            "mN m",
            r["outcome"],
            round(r["pinch_N"], 2),
            "N",
            round(r["final_width_mm"], 2),
            "mm",
            flush=True,
        )
    if args.sweep:
        sweep(args.out / "sweep.json")
