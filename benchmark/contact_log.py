"""Export small, time-aligned 100 Hz logs of all four pickups in the film."""

import argparse
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from simulate import run_film

COLUMNS = (
    "time_s",
    "pan_rad",
    "lift_rad",
    "elbow_rad",
    "wrist_flex_rad",
    "wrist_roll_rad",
    "jaw_rad",
    "jaw_command_rad",
    "shell_command",
    "shell_actuation",
    "fixed_pad_N",
    "moving_pad_N",
    "wall_mm",
    "max_wall_mm",
    "contact_mask",
    "carton_x_m",
    "carton_y_m",
    "carton_z_m",
)


def sample(path):
    with np.load(path, allow_pickle=False) as t:
        n = len(t["q"])
        if n % 5 or np.any(t["u"][:, 6]) or np.any(t["actuator"][:, 6]):
            raise ValueError("Check clock or unexpected carton actuation")
        q = t["q"][4::5]
        forces = t["normal"].reshape(-1, 5, 2).mean(axis=1)
        wall = t["q"][:, 13].reshape(-1, 5) * 1000
        flags = np.bitwise_or.reduce(t["contact"].reshape(-1, 5), axis=1)
        y = np.column_stack(
            [
                np.arange(1, n // 5 + 1) * 0.01,
                q[:, :6],
                t["u"][4::5, 5:7],
                t["actuator"][4::5, 6],
                forces,
                wall[:, -1],
                wall.max(axis=1),
                flags,
                q[:, 6:9],
            ]
        )
    if y.shape[1] != len(COLUMNS) or not np.isfinite(y).all():
        raise ValueError("Invalid trace")
    return y


def generate(folder):
    folder.mkdir(parents=True, exist_ok=False)
    with TemporaryDirectory() as temp:
        path = Path(temp)
        result = run_film(path)
        for letter, row in zip("AB", result, strict=True):
            for branch in row["branches"]:
                policy = branch["policy"]
                trace = sample(path / letter / (policy + ".npz"))
                if not np.isclose(trace[:, 13].max(), branch["wall_mm"]):
                    raise ValueError("Peak wall measurement disagrees with score")
                with (folder / f"{letter}-{policy}.csv.gz").open("xb") as f:
                    with gzip.GzipFile(filename="", fileobj=f, mode="w", mtime=0) as g:
                        np.savetxt(
                            g,
                            trace,
                            fmt="%.9g",
                            delimiter=",",
                            header=",".join(COLUMNS),
                            comments="",
                        )
        (folder / "report.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/contact"))
    args = p.parse_args()
    generate(args.out)
