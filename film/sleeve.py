"""A scored paper wrap for the physical base, two downward slides and lid.

The wrap is a visual aid. It is never a contact surface. Each end elevation
comes directly from one of the rigid parts. Between them there are diagonal
creases carrying the original apple print. This is not a paper stress solver.
"""

import argparse
import sys
import json
from pathlib import Path
import numpy as np

from art import ROOT
from cartons import atlas

sys.path.insert(0, str(ROOT / "benchmark"))
from export_web import packed
from folding import DIMS, LAW

BASE, TRAVEL = LAW["base_mm"], LAW["travel_mm"]
FULL = DIMS[2]
SPAN = (FULL - BASE) / 2


def vertices():
    # Coordinates are local mm with the carton body origin as the reference.
    # Lay the ink flat in the undeformed sheet's UV space. Each wall has a
    # non-uniform mesh, dense at the corners and scored seams.
    faces = []
    pos = []
    uvs = []
    half = np.array(DIMS) * 0.5

    def grid(radius):
        x = np.r_[
            0,
            0.18,
            0.38,
            0.67,
            np.linspace(1, 2 * radius - 1, 31),
            2 * radius - np.array([0.67, 0.38, 0.18, 0]),
        ]
        return x / radius - 1

    x, y = map(grid, half[:2])
    levels = np.r_[0, 0.18, 0.39, 0.65, 1, 3, 5, 6.5, 8, 9.1, 9.55, 9.9, 10]
    # Put nearby rows at each fold to give the paper a small bevel.
    for j in range(2):
        steps = np.r_[
            0.07,
            0.15,
            0.238,
            0.25,
            0.262,
            0.345,
            0.407,
            0.488,
            0.5,
            0.512,
            0.59,
            0.664,
            0.738,
            0.75,
            0.762,
            0.855,
            0.94,
            0.986,
            1,
        ]
        levels = np.r_[levels, BASE + SPAN * (steps + j)]
    levels = np.unique(np.r_[levels, FULL - 0.57, FULL - 0.14])
    z = levels / half[2] - 1
    for f, (aa, bb) in enumerate([(y, z), (y, z), (x, z), (x, z), (y, x), (y, x)]):
        u, v = np.meshgrid(aa, bb)
        u, v = u.ravel(), v.ravel()
        s = np.ones(len(u))
        row = ((s, u, v), (-s, -u, v), (u, -s, v), (-u, s, v), (-v, u, s), (v, u, -s))[
            f
        ]
        offset = sum(len(p) for p in pos)
        pos.append(np.column_stack(row))
        p = 9 / 864
        uvs.append(
            np.column_stack(
                (
                    (f % 3 + 0.5 + (0.5 - p) * u) / 3,
                    1 - (f // 3 + 0.5 - (0.5 - p) * v) / 2,
                )
            )
        )
        for j in range(len(bb) - 1):
            for i in range(len(aa) - 1):
                k = offset + j * len(aa) + i
                faces.extend(
                    [[k, k + 1, k + len(aa) + 1], [k, k + len(aa) + 1, k + len(aa)]]
                )
    box = np.concatenate(pos)
    x, y, z = box.T
    z0 = (z + 1) * half[2]
    band = np.clip((BASE - z0) / 2.75, 0, 1)
    wall = LAW["width_mm"] / 2
    radius = 0.51

    def ease(t):
        k = np.clip(t, 0, 1)
        return k * k * (3 - 2 * k)

    # The upper ribs are narrower than the grip band. Smaller taper near
    # the seam keeps the simulated lid and printed rim at exactly the same z.
    extent = np.stack(
        [x * 0 + half[0], wall + ease(band) * (half[1] - wall), z * 0 + half[2]], axis=1
    )
    pre = box * extent
    inner = np.clip(pre, -extent + radius, extent - radius)
    delta = pre - inner
    shape = inner + radius * delta / np.linalg.norm(delta, axis=1, keepdims=True)
    # Slanted rows across each panel avoid visually compressing the graphics
    # as a single texture. Keep height monotone, including near full travel.
    stages = []
    for j in range(2):
        h = np.clip((z0 - BASE) / SPAN - j, 0, 1)
        shift = (0.052 * (y * (-1) ** j + 0.58 * x) - 0.028 * (1 - abs(y))) * np.sin(
            np.pi * h
        )
        shape[:, 2] += SPAN * shift
        stages.append(h + shift)
    # A thin folded seam running across the printed lid.
    shape[:, 2] -= ease((z0 - FULL + 1.1) / 1.1) * 0.19 * ease((abs(y) - 0.075) / 0.09)
    close = np.zeros_like(box)
    close[:, 1] = -ease(band) * (y + 1) * 0.5

    def encode(arr):
        return np.round(arr, 6).tolist()

    result = dict(
        pos=encode(shape),
        uv=encode(np.concatenate(uvs)),
        faces=faces,
        close=encode(close),
        dims=list(DIMS),
        travel=TRAVEL,
        crease=0.32,
    )
    for j in range(2):
        h = np.clip((z0 - BASE) / SPAN - j, 0, 1)
        pleat = np.interp(h, [0, 0.25, 0.50, 0.75, 1], [0.0, 1.0, -0.24, 0.88, 0.0])
        amplitude = abs(pleat)
        edge = 1 - np.minimum(1, abs(y))
        ripple = np.clip(1 - abs(y - 0.40 - 0.23 * x) / 0.50, 0, 1)
        finger = 1 - abs(x)
        bend = np.zeros_like(box)
        # Fold along X. The faces under the fingers tuck inward along Y.
        sign = 1 if j else -1
        bend[:, 0] = (
            x * pleat * (4.8 + 0.58 * sign * y + 0.45 * x + 1.1 * edge - 0.98 * ripple)
        )
        bend[:, 1] = -y * amplitude * (0.7 + 2.55 * finger) - 0.55 * sign * pleat * x
        bend[:, 2] = amplitude * (0.09 * np.sin(4 * y + 2 * x) + 0.07 * sign * x)
        drop = np.zeros_like(box)
        drop[:, 2] = -TRAVEL * stages[j]
        result["drop" + str(j)] = encode(drop)
        result["bend" + str(j)] = encode(bend)
    result["keys"] = ["close", "drop0", "drop1", "bend0", "bend1"]
    return result


def export(folder, assets):
    folder.mkdir(exist_ok=True, parents=True)
    data = vertices()
    (folder / "cartons.json").write_text(
        json.dumps(dict(packages=dict(tall=data)), separators=(",", ":"))
    )
    # Same six printed panels as the unscored carton, with their original UVs.
    atlas("tall", (24, 22, 51), folder).save(folder / "tall.png", optimize=True)
    packed(assets / "sleeve-mesh.pack", data)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("folder", type=Path)
    args = cli.parse_args()
    export(args.folder, ROOT / "docs/assets")
