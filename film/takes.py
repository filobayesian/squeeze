"""Resample the size challenge from physical logs at 24 frames per second.

The clock maps below slow down touch and free flight while allowing the arm to
travel faster. Every pose is an actual integration sample. A scene may have a
new camera, but the two grips for each carton always share one clock.
"""

import argparse
import json
import sys
from pathlib import Path
import mujoco as mj
import numpy as np

from arm_mesh import arm_mesh
from cartons import export
from art import ROOT, FPS

sys.path.insert(0, str(ROOT / "benchmark"))
from showcase import PARCELS, run
from simulate import Regrasp
from physics import shape


def clock(seconds, anchors):
    t, s = np.array(anchors).T
    if not (t[0] == 0 and t[-1] == seconds and np.all(np.diff(t) > 0) and np.all(np.diff(s) >= 0)):
        raise ValueError("Check storyboard clock")
    return np.interp(np.arange(round(FPS * seconds)) / FPS, t, s)


def plan():
    test = clock(
        6,
        [
            (0, 2.77),
            (0.85, 3.8),
            (1.6, 4.78),
            (2.62, 5.25),
            (3.25, 5.57),
            (4, 6.03),
            (4.85, 7.15),
            (5.5, 8.29),
            (6, 8.45),
        ],
    )
    transfer = clock(
        8,
        [
            (0, 10.22),
            (0.97, 11.44),
            (1.8, 13.07),
            (2.42, 14.4),
            (3.25, 14.94),
            (3.72, 15.3),
            (4.39, 15.83),
            (5.12, 16.46),
            (5.90, 17.41),
            (6.48, 18.19),
            (7.16, 19.28),
            (7.68, 20.72),
            (8, 20.86),
        ],
    )
    # Release of the short parcel lasts under 0.1 s. Retain the flight.
    drop = clock(
        5,
        [
            (0, 13.89),
            (0.6, 14.375),
            (1.5, 14.665),
            (1.94, 14.735),
            (2.34, 14.758),
            (3.31, 14.828),
            (3.73, 14.905),
            (4.39, 15.134),
            (5, 15.38),
        ],
    )
    dent = clock(
        5,
        [
            (0, 16.55),
            (0.78, 17.50),
            (1.42, 17.94),
            (1.94, 18.004),
            (2.68, 18.052),
            (3.28, 18.225),
            (3.90, 19.093),
            (4.65, 20.55),
            (5, 20.86),
        ],
    )
    # Match the end of the slow drop to a locked, two-pad view. Continue
    # both logged attempts until after the gripper withdraws.
    route = clock(
        2, [(0, drop[90]), (0.39, 15.41), (0.80, 16.34), (1.24, 17.96), (1.63, 18.93), (2, 20.86)]
    )
    items = {
        "blueGoal": ("short", "own", route),
        "blueStart": ("short", "swapped", route),
        "wide": ("tall", "probe", clock(3, [(0, 0.15), (2.4, 2.76), (3, 3.49)])),
        "blueDrop": ("short", "swapped", drop),
        "blueHold": ("short", "own", drop),
        "redDent": ("tall", "swapped", dent),
        "redSafe": ("tall", "own", dent),
        "blueHook": (
            "short",
            "swapped",
            clock(
                2.5,
                [
                    (0, 14.366),
                    (0.64, 14.675),
                    (0.89, 14.739),
                    (1.70, 14.825),
                    (1.95, 14.904),
                    (2.5, 15.37),
                ],
            ),
        ),
        "redHook": (
            "tall",
            "swapped",
            clock(
                2.5,
                [
                    (0, 17.05),
                    (0.39, 17.87),
                    (0.81, 18.006),
                    (1.38, 18.06),
                    (1.75, 18.65),
                    (2.32, 20.72),
                    (2.5, 20.86),
                ],
            ),
        ),
        "hero": ("tall", "own", np.array([15.49, 15.67, 15.84, 16.04, 16.18])),
    }
    for name, color in [("tall", "red"), ("short", "blue")]:
        items[color + "Test"] = (name, "probe", test)
        items[color + "Move"] = (name, "own", transfer)
    return items


def make(folder):
    folder.mkdir(exist_ok=True, parents=True)
    records = folder / "runs"
    if not (records / "summary.json").is_file():
        records.mkdir(exist_ok=False)
        audit = run(records, True)
        (records / "summary.json").write_text(json.dumps(audit, indent=2, allow_nan=False) + "\n")
    reference = json.loads((records / "summary.json").read_text())
    export(folder, ROOT / "docs/assets")
    geoms = None
    for name, (dims, _) in PARCELS.items():
        st = Regrasp(dims=dims).st
        if geoms is None:
            # The robot and the table use the original Cyberwave meshes.
            # The package skins take the measured dimensions below.
            geoms = arm_mesh(folder, st.m)
        report = json.loads((records / name / "report.json").read_text())
        if report["release_sha256"] != reference["parcels"][name]["release_sha256"]:
            raise ValueError("Mismatched probe and release")
        for shot, (which, branch, seconds) in plan().items():
            if name != which:
                continue
            save_shot(folder, records / name, name, st, geoms, shot, branch, seconds)


