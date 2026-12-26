"""Can a count predictor salvage the frozen grip policy on a sparse sensor stream?

These 512 fresh, independently generated cartons are separate from the rate
diagnostic that motivated this follow-up. Every sensor mode reruns physics.
"""

import argparse
import csv
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import sys
import numpy as np
from cases import suite
from simulate import Case, FixedJaw, KIT, Reader, Regrasp, TICK, inspect_trace
from reader import measurements
from rate_study import Channel
from sparse import Restore, Sampled, complete

COUNT = 512
SEED = 89035723
MODES = ["original"] + [f"{s}{j}" for s in ("hold", "linear", "learned") for j in range(3)]


def init(checkpoint=None):
    global ROBOT, READER, REF, RESTORE
    ROBOT = Regrasp()
    READER = Reader()
    RESTORE = Restore(checkpoint) if checkpoint else Restore()
    with np.load(KIT / "results/band-observer.npz", allow_pickle=False) as d:
        REF = d["ref"]


def run(item):
    index, fixture = item
    c = Case(**fixture)
    rows = []
    for mode in MODES:
        w = ROBOT
        channel = None
        if mode != "original":
            phase = int(mode[-1])
            if mode.startswith("hold"):
                channel = Channel(phase)
            elif mode.startswith("linear"):
                channel = Channel(phase, REF[c.lane])
            else:
                channel = Sampled(phase, REF, c.lane, RESTORE)
        w.touch(c, encoder=KIT / "results/band-observer.npz", observation_channel=channel)
        inspect_trace(w.probe, w.st)
        ticks = np.rint(np.asarray(w.sensing.obs[:280]) / TICK).astype(np.int16)
        if mode.startswith(("linear", "learned")):
            # Infer opening time solely from the logged observations and known
            # controller. Neither the force nor the materials are passed in.
            memory, _, _, early, last = measurements(ticks, c.lane, READER.steady.obs)
            j = early - 1
            if j != w.closure:
                raise RuntimeError("Probe timing mismatch")
            delay = last - 33 - j
            refit = complete(
                ticks,
                j,
                delay,
                float(memory[200]) / (1000 * TICK),
                phase,
                RESTORE if mode.startswith("learned") else None,
            )
            if not (
                np.array_equal(refit[:early], ticks[:early])
                and np.array_equal(refit[phase::3], ticks[phase::3])
            ):
                raise RuntimeError("Changed a received sample or the original probe")
            ticks = refit
        choice, _ = READER.plan(ticks, c.lane)
        f = choice["closure_mrad"]
        ok = bool(w.clear and w.first["safe"])
        result = "returned" if ok else "bad probe"
        peak = w.first["dent"]
        carry = 0.0
        if f:
            r, _, trace, _ = w.pick(f, FixedJaw)
            inspect_trace(trace, w.st)
            result = r["reason"]
            carry = r["mean_normal"]
            peak = r["dent"]
        rows.append(
            dict(
                index=index,
                mode=mode,
                readings=channel.count if channel else 280,
                probe_ok=int(ok),
                probe_wall_mm=w.first["dent"],
                command_mrad=f,
                outcome=result,
                carry_N=carry,
                wall_mm=peak,
            )
        )
    return rows


def study(path, n, workers, checkpoint=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    spec = suite(n=n, seed=SEED)
    with (
        path.open("x", newline="") as stream,
        ProcessPoolExecutor(workers, initializer=init, initargs=(checkpoint,)) as pool,
    ):
        for i, group in enumerate(pool.map(run, enumerate(spec))):
            if not i:
                writer = csv.DictWriter(stream, fieldnames=group[0].keys(), lineterminator="\n")
                writer.writeheader()
            writer.writerows(group)
            if (i + 1) % 16 == 0:
                print(i + 1, "cartons completed", file=sys.stderr, flush=True)
                stream.flush()


def summarize(path, n=COUNT):
    with path.open(newline="") as f:
        rows = list(csv.DictReader(f))
    keys = {(int(r["index"]), r["mode"]) for r in rows}
    if keys != {(i, m) for i in range(n) for m in MODES} or len(keys) != len(rows):
        raise ValueError("Incomplete simulation records")
    result = dict(n=n, seed=SEED, methods={})
    for mode in MODES:
        trials = [r for r in rows if r["mode"] == mode]
        readings = 280 if mode == "original" else 94
        if any(int(r["readings"]) != readings for r in trials):
            raise ValueError("Unexpected sample count")
        outcomes = [r["outcome"] for r in trials]
        result["methods"][mode] = dict(
            samples=readings,
            intact=outcomes.count("intact"),
            left_on_pad=outcomes.count("returned"),
            failed=n - outcomes.count("returned") - outcomes.count("intact"),
            unsafe_probes=sum(r["probe_ok"] == "0" for r in trials),
            wall_limit_reached=sum(float(r["wall_mm"]) >= 1 for r in trials),
            outcomes={k: outcomes.count(k) for k in sorted(set(outcomes))},
        )
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/recovery.csv"))
    p.add_argument("--workers", type=int, default=1)
    p.add_argument("--count", type=int, default=COUNT)
    p.add_argument("--score-only", action="store_true")
    p.add_argument("--checkpoint", type=Path, help="Custom Restore parameter file for a new run")
    args = p.parse_args()
    if args.score_only and args.checkpoint:
        p.error("--checkpoint only applies to new simulations")
    if not 1 <= args.workers <= 8 or not 1 <= args.count <= 4096:
        p.error("Use 1–8 workers and 1–4096 cartons")
    if not args.score_only:
        study(args.out, args.count, args.workers, args.checkpoint)
    print(json.dumps(summarize(args.out, args.count), indent=2, allow_nan=False))
