"""Test the browser's timing estimator on the sensor model's held-out episodes.

Use one interior 50-sample window per episode with five preceding samples
for causal delays. Only the jaw count, target count and current are read.
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
GROUPS = ("observations", "transitions", "pulses")


def check(folder):
    windows = []
    sizes = {}
    for name in GROUPS:
        with np.load(folder / f"{name}.npz", allow_pickle=False) as data:
            # 13 evaluator columns precede six encoders, six targets, two currents.
            assert len(data["columns"]) == 13 and data["history"].shape[1] == 27
            motors = data["history"][:, [18, 24, 26]]
            lengths = data["lengths"]
        sizes[name] = 0
        for i, episode in enumerate(np.split(motors, np.cumsum(lengths)[:-1])):
            if i % 7 != 2 or len(episode) < 60:
                continue
            start = 5 + (i * 683 + 217) % (len(episode) - 54)
            samples = episode[start - 5 : start + 50]
            assert samples.shape == (55, 3) and np.array_equal(samples, np.round(samples))
            windows.append(samples.astype(int).tolist())
            sizes[name] += 1
    response = subprocess.run(
        ["node", str(ROOT / "web/check-timing.mjs")],
        input=json.dumps(windows),
        check=True,
        text=True,
        capture_output=True,
    )
    return {"held_out_by_group": sizes, **json.loads(response.stdout)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=ROOT / "runs/motor")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    report = check(args.data)
    if args.out:
        args.out.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    for condition, counts in report["tests"].items():
        print(condition, {key: counts[key] for key in ("correct", "wrong", "uncertain")})
