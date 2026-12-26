"""Regenerate the calibration signals used by Squeeze from the Cyberwave export.

No evaluation cases, targets or recorded outcomes enter generation. Comparison
against the bundled data happens only after the output files have been closed.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
from dataclasses import astuple
import hashlib
import json
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "benchmark"))
from cases import CALIBRATION, FIT_SEED, OBSERVER_SEED, suite
from simulate import Case, FixedJaw, Regrasp, KIT, inspect_trace
from engine import World
from plant import XML
from physics import digest
from probe import OUTPUTS
from physics_labels import (
    AUX,
    DELTAS,
    FIELDS,
    Fork,
    base,
    explore,
    measure,
    search,
    sense,
    unloaded,
)

RAMPS = 3200
GRIPS = 2400
SPLIT = 2100


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def init(task, observer):
    global ROBOT, OBSERVER
    ROBOT = World() if task == "ramps" else Regrasp()
    OBSERVER = observer


def ramp(item):
    return explore(ROBOT, item[1])


def labels(item):
    i, c = item
    w = ROBOT
    _, x, ticks = sense(w, c, OBSERVER)
    inspect_trace(w.probe, w.st)
    fork = Fork(w, c)
    rng = np.random.default_rng(c.seed + 29017431)
    k = np.minimum(0.47, np.abs(DELTAS) * 0.16)
    delta = DELTAS + rng.uniform(-k, k)
    offset = base(x)
    outputs, auxiliary, reasons = [], [], []
    for dx in delta:
        fork.restore()
        result = w.pick(offset + dx, FixedJaw)
        inspect_trace(result[2], w.st)
        y, aux = measure(w, result)
        outputs.append(y)
        auxiliary.append(aux)
        reasons.append(result[0]["reason"])
    known = [
        (u, why == "intact", out[6])
        for u, why, out in zip(offset + delta, reasons, outputs, strict=True)
    ]
    edge = search(fork, offset, known)
    records = [(i, *v) for v in fork.points.values()]
    fork.restore()
    if digest(w.st.m, w.st.data) != fork.token:
        raise RuntimeError("Unable to restore the release")
    return ((x, ticks, fork.token), (delta, offset, outputs, auxiliary, reasons), edge, records)


def collect(task, folder, observer, workers, limit):
    count = RAMPS if task == "ramps" else GRIPS
    spec = suite("observer" if task == "ramps" else "fit", n=min(count, limit or count))
    cases = [Case(**row) for row in spec]
    raw = np.array([astuple(c) for c in cases])
    bands = np.array(
        [
            [
                next(j for j, (lo, hi) in enumerate(levels) if lo <= row[d] <= hi)
                for d, levels in enumerate(CALIBRATION)
            ]
            for row in raw
        ]
    )
    files = (
        ["band-ramps.npz"]
        if task == "ramps"
        else ["band-input.npz", "stroke-input.npz", "edge-input.npz"]
    )
    if any((folder / f).exists() for f in files):
        raise FileExistsError("Choose a fresh output folder for this stage")
    results = []
    with ProcessPoolExecutor(workers, initializer=init, initargs=(task, observer)) as pool:
        for i, row in enumerate(pool.map(ramp if task == "ramps" else labels, enumerate(cases)), 1):
            results.append(row)
            if i % 50 == 0 or i == len(cases):
                print(task, i, "of", len(cases), "cartons", flush=True)
    if task == "ramps":
        np.savez_compressed(
            folder / files[0],
            seed=OBSERVER_SEED,
            cases=raw,
            bands=bands,
            data=results,
            ref=unloaded(XML),
        )
    else:
        signals, grips, edges, points = zip(*results, strict=True)
        a = dict(
            zip(["x", "ticks", "hash"], map(np.asarray, zip(*signals, strict=True)), strict=True)
        )
        b = dict(
            zip(
                ["delta", "offset", "y", "aux", "outcome"],
                map(np.asarray, zip(*grips, strict=True)),
                strict=True,
            )
        )
        split = min(len(cases), SPLIT)
        np.savez_compressed(
            folder / files[0],
            seed=FIT_SEED,
            train=split,
            outputs=OUTPUTS,
            observer=sha(observer),
            cases=raw,
            bands=bands,
            **a,
        )
        np.savez_compressed(
            folder / files[1],
            source=sha(folder / files[0]),
            train=split,
            outputs=OUTPUTS,
            fields=AUX,
            **b,
        )
        np.savez_compressed(
            folder / files[2],
            labels=edges,
            records=np.vstack(points),
            fields=("index", *FIELDS),
            code=sha(HERE / "physics_labels.py"),
            protocol=sha(Path(__file__)),
            train=split,
        )
    return files


def audit(folder, files):
    report = {}
    for name in files:
        with (
            np.load(folder / name, allow_pickle=False) as a,
            np.load(HERE / "data" / name, allow_pickle=False) as b,
        ):
            n = len(
                a["labels"]
                if name == "edge-input.npz"
                else a["cases"]
                if "cases" in a.files
                else a["y"]
            )
            report[name] = {"cartons": n, "compared": [], "different": []}
            for key in a.files:
                if key in {"protocol", "code", "source", "observer", "train"}:
                    continue
                x, y = a[key], b[key]
                if key == "records":
                    y = y[y[:, 0] < n]
                    report[name]["boundary_branches"] = len(x)
                elif key not in {"ref", "fields", "outputs", "seed"}:
                    y = y[:n]
                report[name]["compared"].append(key)
                if not np.array_equal(x, y):
                    report[name]["different"].append(key)
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/calibration"))
    p.add_argument("--stage", choices=["ramps", "grips", "all"], default="all")
    p.add_argument("--workers", type=int, default=1)
    p.add_argument("--limit", type=int, help="Quick run with the first k fixtures of each stage")
    p.add_argument("--observer", type=Path, default=KIT / "results/band-observer.npz")
    p.add_argument(
        "--compare",
        action="store_true",
        help="Compare the generated training arrays with the archive",
    )
    args = p.parse_args()
    if not 1 <= args.workers <= 8 or args.limit is not None and not 1 <= args.limit <= RAMPS:
        p.error("Use 1–8 workers and a positive sample limit up to 3,200")
    if not __debug__:
        p.error("Run with Python assertions enabled for the physics checks")
    args.out.mkdir(exist_ok=True, parents=True)
    manifest = args.out / "sha256.json"
    hashes = json.loads(manifest.read_text()) if manifest.exists() else {}
    names = []
    for task in ["ramps", "grips"] if args.stage == "all" else [args.stage]:
        files = collect(task, args.out, args.observer, args.workers, args.limit)
        names += files
        hashes.update({n: sha(args.out / n) for n in files})
        manifest.write_text(json.dumps(hashes, indent=2) + "\n")
    if args.compare:
        report = audit(args.out, names)
        print(json.dumps(report, indent=2), flush=True)
        if any(x["different"] for x in report.values()):
            raise SystemExit(1)


if __name__ == "__main__":
    main()
