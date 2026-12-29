"""Confirm that the standalone replay carries only the neural models and motor histories."""

import base64
import gzip
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "docs" / "assets"
DATA = ROOT / "benchmark" / "results"


def read(name):
    return json.loads((DATA / ("motor_" + name + ".json")).read_text())


class PairReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        page = (ROOT / "docs" / "signal.html").read_text()
        assert "connect-src 'none'" in page
        assert 'src="' not in page
        blocks = dict(re.findall(r'id="(weights|recordings)">([\w+/=]+)</script>', page))
        cls.logs, cls.model = [
            json.loads(gzip.decompress(base64.b64decode(blocks[name], validate=True)))
            for name in ("recordings", "weights")
        ]
        cls.report = read("substitutions")

    def test_featured_signal_inputs(self):
        expected = read("log")["readings"]
        featured = self.logs[0]
        self.assertEqual(len(featured), 2280)
        for a, record in zip(featured, expected[:2280], strict=True):
            self.assertEqual(a[:6], record["target"])
            self.assertEqual(a[6], record["request"])
            self.assertEqual(a[7:13], record["position"])
            self.assertEqual(a[13:15], record["current"])
        self.assertEqual(sum(r[14] != r[22] for r in featured[-60:]), 17)
        self.assertEqual(sum(r[14] for r in featured[-5:]) * 2, 268)
        self.assertEqual(sum(r[22] for r in featured[-5:]) * 2, 252)

    def test_model_only(self):
        shipping = json.loads(gzip.decompress((ASSETS / "motor.pack").read_bytes()))
        self.assertEqual(set(self.model), {"empty", "response", "observer", "settings"})
        self.assertEqual(set(self.model["settings"]), {"initial", "actions"})
        self.assertEqual(set(self.model["observer"]), {"scales", "full"})
        self.assertEqual(
            set(self.model["observer"]["full"]), {"fields", "wall", "detect", "traction"}
        )

        def match(actual, source):
            if isinstance(actual, dict):
                for key, child in actual.items():
                    self.assertNotIn(
                        key, {"validation", "training", "metrics", "raw_check", "calibration_check"}
                    )
                    match(child, source[key])
            elif isinstance(actual, list):
                for item, original in zip(actual, source, strict=True):
                    match(item, original)
            else:
                self.assertEqual(actual, source)

        match(self.model, shipping)

    def test_histories_and_decisions(self):
        trials = read("combined")["trials"]
        self.assertEqual(len(self.logs), 41)
        cases = self.report["results"]
        self.assertEqual([x["index"] for x in cases], list(range(0, 280, 7)))
        for rows, case in zip(self.logs, [self.report["demo"], *cases], strict=True):
            i = case["index"]
            self.assertEqual(len(rows), case["motor_packets"])
            if i >= 0:
                t = trials[i]
                self.assertEqual(t["onset"], case["observed_slip"])
                self.assertEqual(t["alarm"], case["original"]["first"])
                stop = t["alarm"] + 1 if t["alarm"] is not None else t["events"][-1]["k"]
                self.assertEqual(len(rows), stop)
            self.assertTrue(all(len(r) == 23 and r[12] == r[20] for r in rows))
            self.assertEqual(sum(r[14] != r[22] for r in rows), case["different_gripper_currents"])
            self.assertEqual(sum(r[13] != r[21] for r in rows), case["different_elbow_currents"])
            self.assertIsNone(case["control_slip"])
            for name in (
                "original",
                "steady",
                "replace_gripper",
                "replace_elbow",
                "give_gripper",
                "give_elbow",
            ):
                self.assertEqual(case[name]["alert"], case[name]["score"] >= 0.55)
        self.assertEqual(sum(len(rows) for rows in self.logs[1:]), 89052)
        self.assertEqual(sum(r["original"]["alert"] for r in cases), 34)
        for name in ("steady", "replace_gripper", "give_elbow"):
            self.assertFalse(any(c[name]["alert"] for c in cases))
        missed = [
            j
            for j, r in enumerate(cases, 1)
            if r["original"]["alert"] and not r["give_gripper"]["alert"]
        ]
        self.assertEqual(missed, [6])
        self.assertEqual(sum(r["give_gripper"]["alert"] for r in cases), 33)
