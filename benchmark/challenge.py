"""Generate encoder-only challenges, then grade JSONL actions in fresh MuJoCo forks.

The policy can run on a different computer. The grader never imports or runs
participant code. Share probes.jsonl alone, keeping the seed and release
receipts with the evaluator until predictions have been submitted.
"""

import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import secrets

import numpy as np
from cases import requests, suite
from simulate import Case, Experiment, Reader, Regrasp, require

VERSION = 1


def fixtures(count, seed, distribution):
    # Independent streams for materials, the two outside requests and ticket order.
    case_seed, goal_seed, key_seed = np.random.SeedSequence(seed).spawn(3)
    cases = suite(distribution, n=count, seed=case_seed)
    goals = requests(count, seed=goal_seed)
    keys = np.random.default_rng(key_seed)
    return [
        (keys.bytes(12).hex(), Case(**cases[i]), goals[i].tolist()) for i in keys.permutation(count)
    ]


def public_row(ticket, test, goals):
    return dict(ticket=ticket, lane=int(test.carton.lane), ticks=test.ticks.tolist(), goals_N=goals)


def compact(obj):
    return json.dumps(obj, allow_nan=False, separators=(",", ":"))


def encode_line(row):
    return (compact(row) + "\n").encode()


def generate(directory, count=8, seed=None, distribution="full"):
    require(1 <= count <= 1024, "Use 1 through 1,024 cartons")
    seed = secrets.randbits(64) if seed is None else seed
    require(0 <= seed < 2**64, "Use a nonnegative seed smaller than 2**64")
    require(distribution in ("full", "withheld"), "Invalid distribution")
    keys = fixtures(count, seed, distribution)
    require(len({x[0] for x in keys}) == count, "Duplicate tickets")
    directory.mkdir(exist_ok=False, parents=True)
    reader, robot = Reader(), Regrasp()
    receipts = {}
    for_export = hashlib.sha256()
    with (directory / "probes.jsonl").open("xb") as f:
        for ticket, case, goals in keys:
            test = Experiment.probe(case, reader, robot)
            line = encode_line(public_row(ticket, test, goals))
            receipts[ticket] = test.fingerprint
            f.write(line)
            for_export.update(line)
    spec = dict(
        version=VERSION,
        seed=seed,
        distribution=distribution,
        count=count,
        probes_sha256=for_export.hexdigest(),
        release_sha256=receipts,
    )
    (directory / "evaluator.json").write_text(json.dumps(spec, indent=2) + "\n")
    return spec


def no_duplicates(pairs):
    result = {}
    for k, v in pairs:
        require(k not in result, "Duplicate JSON field")
        result[k] = v
    return result


def numeric(value):
    return type(value) in (float, int) and (value == 0 or 5 <= value <= 56) and math.isfinite(value)


def parse_actions(path, tickets):
    """Reject missing or extra tickets, nonfinite actions, booleans and duplicate keys."""
    answers = {}
    with path.open("rb") as f:
        while True:
            line = f.readline(2049)
            if not line:
                break
            require(len(line) <= 2048, "Expected one short JSON action per line")
            row = json.loads(line, object_pairs_hook=no_duplicates)
            require(
                isinstance(row, dict) and set(row) == {"ticket", "grip_mrad", "goals_mrad"},
                "Wrong action fields",
            )
            ticket = row["ticket"]
            require(
                isinstance(ticket, str) and ticket in tickets and ticket not in answers,
                "Unknown or repeated ticket",
            )
            pair = row["goals_mrad"]
            require(
                type(pair) is list and len(pair) == 2, "Provide two commands for the force requests"
            )
            values = [row["grip_mrad"], *pair]
            require(all(numeric(v) for v in values), "Use 0 for decline or a closure of 5–56 mrad")
            answers[ticket] = [float(v) for v in values]
    require(set(answers) == set(tickets), "An action is required for every probe")
    return answers


