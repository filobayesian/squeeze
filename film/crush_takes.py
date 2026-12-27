"""Select logged 1 kHz arm and native MuJoCo flex poses for Blender.

Run benchmark/crush.py first. The print is mapped onto the same surface
triangles used in the live comparison, at the exact same simulator steps.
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
from sleeve import export, positions

sys.path.insert(0, str(ROOT / "benchmark"))
from folding import Rollout, Sleeve, Regrasp
from crush import run


def shots():
    # Film seconds -> branch seconds. The renderer does no interpolation.
    pinch = clock(5, [(0, 1.9), (0.7, 2.55), (3.97, 4.93), (4.36, 5.3), (5, 6.37)])
    trip = clock(
        4,
        [
            (0, 6.37),
            (0.71, 9.84),
            (1.17, 10.96),
            (2.31, 11.93),
            (2.79, 13.45),
            (3.29, 14.56),
            (3.52, 15.05),
            (4, 16.509),
        ],
    )
    original = clock(
        4,
        [
            (0, 1.85),
            (0.6, 3.58),
            (1.17, 9.97),
            (1.59, 11.03),
            (2.26, 11.9),
            (2.84, 14.34),
            (3.3, 15.13),
            (3.8, 16.509),
            (4, 16.509),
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
            (4, 8.449),
        ],
    )
    return [
        ("crushOriginal", "original", "old", original),
        ("crushBeforeTest", "original", "probe", test),
        ("crushAfterTest", "changed", "probe", test),
        ("crushOld", "changed", "old", pinch),
        ("crushNew", "changed", "new", pinch),
        ("crushEarly", "changed", "early", pinch),
        ("crushOldRoute", "changed", "old", trip),
        ("crushNewRoute", "changed", "new", trip),
        ("crushWhite", "changed", "old", np.array([16.509])),
        ("crushGreen", "changed", "new", np.array([16.509])),
        ("crushEarlyEnd", "changed", "early", np.array([16.509])),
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
    spec = json.loads((folder / "cartons.json").read_text())["packages"]["tall"]
    for k in ("index", "weight", "pad"):
        spec[k] = np.asarray(spec[k])
    # Preserve the shared SO-101 visual asset IDs. Hidden rigid shell meshes
    # 36 and 38 are replaced by the free flex. Its nodes have no geoms.
    ref = Regrasp().st.m
    geoms = arm_mesh(folder, ref)
    s = Sleeve()
    m, d = s.m, s.data
    indices = [n if n < 36 else 0 if n in (36, 38) else n - 4 for n in geoms]
    for i, j in zip(geoms, indices):
        if i in (36, 38):
            continue
        if (
            ref.body(ref.geom_bodyid[i]).name != m.body(m.geom_bodyid[j]).name
            or ref.geom_group[i] != m.geom_group[j]
        ):
            raise ValueError("Changed visual mesh mapping")
    for shot, version, branch, seconds in shots():
        with np.load(records / version / (branch + ".npz"), allow_pickle=False) as data:
            t = Rollout(**dict(data))
        steps = np.rint(seconds / t.dt).astype(int)
        if steps.min() < 0 or steps.max() >= len(t.q):
            raise ValueError("Sample outside the simulation")
        poses = []
        printed = []
        for i in steps:
            d.qpos[:] = t.q[i]
            mj.mj_fwdPosition(m, d)
            poses.append(np.column_stack([d.geom_xpos[indices], d.geom_xmat[indices]]))
            if not np.allclose(d.flexvert_xpos * 1000, t.vertices[i], atol=1e-6):
                raise ValueError("Surface and contact logs out of sync")
            printed.append(positions(spec, t.vertices[i]))
        np.savez(
            folder / (shot + ".npz"),
            poses=np.stack(poses),
            printed=np.array(printed, dtype=np.float32),
        )
        center, z, _, _ = t.envelope()
        info = dict(
            package="tall",
            version=version,
            branch=branch,
            time_s=(steps * t.dt).tolist(),
            pinch=t.pinch[steps].tolist(),
            normal=t.normal[steps].tolist(),
            width=t.width[steps].tolist(),
            peak=np.maximum.accumulate(t.pinch)[steps].tolist(),
            set_mm=t.wall[steps].tolist(),
            opened_s=float(t.opening * 0.01) if t.opening >= 0 else None,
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
