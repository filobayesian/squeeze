"""Audit one 15-command sweep at shorter simulator steps, holding all commands fixed.

This isolates sensitivity of the second pickup. The original 2 ms probe and its
entire integration state are shared. Do not mix these results with the benchmark.
"""

import argparse
import json
from pathlib import Path

import mujoco as mj
import numpy as np
from simulate import Case, Experiment, INTEGRATION, digest, inspect_trace
from instrument import DOCK, PADS
from physics import shape


def run(factors=(1, 2, 4, 8)):
    test = Experiment.probe(Case(150.0, 0.60, 1.80))
    low, high = test.choice["query_range_mrad"]
    bounds = [np.ceil(100 * low), np.floor(100 * high)]
    schedule = np.floor(np.linspace(*bounds, 15) + 0.5) / 100
    assert (schedule[6], schedule[8]) == (19.83, 22.32)
    robot = test.robot
    st, meter = robot.st, robot.world.meters[0]
    m, d = st.m, st.data
    original = st.dt
    results = []
    for value in schedule:
        mj.mj_setState(m, d, test.release, INTEGRATION)
        baseline, _, trace, _ = robot.pick(float(value))
        inspect_trace(trace, st)
        skip = len(robot.probe.u)
        u = trace.u[skip:]
        series = []
        try:
            for n in factors:
                st.dt = m.opt.timestep = original / n
                mj.mj_setState(m, d, test.release, INTEGRATION)
                assert digest(m, d) == test.fingerprint
                replay = meter.run(d, np.repeat(u, n, axis=0))
                inspect_trace(replay, st)
                assert np.array_equal(replay.u[::n], u)
                if n == 1 and not np.array_equal(replay.q, trace.q[skip:]):
                    raise ValueError("Commands failed to reproduce the original trajectory")
                _, _, _, tilt, wall = shape(replay.q, st, 0)
                hit = np.flatnonzero(wall >= 1)
                spike = replay.normal.max() > 20 or replay.depth.max() > 2
                first = int(hit[0]) if hit.size else -1
                tip = np.flatnonzero(tilt > 45)
                trapped = bool(
                    first >= 0 and replay.contact[first] & DOCK and replay.contact[first] & PADS
                )
                series.append(
                    dict(
                        dt_ms=1000 * st.dt,
                        peak_tilt_deg=float(tilt.max()),
                        peak_wall_mm=max(float(wall.max()), float(robot.first["dent"])),
                        peak_pad_N=float(replay.normal.max()),
                        max_penetration_mm=float(replay.depth.max()),
                        contact_spike=bool(spike),
                        tipped=bool(len(tip)),
                        dent=bool(hit.size),
                        tipped_before_limit=bool(len(tip) and first > tip[0]),
                        dock_and_finger_at_limit=trapped,
                    )
                )
        finally:
            st.dt = m.opt.timestep = original
        results.append(dict(closure_mrad=float(value), baseline=baseline["reason"], steps=series))
        print(
            f"{value:5.2f}",
            " ".join(f"{r['peak_tilt_deg']:4.0f}° {r['peak_wall_mm']:5.2f} mm" for r in series),
            flush=True,
        )
    return dict(
        scope="One selected carton, same 2 ms probe and zero-order-held post-release controls. No replanning.",
        carton=vars(test.carton),
        release_sha256=test.fingerprint,
        runs=results,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("runs/resolution.json"))
    args = parser.parse_args()
    args.out.parent.mkdir(exist_ok=True, parents=True)
    args.out.write_text(json.dumps(run(), indent=2, allow_nan=False) + "\n")
