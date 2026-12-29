"""Passive register sampling for an already managed SO-101 follower bus.

No serial port, configuration or movement commands here. Run this module
as a CLI to inspect a local JSON Lines file. Raw hardware readings must be
calibrated independently of the synthetic current bins in the simulation.
"""

import argparse
import json
import statistics
import time
from itertools import pairwise
from numbers import Integral
from pathlib import Path

JOINTS = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper")
CHANNELS = ("elbow_flex", "gripper")


def _counts(values, names):
    if set(values) != set(names) or not all(
        type(values[j]) is not bool and isinstance(values[j], Integral) for j in names
    ):
        raise ValueError("Expected one raw integer per requested motor")
    return {j: int(values[j]) for j in names}


def read_motors(bus, *, clock=time.monotonic_ns):
    """Call once from the owner of the bus. Keep the three read times separate."""

    def read(register, names):
        result = bus.sync_read(register, list(names), normalize=False)
        return _counts(result, names)

    started = clock()
    target = read("Goal_Position", JOINTS)
    t_goal = clock()
    position = read("Present_Position", JOINTS)
    t_encoder = clock()
    current = read("Present_Current", CHANNELS)
    t_current = clock()
    return {
        "times_ns": [started, t_goal, t_encoder, t_current],
        "target": target,
        "position": position,
        "current": current,
    }


def inspect(samples):
    """Describe transport timing and excitation without inferring refresh or slip."""
    stamps = []
    reads = []
    counts = {name: [] for name in CHANNELS}
    for sample in samples:
        times = sample["times_ns"]
        if (
            len(times) != 4
            or not all(type(x) is int for x in times)
            or times != sorted(times)
            or (stamps and (times[0] < stamps[-1] or times[-1] <= stamps[-1]))
        ):
            raise ValueError("Expected sequential register reads on one monotonic clock")
        _counts(sample["target"], JOINTS)
        _counts(sample["position"], JOINTS)
        current = _counts(sample["current"], CHANNELS)
        stamps.append(times[-1])
        reads.append((times[-1] - times[0]) / 1e6)
        for key, readings in counts.items():
            readings.append(current[key])
    if len(stamps) < 2:
        raise ValueError("Need at least two samples")
    dt = [(b - a) / 1e6 for a, b in pairwise(stamps)]
    return {
        "packets": len(stamps),
        "mean_poll_hz": 1000 / statistics.mean(dt),
        "median_interval_ms": statistics.median(dt),
        "intervals_over_10ms": sum(t > 10 for t in dt),
        "longest_gap_ms": max(dt),
        "median_three_reads_ms": statistics.median(reads),
        "raw_current": {
            name: {
                "minimum": min(values),
                "maximum": max(values),
                "distinct": len(set(values)),
                "unchanged_pairs": sum(a == b for a, b in pairwise(values)),
            }
            for name, values in counts.items()
        },
        "note": "Polling measures host timing. Equal register values can also mean steady effort. This does not establish sensor refresh, current units or slip accuracy.",
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("jsonl", type=Path)
    args = p.parse_args()
    with args.jsonl.open() as file:
        print(json.dumps(inspect(json.loads(s) for s in file if s.strip()), indent=2))
