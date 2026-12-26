"""Matched material interventions for the SO-101 simulator.

Each block is an independent 2 x 2 x 2 experiment. A matched pair differs
on exactly one property. Counterfactual commands come from the other member
of the pair, never from that pair's outcomes.
"""

import argparse
import csv
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from cases import DOMAIN, placement

ROOT = Path(__file__).resolve().parents[1]
SEED = 26001226
N_BLOCKS = 128
AXES = ("grams", "mu", "strength")


def design(n=N_BLOCKS, seed=SEED):
    rng = np.random.default_rng(seed)
    blocks = []
    for group in range(n):
        pose = placement(rng)
        levels = []
        for lo, hi in DOMAIN:
            mid = (lo + hi) / 2
            levels.append((rng.uniform(lo, mid), rng.uniform(mid, hi)))
        cases = []
        for i in range(8):
            values = {k: levels[d][(i >> d) & 1] for d, k in enumerate(AXES)}
            cases.append({**values, **pose})
        blocks.append(dict(group=group, cases=cases))
    return blocks


def simulate(blocks, destination, workers):
    if destination.exists():
        raise FileExistsError(f"Choose a fresh output path. Found {destination}")
    if not 1 <= workers <= 8:
        raise ValueError("Choose 1 to 8 workers")
    destination.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=destination.parent) as tmp:

        def shard(index):
            inputs = json.dumps(blocks[index::workers], allow_nan=False).encode()
            path = Path(tmp) / f"part{index}.csv"
            with path.open("wb") as stream:
                subprocess.run(
                    ["node", str(ROOT / "web/check-twins.mjs")],
                    input=inputs,
                    stdout=stream,
                    check=True,
                )
            with path.open() as stream:
                return list(csv.DictReader(stream))

        rows = []
        with ThreadPoolExecutor(workers) as pool:
            for part in pool.map(shard, range(workers)):
                rows.extend(part)
        rows.sort(key=lambda r: (int(r["group"]), int(r["corner"]), int(r["donor"])))
        keys = {(int(r["group"]), int(r["corner"]), int(r["donor"])) for r in rows}
        expected = {
            (b["group"], i, i ^ mask) for b in blocks for i in range(8) for mask in (0, 1, 2, 4)
        }
        if keys != expected or len(keys) != len(rows):
            raise ValueError("Missing or repeated intervention")
        staged = Path(tmp) / "twins.csv"
        with staged.open("w", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        staged.rename(destination)
    print(f"Saved {len(rows):,} decisions from {len(blocks)} blocks to {destination}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/twins.csv"))
    p.add_argument("--workers", type=int, default=1)
    p.add_argument("--blocks", type=int, default=N_BLOCKS)
    p.add_argument("--seed", type=int, default=SEED)
    a = p.parse_args()
    if not 1 <= a.blocks <= 4096:
        p.error("--blocks must be between 1 and 4096")
    simulate(design(a.blocks, a.seed), a.out, min(a.workers, a.blocks))
