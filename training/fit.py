"""Train the Squeeze models from the bundled calibration experiments."""

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
RELEASE = HERE.parent / "Squeeze" / "results"
sys.path.insert(0, str(RELEASE.parent / "source"))


def check_data(data=HERE / "data", stage="all"):
    digests = json.loads((data / "sha256.json").read_text())
    required = []
    if stage in ("all", "observer"):
        required.append("band-ramps.npz")
    if stage in ("all", "models"):
        required.extend(["band-input.npz", "edge-input.npz", "stroke-input.npz"])
    for name in required:
        local = data / name
        expected = digests.get(name)
        with np.load(local, allow_pickle=False) as d:
            n = len(
                d["data"]
                if name == "band-ramps.npz"
                else d["labels"]
                if name == "edge-input.npz"
                else d["cases"]
                if name == "band-input.npz"
                else d["y"]
            )
            if n != (3200 if name == "band-ramps.npz" else 2400):
                raise ValueError(f"{name} is incomplete. Use the full collection without --limit.")
        if hashlib.sha256(local.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Check the calibration data in {local}")


def compare(folder):
    report = {}
    for name in ("band-observer", "stroke-world", "gentle", "steady"):
        if not (folder / f"{name}.npz").exists():
            continue
        with (
            np.load(folder / f"{name}.npz", allow_pickle=False) as actual,
            np.load(RELEASE / f"{name}.npz", allow_pickle=False) as frozen,
        ):
            if set(actual.files) != set(frozen.files):
                raise ValueError(f"Weight keys differ for {name}")
            changed, largest = [], 0.0
            for k in frozen.files:
                a, b = actual[k], frozen[k]
                if a.shape != b.shape or a.dtype != b.dtype:
                    raise ValueError(f"Shape or dtype mismatch in {name}/{k}")
                if not np.array_equal(a, b):
                    changed.append(k)
                if a.dtype.kind == "f":
                    largest = max(largest, float(abs(a - b).max()))
            report[name] = dict(
                arrays=len(frozen.files), changed=changed, max_abs_difference=largest
            )
    if (folder / "menus.json").is_file():
        f = HERE.parent / "benchmark/menus.json"
        report["same_menus"] = json.loads(f.read_text()) == json.loads(
            (folder / "menus.json").read_text()
        )
    if not report:
        raise ValueError("No fitted weights found")
    return report


def fit(folder, stage, threads, data=HERE / "data"):
    if not 1 <= threads <= 128:
        raise ValueError("Choose a positive thread count")
    if folder.resolve() in (RELEASE.resolve(), (HERE / "data").resolve(), data.resolve()):
        raise ValueError("Use a new run folder")
    check_data(data, stage)
    folder.mkdir(parents=True, exist_ok=True)
    names = []
    if stage in ("all", "observer"):
        names.extend(["band-observer.npz", "band-observer.csv"])
    if stage in ("all", "models"):
        names.extend(
            [
                "band-input.npz",
                "stroke-input.npz",
                "edge-input.npz",
                "stroke-world.npz",
                "gentle.npz",
                "gentle-labels.npz",
                "steady.npz",
                "menus.json",
                "gentle-training.csv",
                "stroke-world-training.csv",
            ]
        )
    for name in names:
        if (folder / name).exists():
            raise FileExistsError(f"Choose another run folder, found {folder / name}")
    if stage in ("all", "observer"):
        from train import train

        train(
            data / "band-ramps.npz",
            folder / "band-observer.npz",
            epochs=72,
            hidden=72,
            noise=0.26,
            threads=threads,
        )
    if stage in ("all", "models"):
        from train_stroke import fit as world
        from train_gentle import train as limits
        from calibrate import calibrate

        # The command interventions are paired with features of the original
        # observer. Keep the two stages separately reproducible across machines.
        for name in ("band-input.npz", "stroke-input.npz", "edge-input.npz"):
            shutil.copyfile(data / name, folder / name)
        world(folder, threads=threads)
        limits(folder, threads)
        calibrate(folder)
    return compare(folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=HERE / "data")
    parser.add_argument("--out", type=Path, default=Path("runs/fit"))
    parser.add_argument("--stage", choices=["all", "observer", "models", "compare"], default="all")
    parser.add_argument("--threads", type=int, default=2)
    a = parser.parse_args()
    result = compare(a.out) if a.stage == "compare" else fit(a.out, a.stage, a.threads, a.data)
    print(json.dumps(result, indent=2, allow_nan=False))
