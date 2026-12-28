"""Check the real lift state, the motor-only model and recorded intervention tests."""

import hashlib
import json
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from lift import ASSET, Plant, checkpoint, network, unpack


def result(name="lift"):
    return json.loads((ROOT / "benchmark/results" / (name + ".json")).read_text())


class InFlight(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan = unpack()

    def test_existing_probe_selects_common_pickup(self):
        actual = checkpoint()
        for key in ["ticks", "checkpoint", "reference"]:
            np.testing.assert_allclose(actual[key], self.plan[key], rtol=0, atol=1e-8)
        self.assertEqual(self.plan["initial_cap"], actual["initial_cap"])
        self.assertEqual(self.plan["settings"], actual["settings"])
        self.assertEqual(actual["initial_cap"], 150)

    def test_only_bottom_mass_changes(self):
        arm = Plant(self.plan)
        ids = arm.m.flex_vertbodyid
        self.assertEqual(len(arm.ids), 4)
        self.assertEqual(len(ids), 12)
        for k in range(arm.cfg["start"], arm.cfg["start"] + 8):
            arm.advance(k, 17.0, 100.0)
        # Include preexisting permanent deformation across a mass edit.
        arm.m.flexedge_length0[arm.s.side[0]] -= 0.0001
        state, lengths, *_ = arm.pack()
        self.assertGreater(np.linalg.norm(arm.d.qvel), 0)
        for grams in (180.0, 80.0, 134.35, 100.0):
            arm.set_mass(grams)
            new_state, rest, *_ = arm.pack()
            np.testing.assert_array_equal(new_state, state)
            np.testing.assert_array_equal(rest, lengths)
            self.assertAlmostEqual(arm.m.body_mass[ids].sum() * 1000, grams)
            keep = np.ones(arm.m.nbody, dtype=bool)
            keep[arm.ids] = False
            np.testing.assert_array_equal(arm.m.body_mass[keep], arm.mass[keep])
            np.testing.assert_array_equal(arm.m.body_inertia[keep], arm.inertia[keep])
        arm.reset()
        np.testing.assert_array_equal(arm.m.flexedge_length0, arm.s.original)
        np.testing.assert_array_equal(arm.pack()[0], self.plan["checkpoint"])

    def test_unloaded_prediction_excludes_measured_effort(self):
        model = self.plan["elbow"]
        self.assertEqual(model["training"]["seconds"], 600)
        self.assertEqual(model["validation"]["seconds"], 100)
        self.assertLess(model["validation"]["mae_mNm"], 4.0)
        f = network(model)
        arm = Plant(self.plan)
        samples = np.array(
            [arm.advance(k, 17.0, 100.0)[0] for k in range(arm.cfg["start"], 40)]
        )[-40:]
        target = f(samples)
        altered = samples.copy()
        altered[:, 9] += 500.0
        np.testing.assert_array_equal(f(altered), target)
        self.assertEqual(len(target), len(samples) - model["history"] + 1)
        self.assertGreater(np.ptp(target), 1)
        self.assertTrue(np.isfinite(target).all())

    def test_branches_contain_real_losses_and_permanent_set(self):
        grid = self.plan["response"]
        x = np.array(grid["x"])
        y = np.array(grid["y"])
        self.assertEqual(x.shape, (132, 3))
        self.assertEqual(y.shape, (len(x), len(grid["actions"]), 5))
        self.assertEqual(grid["branches"], 3300)
        self.assertTrue(np.isfinite(x).all() and np.isfinite(y).all())
        self.assertTrue(np.any(y[:, :, 4] > 0))
        self.assertTrue(np.any(y[:, :, 1] > 0.01))
        self.assertTrue(np.any((y[:, :, 4] == 0) & (y[:, :, 1] == 0)))
        self.assertTrue(
            np.all(y[:, :, 2][y[:, :, 1] > 0] > self.plan["settings"]["yield_N"])
        )

    def test_matched_controls(self):
        report = result()
        self.assertEqual(
            report["model_sha256"], hashlib.sha256(ASSET.read_bytes()).hexdigest()
        )
        self.assertEqual(
            [x["schedule"][0][1] for x in report["targets"]], list(range(80, 181))
        )
        first = report["example"]
        self.assertLess(first["firstChange"], first["firstCorrection"])
        self.assertLess(first["firstCorrection"], first["fixedLost"])
        self.assertEqual(first["result"], ["Dropped", "Delivered"])
        self.assertEqual(report["masked"]["result"], ["Dropped", "Dropped"])
        self.assertIsNone(report["masked"]["firstCorrection"])
        self.assertEqual([report["fixed"], report["adaptive"]], [56, 101])
        for case in report["targets"] + report["changes"]:
            self.assertEqual(case["result"][1], "Delivered")
            self.assertEqual(case["maxSet_mm"][1], 0)
            self.assertLess(case["peak_N"][1], 4)
        firm = result("lift_firm")
        self.assertEqual(firm["delivered"], 101)
        self.assertGreater(
            firm["targets"][20]["meanGrip_N"] - report["targets"][20]["meanGrip_N"], 1
        )
        self.assertGreater(firm["shock"]["peak_N"], 4)
        self.assertGreater(firm["shock"]["maxSet_mm"], 0)
        stress = result("lift_stress")
        self.assertEqual(stress["model_sha256"], report["model_sha256"])
        self.assertEqual(stress["adaptive"], len(stress["runs"]))
        self.assertLess(stress["max_N"], 4)

    def test_same_grasp_has_distinct_futures(self):
        record = result("lift_branches")
        self.assertEqual(record["order"], ["original", "chosen", "user"])
        heavy = record["checks"][-1]
        self.assertEqual(heavy["grams"], 180)
        weak, chosen, tight = heavy["trials"]
        self.assertFalse(weak["held"])
        self.assertGreater(weak["slip_mm"], 40)
        self.assertTrue(chosen["held"])
        self.assertLess(chosen["slip_mm"], 0.16)
        self.assertLess(chosen["peak_N"], 4)
        self.assertGreater(tight["peak_N"], 4)
        self.assertGreater(tight["wall_mm"], 0.1)
        for forecast, trial in zip(heavy["forecasts"], heavy["trials"], strict=True):
            self.assertEqual(forecast[0], trial["target_mrad"])

    def test_timestep_audit(self):
        runs = result("lift_replay")
        self.assertEqual([case["step_ms"] for case in runs], [1.0, 0.5, 0.25])
        self.assertEqual(runs[0]["adaptive"]["branches"]["count"], 12)
        for case in runs:
            self.assertIsNone(case["adaptive"]["first_loss"])
            self.assertIsNotNone(case["fixed"]["first_loss"])
            self.assertLess(case["adaptive"]["peak_N"], 4)
            self.assertLess(case["adaptive"]["max_retained_mm"], 1e-6)
        for field in (
            "worst_pinch_error_N",
            "worst_elbow_error_mNm",
            "worst_height_error_mm",
        ):
            self.assertLess(runs[0]["adaptive"][field], 1e-4)


if __name__ == "__main__":
    unittest.main()
