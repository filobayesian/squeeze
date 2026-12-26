"""Replay the matched friction test at two native integration rates.

Fix all decisions to the recorded browser commands and generate one native
2 ms release per recipient. Replay every subsequent motor target at 2 ms and
at 1 ms. The commanded motion and physical duration of every scoring window
stay fixed. This is a sensitivity test on pickups, not a sensor-rate test.
"""

import argparse
import csv
from concurrent.futures import ProcessPoolExecutor
from copy import copy
import json
from pathlib import Path

import mujoco as mj
import numpy as np

from score_twins import BOOT_SEED, REPS, compare, read, need
from twins import design, N_BLOCKS
from simulate import Case, Experiment, Reader, Regrasp, INTEGRATION, digest, inspect_trace
from engine import score

ASSET = Path(__file__).resolve().parent / "results/twins.csv"


def setup():
    global ROBOT, OBSERVER
    ROBOT = Regrasp()
    OBSERVER = Reader()


def jobs():
    blocks = design()
    archive = read(ASSET, blocks)
    for block in blocks:
        g = block["group"]
        for i, carton in enumerate(block["cases"]):
            j = i ^ 2
            own, other = archive[g, i, i], archive[g, j, j]
            if all(x["command_mrad"] > 0 and x["probe_ok"] == "1" for x in (own, other)):
                yield (
                    g,
                    i,
                    carton,
                    [
                        (archive[g, i, k]["command_mrad"], archive[g, i, k]["outcome"])
                        for k in (i, j)
                    ],
                )


def grade(test, post, opening, factor):
    # The original scorer uses integration samples for all offsets, except
    # opening, which enters as groups of five integration samples.
    w = test.robot
    layout = copy(w.world.libraries[w.lane])
    layout.start -= w.skip
    layout.np -= w.skip
    for name in ("start", "np", "nl", "lift_t", "post_t", "letgo"):
        setattr(layout, name, getattr(layout, name) * factor)
    # The crossing index refers to the state after the step at that index.
    layout.cross = (layout.cross + 1) * factor - 1
    r = score(post, layout, False, opening * factor)
    r["dent"] = max(r["dent"], w.first["dent"])
    if not w.clear or not w.first["safe"]:
        r.update(ok=False, reason="bad probe")
    if r["dent"] >= 1:
        r.update(ok=False, reason="dented")
    return r


def run(item):
    g, i, case, commands = item
    test = Experiment.probe(Case(**case), robot=ROBOT, reader=OBSERVER)
    w = test.robot
    st = w.st
    m, d = st.m, st.data
    original = st.dt
    meter = w.world.meters[w.lane]
    rows = []
    for label, (value, wasm) in zip(["own", "swapped"], commands, strict=True):
        mj.mj_setState(m, d, test.release, INTEGRATION)
        need(digest(m, d) == test.fingerprint, "Wrong release")
        base, _, trace, control = w.pick(value)
        inspect_trace(trace, st)
        skip = len(w.probe.q)
        u = trace.u[skip:]
        need(control.blind and np.array_equal(u[::5].repeat(5, axis=0), u), "Bad motor inputs")
        try:
            for n in (1, 2):
                st.dt = m.opt.timestep = original / n
                mj.mj_setState(m, d, test.release, INTEGRATION)
                need(digest(m, d) == test.fingerprint, "Start state changed")
                post = meter.run(d, np.repeat(u, n, axis=0))
                inspect_trace(post, st)
                need(np.array_equal(post.u[::n], u), "Motor commands changed")
                r = grade(test, post, control.policy.opening, n)
                if n == 1:
                    need(np.array_equal(post.q, trace.q[skip:]), "Default trajectory mismatch")
                    need(
                        all(r[k] == base[k] for k in ("reason", "mean_normal", "dent", "mid")),
                        "Default score mismatch",
                    )
                rows.append(
                    dict(
                        group=g,
                        corner=i,
                        grip=label,
                        command_mrad=value,
                        release_sha256=test.fingerprint,
                        dt_ms=round(st.dt * 1000),
                        outcome=r["reason"],
                        wall_mm=r["dent"],
                        carry_N=r["mean_normal"],
                        wasm_2ms=wasm,
                    )
                )
        finally:
            st.dt = m.opt.timestep = original
    return rows


def analyze(path):
    with path.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    data = {(int(r["group"]), int(r["corner"]), r["grip"], int(r["dt_ms"])): r for r in rows}
    pairs = list(jobs())
    need(len(data) == len(rows) == len(pairs) * 4, "Incomplete data")
    for g, i, _, moves in pairs:
        ids = set()
        for policy, (command, ref) in zip(["own", "swapped"], moves, strict=True):
            for dt in (2, 1):
                r = data[g, i, policy, dt]
                need(r["wasm_2ms"] == ref and float(r["command_mrad"]) == command, "Wrong trial")
                ids.add(r["release_sha256"])
                need(
                    np.isfinite([float(r[k]) for k in ["wall_mm", "carry_N"]]).all(), "Bad metrics"
                )
        need(len(ids) == 1, "Bad release")
    boot = np.random.default_rng(BOOT_SEED).integers(N_BLOCKS, size=(REPS, N_BLOCKS))

    def match(dt):
        return [(data[g, i, "own", dt], data[g, i, "swapped", dt]) for g, i, _, _ in pairs]

    return dict(
        scope="Both probes safe and both grips chosen in browser. Command and recipient release fixed across native timesteps.",
        native_2ms=compare(match(2), boot),
        native_1ms=compare(match(1), boot),
        changed_intact_from_wasm_2ms=sum(
            (r["outcome"] == "intact") != (r["wasm_2ms"] == "intact")
            for r in rows
            if r["dt_ms"] == "2"
        ),
        changed_intact_between_native_steps=sum(
            (a["outcome"] == "intact") != (b["outcome"] == "intact")
            for x, y in zip(match(2), match(1), strict=True)
            for a, b in zip(x, y, strict=True)
        ),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("runs/friction_steps.csv"))
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--score-only", action="store_true")
    parser.add_argument(
        "--smoke", action="store_true", help="Check four trials without writing files"
    )
    args = parser.parse_args()
    if args.smoke:
        setup()
        trials = list(jobs())
        for item in trials[:: (len(trials) + 3) // 4]:
            print(item[:2], [r["outcome"] for r in run(item)])
        return
    if not args.score_only:
        args.out.parent.mkdir(exist_ok=True, parents=True)
        items = list(jobs())
        with (
            args.out.open("x", newline="") as dest,
            ProcessPoolExecutor(args.workers, initializer=setup) as pool,
        ):
            for n, rows in enumerate(pool.map(run, items)):
                if not n:
                    writer = csv.DictWriter(dest, fieldnames=list(rows[0]))
                    writer.writeheader()
                writer.writerows(rows)
                if (n + 1) % 32 == 0:
                    dest.flush()
                    print(n + 1, "of", len(items), flush=True)
    print(json.dumps(analyze(args.out), indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
