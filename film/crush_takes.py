"""Convert audited 500 Hz sleeve rollouts to Blender camera takes.

Run benchmark/crush.py first. These shots only select measured samples.
The proof of collapse comes from the two passive slide coordinates.
"""

import argparse
import json
from pathlib import Path
import sys
import mujoco as mj
import numpy as np

from art import ROOT
from arm_mesh import arm_mesh
from takes import clock
from sleeve import export

sys.path.insert(0, str(ROOT / "benchmark"))
from folding import DT, Rollout, Sleeve, Regrasp
from crush import run


def shots():
    # Film seconds → seconds since the start of this branch. No joints are
    # interpolated. The fast event is played at 1/12 speed between 3.51–3.76.
    pinch = clock(
        5,
        [
            (0, 1.81),
            (0.55, 2.38),
            (1, 3.3),
            (1.35, 3.51),
            (4.35, 3.76),
            (4.7, 4.52),
            (5, 5.32),
        ],
    )
    trip = clock(
        4,
        [
            (0, 5.32),
            (0.73, 7.93),
            (1.17, 8.52),
            (2.32, 9.43),
            (2.79, 10.97),
            (3.25, 12.12),
            (3.52, 12.58),
            (4, 14.01),
        ],
    )
    original = clock(
        4,
        [
            (0, 1.85),
            (0.6, 3.55),
            (1.17, 7.45),
            (1.59, 8.51),
            (2.26, 9.38),
            (2.84, 11.82),
            (3.3, 12.61),
            (3.8, 14.01),
            (4, 14.01),
        ],
    )
    test = clock(
        4,
        [
            (0, 2.74),
            (0.66, 4.4),
            (1.12, 4.91),
            (1.95, 5.43),
            (2.58, 5.79),
            (3.11, 6.32),
            (4, 8.45),
        ],
    )
    return [
        ("crushOriginal", "original", "old", original),
        ("crushBeforeTest", "original", "probe", test),
        ("crushAfterTest", "changed", "probe", test),
        ("crushOld", "changed", "old", pinch),
        ("crushNew", "changed", "new", pinch),
        ("crushOldRoute", "changed", "old", trip),
        ("crushNewRoute", "changed", "new", trip),
        ("crushWhite", "changed", "old", np.array([14.01])),
        ("crushGreen", "changed", "new", np.array([14.01])),
    ]


def prepare(folder):
    folder.mkdir(exist_ok=True, parents=True)
    records = folder / "runs"
    path = records / "summary.json"
    if not path.is_file():
        run(records)
    result = json.loads(path.read_text())
    for arm, trial, outcome in [
        ("original", "old", "intact"),
        ("changed", "old", "crushed"),
        ("changed", "new", "intact"),
    ]:
        steps = result[arm][trial]["steps"]
        if len(steps) != 4 or any(k["outcome"] != outcome for k in steps):
            raise ValueError("Confirm all four integration rates before rendering.")
    export(folder, ROOT / "docs/assets")
    # Keep the original material table used by render.py. The new collision
    # ribs have no render geometry. Resolve offsets against the simulated model.
    ref = Regrasp().st.m
    geoms = arm_mesh(folder, ref)
    s = Sleeve()
    m, d = s.m, s.data
    indices = [n if n < 40 else n + 2 for n in geoms]
    for i, j in zip(geoms, indices):
        if (
            ref.body(ref.geom_bodyid[i]).name != m.body(m.geom_bodyid[j]).name
            or ref.geom_group[i] != m.geom_group[j]
        ):
            raise ValueError("Changed visual mesh mapping")
    for shot, version, branch, seconds in shots():
        with np.load(records / version / (branch + ".npz"), allow_pickle=False) as data:
            t = Rollout(**dict(data))
        steps = np.rint(seconds / DT).astype(int) - 1
        if steps.min() < 0 or steps.max() >= len(t.q):
            raise ValueError("Sample outside the simulation")
        poses = []
        body = []
        for i in steps:
            d.qpos[:] = t.q[i]
            mj.mj_fwdPosition(m, d)
            poses.append(np.column_stack([d.geom_xpos[indices], d.geom_xmat[indices]]))
            # The printed wrapper follows the MuJoCo body origin, not the
            # offset collision geom in the lower half of the carton.
            b = m.body("shell__case").id
            body.append(np.r_[d.xpos[b], d.xmat[b]])
        np.savez(folder / (shot + ".npz"), poses=np.stack(poses), body=np.stack(body))
        center, z, _, _ = t.envelope()
        info = dict(
            package="tall",
            version=version,
            branch=branch,
            time_s=((steps + 1) * DT).tolist(),
            mm=t.wall[steps].tolist(),
            peak=np.maximum.accumulate(t.wall)[steps].tolist(),
            slides=(t.q[steps, 14:16] * 1000).tolist(),
            height=t.heights[steps].tolist(),
            flags=t.contact[steps].tolist(),
            z=z[steps].tolist(),
            y=center[steps, 1].tolist(),
        )
        (folder / (shot + ".json")).write_text(json.dumps(info, allow_nan=False))
        print(shot, len(steps))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("folder", type=Path)
    prepare(cli.parse_args().folder)
