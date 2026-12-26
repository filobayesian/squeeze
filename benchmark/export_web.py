"""Pack the portable Cyberwave export and the fixed arm paths for the browser.

This includes no film-specific state, trajectories, labels or policy decisions.
Only the open-loop reference motions, generated from the unloaded arm, are shared.
"""

import base64
import gzip
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path[:0] = [str(HERE / "sim"), str(ROOT / "Squeeze/source")]
from regrasp import Regrasp
from design import X, Y, MASS, SHAPE, FLOOR, BARRIER, DENT_LIMIT


def plain(value):
    if isinstance(value, np.ndarray):
        return value.tolist()
    return value.item()


def packed(path, obj):
    data = json.dumps(obj, separators=(",", ":"), allow_nan=False, default=plain).encode()
    path.write_bytes(gzip.compress(data, compresslevel=8, mtime=0))
    print(path.name, path.stat().st_size, "bytes")


def model():
    folder = ROOT / "Squeeze/results"

    def archive(stem):
        out = {}
        with np.load(folder / (stem + ".npz"), allow_pickle=False) as d:
            for k, v in d.items():
                if v.dtype.kind != "f":
                    continue
                v = np.ascontiguousarray(v, dtype=v.dtype.newbyteorder("<"))
                out[k] = dict(
                    bytes=base64.b64encode(v.tobytes()).decode("ascii"),
                    bits=v.dtype.itemsize * 8,
                    shape=v.shape,
                )
        return out

    with np.load(folder / "steady.npz", allow_pickle=False) as d:
        return dict(
            steadyOnly=True,
            reserve=float(d["reserve"]),
            observer=archive("band-observer"),
            jaw=archive("stroke-world"),
            gentle=archive("gentle"),
        )


def indexed_stl(data):
    """Preserve the binary STL exactly, including normals, vertex bits and face order."""
    count = int.from_bytes(data[80:84], "little")
    if len(data) != 84 + 50 * count or count == 0:
        raise ValueError("Invalid binary STL size")
    triangles = np.frombuffer(data, dtype=np.uint8, offset=84).reshape(count, 50)
    if np.any(triangles[:, 48:]):
        raise ValueError("Only STL meshes without triangle attributes are supported")

    # Treat a position as 12 opaque bytes to retain signed zero and the exact STL floats.
    # Assign IDs by first occurrence, then group bytes of equal significance for gzip.
    table = {}
    indices = [
        table.setdefault(bytes(position), len(table))
        for position in triangles[:, 12:48].reshape(-1, 12)
    ]
    if len(table) > 65536:
        raise ValueError("Mesh needs more than 16 bits per vertex reference")
    vertices = np.frombuffer(b"".join(table), dtype=np.uint8).reshape(-1, 12)
    faces = np.asarray(indices, dtype="<u2").view(np.uint8).reshape(-1, 6)

    def planes(a):
        return base64.b64encode(a.T.tobytes()).decode("ascii")

    return dict(
        header=base64.b64encode(data[:84]).decode("ascii"),
        normals=planes(triangles[:, :12]),
        vertices=planes(vertices),
        faces=planes(faces),
    )


def station():
    bench = Regrasp()
    st = bench.st

    def path(lib):
        fields = (
            "entry",
            "np",
            "nl",
            "start",
            "N",
            "turn",
            "finish",
            "cross",
            "letgo",
            "end_release",
        )
        data = {key: getattr(lib, key) for key in fields}
        for key in ["pre", "rise", "carry", "withdraw"]:
            # All six controls are piecewise constant for exactly five 2 ms integration steps.
            u = getattr(lib, key)
            assert np.array_equal(np.repeat(u[::5], 5, axis=0), u)
            data[key] = u[::5]
        return dict(
            data, forceStart=lib.np + lib.lift_t[3], forceEnd=lib.np + lib.nl + lib.post_t[1]
        )

    scene = HERE / "scene"
    return dict(
        xml=(scene / "mujoco_scene.xml").read_text(),
        assets={
            f.name: indexed_stl(f.read_bytes()) for f in sorted((scene / "assets").glob("*.stl"))
        },
        paths=[path(lib) for lib in bench.world.libraries],
        skip=bench.skip,
        x=X,
        y=Y,
        mass=MASS,
        dentLimit=DENT_LIMIT,
        dims=SHAPE[0],
        floor=FLOOR,
        barrier=BARRIER,
        flags=[m.flags for m in bench.world.meters],
        dt=st.dt,
        **{
            k: getattr(st, k)
            for k in ("cargo", "q", "ctrl", "unused", "pads", "dent", "slide_dof", "start", "geoms")
        },
    )


def matched_pairs():
    from twins import design

    # Positions and material settings only. No decisions or archived outcomes.
    return [[b["cases"][i] for i in (0, 7)] for b in design()]


if __name__ == "__main__":
    assets = ROOT / "docs/assets"
    packed(assets / "model.pack", model())
    packed(assets / "station.pack", station())
    packed(ROOT / "docs/twins/cases.pack", matched_pairs())
