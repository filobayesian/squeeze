"""Policy exchange, physical replay and score integrity tests."""

import hashlib
import json
from pathlib import Path
import tempfile
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
BENCH = ROOT / "benchmark"
sys.path.insert(0, str(BENCH))

import challenge
import policy
import delivery
import friction_steps


class PolicyTests(unittest.TestCase):
    def test_generator_is_repeatable_and_keeps_materials_private(self):
        a = challenge.fixtures(16, 202612, "full")
        b = challenge.fixtures(16, 202612, "full")
        self.assertEqual(a, b)
        self.assertNotEqual(a, challenge.fixtures(16, 202613, "full"))
        self.assertEqual(len(set(x[0] for x in a)), 16)
        lines = (BENCH / "example/probes.jsonl").read_text().splitlines()
        for row, (ticket, case, targets) in zip(map(json.loads, lines), a, strict=True):
            self.assertEqual(set(row), {"ticket", "ticks", "lane", "goals_N"})
            self.assertEqual(np.shape(row["ticks"]), (280, 6))
            self.assertTrue(np.issubdtype(np.asarray(row["ticks"]).dtype, np.integer))
            self.assertEqual(
                (row["ticket"], row["lane"], row["goals_N"]), (ticket, case.lane, targets)
            )

    def test_example_reference_uses_only_allowed_inputs(self):
        lines = (BENCH / "example/probes.jsonl").read_text().splitlines()
        tickets = {json.loads(line)["ticket"] for line in lines}
        for mode in ("constant", "reference"):
            answers = challenge.parse_actions(BENCH / f"example/{mode}.jsonl", tickets)
            for x in map(json.loads, lines):
                cmd, goals = policy.choose(x["ticks"], x["lane"], x["goals_N"], mode)
                np.testing.assert_allclose([cmd, *goals], answers[x["ticket"]], atol=2e-5, rtol=0)

    def test_answers_reject_invalid_submissions(self):
        row = {"ticket": "q", "grip_mrad": 0, "goals_mrad": [5.0, 56.0]}
        with tempfile.TemporaryDirectory() as t:
            out = Path(t) / "answers.jsonl"

            def check(text):
                out.write_text(text)
                return challenge.parse_actions(out, {"q"})

            valid = json.dumps(row)
            self.assertEqual(check(valid), {"q": [0, 5, 56]})
            for x in (False, True, None, -1, 1, 57, 4.99, "5", float("nan"), float("inf"), []):
                with self.assertRaises(ValueError):
                    check(json.dumps(dict(row, grip_mrad=x)))
            for x in (
                "",
                valid + "\n" + valid,
                valid.replace('"q"', '"p"'),
                valid.replace('"q"', '"q", "ticket":"q"'),
                json.dumps(dict(row, answer=0)),
                json.dumps(dict(row, goals_mrad=[1])),
                valid + " " * 2100,
            ):
                with self.assertRaises(ValueError):
                    check(x)

    def test_end_to_end_and_changed_probe(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp) / "challenge"
            info = challenge.generate(directory, 1, 202612, "withheld")
            path = directory / "probes.jsonl"
            row = json.loads(path.read_text())
            file = directory / "answers.jsonl"
            file.write_text(
                json.dumps(dict(ticket=row["ticket"], grip_mrad=23.0, goals_mrad=[0.0, 0.0]))
            )
            report = challenge.evaluate(directory, file)
            self.assertEqual(
                report["rows"][0]["release_sha256"], info["release_sha256"][row["ticket"]]
            )
            self.assertEqual(report["summary"]["both_attempted"], 0)
            self.assertEqual(report["summary"]["both_hit"], 0)
            self.assertEqual(len(report["rows"][0]["branches"]), 3)
            row["ticks"][0][0] += 1
            path.write_text(json.dumps(row))
            with self.assertRaisesRegex(ValueError, "Probe file changed"):
                challenge.evaluate(directory, file)


class ControlTests(unittest.TestCase):
    def test_rebuilt_collection_and_models(self):
        collected = json.loads((BENCH / "results/collection.json").read_text())
        self.assertEqual(len(collected), 4)
        self.assertTrue(all(not row["different"] and row["compared"] for row in collected.values()))
        self.assertEqual(collected["edge-input.npz"]["boundary_branches"], 18693)
        with np.load(ROOT / "training/data/edge-input.npz", allow_pickle=False) as data:
            for field, program in [("code", "physics_labels.py"), ("protocol", "collect.py")]:
                self.assertEqual(
                    str(data[field]),
                    hashlib.sha256((ROOT / "training" / program).read_bytes()).hexdigest(),
                )
        refit = json.loads((BENCH / "results/refit.json").read_text())
        self.assertTrue(refit.pop("same_menus"))
        self.assertEqual(sum(r["arrays"] for r in refit.values()), 48)
        self.assertTrue(
            all(not row["changed"] and not row["max_abs_difference"] for row in refit.values())
        )

    def test_primary_delivery_comparison(self):
        observed = delivery.analyze()
        self.assertEqual(observed, json.loads((BENCH / "results/delivery.json").read_text()))
        self.assertEqual(observed["suites"]["full"]["controls"]["menu"]["world_only"], 7)

    def test_failure_mechanism_and_time_steps(self):
        audit = json.loads((BENCH / "results/resolution.json").read_text())
        self.assertEqual(len(audit["runs"]), 15)
        loose, firm = [audit["runs"][i] for i in [6, 8]]
        self.assertEqual((loose["closure_mrad"], firm["closure_mrad"]), (19.83, 22.32))
        self.assertEqual([x["dt_ms"] for x in loose["steps"]], [2.0, 1.0, 0.5, 0.25])
        self.assertTrue(all(x["tipped"] for x in loose["steps"]))
        self.assertEqual(sum(r["dent"] for r in loose["steps"]), 3)
        self.assertTrue(
            all(
                r["dock_and_finger_at_limit"] and r["tipped_before_limit"]
                for r in loose["steps"]
                if r["dent"]
            )
        )
        self.assertFalse(any(x["tipped"] or x["dent"] for x in firm["steps"]))

    def test_native_friction_sensitivity(self):
        actual = friction_steps.analyze(BENCH / "results/friction_steps.csv")
        self.assertEqual(actual, json.loads((BENCH / "results/friction_steps.json").read_text()))
        self.assertEqual(actual["changed_intact_between_native_steps"], 4)
        for dt in [1, 2]:
            result = actual[f"native_{dt}ms"]
            self.assertEqual(result["own"]["intact"] - result["swapped"]["intact"], 320)

    def test_friction_subset_preselected_in_pairs(self):
        keys = {(g, i) for g, i, _, _ in friction_steps.jobs()}
        self.assertEqual(len(keys), 746)
        self.assertTrue(all((g, i ^ 2) in keys for g, i in keys))


if __name__ == "__main__":
    unittest.main()
