"""The contact challenge must work without changing the carton state by hand."""

import json
import sys
import unittest
from pathlib import Path

import mujoco as mj
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from adapt import ASSET, START, Grip, change, prepare
from lift import unpack


def result(file):
    return json.loads(
        (ROOT / "benchmark/results" / ("adapt" + file + ".json")).read_text()
    )


class GripTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan = unpack(ASSET)

    def test_existing_pickup(self):
        rebuilt = prepare()
        for key in ["checkpoint", "ticks", "reference"]:
            np.testing.assert_allclose(self.plan[key], rebuilt[key], atol=1e-8, rtol=0)
        self.assertEqual(self.plan["initial_cap"], 150)
        assert tuple(self.plan["settings"]["rates"]) == (0.55, 0.002, 0.009)

    def test_no_state_write_or_healing(self):
        arm = Grip(self.plan)
        arm.lead()
        arm.m.flexedge_length0[arm.s.side[0]] -= 0.00025
        state, rest, *_ = arm.pack()[0]
        self.assertGreater(np.linalg.norm(arm.d.qvel), 0)
        self.assertEqual(arm.m.opt.cone, mj.mjtCone.mjCONE_ELLIPTIC)
        for g, mu, limit in [
            (137, 0.22, 1.55),
            (80, 0.8, 4.5),
            (180, 0.22, 1.5),
            START,
        ]:
            arm.material(g, mu, limit)
            self.assertEqual(arm.m.flex_friction[0, 0], mu)
            self.assertAlmostEqual(arm.m.eq_solref[0, 0], 0.009 * (3 / limit) ** 0.5)
            self.assertAlmostEqual(
                arm.m.body_mass[arm.m.flex_vertbodyid].sum() * 1000, g
            )
            after, edges, *_ = arm.pack()[0]
            np.testing.assert_array_equal(state, after)
            np.testing.assert_array_equal(rest, edges)
            self.assertFalse(arm.d.qfrc_applied.any())
            self.assertFalse(arm.d.xfrc_applied.any())
        self.assertEqual(change(START, (110, 0.22, 1.5)), (100.55, 0.698, 3.991))

    def test_each_outcome_from_identical_state(self):
        arm = Grip(self.plan)
        arm.lead()
        for k in range(430):
            new = change(arm.conditions, (100, 0.7, 1.5) if k >= 110 else START)
            _, _row = arm.step(k, 1.2, new)
        state = arm.pack()

        def roll(f):
            arm.restore(state)
            readings = []
            for k in range(430, 550):
                _, r = arm.step(k, f, arm.conditions)
                readings.append((r["jaw"], r["wall"], r["gap"], r["peak"], r["held"]))
            return np.array(readings)

        gentle = roll(1.2)
        firm = roll(3.2)
        np.testing.assert_array_equal(gentle, roll(1.2))
        self.assertLess(gentle[-1, 1], 1e-7)
        self.assertTrue(gentle[:, -1].all())
        self.assertGreater(firm[-1, 1], 0.5)
        # No shortening can be retained during a tick below yield.
        regular = np.diff(np.r_[0.0, firm[:, 1]]) > 1e-9
        self.assertTrue(np.all(firm[regular, 3] > 1.5))
        self.assertGreater(regular.sum(), 0)

    def test_fixed_grid_and_old_solution(self):
        fixed = result("_sweep")
        challenge = result("")
        self.assertEqual(fixed["challenge"], challenge["challenge"])
        rows = fixed["controls"]["force_N"]["data"]
        self.assertEqual(
            [x["force_N"] for x in rows], [round(0.8 + 0.05 * i, 2) for i in range(53)]
        )
        self.assertEqual(
            fixed["controls"]["force_N"]["results"],
            {"Dropped": 18, "Dented": 23, "Crushed": 12},
        )
        jaw = fixed["controls"]["jaw_mrad"]["data"]
        self.assertEqual(len({x["jaw_mrad"] for x in jaw}), 86)
        self.assertEqual(
            next(x for x in jaw if x["jaw_mrad"] == 13.55)["outcome"], "Dropped"
        )
        for r in rows + jaw:
            self.assertTrue(r["loss_tick"] is not None or r["permanent_mm"] >= 0.5)
            self.assertNotEqual(r["outcome"], "Delivered")
        self.assertEqual(
            [x["outcome"] for x in challenge["results"]],
            ["Dropped", "Delivered", "Crushed"],
        )
        self.assertGreater(challenge["results"][1]["min_room_N"], 0)
        self.assertEqual(challenge["results"][1]["permanent_mm"], 0)
        self.assertGreater(challenge["results"][2]["permanent_mm"], 11)
        self.assertEqual(challenge["world_model"], self.plan["validation"])
        self.assertEqual(len(challenge["comparisons"]), 4)
        self.assertTrue(
            all(x["trials"][1]["actual"]["held"] for x in challenge["comparisons"])
        )
        self.assertLess(
            challenge["samples"][1]["range"][1], challenge["samples"][-1]["range"][0]
        )

    def test_fresh_sensor_forecasts(self):
        report = result("_fresh")
        rows = report["tests"]
        self.assertEqual(len({r["index"] for r in rows}), 90)
        self.assertGreater(min(r["index"] for r in rows), 432)
        self.assertEqual([x["grasps"] for x in report["groups"].values()], [30] * 3)
        check = np.asarray([r["actual"] for r in rows])
        predicted = np.asarray([r["predicted"] for r in rows])
        fixed = np.asarray([r["fixed_ok"] for r in rows])
        self.assertEqual(fixed.shape, (90, 53))
        self.assertEqual(check.shape, (90, 27))
        np.testing.assert_array_equal(check, fixed[:, ::2])
        np.testing.assert_array_equal(fixed.sum(axis=0), report["fixed_within"])
        self.assertEqual(fixed.sum(axis=0).max(), 64)
        self.assertEqual((predicted & ~check).sum(), 84)
        self.assertEqual((~predicted & check).sum(), 150)
        self.assertEqual(sum(r["choice_ok"] for r in rows), 85)
        self.assertEqual(sum(r["collection_ok"] for r in rows), 88)
        self.assertEqual(sum(r["choice_predicted"] for r in rows), 83)
        for r in rows:
            self.assertEqual(
                r["fixed_ok"][report["fixed_N"].index(r["choice_N"])], r["choice_ok"]
            )
            self.assertTrue(r["held"])
            if r["choice_predicted"]:
                self.assertTrue(r["choice_ok"])

    def test_screen_moments(self):
        data = result("_screen")
        self.assertEqual([v["k"] for v in data["comparisons"]], [671, 2351])
        self.assertEqual(
            [data["bands"][0]["high"], data["bands"][1]["low"]], [1.4, 2.7]
        )
        soft, slippery = data["comparisons"]
        self.assertGreater(soft["trials"][-1]["actual"]["set"], 1.7)
        self.assertFalse(slippery["trials"][0]["actual"]["held"])
        self.assertTrue(slippery["trials"][1]["actual"]["held"])

    def test_sensor_controls_and_timesteps(self):
        ablations = result("")["ablations"]
        self.assertEqual(ablations["no marker drift"]["result"]["outcome"], "Dropped")
        self.assertEqual(ablations["unchanged gripper"]["result"]["outcome"], "Dented")
        self.assertEqual(ablations["unchanged elbow"]["result"]["outcome"], "Delivered")
        stress = result("_loads")
        self.assertEqual(len({(x["grams"], x["mu"]) for x in stress}), 30)
        for key, n in [("online", 24), ("masked", 20)]:
            self.assertEqual(sum(r[key]["outcome"] == "Delivered" for r in stress), n)
        runs = result("_replay")
        self.assertEqual([r["step_ms"] for r in runs], [1, 0.5, 0.25])
        self.assertEqual(runs[0]["branches"], 12)
        for r in runs:
            left, centre, right = r["arms"]
            self.assertEqual(centre["final_contact_bits"] & 8, 8)
            self.assertIsNone(centre["loss_before_crossing"])
            self.assertLess(centre["permanent_mm"], 1e-7)
            self.assertLess(left["final_y_mm"], -50)
            self.assertGreater(right["permanent_mm"], 11)
            self.assertLess(right["final_y_mm"], -40)
