"""Recompute the live lab on the fixed set of 1,024 unseen cartons.

Install the web dependencies in web/ first. The expensive part runs in the
single-threaded MuJoCo WebAssembly build used by the page. A stopped run
can be continued, including after a partially written three-row trial.
"""

import argparse
import csv
import json
import subprocess
from pathlib import Path
from math import isfinite

from cases import N, requests, suite

ROOT = Path(__file__).resolve().parents[1]
HEADER = "index,policy,command_mrad,outcome,carry_N,wall_mm"
LABELS = ("steady", "target0", "target1")


def validate(row, i):
    if (
        len(row) != 6
        or row[0] != str(i // 3)
        or row[1] != LABELS[i % 3]
        or not row[3]
        or not all(isfinite(float(row[k])) for k in (2, 4, 5))
        or not (float(row[2]) == 0 or 5 <= float(row[2]) <= 56)
    ):
        raise ValueError(f"Malformed or out-of-order CSV at data row {i + 1}")


def inspect(path):
    raw = path.read_bytes()
    # Ignore the last line only when its newline never reached disk.
    lines = raw[: raw.rfind(b"\n") + 1].decode("utf-8").splitlines()
    if not lines:
        return 0, ""
    if lines[0] != HEADER or len(lines) > 3 * N + 1:
        raise ValueError(f"Unexpected CSV format in {path}")
    for i, row in enumerate(csv.reader(lines[1:])):
        validate(row, i)
    n = (len(lines) - 1) // 3
    return n, "\n".join(lines[: 1 + 3 * n]) + "\n" if n else ""


def run(path, resume=False):
    if path.exists() and not resume:
        raise FileExistsError(f"Choose a new path or specify --resume for {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    offset, prefix = inspect(path) if path.exists() else (0, "")
    if offset == N:
        if path.read_text() != prefix:
            raise ValueError("Trailing incomplete data after all cases")
        print(f"{N} complete cases already present in {path}")
        return
    inputs = dict(cases=suite(), goals=requests().tolist(), offset=offset)
    if not (ROOT / "web/node_modules/@mujoco/mujoco/package.json").is_file():
        raise FileNotFoundError("Run npm ci in web/ first")
    with path.open("wb") as stream:
        stream.write(prefix.encode())
        stream.flush()
        subprocess.run(
            ["node", str(ROOT / "web/check-engine.mjs")],
            input=json.dumps(inputs, allow_nan=False).encode(),
            stdout=stream,
            check=True,
        )
    done, _ = inspect(path)
    if done != N:
        raise RuntimeError(f"Only {done} of {N} cases completed")
    print(f"{done} complete cases saved to {path}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/browser.csv"))
    p.add_argument("--resume", action="store_true")
    args = p.parse_args()
    run(args.out, args.resume)
