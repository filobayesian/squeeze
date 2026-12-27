"""Regression and intervention tests for the free MuJoCo flex and encoder-only reader."""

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
from collect_sleeve import MATERIALS, ACTIONS
from folding import DIMS, DT, LAW, WIDTH, RADIUS, Rollout, Sleeve, retain_set
from sleeve_reader import load, predict
from instrument import PADS, SOURCE


def data(name):
    with gzip.open(ROOT / "docs/assets" / (name + ".pack"), "rt") as f:
        return json.load(f)


def trace(folder, name):
    with np.load(folder / (name + ".npz"), allow_pickle=False) as t:
        return Rollout(**dict(t))


class FoldingCarton(unittest.TestCase):
    def test_material_law(self):
        # Even with a compressed edge, a single finger, loss of contact or
        # both pads exactly at threshold must leave every rest length fixed.
        ref = np.array([0.02, 0.02, 0.02, 0.02])
        length = np.array([0.016, 0.021, 0.018, 0.02])
        limit = np.array([0.01, 0.01, 0.02, 0.01])
        for a, b in [(0, 0), (0, 9), (9, 0), (1.2, 8), (2.4, 2.4), (9, 2.4)]:
            rest = ref.copy()
            retain_set(rest, length, limit, min(a, b), 2.4, DT)
            np.testing.assert_array_equal(rest, ref)
        rest = ref.copy()
        retain_set(rest, length, limit, 3.0, 2.4, DT)
        self.assertTrue(length[0] < rest[0] < ref[0])
        np.testing.assert_array_equal(rest[1:], ref[1:])
        partial = rest.copy()
        for _ in range(500):
            retain_set(rest, length, limit, 0.0, 2.4, DT)
        np.testing.assert_array_equal(rest, partial)
        for _ in range(500):
            retain_set(rest, np.zeros(4), limit, 50.0, 2.4, DT)
        self.assertTrue(np.all(rest >= limit))

    def test_native_flex_and_deployed_assets(self):
        s = Sleeve()
        m = s.m
        self.assertEqual(
            (m.nflex, m.nflexvert, m.nflexelem, m.nflexedge), (1, 12, 12, 33)
        )
        self.assertEqual(m.nu, 6)
        np.testing.assert_array_equal(m.actuator_trnid[:, 0], np.arange(6))
        self.assertTrue(np.all(m.flex_vertbodyid > 0))
        self.assertEqual(len(set(m.flex_vertbodyid)), 12)
        self.assertAlmostEqual(m.body_mass[m.flex_vertbodyid].sum(), 0.1)
        np.testing.assert_allclose(np.ptp(s.v0, axis=0) * 1000 + 2 * RADIUS, DIMS)
        packed = data("sleeve")
        sc = packed["scene"]
        self.assertEqual(sc["law"], LAW)
        self.assertEqual(sc["xml"], s.scene()["xml"])
        self.assertNotIn("shell__dent_ctrl", sc["xml"])
        self.assertIn("<flexcomp", sc["xml"])
        np.testing.assert_array_equal(sc["flex"]["edges"], m.flex_edge)
        np.testing.assert_array_equal(sc["flex"]["side"], s.side)
        np.testing.assert_allclose(sc["flex"]["limit"], s.limit, atol=1e-10)
        wrap = data("sleeve-mesh")
        w = np.asarray(wrap["weight"])
        triangle = np.asarray(wrap["index"])
        self.assertTrue(np.all(w >= -1e-7))
        np.testing.assert_allclose(w.sum(axis=1), 1, atol=1e-7)
        self.assertEqual(len(wrap["surface"]), 20)
        coords = (s.v0 - s.v0.mean(axis=0)) * 1000
        printed = (coords[triangle] * w[:, :, None]).sum(axis=1) + np.asarray(
            wrap["pad"]
        )
        np.testing.assert_allclose(printed, wrap["pos"], atol=1e-5)
        self.assertEqual(wrap["keys"], [])
        model = packed["reader"]
        self.assertEqual(model["examples"], len(MATERIALS) * len(ACTIONS))
        self.assertEqual(model["examples"], 1944)
        self.assertNotIn("strength", model)
        self.assertNotIn("resistance", model)
        self.assertFalse(np.isclose(MATERIALS * 10, np.rint(MATERIALS * 10)).any())

    def test_logged_pickups_and_release_controls(self):
        expected = json.loads((ROOT / "benchmark/results/crush.json").read_text())
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            result = run(out)
            a, b = result["original"], result["changed"]
            self.assertEqual(b["old"]["torque_mNm"], a["plan"]["torque_mNm"])
            self.assertEqual(b["new"]["torque_mNm"], b["plan"]["torque_mNm"])
            self.assertGreater(b["old"]["torque_mNm"], b["new"]["torque_mNm"])
            for sample in ("original", "changed"):
                ticks = np.load(out / sample / "ticks.npy", allow_pickle=False)
                plan = predict(load(), ticks)
                self.assertEqual(plan["response"].shape, (261, 7))
                self.assertEqual(
                    plan["torque_mNm"], result[sample]["plan"]["torque_mNm"]
                )
                self.assertEqual(
                    result[sample]["encoders_sha256"],
                    expected[sample]["encoders_sha256"],
                )
                self.assertTrue(result[sample]["probe"]["safe"])
            for obj, grip in [
                ("original", "old"),
                ("changed", "old"),
                ("changed", "new"),
            ]:
                observed = result[obj][grip]["steps"]
                self.assertEqual([x["dt_ms"] for x in observed], [1, 0.5, 0.25, 0.125])
                for row, saved in zip(
                    observed, expected[obj][grip]["steps"], strict=True
                ):
                    self.assertEqual(row["outcome"], saved["outcome"])
                    for k in (
                        "pinch_N",
                        "final_width_mm",
                        "peak_penetration_mm",
                        "min_width_mm",
                    ):
                        self.assertAlmostEqual(row[k], saved[k], delta=0.03)
                    if row["outcome"] == "crushed":
                        self.assertTrue(row["both_at_crush"] and row["source_at_crush"])
                        self.assertLess(row["overload_s"], row["crush_s"])
                        self.assertLess(row["crush_s"], row["opened_s"])
                        self.assertLess(row["opened_s"], result["start_lift_s"])
                        self.assertLess(row["final_width_mm"], WIDTH / 2)
                        self.assertGreater(
                            row["material"]["least_force_during_set_N"], b["strength"]
                        )
                        self.assertFalse(row["continuous_hold"])
                    else:
                        self.assertTrue(
                            row["on_green"]
                            and row["continuous_hold"]
                            and row["released"]
                        )
                        self.assertIsNone(row["overload_s"])
                        self.assertEqual(row["material"]["updates"], 0)
            folder = out / "changed"
            old, new, early, opened, elastic = (
                trace(folder, k) for k in ("old", "new", "early", "opened", "elastic")
            )
            for t in (new, early, opened, elastic):
                np.testing.assert_array_equal(old.u[:, :5], t.u[:, :5])
                np.testing.assert_array_equal(old.q[0], t.q[0])
                np.testing.assert_array_equal(old.vertices[0], t.vertices[0])
            np.testing.assert_array_equal(old.u, elastic.u)
            stop = int(early.opening * round(0.01 / DT))
            for k in ("q", "vertices", "normal", "rest", "torque"):
                np.testing.assert_array_equal(
                    getattr(old, k)[:stop], getattr(early, k)[:stop]
                )
            self.assertTrue(old.width[-1] + 5 < early.width[-1] < opened.width[-1] - 2)
            self.assertLess(opened.pinch.max(), 0.01)
            self.assertGreater(elastic.pinch.max(), b["strength"])
            self.assertGreater(elastic.width[-1], WIDTH - 0.25)
            # The torque limit applies from the start of the closing ramp.
            # The gripper also moves in free space during the common approach.
            start = int(opened.opening * round(0.01 / DT))
            for trajectory, plan in [
                (old, b["old"]),
                (new, b["new"]),
                (early, b["old"]),
            ]:
                limit = plan["torque_mNm"] / 1000
                self.assertAlmostEqual(
                    trajectory.torque[start:].min(), -limit, places=8
                )
                self.assertGreaterEqual(
                    trajectory.torque[trajectory.normal.max(axis=1) > 0].min(),
                    -limit - 1e-10,
                )
                self.assertTrue(np.all(trajectory.pinch[:start] == 0))
            for t in (old, early, opened, new, elastic):
                # Rigid rotation, tipping and world height must not affect
                # the measured local span across the two jaw faces.
                v = t.vertices.reshape(-1, 2, 2, 3, 3)
                measured = np.linalg.norm(v[:, :, 1] - v[:, :, 0], axis=3).reshape(
                    len(v), -1
                )
                np.testing.assert_allclose(
                    measured.min(axis=1) + 2 * RADIUS, t.width, atol=1e-9
                )
                delta = np.diff(t.rest, axis=0)
                changes = np.flatnonzero(np.any(delta < -1e-9, axis=1)) + 1
                self.assertTrue(np.all(delta <= 1e-9))
                self.assertTrue(np.all(t.pinch[changes] > b["strength"]))
                self.assertTrue(
                    np.all(t.contact[changes] & (PADS | SOURCE) == (PADS | SOURCE))
                )
                if t is old or t is early:
                    self.assertGreater(len(changes), 100)
                else:
                    self.assertEqual(len(changes), 0)

    def test_decline_and_replay_reset(self):
        sim = Sleeve()
        sim.probe(0.9)
        self.assertTrue(sim.first["safe"])
        self.assertEqual(predict(load(), sim.packet)["torque_mNm"], 0)
        self.assertEqual(sim.assess(sim.pick(289))["outcome"], "crushed")
        sim.probe(6.0)
        self.assertLess(sim.first["wall_mm"], 1e-8)
        self.assertGreater(predict(load(), sim.packet)["torque_mNm"], 0)
        with self.assertRaises(ValueError):
            predict(load(), sim.packet[:279])
        for cap in (119, 381, float("nan")):
            with self.assertRaises(ValueError):
                sim.pick(cap)


if __name__ == "__main__":
    unittest.main()
