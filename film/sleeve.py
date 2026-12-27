"""Print the six panels on the measured triangular faces of a MuJoCo flex.

Use the same barycentric weights in Three.js and Blender. There is no
animation clock, slide, actuator or outcome label in the surface map.
"""

import argparse
from pathlib import Path
import sys
import json
import numpy as np
from art import ROOT
from cartons import atlas

sys.path.insert(0, str(ROOT / "benchmark"))
from export_web import packed
from folding import DIMS, RADIUS, Sleeve


def surface(p):
    """Exterior triangles, with normals facing away from the tetrahedra."""
    faces = {}
    nodes = p.v0
    for cell in p.m.flex_elem.reshape(-1, 4):
        for j in range(4):
            tri = np.delete(cell, j)
            a, b, c = nodes[tri]
            if np.dot(np.cross(b - a, c - a), nodes[cell[j]] - a) > 0:
                tri = tri[::-1]
            key = tuple(sorted(tri))
            faces[key] = None if key in faces else tri
    return np.stack([t for t in faces.values() if t is not None])


def vertices():
    p = Sleeve()
    tri = surface(p)
    v = (p.v0 - p.v0.mean(axis=0)) * 1000
    half = np.array(DIMS) / 2
    pos = []
    uvs = []
    faces = []

    def grid(radius):
        bevel = np.array([0, 0.24, 0.53, 0.9, 1.25, 1.5])
        return (
            np.r_[
                bevel, np.linspace(1.7, radius * 2 - 1.7, 21), radius * 2 - bevel[::-1]
            ]
            / radius
            - 1
        )

    x, y, z = map(grid, half)
    for f, (aa, bb) in enumerate([(y, z), (y, z), (x, z), (x, z), (y, x), (y, x)]):
        u, w = np.meshgrid(aa, bb)
        u, w = u.ravel(), w.ravel()
        s = np.ones(len(u))
        row = ((s, u, w), (-s, -u, w), (u, -s, w), (-u, s, w), (-w, u, s), (w, u, -s))[
            f
        ]
        offset = sum(len(a) for a in pos)
        pos.append(np.column_stack(row) * half)
        edge = 9 / 864
        uvs.append(
            np.column_stack(
                (
                    (f % 3 + 0.5 + (0.5 - edge) * u) / 3,
                    1 - (f // 3 + 0.5 - (0.5 - edge) * w) / 2,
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
    inner = np.clip(box, -half + RADIUS, half - RADIUS)
    delta = box - inner
    padding = RADIUS * delta / np.linalg.norm(delta, axis=1, keepdims=True)
    # Locate each point on an actual exterior triangle. Keep only the three
    # nonzero weights. Padding follows the local orientation after a tip.
    idx = np.zeros((len(inner), 3), int)
    weights = np.zeros_like(inner)
    for face in tri:
        a, b, c = v[face]
        two = (inner - a) @ np.linalg.pinv(np.stack([b - a, c - a]))
        w = np.column_stack([1 - two.sum(axis=1), two])
        use = (w.min(axis=1) >= -1e-8) & (
            np.linalg.norm(w @ v[face] - inner, axis=1) < 1e-8
        )
        weights[use] = w[use]
        idx[use] = face
    assert np.allclose(weights.sum(axis=1), 1)
    assert np.allclose((weights[:, :, None] * v[idx]).sum(axis=1), inner)
    return dict(
        pos=(inner + padding).round(5).tolist(),
        faces=faces,
        uv=np.concatenate(uvs).round(6).tolist(),
        index=idx.tolist(),
        weight=weights.round(8).tolist(),
        pad=padding.round(6).tolist(),
        surface=tri.tolist(),
        dims=list(DIMS),
        keys=[],
    )


def positions(spec, points):
    """Millimetres in world coordinates, directly from the contact mesh."""
    grid = points.reshape(2, 2, 3, 3)
    x = (grid[1] - grid[0]).mean(axis=(0, 1))
    y = (grid[:, 1] - grid[:, 0]).mean(axis=(0, 1))
    z = (grid[:, :, 2] - grid[:, :, 0]).mean(axis=(0, 1))
    basis = np.stack([x, y, z])
    basis /= np.linalg.norm(basis, axis=1, keepdims=True)
    return (points[spec["index"]] * np.array(spec["weight"])[:, :, None]).sum(
        axis=1
    ) + np.array(spec["pad"]) @ basis


def export(folder, assets):
    folder.mkdir(exist_ok=True, parents=True)
    data = vertices()
    (folder / "cartons.json").write_text(
        json.dumps(dict(packages=dict(tall=data)), separators=(",", ":"))
    )
    # Shared artwork from the two-parcel demonstration.
    atlas("tall", (24, 22, 51), folder).save(folder / "tall.png", optimize=True)
    packed(assets / "sleeve-mesh.pack", data)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("folder", type=Path)
    args = cli.parse_args()
    export(args.folder, ROOT / "docs/assets")
