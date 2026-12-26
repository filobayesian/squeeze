"""Fast checks against the real, bundled SO-101 plant. No network or GPU."""

import json
from pathlib import Path
import sys
import unittest
from tempfile import TemporaryDirectory
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
BENCH = ROOT / "benchmark"
sys.path.insert(0, str(BENCH))
from simulate import Case, Experiment, Reader, Regrasp, actions, validate
from cases import requests, suite
from physics import digest
from instrument import DOCK, PADS, SOURCE
from reader import load_batch
from direct import Direct
from inverse_test import branches
from reader import measurements
from twins import design


class InterfaceTests(unittest.TestCase):
    def test_blind_packets_reject_extra_columns(self):
        ticks = np.zeros((1, 280, 6), dtype=np.int16)
        with TemporaryDirectory() as folder:
            data = Path(folder) / "extra.npz"
            np.savez(data, ticks=ticks, lane=[0], mu=[0.5])
            with self.assertRaises(ValueError):
                load_batch(data)

    def test_sensor_validation(self):
        reader = Reader()
        for bad in [np.zeros((280, 6)), np.zeros((281, 6), dtype=int), np.full((280, 6), 6000)]:
            with self.assertRaises(ValueError):
                reader.plan(bad, 0)
        for obj in [
            Case(1, 0.5, 2),
            Case(100, float("nan"), 2),
            Case(122, 0.4, 10),
            Case(80, 0.4, 2, lane=3),
        ]:
            with self.assertRaises(ValueError):
                validate(obj)


class RobotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = json.loads((BENCH / "film.json").read_text())
        cls.cases = [Experiment.probe(Case(**c)) for c in cls.spec]
        cls.commands = [e.choice["closure_mrad"] for e in cls.cases]

    def test_no_passive_motion_commands(self):
        for exp in self.cases:
            w = exp.robot
            self.assertTrue(w.sensing.blind)
            self.assertEqual(exp.ticks.shape, (280, 6))
            self.assertEqual(list(w.st.unused), [6])
            self.assertEqual(w.st.m.neq, 0)
            self.assertFalse(w.probe.u[:, w.st.unused].any())
            self.assertFalse(w.probe.actuator[:, w.st.unused].any())
            self.assertTrue(w.clear and w.first["safe"])
            self.assertTrue((w.probe.contact[-200:] & SOURCE).all())
            self.assertFalse((w.probe.contact[-200:] & PADS).any())
            contacts = w.probe.mu[w.probe.mu > 0]
            self.assertGreater(len(contacts), 100)
            np.testing.assert_allclose(contacts, exp.carton.mu, atol=1.0e-10)

    def test_lock_then_exchange(self):
        for i, e in enumerate(self.cases):
            own, swap = self.commands[i], self.commands[1 - i]
            planned = [("steady", own, None), ("swap", swap, None)]
            first = e.execute(planned)
            second = e.execute(planned[::-1])
            self.assertEqual(first["branches"], second["branches"][::-1])
            self.assertEqual(first["release_sha256"], second["release_sha256"])
            a, b = first["branches"]
            self.assertEqual(a["outcome"], "intact")
            self.assertEqual(b["outcome"], ["dented", "slipped"][i])
            self.assertLess(a["wall_mm"], 1)
            if not i:
                self.assertGreaterEqual(b["wall_mm"], 1)
            self.assertAlmostEqual(a["carry_N"], [1.3541, 2.2727][i], delta=0.025)

    def test_contact_logs_start_at_the_same_release(self):
        a, b = self.commands
        with TemporaryDirectory() as folder:
            out = Path(folder) / "case"
            e = self.cases[0]
            e.execute([("steady", a, None), ("swap", b, None)], out)
            with (
                np.load(out / "steady.npz", allow_pickle=False) as t,
                np.load(out / "swap.npz", allow_pickle=False) as other,
                np.load(out / "probe.npz", allow_pickle=False) as p,
            ):
                self.assertTrue((t["contact"][-200:] & DOCK).all())
                self.assertFalse((t["contact"][-200:] & PADS).any())
                np.testing.assert_array_equal(e.release, p["release"])
                for key in ["q", "u", "actuator", "normal", "contact", "mu", "depth", "pads"]:
                    n = len(p[key])
                    np.testing.assert_array_equal(t[key][:n], p[key])
                    np.testing.assert_array_equal(other[key][:n], p[key])
                self.assertTrue(np.all(t["u"][:, 6] == 0))
                self.assertTrue(np.all(other["actuator"][:, 6] == 0))
                self.assertGreater(other["q"][:, 13].max(), 0.001)

    def test_state_tampering_is_detected(self):
        e = self.cases[0]
        self.assertNotEqual(e.fingerprint, "")
        previous = e.release.copy()
        try:
            e.release[0] += 0.001
            with self.assertRaisesRegex(RuntimeError, "restored"):
                e.execute([("unsafe", self.commands[0], None)])
            self.assertNotEqual(digest(e.robot.st.m, e.robot.st.data), e.fingerprint)
        finally:
            e.release[:] = previous

    def test_bad_actions(self):
        e = self.cases[0]
        for x in [0, -5, 100, np.nan, np.inf]:
            with self.assertRaises(ValueError):
                actions(e.choice, e.curve, alternatives=[x])
        for x in [0, -1, np.nan, np.inf]:
            with self.assertRaises(ValueError):
                actions(e.choice, e.curve, goals=[x])

    def test_same_probe_two_forces(self):
        row = 196
        reader = Reader()
        e = Experiment.probe(Case(**suite()[row]), reader)
        goals = requests()[row].tolist()
        commands = actions(e.choice, e.curve, goals=goals, controls=True)
        picked = [a for a in commands if a[0].startswith(("target", "eight"))]
        results = e.execute(picked)["branches"]
        scores = {r["policy"]: r["hit"] for r in results}
        self.assertTrue(scores["target0"] and scores["target1"])
        self.assertEqual(int(scores["eight0"]) + int(scores["eight1"]), 1)
        features = measurements(e.ticks, e.carton.lane, reader.steady.obs)[1]
        competing = list(branches(e, features, goals + [100.0], Direct()))
        self.assertEqual(len(competing), 12)
        self.assertTrue(all(x > 0 for _, x, _ in competing[:8]))
        self.assertTrue(all(x == 0 for _, x, _ in competing[8:]))

    def test_friction_only_changes_contact_law(self):
        a, b = [design()[1]["cases"][i] for i in [0, 2]]
        st = Regrasp().st
        st.reset(Case(**a).reset())
        fields = (
            "qpos0",
            "body_mass",
            "body_inertia",
            "dof_frictionloss",
            "geom_solref",
            "geom_solimp",
            "geom_priority",
        )
        before = [getattr(st.m, key).copy() for key in fields]
        st.reset(Case(**b).reset())
        for key, first in zip(fields, before, strict=True):
            np.testing.assert_array_equal(getattr(st.m, key), first)
        np.testing.assert_allclose(st.m.geom_friction[st.geoms[0], 0], b["mu"])


if __name__ == "__main__":
    unittest.main()
