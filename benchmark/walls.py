"""Selected wall-resistance demonstration. Separate from benchmark scoring."""

import argparse
import json
from pathlib import Path

from showcase import PARCELS, replay
from simulate import Case, Experiment, Regrasp, require

FRACTION = 0.82  # Same jawHigh rule as web/sense.mjs.
BEFORE = Case(150.0, 0.70, 4.5)
AFTER = Case(150.0, 0.70, 1.6)


def firm(choice):
    """Use only the encoder model's preferred range after a positive decision."""
    low, high = choice["low_mrad"], choice["high_mrad"]
    require(choice["closure_mrad"] > 0 and high > low, "No selected grip")
    return low + FRACTION * (high - low)


def run(folder=None, audit=False):
    """Change one property between probes. Restore one state for both replays."""
    dims, _ = PARCELS["tall"]
    tests = [Experiment.probe(case, robot=Regrasp(dims=dims)) for case in (BEFORE, AFTER)]
    require(all(t.robot.clear and t.robot.first["safe"] for t in tests), "Unsafe test lift")
    old, new = (firm(t.choice) for t in tests)
    trials = [
        ("original", tests[0], [("old", old, None)]),
        ("changed", tests[1], [("old", old, None), ("new", new, None)]),
    ]
    summary = dict(
        scope="One selected simulation. No contribution to benchmark scores.",
        dimensions_mm=dims,
        rule="jawHigh",
        fraction=FRACTION,
        notes="choice is the default model output. Each branch records the executed position.",
    )
    if folder is not None:
        folder.mkdir(parents=True, exist_ok=False)
    for name, test, branches in trials:
        report = test.execute(branches, folder / name if folder is not None else None)
        if audit:
            for branch in report["branches"]:
                branch["steps"] = replay(test, branch["command_mrad"], (1, 2, 4, 8))
        summary[name] = report
    if folder is not None:
        (folder / "summary.json").write_text(json.dumps(summary, indent=2, allow_nan=False) + "\n")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("runs/walls"))
    parser.add_argument("--audit", action="store_true", help="Replay at 2, 1, 0.5 and 0.25 ms")
    args = parser.parse_args()
    result = run(args.out, args.audit)
    for state in ("original", "changed"):
        for r in result[state]["branches"]:
            print(state, r["policy"], r["command_mrad"], r["outcome"], r["wall_mm"])
