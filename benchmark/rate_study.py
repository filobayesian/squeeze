"""Fresh closed-loop stress tests for the joint stream and target resolution.

Use the same frozen policy and starting conditions in all eight runs. Keep the
physics and command schedule at 500 and 100 Hz, respectively. Test three
sampling phases, including the first observation in each phase.
"""

import argparse
import csv
import json
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from cases import suite
from simulate import Case, FixedJaw, KIT, Reader, Regrasp, TICK, inspect_trace

N_RATE = 512
RATE_SEED = 27182818
SETTINGS = ["original", "digital"] + [f"{s}{j}" for s in ("hold", "residual") for j in range(3)]


class Channel:
    def __init__(self, phase, reference=None):
        self.phase = phase
        self.ref = reference
        self.count = 0

    def receives(self, i):
        return i == 0 or i % 3 == self.phase

    def read(self, i, packet):
        if self.receives(i):
            if packet is None:
                raise ValueError("Missing scheduled sample")
            self.previous = i
            self.anchor = packet.copy()
            self.count += int(i < 280)
            return self.anchor.copy()
        if packet is not None:
            raise ValueError("Unsampled encoder value reached controller")
        value = self.anchor.copy()
        if self.ref is not None:
            # Hold the deviation from a precomputed no-load trajectory instead
            # of holding the absolute arm angles. Never extrapolate the jaw.
            j = self.previous
            value[:5] += self.ref[i, :5] - self.ref[j, :5]
            value[:5] = np.rint(value[:5] / TICK) * TICK
        return value


def init():
    global ROBOT, READER, REF
    ROBOT = Regrasp()
    READER = Reader()
    with np.load(KIT / "results/band-observer.npz", allow_pickle=False) as src:
        REF = src["ref"]


def run_case(item):
    index, case = item
    c = Case(**case)
    rows = []
    for mode in SETTINGS:
        w = ROBOT
        digital = mode == "digital"
        channel = None
        if mode not in ("original", "digital"):
            channel = Channel(int(mode[-1]), REF[c.lane] if mode.startswith("residual") else None)
        w.touch(
            c,
            encoder=KIT / "results/band-observer.npz",
            observation_channel=channel,
            digital=digital,
        )
        inspect_trace(w.probe, w.st)
        ticks = np.rint(np.asarray(w.sensing.obs[:280]) / TICK).astype(np.int16)
        choice, _ = READER.plan(ticks, int(c.lane))
        f = choice["closure_mrad"]
        ok = bool(w.clear and w.first["safe"])
        result = "returned" if ok else "bad probe"
        peak = w.first["dent"]
        carry = 0.0
        trace = w.probe
        if f:
            r, _, trace, _ = w.pick(f, FixedJaw, feedback_options=dict(digital=digital))
            inspect_trace(trace, w.st)
            result = r["reason"]
            carry = r["mean_normal"]
            peak = r["dent"]
        if digital and np.max(abs(trace.u / TICK - np.rint(trace.u / TICK))) > 1e-8:
            raise ValueError("Unrounded motor target")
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


def run(path, n, workers):
    path.parent.mkdir(parents=True, exist_ok=True)
    spec = suite(n=n, seed=RATE_SEED)
    with (
        path.open("x", newline="") as stream,
        ProcessPoolExecutor(workers, initializer=init) as pool,
    ):
        for i, group in enumerate(pool.map(run_case, enumerate(spec))):
            if not i:
                writer = csv.DictWriter(stream, fieldnames=group[0].keys(), lineterminator="\n")
                writer.writeheader()
            writer.writerows(group)
            if (i + 1) % 16 == 0:
                print(i + 1, "cartons completed", file=sys.stderr, flush=True)
                stream.flush()


def summarize(path, n=N_RATE):
    with path.open(newline="") as src:
        rows = list(csv.DictReader(src))
    data = {(int(r["index"]), r["mode"]): r for r in rows}
    keys = {(i, method) for i in range(n) for method in SETTINGS}
    if set(data) != keys or len(data) != len(keys):
        raise ValueError("Missing, repeated or mislabeled rate trials")
    report = {"cartons": n, "seed": RATE_SEED, "methods": {}}

    def values(k, field):
        return np.array([float(data[i, k][field]) for i in range(n)])

    base = values("original", "command_mrad")
    for mode in SETTINGS:
        f = values(mode, "command_mrad")
        counts = Counter(data[i, mode]["outcome"] for i in range(n))
        received = values(mode, "readings")
        expected = (
            280 if mode in ["original", "digital"] else len({0, *range(int(mode[-1]), 280, 3)})
        )
        if not (received == expected).all():
            raise ValueError("Unexpected sample count")
        report["methods"][mode] = dict(
            samples=expected,
            go_changes=int(((f > 0) != (base > 0)).sum()),
            unsafe_probes=int((values(mode, "probe_ok") == 0).sum()),
            peak_reached_1mm=int((values(mode, "wall_mm") >= 1).sum()),
            results=dict(sorted(counts.items())),
        )
    return report


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/rate.csv"))
    p.add_argument("--workers", type=int, default=1)
    p.add_argument("--count", type=int, default=N_RATE)
    p.add_argument("--score-only", action="store_true")
    args = p.parse_args()
    if not 1 <= args.workers <= 8 or not 1 <= args.count <= 4096:
        p.error("Use 1–8 workers and 1–4096 cartons")
    if not args.score_only:
        run(args.out, args.count, args.workers)
    print(json.dumps(summarize(args.out, args.count), indent=2, allow_nan=False))
