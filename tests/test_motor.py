"""Verify sensing, closed-loop controls and published slip experiments."""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "benchmark"), str(ROOT / "hardware"), str(ROOT / "web")]
from adapt import START, change
from lift import unpack
from motor import ASSET, CURRENT, RAD, WEIGHTS, Motor, counts
from motor_kit import KIT, bundle
from telemetry import CHANNELS, JOINTS, inspect, read_motors


def result(suffix=""):
    return json.loads((ROOT / "benchmark/results" / f"motor{suffix}.json").read_text())


class MotorTests(unittest.TestCase):
    def test_isolated_model(self):
        pack = unpack(WEIGHTS)
        self.assertEqual(set(pack), {"settings", "empty", "observer", "response", "validation"})
        self.assertEqual(
            set(pack["settings"]), {"initial", "max_slew", "cycle", "stop_count", "actions"}
        )
        scene = unpack(ASSET)
        for key, value in pack["settings"].items():
            self.assertEqual(scene["settings"][key], value)
        self.assertNotIn("tracker_mm", scene["settings"])
        bundle = (ROOT / "docs/assets/motor-check.worker.js").read_text()
        for word in (
            "mujoco",
            "motor-scene",
            "actuator_force",
            "qpos",
            "qvel",
            "marker",
            "station.pack",
            "sleeve.pack",
            "flexvert",
            "challenge",
        ):
            self.assertNotIn(word, bundle)
        self.assertEqual(pack["observer"]["full"]["calibration_check"], result()["detection"])
        self.assertEqual(pack["observer"]["encoder"]["calibration_check"], result()["encoders"])
        self.assertEqual(pack["validation"], result()["world"])
        self.assertEqual(pack["validation"]["branches"], 17820)

    def test_replay_zip(self):
        with tempfile.TemporaryDirectory() as directory:
            dest = Path(directory) / "motor-replay.zip"
            bundle(dest)
            with ZipFile(dest) as built, ZipFile(KIT) as shipped:
                self.assertEqual(shipped.namelist(), built.namelist())
                for key in shipped.namelist():
                    self.assertEqual(shipped.read(key), built.read(key))
                self.assertEqual(len(shipped.namelist()), 9)
                self.assertTrue(all(x.startswith("Squeeze-motors/") for x in shipped.namelist()))
                self.assertFalse(any("scene" in x or "mujoco" in x for x in shipped.namelist()))
                shipped.extractall(directory)
            if shutil.which("node"):
                text = subprocess.check_output(
                    [
                        "node",
                        "web/replay-motors.mjs",
                        "--summary",
                        "benchmark/results/motor_log.json",
                    ],
                    cwd=Path(directory) / "Squeeze-motors",
                    text=True,
                    timeout=30,
                )
                summary = json.loads(text)
                self.assertEqual(summary["verified_jaw_commands"], 2430)
                self.assertEqual(summary["forecasts"], 238)
                warning = summary["first_warning"]
                self.assertEqual(warning["tick"], 2279)
                self.assertEqual(warning["prior_request_N"], 2.1)
                self.assertEqual(warning["next_request_N"], 3.4)
                self.assertAlmostEqual(warning["predicted_old_slip_mm"], 75.51, places=2)
                self.assertAlmostEqual(warning["predicted_new_slip_mm"], 2.34, places=2)

    def test_native_packets_and_servo(self):
        arm = Motor(unpack(ASSET))
        arm.lead()
        log = result("_log")
        self.assertEqual(log["initialJaw"], arm.read()[0][-1])
        for k, r in enumerate(log["readings"][:155]):
            _, row = arm.step(
                k, r["request"], change(arm.conditions, (100, 0.7, 1.5) if k >= 110 else START)
            )
            self.assertEqual(set(r), {"position", "target", "current", "request"})
            for name, signal in zip(("position", "target", "current"), arm.read(), strict=True):
                np.testing.assert_array_equal(signal, r[name])
            np.testing.assert_array_equal(arm.read()[0], counts(arm.d.qpos[:6]))
            np.testing.assert_allclose(
                arm.d.ctrl, RAD * np.asarray(r["target"]), rtol=0, atol=1e-12
            )
            np.testing.assert_allclose(
                abs(arm.d.actuator_force[[2, 5]]),
                CURRENT * np.asarray(r["current"]),
                rtol=0,
                atol=CURRENT / 2 + 1e-12,
            )
            self.assertTrue(row["held"])
        self.assertFalse(arm.d.xfrc_applied.any())
        self.assertFalse(arm.d.qfrc_applied.any())
        # Varying an unobservable speed or body pose cannot steer a jaw
        # request made from the same encoder count and regulator memory.
        state = arm.pack()
        q = arm.motor_angle(arm.d.qpos[5]) * 1000
        target = arm.gripper_command(155, q)
        arm.restore(state)
        arm.d.qvel[5] += 1
        arm.d.qpos[-1] += 0.001
        self.assertEqual(target, arm.gripper_command(155, q))

    @unittest.skipUnless(shutil.which("node"), "Node is required for the portable replay")
    def test_replay_needs_no_scene(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "web").mkdir()
            (root / "docs/assets").mkdir(parents=True)
            for name in (
                "motor-servo",
                "motor-policy",
                "motor-replay",
                "grip-model",
                "replay-motors",
            ):
                shutil.copy(ROOT / "web" / (name + ".mjs"), root / "web")
            shutil.copy(WEIGHTS, root / "docs/assets")
            log = result("_log")

            def run():
                return subprocess.run(
                    ["node", "web/replay-motors.mjs"],
                    cwd=root,
                    input=json.dumps(log),
                    capture_output=True,
                    text=True,
                    timeout=30,
                    check=False,
                )

            ok = run()
            self.assertEqual(ok.returncode, 0, ok.stderr)
            decisions = json.loads(ok.stdout)
            self.assertEqual(len(decisions), 238)
            self.assertTrue(all(len(item["curve"]) == 27 for item in decisions))
            alert = next(x for x in decisions if x["slipping"])
            self.assertEqual(alert["k"], result()["full"]["signal"]["first"]["k"])
            self.assertEqual(alert["goal"], 3.4)
            log["readings"][20]["target"][5] += 1
            self.assertIn("Wrong jaw command", run().stderr)
            log["readings"][20]["target"][5] -= 1
            log["readings"][0]["marker"] = 0
            self.assertIn("Unexpected motor log fields", run().stderr)

    def test_response_is_causal(self):
        study = result()
        a, b = study["full"], study["disabled"]
        self.assertEqual(a["signal"]["readings"], b["signal"]["readings"])
        self.assertEqual(a["signal"]["first"]["score"], b["signal"]["first"]["score"])
        self.assertEqual([x["outcome"] for x in a["results"]], ["Dropped", "Delivered", "Crushed"])
        self.assertEqual([x["outcome"] for x in b["results"]], ["Dropped", "Dropped", "Crushed"])
        self.assertEqual(a["results"][1]["permanent_mm"], 0)
        self.assertEqual(a["results"][0::2], b["results"][0::2])
        alarm = a["signal"]["first"]["k"]
        self.assertGreaterEqual(alarm, a["signal"]["onset"])
        self.assertEqual(study["identical_ticks"], alarm + 326)
        self.assertEqual(b["results"][1]["loss_tick"] - alarm, 53)
        self.assertEqual(a["signal"]["response_tick"], alarm + 1)
        self.assertEqual(b["signal"]["first"]["goal"], a["signal"]["prior"])
        self.assertLess(a["bands"][0]["high"], a["bands"][1]["low"])
        old, new, strong = a["comparisons"][-1]["trials"]
        self.assertFalse(old["actual"]["held"])
        self.assertTrue(new["actual"]["held"])
        self.assertGreater(new["actual"]["slip"], 1.8)
        self.assertEqual(new["actual"]["set"], 0)
        self.assertTrue(strong["actual"]["held"])

    def test_swap_only_gripper_current(self):
        channels = result("_channels")
        self.assertEqual(channels["k"], result()["full"]["signal"]["first"]["k"])
        changed = channels["changed_samples_all"]
        self.assertEqual(changed["target"], [0] * 6)
        self.assertEqual(changed["position"][5], 0)
        self.assertGreater(changed["current"][1], 0)
        r = channels["results"]
        for key in ["test", "test_quiet_elbow_current", "control_test_gripper_current"]:
            self.assertEqual(r[key]["firstAlert"], channels["k"])
            self.assertGreaterEqual(r[key]["score"], 0.55)
            self.assertGreater(r[key]["goal"], channels["prior"])
        for key in ["control", "test_quiet_gripper_current", "control_test_elbow_current"]:
            self.assertIsNone(r[key]["firstAlert"])
            self.assertLess(r[key]["score"], 0.55)
            self.assertEqual(r[key]["goal"], channels["prior"])

    def test_current_rate(self):
        rates = result("_rates")
        self.assertEqual(len(rates["trials"]), 258)
        full = unpack(WEIGHTS)
        for hz, n, success in [(50, 2, 2), (25, 4, 0)]:
            slow = unpack(ROOT / "benchmark/weights" / f"motor-{hz}.pack")
            for key in ["settings", "empty", "response"]:
                self.assertEqual(slow[key], full[key])
            self.assertNotEqual(slow["observer"], full["observer"])

            def rows(name, mode, hz=hz):
                return [
                    r
                    for r in rates["trials"]
                    if r["name"] == f"{hz} Hz {name}" and r["mode"] == mode
                ]

            test = rows("challenge", "refit")
            self.assertEqual(sorted(r["phase"] for r in test), list(range(n)))
            self.assertEqual(sum(r["outcome"] == "Delivered" for r in test), success)
            self.assertTrue(
                all(r["outcome"] != "Delivered" for r in rows("challenge", "unmatched"))
            )
            self.assertEqual(len(rows("control", "refit")), 24)
            self.assertTrue(all(r["alarm"] is None for r in rows("control", "refit")))
            for mode, count in [("refit", 22), ("ignored", 4)]:
                self.assertEqual(
                    sum(r["outcome"] == "Delivered" for r in rows("friction", mode)), count
                )

    def test_fine_steps(self):
        report = result("_replay")
        self.assertEqual([r["step_ms"] for r in report], [1, 0.5, 0.25])
        self.assertEqual(report[0]["verified_motor_packets"], 3382)
        self.assertEqual(report[0]["branches"], 9)
        self.assertEqual(result("_disabled")[0]["verified_motor_packets"], 3382)
        for r in report:
            left, centre, right = r["arms"]
            self.assertIsNotNone(left["loss_before_crossing"])
            self.assertLess(centre["permanent_mm"], 1e-8)
            self.assertGreater(centre["final_y_mm"], 60)
            self.assertGreater(right["permanent_mm"], 11)
        live = result("_loop")
        self.assertEqual(len(live), 6)
        for row in live:
            self.assertEqual(row["verified_commands"], 2430)
            self.assertGreaterEqual(row["warning"]["k"], row["onset"])
            if row["disableSlip"]:
                self.assertGreater(row["loss_before_crossing"], row["warning"]["k"])
            else:
                self.assertIsNone(row["loss_before_crossing"])
                self.assertEqual(row["final_contact_bits"] & 8, 8)
                self.assertLess(row["permanent_mm"], 1e-8)

    def test_trials_and_controls(self):
        sweep = result("_sweep")
        self.assertEqual(sweep["challenge"], result()["events"])
        for key, n in (("force_N", 53), ("jaw_count", 128)):
            rows = sweep["controls"][key]["data"]
            self.assertEqual(len({x[key] for x in rows}), n)
            self.assertTrue(
                all(x["loss_tick"] is not None or x["permanent_mm"] >= 0.5 for x in rows)
            )
        trials = result("_stress")["trials"]
        self.assertEqual(len(trials), 602)
        self.assertEqual([r["index"] for r in trials], list(range(len(trials))))

        def group(name, mode):
            return [r for r in trials if r["name"] == name and r["mode"] == mode]

        pairs = group("lower friction", "full")
        controls = group("matched control", "full")
        self.assertEqual(len(pairs), 60)
        for i, (a, b) in enumerate(zip(pairs, controls, strict=True)):
            self.assertEqual(a["events"][0], b["events"][0])
            self.assertEqual(a["events"][1]["k"], b["events"][1]["k"])
            self.assertEqual(a["events"][1]["target"][::2], b["events"][1]["target"][::2])
            self.assertIsNone(b["alarm"])
            self.assertEqual(b["outcome"], "Delivered")
            for mode in ("disabled", "encoders"):
                self.assertEqual(group("lower friction", mode)[i]["events"], a["events"])
        for mode, expected in (("full", 52), ("disabled", 10), ("encoders", 10)):
            self.assertEqual(
                sum(r["outcome"] == "Delivered" for r in group("lower friction", mode)), expected
            )
        self.assertEqual(sum(r["outcome"] == "Delivered" for r in group("refresh", "hold")), 0)

    def test_combined_changes(self):
        study = result("_combined")
        self.assertEqual(study["randomSeed"], 526108)
        rows = study["trials"]
        self.assertEqual(len(rows), 280)
        groups = [rows[i : i + 7] for i in range(0, len(rows), 7)]
        for group in groups:
            full, disabled, _encoder, low, middle, high, control = group
            self.assertEqual(
                [x["mode"] for x in group],
                ["full", "disabled", "encoders", "fixed 1.40", "fixed 2.10", "fixed 3.20", "full"],
            )
            self.assertTrue(all(x["events"] == full["events"] for x in group[:6]))
            self.assertEqual(control["name"], "combined control")
            negative = control["events"]
            events = full["events"]
            self.assertEqual(negative[:2], events[:2])
            self.assertEqual(negative[-1], events[-1])
            self.assertEqual(negative[2]["k"], events[2]["k"])
            self.assertEqual(negative[2]["target"][::2], events[2]["target"][::2])
            self.assertEqual(negative[2]["target"][1], 0.70)
            self.assertLess(events[2]["target"][1], 0.28)
            self.assertIsNone(control["alarm"])
            self.assertEqual(disabled["alarm"], full["alarm"])
            self.assertTrue(full["alarm"] is None or full["alarm"] >= full["onset"])
            self.assertTrue(all(r["outcome"] != "Delivered" for r in (low, middle, high)))
        wins = [
            sum(r["outcome"] == "Delivered" for r in column) for column in zip(*groups, strict=True)
        ]
        self.assertEqual(wins, [37, 5, 4, 0, 0, 0, 40])
        self.assertEqual(sum(r[0]["alarm"] is not None for r in groups), 34)
        self.assertEqual(
            sum(r[0]["outcome"] == "Delivered" and r[1]["outcome"] != "Delivered" for r in groups),
            32,
        )
        misses = [r[0] for r in groups if r[0]["outcome"] != "Delivered"]
        self.assertEqual([r["index"] for r in misses], [203, 224, 273])
        for r in misses[:2]:
            self.assertLess(r["alarm"], r["loss"])
        self.assertIsNone(misses[-1]["alarm"])
        self.assertGreater(misses[-1]["loss"], misses[-1]["events"][-1]["k"])

    def test_supported_grasps(self):
        fresh = result("_fresh")
        rows = fresh["tests"]
        self.assertEqual(len({x["index"] for x in rows}), 90)
        self.assertEqual([s["grasps"] for s in fresh["groups"].values()], [30] * 3)
        scores = np.array([r["fixed_ok"] for r in rows])
        self.assertEqual(scores.shape, (90, 53))
        self.assertEqual(scores.sum(0).max(), 78)
        self.assertEqual(sum(r["choice_ok"] for r in rows), 79)
        for r in rows:
            self.assertEqual(r["actual"], r["fixed_ok"][::2])
            self.assertEqual(r["choice_ok"], r["fixed_ok"][fresh["fixed_N"].index(r["choice_N"])])


class BusTests(unittest.TestCase):
    def test_raw_reads_only(self):
        calls = []

        class FakeBus:
            def sync_read(self, register, motors, *, normalize):
                calls.append((register, tuple(motors), normalize))
                return dict.fromkeys(motors, 12)

        stamp = iter([0, 2, 4, 6, 10, 12, 14, 16])
        records = [read_motors(FakeBus(), clock=lambda: next(stamp) * 10**6) for _ in range(2)]
        self.assertEqual(
            calls,
            2
            * [
                ("Goal_Position", JOINTS, False),
                ("Present_Position", JOINTS, False),
                ("Present_Current", CHANNELS, False),
            ],
        )
        info = inspect(records)
        self.assertEqual(info["mean_poll_hz"], 100)
        self.assertEqual(info["raw_current"]["gripper"]["unchanged_pairs"], 1)
        with self.assertRaises(ValueError):
            inspect(reversed(records))
        with self.assertRaises(ValueError):
            inspect([])
        records[0]["current"].pop("gripper")
        with self.assertRaises(ValueError):
            inspect(records)


if __name__ == "__main__":
    unittest.main()
