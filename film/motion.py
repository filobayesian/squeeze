"""Convert MuJoCo joint logs to camera-ready poses, keeping the original contacts."""

from pathlib import Path
import argparse
import json
import sys
import mujoco as mj
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from simulate import Case, Experiment, actions, run_film
from twins import design
from cases import requests, suite

FPS = 24
VISUAL = 2
SCENE = ROOT / "benchmark/scene/mujoco_scene.xml"


def collect(folder):
    run_film(folder / "film")
    block = design()[1]["cases"]
    pair = [Experiment.probe(Case(**block[i])) for i in [0, 2]]
    for i, test in enumerate(pair):
        a, b = [pair[j].choice["closure_mrad"] for j in (i, 1 - i)]
        test.execute([("steady", a, None), ("swap", b, None)], folder / "pair5" / "AB"[i])
    test = Experiment.probe(Case(**suite()[196]))
    test.execute(actions(test.choice, test.curve, goals=requests()[196]), folder / "web-197")


def failure(folder):
    test = Experiment.probe(Case(150.0, 0.60, 1.8))
    test.execute([("loose", 19.83, None), ("firm", 22.32, None)], folder / "failure")


def build(folder, out, *, bonus=False):
    out.mkdir(exist_ok=True, parents=True)
    spec = mj.MjModel.from_xml_path(str(SCENE))
    data = mj.MjData(spec)
    geoms = [i for i in range(spec.ngeom) if spec.geom_group[i] == VISUAL and i != 70]
    parts = {}
    meta = []
    for i in geoms:
        typ = int(spec.geom_type[i])
        if typ == mj.mjtGeom.mjGEOM_MESH:
            j = spec.geom_dataid[i]
            name = spec.mesh(j).name
            offset = spec.mesh_vertadr[j]
            parts[name + "_v"] = spec.mesh_vert[offset : offset + spec.mesh_vertnum[j]].astype(
                np.float32
            )
            offset = spec.mesh_faceadr[j]
            parts[name + "_f"] = spec.mesh_face[offset : offset + spec.mesh_facenum[j]]
            meta.append([i, name, []])
        elif typ == mj.mjtGeom.mjGEOM_BOX:
            meta.append([i, "box", (spec.geom_size[i] * 2).tolist()])
        else:
            raise ValueError(f"Unknown visual geometry {i}")
    np.savez(out / "mesh.npz", **parts)
    (out / "mesh.json").write_text(json.dumps(meta))
    shots = {
        "intro": ("film/B", "steady", 4, [0, 0.25, 0.72, 1], [14.12, 14.95, 16.18, 17.42]),
        "testA": ("film/A", "probe", 5, [0, 0.25, 0.74, 1], [2.43, 4.0, 6.4, 8.35]),
        "testB": ("film/B", "probe", 5, [0, 0.25, 0.74, 1], [2.43, 4.0, 6.4, 8.35]),
    }
    for i, letter in enumerate("AB"):
        shots["own" + letter] = (
            "film/" + letter,
            "steady",
            7,
            [0, 0.13, 0.34, 0.57, 0.84, 1],
            [10.23, 11.67, 14.35, 16.5, 19.1, 20.80],
        )
        # Spend extra screen time on first loss of contact.
        shots["swap" + letter] = (
            "film/" + letter,
            "swap",
            7,
            [0, 0.19, 0.32, 0.49, 0.63, 0.79, 1],
            [10.26, 13.2, 14.68, 15.10, 16.49, 19.08, 20.8],
        )
        shots["friction" + letter] = (
            "pair5/A",
            ["steady", "swap"][i],
            7,
            [0, 0.15, 0.3, 0.49, 0.64, 0.85, 1],
            [10.3, 12.76, 14.59, 15.2, 16.61, 19.06, 20.8],
        )
        shots["goal" + letter] = (
            "web-197",
            "target" + str(i),
            6,
            [0, 0.21, 0.35, 0.64, 0.88, 1],
            [10.35, 13.5, 14.64, 16.78, 19.15, 20.81],
        )
    if bonus:
        shots = {
            "tip" + letter: (
                "failure",
                policy,
                10,
                [0, 0.12, 0.22, 0.29, 0.35, 0.42, 0.49, 0.59, 0.65, 0.73, 0.81, 0.89, 0.95, 1],
                [
                    11.55,
                    14.18,
                    15.10,
                    15.58,
                    15.84,
                    16.04,
                    16.15,
                    16.30,
                    16.52,
                    17.42,
                    18.42,
                    19.05,
                    19.62,
                    20.84,
                ],
            )
            for letter, policy in zip("AB", ["loose", "firm"], strict=True)
        }
    for shot, (path, stem, dur, x, t) in shots.items():
        src = folder / path
        info = json.loads((src / "report.json").read_text())
        with np.load(src / (stem + ".npz"), allow_pickle=False) as d:
            q = d["q"]
            normal = d["normal"]
            flags = d["contact"]
        seconds = np.interp(np.linspace(0, 1, dur * FPS), x, t)
        k = np.clip(np.rint(seconds / spec.opt.timestep).astype(int) - 1, 0, len(q) - 1)
        poses = []
        for j in k:
            data.qpos[:] = q[j]
            mj.mj_fwdPosition(spec, data)
            poses.append(np.concatenate([data.geom_xpos[geoms], data.geom_xmat[geoms]], axis=1))
        # Poses use the nearest actual integration sample. A short trailing
        # average makes the instantaneous per-finger load legible on screen.
        load = np.asarray([normal[max(0, j - 24) : j + 1].mean() for j in k])
        trace = dict(
            time_s=seconds.tolist(),
            normal_N=load.tolist(),
            peak_wall_mm=(1000 * np.maximum.accumulate(q[:, 13])[k]).tolist(),
            tilt_deg=np.degrees(
                np.arccos(np.clip(1 - 2 * (q[k, 10] ** 2 + q[k, 11] ** 2), -1, 1))
            ).tolist(),
            bits=flags[k].tolist(),
            peak_pad_N=np.maximum.accumulate(normal.max(axis=1))[k].tolist(),
            encoder=np.rint(q[k, 5] * 4096 / (2 * np.pi)).astype(int).tolist(),
            info=info,
            branch=stem,
        )
        np.savez(out / (shot + ".npz"), poses=np.stack(poses))
        (out / (shot + ".json")).write_text(json.dumps(trace, allow_nan=False))
        print(shot, len(k))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/film"))
    p.add_argument("--logs", type=Path, help="Use existing log directory")
    p.add_argument(
        "--failure", action="store_true", help="Render inputs for the counterexample only"
    )
    args = p.parse_args()
    logs = args.logs or args.out / "runs"
    if args.logs is None:
        (failure if args.failure else collect)(logs)
    build(logs, args.out, bonus=args.failure)
