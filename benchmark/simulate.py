"""Run a new probe, lock a decision and execute alternative pickups in MuJoCo.

No account, network access, GPU or physical robot is needed. The default
experiment swaps the commands chosen independently for the original fixed-size
pair. See showcase.py for the printed packages.
"""

import argparse
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import mujoco as mj
import numpy as np

HERE = Path(__file__).resolve().parent
KIT = HERE.parent / "Squeeze"
sys.path[:0] = [str(HERE / "sim"), str(KIT / "source")]

from cases import DOMAIN, N, requests, suite
from engine import Case, TICK
from fixed import FixedJaw
from physics import digest, state
from reader import ENTRY
from regrasp import Regrasp
from what_if import Reader

MENUS = json.loads((HERE / "menus.json").read_text())
INTEGRATION = mj.mjtState.mjSTATE_INTEGRATION
TOLERANCE_N = 0.10


def require(test, message):
    if not test:
        raise ValueError(message)


def validate(c):
    for key, (lo, hi) in zip(
        ("grams", "mu", "strength", "dx", "dy", "yaw"),
        (*DOMAIN, (-1.3, 1.3), (-0.45, 0.45), (-0.65, 0.65)),
        strict=True,
    ):
        require(lo <= getattr(c, key) <= hi, f"{key} must be between {lo} and {hi}")
    require(type(c.lane) is int and c.lane in (0, 1), "Use lane 0 or 1")


def round_stop(f):
    ref = ENTRY + 0.003
    return (ref - np.rint((ref - 0.001 * f) / TICK) * TICK) * 1000 if f else 0.0


def preset(curve, levels, f, goal=None):
    if not f:
        return 0.0
    m = np.asarray(levels)
    inside = m[(m >= curve.low) & (m <= curve.high)]
    if not len(inside):
        return float(m[np.argmin(abs(m - f))])
    if goal is None:
        return float(inside[np.argmin(abs(inside - f))])
    predicted = curve.model(inside - curve.probe)[:, 5]
    return float(inside[np.argmin(abs(predicted - goal))])


def actions(choice, curve, *, goals=(), controls=False, alternatives=()):
    """All decisions are made from the probe features, before looking at outcomes."""
    u = choice["closure_mrad"]
    commands = [("steady", u, None)]
    if controls:
        commands += [
            ("menu", preset(curve, MENUS["delivery"], u), None),
            ("whole", round_stop(u), None),
        ]
    for j, f in enumerate(alternatives):
        require(5 <= f <= 56, "Use closure from 5 through 56 mrad")
        commands.append((f"alternative{j}", f, None))
    for j, goal in enumerate(goals):
        require(math.isfinite(goal) and goal > 0, "Force targets must be positive and finite")
        exact = curve.invert(goal).chosen
        commands.append((f"target{j}", exact, goal))
        if controls:
            for rule in ("eight", "relative"):
                levels = np.asarray(MENUS["force"][rule])
                if rule == "relative":
                    levels = levels + curve.probe
                commands.append((f"{rule}{j}", preset(curve, levels, exact, goal), goal))
            commands.append((f"whole{j}", round_stop(exact), goal))
    return commands


def inspect_trace(trace, st):
    if (
        trace.u[:, st.unused].any()
        or trace.actuator[:, st.unused].any()
        or st.data.xfrc_applied.any()
        or st.data.qfrc_applied.any()
        or st.m.neq != 0
        or not np.isfinite(trace.q).all()
    ):
        raise RuntimeError("Unexpected object actuation, constraint or invalid state")


