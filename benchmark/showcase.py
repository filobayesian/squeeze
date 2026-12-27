"""Run the filmed size challenge with the frozen encoder-only controller.

These examples were selected for visibility after testing. They are separate
from the constant-shape benchmark and its matched friction experiment.
"""

import argparse
import gzip
import json
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco as mj
import numpy as np

from simulate import Case, Experiment, Regrasp, INTEGRATION, digest, inspect_trace
from friction_steps import grade
from physics import shape
from plant import XML, resize_shell
from instrument import DOCK, SOURCE, PADS

ROOT = Path(__file__).resolve().parents[1]
# Length, grip width and height in mm. Each shell keeps the same 22 mm span
# between the fingers. The actual simulated size, mass and inertia change.
PARCELS = {
    "tall": ((24, 22, 51), Case(150.0, 0.60, 1.80)),
    "short": ((44, 22, 34), Case(75.0, 0.30, 4.50)),
}


def specimens():
    return [dict(id=name, dims=list(dims), **vars(case)) for name, (dims, case) in PARCELS.items()]


def package_scenes():
    """Standalone, relative-path MJCF for the exact same browser pickups."""
    out = []
    for row in specimens():
        root = ET.parse(XML)
        resize_shell(root, row["dims"])
        if root.find("compiler").get("assetdir") != "assets":
            raise ValueError("Expected relative mesh paths")
        out.append({**row, "xml": ET.tostring(root.getroot(), encoding="unicode")})
    return out


def export(path):
    path.parent.mkdir(exist_ok=True, parents=True)
    data = json.dumps(package_scenes(), separators=(",", ":"), allow_nan=False).encode()
    path.write_bytes(gzip.compress(data, mtime=0))


def motion_stats(q, contact, normal, st):
    """Distances come from the simulated envelope, including its sliding wall."""
    _, bottom, _, tilt, wall = shape(q, st, 0)
    unsupported = (normal.max(axis=1) < 0.01) & ((contact & (DOCK | SOURCE | PADS)) == 0)
    i = np.flatnonzero(wall >= 1)
    return dict(
        lift_mm=float(bottom.max()),
        airborne_without_grip_mm=float(bottom[unsupported].max(initial=0.0)),
        peak_wall_mm=float(wall.max()),
        final_wall_mm=float(wall[-1]),
        tilt_deg=float(tilt.max()),
        dent_on_dock=bool(i.size and (contact[i[0]] & DOCK) and (contact[i[0]] & PADS)),
    )


def replay(test, cmd, factors):
    """Subdivide the same post-probe commands, preserving the original probe."""
    robot = test.robot
    st, meter = robot.st, robot.world.meters[robot.lane]
    m, d = st.m, st.data
    original = st.dt
    mj.mj_setState(m, d, test.release, INTEGRATION)
    base, _, trace, ctrl = robot.pick(cmd)
    inspect_trace(trace, st)
    start = len(robot.probe.q)
    u = trace.u[start:]
    if not ctrl.blind or not np.array_equal(u[::5].repeat(5, axis=0), u):
        raise ValueError("Invalid motor commands")
    rows = []
    try:
        for n in factors:
            st.dt = m.opt.timestep = original / n
            mj.mj_setState(m, d, test.release, INTEGRATION)
            if digest(m, d) != test.fingerprint:
                raise ValueError("Release changed")
            post = meter.run(d, np.repeat(u, n, axis=0))
            inspect_trace(post, st)
            r = grade(test, post, ctrl.policy.opening, n)
            if n == 1 and (
                not np.array_equal(post.q, trace.q[start:]) or r["reason"] != base["reason"]
            ):
                raise ValueError("Default trajectory failed to reproduce")
            rows.append(
                dict(
                    dt_ms=1000 * st.dt,
                    outcome=r["reason"],
                    carry_N=r["mean_normal"],
                    wall_mm=r["dent"],
                    peak_pad_N=float(post.normal.max()),
                    max_penetration_mm=float(post.depth.max()),
                    **motion_stats(post.q, post.contact, post.normal, st),
                )
            )
    finally:
        st.dt = m.opt.timestep = original
    return rows


def run(folder, audit=False):
    # Plan both grips before any of the four pickups. Each planner gets only
    # its own trial's 280 six-encoder readings and pickup side.
    tests = [Experiment.probe(case, robot=Regrasp(dims=dims)) for dims, case in PARCELS.values()]
    commands = [t.choice["closure_mrad"] for t in tests]
    if not all(commands) or not all(t.robot.clear and t.robot.first["safe"] for t in tests):
        raise ValueError("A featured grip was declined or a test lift was unsafe")
    output = dict(
        scope="Two selected examples with different sizes. No contribution to benchmark scores.",
        solver="The first probe is shared. Each finer step replays the original motor commands.",
        inputs=specimens(),
        parcels={},
    )
    for i, (name, test) in enumerate(zip(PARCELS, tests, strict=True)):
        own, other = commands[i], commands[1 - i]
        branches = [("own", own, None), ("swapped", other, None)]
        target = folder / name if folder is not None else None
        info = test.execute(branches, target)
        result = dict(
            release_sha256=test.fingerprint,
            probe_mm=float(test.robot.first["height"]),
            probe_wall_mm=info["probe_wall_mm"],
            choice=test.choice,
            runs={},
        )
        for b in info["branches"]:
            row = dict(b)
            if audit:
                row["steps"] = replay(test, b["command_mrad"], (1, 2, 4, 8))
            result["runs"][b["policy"]] = row
        output["parcels"][name] = result
    return output


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/showcase"))
    p.add_argument("--audit", action="store_true", help="Repeat pickups at 2, 1, 0.5 and 0.25 ms")
    p.add_argument("--export", type=Path, help="Only export the two browser physics scenes")
    args = p.parse_args()
    if args.export:
        export(args.export)
        raise SystemExit(0)
    args.out.mkdir(exist_ok=False, parents=True)
    data = run(args.out, args.audit)
    (args.out / "summary.json").write_text(json.dumps(data, indent=2, allow_nan=False) + "\n")
    for name, p in data["parcels"].items():
        for k, r in p["runs"].items():
            print(
                name,
                k,
                round(r["command_mrad"], 4),
                "mrad",
                r["outcome"],
                round(r["wall_mm"], 4),
                "mm",
            )