def summarize(rows):
    n = len(rows)
    require(n > 0, "No scored cartons")
    simple = Counter()
    force = Counter()
    attempted = hits = both = unsafe = 0
    for result in rows:
        basic, first, second = result["branches"]
        simple[basic["outcome"]] += 1
        force.update([first["outcome"], second["outcome"]])
        unsafe += int(not result["probe_ok"])
        attempted += int(bool(first["command_mrad"] and second["command_mrad"]))
        hits += int(first["hit"]) + int(second["hit"])
        both += int(first["hit"] and second["hit"])
    return dict(
        cartons=n,
        unsafe_probes=unsafe,
        intact=simple["intact"],
        ordinary=dict(sorted(simple.items())),
        both_attempted=attempted,
        goals_hit=hits,
        both_hit=both,
        force_outcomes=dict(sorted(force.items())),
    )


def evaluate(directory, answers_path):
    spec = json.loads((directory / "evaluator.json").read_text())
    require(spec["version"] == VERSION and 1 <= spec["count"] <= 1024, "Invalid evaluator receipt")
    probes = directory / "probes.jsonl"
    require(
        hashlib.sha256(probes.read_bytes()).hexdigest() == spec["probes_sha256"],
        "Probe file changed",
    )
    fixtures_list = fixtures(spec["count"], spec["seed"], spec["distribution"])
    keys = set(x[0] for x in fixtures_list)
    require(keys == set(spec["release_sha256"]), "Inconsistent tickets")
    answers = parse_actions(answers_path, keys)
    # All actions have been read and fixed before any scoring simulation runs.
    scored = []
    reader, robot = Reader(), Regrasp()
    with probes.open("rb") as original:
        for ticket, case, goals in fixtures_list:
            test = Experiment.probe(case, reader, robot)
            require(
                test.fingerprint == spec["release_sha256"][ticket],
                "Release mismatch. Generate and grade on the same simulation build.",
            )
            require(
                encode_line(public_row(ticket, test, goals)) == original.readline(),
                "Probe mismatch",
            )
            pick, f0, f1 = answers[ticket]
            result = test.execute(
                [("grip", pick, None), ("force0", f0, goals[0]), ("force1", f1, goals[1])]
            )
            # Suppress the reference model's predictions for these outside actions.
            branches = [
                {k: v for k, v in r.items() if not k.startswith("predicted_")}
                for r in result["branches"]
            ]
            scored.append(
                dict(
                    ticket=ticket,
                    release_sha256=test.fingerprint,
                    probe_ok=result["probe_ok"],
                    probe_wall_mm=result["probe_wall_mm"],
                    branches=branches,
                )
            )
        require(not original.read(1), "Unexpected extra probe")
    return dict(
        version=VERSION, probes_sha256=spec["probes_sha256"], summary=summarize(scored), rows=scored
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="command", required=True)
    make = modes.add_parser("make", help="Save the input file and a separate evaluator receipt.")
    make.add_argument("--out", type=Path, required=True)
    make.add_argument("--seed", type=int)
    make.add_argument("--count", type=int, default=8)
    make.add_argument("--distribution", choices=["full", "withheld"], default="full")
    grade = modes.add_parser(
        "grade", help="Evaluate submitted commands without executing participant code."
    )
    grade.add_argument("directory", type=Path)
    grade.add_argument("answers", type=Path)
    grade.add_argument("--out", type=Path, help="New JSON report with outcome for every branch")
    a = parser.parse_args()
    try:
        if a.command == "make":
            info = generate(a.out, a.count, a.seed, a.distribution)
            print(f"Wrote {info['count']} probes. Share {a.out / 'probes.jsonl'} only.")
        else:
            if a.out is not None and a.out.exists():
                raise ValueError("Choose a new report path")
            report = evaluate(a.directory, a.answers)
            if a.out is not None:
                a.out.parent.mkdir(exist_ok=True, parents=True)
                with a.out.open("x") as f:
                    json.dump(report, f, indent=2, allow_nan=False)
                    f.write("\n")
            print(json.dumps(report["summary"], indent=2))
    except (OSError, ValueError, KeyError) as err:
        parser.error(str(err))


if __name__ == "__main__":
    main()
