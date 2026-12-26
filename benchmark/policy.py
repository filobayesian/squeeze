"""Tiny policy adapter. Reads only the public probe file and writes JSON actions.

Replace choose() to try your own model, with the same input and output types.
The constant baseline needs only Python. The reference inference needs NumPy.
"""

import argparse
from functools import lru_cache
import json
from pathlib import Path
import sys


@lru_cache(maxsize=1)
def planner():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Squeeze/source"))
    from what_if import Reader

    return Reader()


def choose(ticks, lane, goals_N, mode):
    if mode == "constant":
        return 23.0, [23.0, 23.0]

    import numpy as np

    grip, curve = planner().plan(np.asarray(ticks, dtype=np.int16), lane)
    return float(grip["closure_mrad"]), [float(curve.invert(f).chosen) for f in goals_N]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("constant", "reference"), default="reference")
    args = parser.parse_args()
    for line in sys.stdin:
        row = json.loads(line)
        grip, goals = choose(row["ticks"], row["lane"], row["goals_N"], args.mode)
        print(
            json.dumps(
                dict(ticket=row["ticket"], grip_mrad=grip, goals_mrad=goals), allow_nan=False
            )
        )


if __name__ == "__main__":
    main()
