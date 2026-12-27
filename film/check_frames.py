"""Verify the Blender render set and the timing of the two interventions.

Looks for missing frames, damaged frames and large areas of unlit geometry.
Run with the same folder as takes.py, after full-resolution rendering.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from PIL import Image


def inspect(job):
    file, dims, rgba = job
    try:
        with Image.open(file) as im:
            if im.size != dims or im.mode != ("RGBA" if rgba else "RGB"):
                return f"{file.name} has unexpected size or channels"
            mask = im.getchannel("A") if rgba else None
            hist = im.convert("L").histogram(mask=mask)
            if sum(hist[:10]) > 0.01 * sum(hist):
                return f"{file.name} contains unlit geometry"
            if sum(hist) < 5000 or max(hist) > 0.90 * sum(hist):
                return f"{file.name} looks blank"
    except (OSError, ValueError) as e:
        return f"{file.name} could not decode ({e})"
    return None


def jobs(base):
    for name in [
        "redHook",
        "blueHook",
        "redTest",
        "blueTest",
        "redMove",
        "blueMove",
        "blueHold",
        "blueGoal",
        "blueStart",
        "blueDrop",
        "redSafe",
        "redDent",
        "wide",
        "hero",
        "tallPack",
        "shortPack",
    ]:
        dims, count, alpha = (850, 610), 120, False
        if name.endswith("Hook"):
            dims, count = (1060, 900), 60
        elif name.endswith("Test"):
            count = 144
        elif name.endswith("Move"):
            count = 192
        elif name in ("blueGoal", "blueStart"):
            count = 48
        elif name == "wide":
            dims, count = (1100, 900), 72
        elif name == "hero":
            dims, count, alpha = (1800, 1550), 5, True
        elif name.endswith("Pack"):
            dims, count, alpha = (840, 812), 96, True
        for i in range(count):
            yield base / "renders" / f"{name}-{i:04d}.png", dims, alpha


def wall_jobs(base):
    for name in [
        "wallBeforeMove",
        "wallStrongTest",
        "wallWeakTest",
        "wallOldTrip",
        "wallNewTrip",
        "wallOldDent",
        "wallNewDent",
    ]:
        count = 96 if name.endswith(("Move", "Trip")) else 120
        for i in range(count):
            yield base / "renders" / f"{name}-{i:04d}.png", (850, 610), False


def check_walls(base):
    def data(name):
        return json.loads((base / (name + ".json")).read_text())

    report = json.loads((base / "walls/summary.json").read_text())
    old, new = report["changed"]["branches"]
    baseline = report["original"]["branches"][0]
    if (
        old["command_mrad"] != baseline["command_mrad"]
        or old["command_mrad"] <= new["command_mrad"]
    ):
        raise ValueError("Check which grip was reused")
    for a, b in [
        ("wallOldDent", "wallNewDent"),
        ("wallOldTrip", "wallNewTrip"),
        ("wallStrongTest", "wallWeakTest"),
    ]:
        if data(a)["steps"] != data(b)["steps"]:
            raise ValueError("Paired cameras must share one clock")
    for key, run in [("wallBeforeMove", baseline), ("wallOldDent", old), ("wallNewDent", new)]:
        last = data(key)
        if abs(last["peak"][-1] - run["wall_mm"]) > 0.001 or last["y"][-1] < 60:
            raise ValueError(f"{key} does not match the recorded landing")
    if not new["wall_mm"] < 1 <= old["wall_mm"] or not old["steps"][0]["dent_on_dock"]:
        raise ValueError("Expected a dent on the pad under only the old grip")


def validate(base, walls=False):
    checks = list(jobs(base))
    if walls:
        check_walls(base)
        checks.extend(wall_jobs(base))
    with ThreadPoolExecutor(2) as pool:
        errors = [x for x in pool.map(inspect, checks) if x]
    if errors:
        raise ValueError("\n".join(errors))

    def data(n):
        return json.loads((base / (n + ".json")).read_text())

    for normal, swap in [
        ("blueHold", "blueDrop"),
        ("blueGoal", "blueStart"),
        ("redSafe", "redDent"),
    ]:
        a, b = data(normal), data(swap)
        if a["package"] != b["package"] or a["steps"] != b["steps"]:
            raise ValueError("Both comparisons must use a common clock")
    if min(data("blueHold")["z"][-10:]) < 40 or max(data("blueDrop")["z"][-10:]) > 1:
        raise ValueError("Unexpected parcel result")
    if min(data("blueGoal")["y"][-6:]) < 60 or max(data("blueStart")["y"][-6:]) > -60:
        raise ValueError("Wrong side of the divider in the final shot")
    if data("blueGoal")["steps"][0] != data("blueHold")["steps"][90]:
        raise ValueError("The fixed camera cut moved the parcel in time")
    if not max(data("redSafe")["peak"]) < 1 <= max(data("redDent")["peak"]):
        raise ValueError("Unexpected wall result")
    print(f"Verified {len(checks)} full-resolution frames and synchronized comparisons.")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--walls", action="store_true", help="Include the wall-only demonstration")
    args = p.parse_args()
    validate(args.folder, args.walls)