def save_shot(folder, directory, name, st, geoms, shot, branch, seconds):
    m, d = st.m, st.data
    dims = PARCELS[name][0]
    with np.load(directory / (branch + ".npz"), allow_pickle=False) as data:
        q, normal, flags = data["q"], data["normal"], data["contact"]
    k = np.rint(seconds / st.dt).astype(int) - 1
    if k.min() < 0 or k.max() >= len(q):
        raise ValueError("Shot extends beyond the source log")
    poses = []
    for j in k:
        d.qpos[:] = q[j]
        mj.mj_fwdPosition(m, d)
        poses.append(np.column_stack([d.geom_xpos[geoms], d.geom_xmat[geoms]]))
    center, bottom, _, tilt, wall = shape(q, st, 0)
    rows = dict(
        package=name,
        branch=branch,
        dimensions=dims,
        steps=(k + 1).tolist(),
        time_s=((k + 1) * st.dt).tolist(),
        mm=wall[k].tolist(),
        peak=np.maximum.accumulate(wall)[k].tolist(),
        z=bottom[k].tolist(),
        y=center[k, 1].tolist(),
        angle=tilt[k].tolist(),
        flags=flags[k].tolist(),
        load=[float(normal[max(j - 24, 0) : j + 1].mean()) for j in k],
    )
    np.savez(folder / (shot + ".npz"), poses=np.stack(poses))
    (folder / (shot + ".json")).write_text(json.dumps(rows, allow_nan=False))
    print(name, branch, shot, len(k))


def wall_takes(folder):
    """Prepare a separate 24-second comparison from audited wall pickups."""
    from walls import run as run_walls

    records = folder / "walls"
    if not (records / "summary.json").is_file():
        run_walls(records, True)
    summary = json.loads((records / "summary.json").read_text())
    rows = summary["changed"]["branches"]
    for row, expected in zip(
        [*summary["original"]["branches"], *rows], ["intact", "dented", "intact"], strict=True
    ):
        if (
            row["outcome"] != expected
            or len(row["steps"]) != 4
            or any(s["outcome"] != expected for s in row["steps"])
        ):
            raise ValueError("Check the wall runs before filming")
    if not rows[0]["steps"][0]["dent_on_dock"]:
        raise ValueError("Expected wall limit with both pad and gripper contact")
    st = Regrasp(dims=PARCELS["tall"][0]).st
    geoms = arm_mesh(folder, st.m)
    test = clock(
        5,
        [
            (0, 2.77),
            (0.6, 3.8),
            (1.3, 4.78),
            (2.2, 5.25),
            (2.75, 5.57),
            (3.4, 6.03),
            (4.1, 7.15),
            (4.8, 8.29),
            (5, 8.45),
        ],
    )
    transfer = plan()["redMove"][2][::2]
    crossing = clock(
        4,
        [
            (0, 10.22),
            (0.65, 11.44),
            (1.32, 13.07),
            (1.96, 14.4),
            (2.72, 15.2),
            (3.25, 15.85),
            (4, 16.9),
        ],
    )
    with np.load(records / "changed" / "old.npz", allow_pickle=False) as data:
        damage = np.flatnonzero(shape(data["q"], st, 0)[-1] >= 1)
        contact = (damage[0] + 1) * st.dt
    landing = clock(
        5,
        [
            (0, 16.9),
            (0.6, contact - 0.45),
            (1.35, contact - 0.1),
            (2, contact - 0.028),
            (2.82, contact + 0.038),
            (3.42, contact + 0.25),
            (4.35, 19.65),
            (4.8, 20.86),
            (5, 20.86),
        ],
    )
    shots = [
        ("wallBeforeMove", "original", "old", transfer),
        ("wallStrongTest", "original", "probe", test),
        ("wallWeakTest", "changed", "probe", test),
        ("wallOldTrip", "changed", "old", crossing),
        ("wallNewTrip", "changed", "new", crossing),
        ("wallOldDent", "changed", "old", landing),
        ("wallNewDent", "changed", "new", landing),
    ]
    for shot, variant, branch, seconds in shots:
        directory = records / variant
        if (
            json.loads((directory / "report.json").read_text())["release_sha256"]
            != summary[variant]["release_sha256"]
        ):
            raise ValueError("Unexpected wall release")
        save_shot(folder, directory, "tall", st, geoms, shot, branch, seconds)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--walls", action="store_true", help="Also resample the wall demonstration")
    args = p.parse_args()
    make(args.folder)
    if args.walls:
        wall_takes(args.folder)