@dataclass
class Experiment:
    robot: Regrasp
    carton: Case
    ticks: np.ndarray
    choice: dict
    curve: object
    release: np.ndarray
    fingerprint: str

    @classmethod
    def probe(cls, c, reader=None, robot=None, weights=KIT / "results"):
        validate(c)
        robot = robot or Regrasp()
        reader = reader or Reader(weights)
        robot.touch(c, encoder=weights / "band-observer.npz")
        require(robot.sensing.blind, "Test lift must use encoder feedback only")
        inspect_trace(robot.probe, robot.st)
        ticks = np.rint(np.asarray(robot.sensing.obs[:280]) / TICK).astype(np.int16)
        # This is the entire decision interface. Material, trial id and trace
        # stay on the simulator side of the experiment.
        choice, curve = reader.plan(ticks, int(c.lane))
        st = robot.st
        release = state(st.m, st.data, INTEGRATION)
        return cls(robot, c, ticks, choice, curve, release, digest(st.m, st.data))

    def execute(self, commands, out=None):
        w = self.robot
        st = w.st
        safe = bool(w.clear and w.first["safe"])
        report = dict(
            carton=vars(self.carton),
            probe_ok=safe,
            probe_wall_mm=float(w.first["dent"]),
            release_sha256=self.fingerprint,
            choice=self.choice,
            branches=[],
        )
        if out is not None:
            out.mkdir(parents=True, exist_ok=False)
            np.savetxt(out / "ticks.csv", self.ticks, fmt="%d", delimiter=",")
            np.savez_compressed(out / "probe.npz", release=self.release, **w.probe.export())
        # Lock every point forecast before the first alternative is executed.
        for label, f, goal in commands:
            require(label.isalnum() and (f == 0 or 5 <= f <= 56), "Invalid branch")
            x = self.curve
            estimate = x.evaluate(f) if f and x.grid[0] <= f <= x.grid[-1] else None
            report["branches"].append(
                dict(
                    policy=label,
                    command_mrad=float(f),
                    target_N=goal,
                    predicted_N=estimate.force if estimate else None,
                    predicted_wall_mm=estimate.wall if estimate else None,
                    predicted_bridge_mm=estimate.bridge if estimate else None,
                )
            )
        for branch in report["branches"]:
            f = branch["command_mrad"]
            if f:
                mj.mj_setState(st.m, st.data, self.release, INTEGRATION)
                if digest(st.m, st.data) != self.fingerprint:
                    raise RuntimeError("Release state was not fully restored")
                result, _, trace, control = w.pick(f, FixedJaw)
                inspect_trace(trace, st)
                require(control.blind, "Delivery controller must not see contact force")
                require(
                    np.array_equal(trace.q[: len(w.probe.q)], w.probe.q), "Probe prefix changed"
                )
                branch.update(
                    outcome=result["reason"],
                    carry_N=float(result["mean_normal"]),
                    wall_mm=float(result["dent"]),
                    bridge_mm=float(result["mid"]),
                )
                if out is not None:
                    np.savez_compressed(out / (branch["policy"] + ".npz"), **trace.export())
            else:
                branch.update(
                    outcome="returned" if safe else "bad probe",
                    carry_N=0.0,
                    wall_mm=report["probe_wall_mm"],
                    bridge_mm=None,
                )
            if branch["target_N"] is not None:
                error = abs(branch["carry_N"] - branch["target_N"])
                branch["hit"] = bool(branch["outcome"] == "intact" and error <= TOLERANCE_N)
        if out is not None:
            (out / "report.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
        return report


def run_film(out=None, *, weights=KIT / "results"):
    # The two robots keep independent plant state. Both decisions are locked
    # before either world executes a delivery, then exchanged symmetrically.
    spec = json.loads((HERE / "film.json").read_text())
    pair = [Experiment.probe(Case(**c), weights=weights) for c in spec]
    results = []
    for i, test in enumerate(pair):
        own = test.choice["closure_mrad"]
        swap = pair[1 - i].choice["closure_mrad"]
        folder = out / ("AB"[i]) if out is not None else None
        results.append(test.execute([("steady", own, None), ("swap", swap, None)], folder))
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--film", action="store_true", help="Recompute both cartons from the video")
    source.add_argument(
        "--trial",
        type=int,
        help="Full-range trial, 1 to 1024 as displayed on the site, with its two requests",
    )
    source.add_argument("--withheld", type=int, help="Withheld trial, 1 to 1024")
    source.add_argument("--seed", type=int, help="Draw a fresh carton from the full domain")
    source.add_argument("--carton", type=float, nargs=3, metavar=("GRAMS", "FRICTION", "WALL_N"))
    parser.add_argument("--lane", type=int, choices=[0, 1], help="Pickup side for a custom carton")
    parser.add_argument("--goals", type=float, nargs="+", help="External requests in N per finger")
    parser.add_argument(
        "--at", type=float, nargs="+", help="Additional actual interventions in mrad"
    )
    parser.add_argument(
        "--controls", action="store_true", help="Also run the eight-stop and rounded baselines"
    )
    parser.add_argument(
        "--out", type=Path, help="New directory for sensor, contact and actuator logs"
    )
    parser.add_argument(
        "--weights",
        type=Path,
        default=KIT / "results",
        help="Directory holding the four observer and controller weight files. Baseline menus remain fixed.",
    )
    args = parser.parse_args()
    for name in ("band-observer", "stroke-world", "gentle", "steady"):
        if not (args.weights / f"{name}.npz").is_file():
            parser.error(f"Missing {name}.npz in --weights")
    if args.out is not None and args.out.exists():
        parser.error("Choose a new --out directory")
    if args.lane is not None and args.carton is None:
        parser.error("--lane requires --carton")
    goals = args.goals
    try:
        if args.trial is not None or args.withheld is not None:
            name, i = (
                ("full", args.trial) if args.trial is not None else ("withheld", args.withheld)
            )
            require(1 <= i <= N, "Use a trial number from 1 to 1024")
            i -= 1
            c = Case(**suite(name)[i])
            if name == "full" and goals is None:
                goals = requests()[i].tolist()
        elif args.carton is not None:
            c = Case(*args.carton, lane=args.lane or 0)
        elif args.seed is not None:
            c = Case(**suite(n=1, seed=args.seed)[0])
        else:
            require(
                not (args.goals or args.at or args.controls),
                "Choose --trial, --withheld, --carton or --seed for custom branches",
            )
            print(json.dumps(run_film(args.out, weights=args.weights), indent=2, allow_nan=False))
            return
        test = Experiment.probe(c, weights=args.weights)
        locked = actions(
            test.choice,
            test.curve,
            goals=goals or (),
            controls=args.controls,
            alternatives=args.at or (),
        )
        print(json.dumps(test.execute(locked, args.out), indent=2, allow_nan=False))
    except (ValueError, FileExistsError) as err:
        parser.error(str(err))


if __name__ == "__main__":
    main()
