"""Verify the folding carton, its sensor-only predictor and the recorded three branches."""

import gzip
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from crush import run
from collect_sleeve import MATERIALS
from folding import DIMS, LAW, Sleeve, soften
from sleeve_reader import load, predict
from instrument import PADS, SOURCE


def data(name):
    with gzip.open(ROOT / "docs/assets" / (name + ".pack"), "rt") as f:
        return json.load(f)


class FoldingCarton(unittest.TestCase):
    def test_delivery_is_physical_and_precedes_opening(self):
        expected = json.loads((ROOT / "benchmark/results/crush.json").read_text())
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            result = run(out)
            initial = result["original"]
            changed = result["changed"]
            self.assertEqual(
                changed["old"]["command_mrad"], initial["plan"]["closure_mrad"]
            )
            self.assertEqual(
                changed["new"]["command_mrad"], changed["plan"]["closure_mrad"]
            )
            for sample in ("original", "changed"):
                ticks = np.load(out / sample / "ticks.npy", allow_pickle=False)
                plan = predict(load(), ticks)
                self.assertEqual(plan["response"].shape, (311, 7))
                self.assertEqual(
                    plan["closure_mrad"], expected[sample]["plan"]["closure_mrad"]
                )
                self.assertTrue(result[sample]["probe"]["safe"])
            for n, row in enumerate(changed["old"]["steps"]):
                self.assertTrue(row["both_at_limit"] and row["source_at_limit"])
                self.assertTrue(
                    row["at_source"]
                    and row["on_white_at_stop"]
                    and row["squeezed_on_white"]
                )
                self.assertLess(row["wall_limit_s"], row["crush_s"])
                self.assertLess(row["crush_s"], row["bottomed_s"])
                self.assertLess(row["bottomed_s"], result["start_lift_s"])
                self.assertLess(row["highest_mm"], 0.1)
                self.assertFalse(row["on_green"])
                self.assertEqual(row["outcome"], "crushed")
                self.assertAlmostEqual(row["final_height_mm"], 12, delta=0.035)
                for case, branch in [
                    ("original", "old"),
                    ("changed", "new"),
                    ("changed", "old"),
                ]:
                    step = result[case][branch]["steps"][n]
                    target = expected[case][branch]["steps"][n]
                    self.assertEqual(step["dt_ms"], [2, 1, 0.5, 0.25][n])
                    self.assertEqual(step["outcome"], target["outcome"])
                    self.assertAlmostEqual(
                        step["final_height_mm"], target["final_height_mm"], delta=0.02
                    )
                    self.assertFalse(step["contact_spike"])
                    if step["outcome"] == "intact":
                        self.assertTrue(
                            step["on_green"]
                            and step["continuous_hold"]
                            and step["released"]
                        )
            ablation = changed["old"]["without_softening"]
            self.assertEqual(ablation["outcome"], "intact")
            self.assertGreater(ablation["min_height_mm"], 50)
            with (
                np.load(out / "changed/old.npz") as a,
                np.load(out / "changed/new.npz") as b,
            ):
                np.testing.assert_array_equal(a["u"][:, :5], b["u"][:, :5])
                self.assertTrue(np.all(a["u"][:, 6] == 0) and np.all(b["u"][:, 6] == 0))
                self.assertFalse(np.array_equal(a["u"][:, 5], b["u"][:, 5]))
                self.assertTrue(np.all(a["q"][-1, 14:16] * 1000 > 19.47))
                self.assertTrue(np.all(b["q"][-1, 14:16] * 1000 < 0.12))
                peak = np.flatnonzero(a["q"][:, 13] >= 0.001)[0]
                self.assertEqual(a["contact"][peak], PADS | SOURCE)
                self.assertTrue(np.all(a["normal"][peak] > 0.01))

    def test_assets_and_contact_model(self):
        s = Sleeve()
        self.assertEqual((s.m.nq, s.m.neq, s.m.nu), (23, 0, 7))
        self.assertAlmostEqual(s.mass[:4].sum(), 0.12)
        cfg = data("sleeve")
        sc = cfg["scene"]
        self.assertEqual(sc["xml"], s.scene()["xml"])
        self.assertEqual(sc["law"], LAW)
        self.assertNotIn("strength", cfg["reader"])
        self.assertNotIn("resistance", cfg["reader"])
        self.assertEqual(np.prod(np.asarray(cfg["reader"]["y"]).shape[:2]), 2112)
        self.assertTrue(np.all(np.abs(MATERIALS * 10 - np.rint(MATERIALS * 10)) > 0.1))
        s.probe(1.8)
        self.assertAlmostEqual(s.m.body_mass[s.cargo[:4]].sum(), 0.150)
        for g in s.geoms[0]:
            self.assertAlmostEqual(s.m.geom_friction[g, 0], 0.70)
        for part in ("rib", "lid"):
            j = s.m.joint("sleeve__fold_" + part)
            np.testing.assert_array_equal(j.axis, [0, 0, -1])
            np.testing.assert_allclose(j.range, [0, 0.0195])
        self.assertEqual([soften(v) for v in (0.2, 0.85, 1, 1.3)], [0, 0, 1, 1])
        self.assertAlmostEqual(soften(0.925), 0.5)
        mesh = data("sleeve-mesh")
        rest = np.array(mesh["pos"])
        np.testing.assert_allclose(np.ptp(rest, axis=0), DIMS)
        for a, b in [(0, 0), (0.17, 0.61), (0.99, 0.31), (1, 1)]:
            xyz = rest.copy()
            for i, f in enumerate((a, b)):
                xyz += f * np.array(mesh[f"drop{i}"]) + np.sqrt(f * (2 - f)) * np.array(
                    mesh[f"bend{i}"]
                )
            self.assertAlmostEqual(np.ptp(xyz[:, 2]), 51 - (a + b) * 19.5, delta=0.02)

    def test_refusal_and_a_real_miss(self):
        sim = Sleeve()
        for v in (0.9, 1, 1.1):
            sim.probe(v)
            self.assertFalse(sim.first["safe"])
            self.assertIsNotNone(sim.first["crush_s"])
            with self.assertRaises(ValueError):
                sim.pick(18)
        sim.probe(1.6)
        self.assertTrue(sim.first["safe"])
        self.assertEqual(predict(load(), sim.packet)["closure_mrad"], 0)
        sim.probe(2.5)
        ticks = sim.packet.copy()
        closure = predict(load(), ticks)["closure_mrad"]
        self.assertEqual(sim.assess(sim.pick(closure))["outcome"], "crushed")
        sim.probe(4.5)
        np.testing.assert_array_equal(ticks, sim.packet)
        self.assertEqual(sim.assess(sim.pick(closure))["outcome"], "intact")
        self.assertFalse(np.array_equal(sim.packet, np.zeros_like(ticks)))
        with self.assertRaises(ValueError):
            predict(load(), ticks[:279])


if __name__ == "__main__":
    unittest.main()
