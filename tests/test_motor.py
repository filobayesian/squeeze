"""Verify sensing, closed-loop controls and published slip experiments."""

import json
import shutil
import statistics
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
from motor_loop import current_reader
from telemetry import CHANNELS, JOINTS, inspect, read_motors, sts_magnitude_ma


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

    @unittest.skipUnless(shutil.which("node"), "Node is required for streamed replay")
    def test_partial_motor_cycle(self):
        # A release between planning ticks must preserve the last goal.
        log = result("_log")
        packets = log.pop("readings")
        chunks = [packets[i : i + 10] for i in range(0, 2280, 10)]
        chunks += [packets[2280:2283], packets[2283:2290], packets[2290:2297]]
        trial = subprocess.run(
            ["node", "web/replay-motors.mjs", "--stream"],
            cwd=ROOT,
            text=True,
            input="".join(json.dumps(row) + "\n" for row in [log, *chunks]),
            capture_output=True,
            check=True,
            timeout=30,
        )
        output = [json.loads(line) for line in trial.stdout.splitlines()]
        self.assertEqual(len(output), len(chunks) + 1)
        self.assertTrue(output[-4]["slipping"])
        self.assertEqual(output[-4]["goal"], 3.4)
        self.assertEqual(output[-3], {"goal": 3.4})
        self.assertIn("score", output[-2])
        self.assertEqual(output[-1], {"goal": output[-2]["goal"]})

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

    def test_paired_warning_time(self):
        rows = result("_combined")["trials"]
        pairs = [
            (r, rows[r["index"] + 1])
            for r in rows
            if r["name"] == "combined" and r["mode"] == "full" and r["alarm"] is not None
        ]
        self.assertEqual(len(pairs), 34)
        for test, quiet in pairs:
            self.assertEqual(test["events"], quiet["events"])
            self.assertEqual(quiet["mode"], "disabled")
            self.assertEqual(test["alarm"], quiet["alarm"])
            self.assertLess(test["alarm"], quiet["loss"])
        lag = [10 * (r["alarm"] - r["onset"]) for r, other in pairs]
        remaining = [10 * (off["loss"] - r["alarm"]) for r, off in pairs]
        self.assertEqual(statistics.median(lag), 160)
        self.assertEqual(statistics.median(remaining), 595)

    def test_resolution_pairs(self):
        source = result("_combined")
        runs = result("_refined")
        self.assertEqual(source["randomSeed"], runs["randomSeed"])
        self.assertEqual(len(runs["trials"]), 244)
        originals = source["trials"]
        by_id = {}
        for ms in (0.5, 0.25):
            subset = [t for t in runs["trials"] if t["ms"] == ms]
            self.assertEqual(len(subset), 122)
            self.assertEqual(subset[0]["events"], result()["events"])
            self.assertEqual([x["outcome"] for x in subset[:2]], ["Delivered", "Dropped"])
            for index in range(2, len(subset), 3):
                full, off, control = subset[index : index + 3]
                self.assertEqual(full["events"], off["events"])
                self.assertEqual(full["alarm"], off["alarm"])
                self.assertEqual(control["events"][2]["target"][1], 0.70)
                for trial in [full, off, control]:
                    base = originals[trial["original"]]
                    self.assertEqual(trial["mode"], base["mode"])
                    self.assertEqual(trial["events"], base["events"])
                    by_id[ms, base["index"]] = trial
            for key, summary in runs["summary"].items():
                group = [r for r in subset if r["name"] + " " + r["mode"] == key]
                if not group:
                    continue
                self.assertEqual(len(group), summary["n"])
                self.assertEqual(
                    sum(r["outcome"] == "Delivered" for r in group), summary["delivered"]
                )
                self.assertEqual(sum(r["alarm"] is not None for r in group), summary["alarmed"])
        self.assertEqual(len(by_id), 240)
        outcomes = [
            (r["outcome"], by_id[0.5, r["index"]]["outcome"], by_id[0.25, r["index"]]["outcome"])
            for r in originals
            if r["name"] == "combined" and r["mode"] == "full"
        ]
        self.assertEqual(sum(r == ("Delivered",) * 3 for r in outcomes), 34)
        self.assertEqual(sum(len(set(r)) > 1 for r in outcomes), 5)
        cases = result("_native_misses")
        self.assertEqual(sorted(cases), ["203", "224", "273"])
        for trial, checks in cases.items():
            self.assertEqual(len(checks), 6)
            for check in checks:
                ms = check["step_ms"]
                idx = int(trial) + int(check["disableSlip"])
                recorded = originals[idx] if ms == 1 else by_id[ms, idx]
                stop = recorded["events"][-1]["k"]
                self.assertEqual(check["verified_commands"], stop)
                self.assertEqual(check["onset"], recorded["onset"])
                self.assertEqual((check["warning"] or {}).get("k"), recorded["alarm"])
                loss = recorded["loss"]
                self.assertEqual(
                    check["loss_before_crossing"],
                    loss if loss is not None and loss < stop else None,
                )

    def test_motor_timing_estimator(self):
        timing = result("_timing")
        self.assertEqual(timing["windows"], sum(timing["held_out_by_group"].values()))
        self.assertEqual(timing["windows"], 347)
        self.assertEqual(timing["true_lag_samples"], list(range(5)))
        self.assertEqual(timing["estimated_lag_samples"], [0, 1, 2, 3, 4, None])
        self.assertEqual(timing["samples_per_window"], 50)
        for group in timing["tests"].values():
            counts = np.asarray(group["counts"])
            self.assertEqual(counts.shape, (5, 6))
            np.testing.assert_array_equal(counts.sum(1), np.full(5, 347))
            self.assertEqual(np.trace(counts), group["correct"])
            self.assertEqual(counts[:, -1].sum(), group["uncertain"])
            self.assertEqual(group["correct"] + group["wrong"] + group["uncertain"], 1735)
        self.assertEqual(timing["tests"]["clean"]["correct"], 1735)
        self.assertEqual(timing["tests"]["one_bin"]["correct"], 1733)
        self.assertEqual(timing["tests"]["half_rate"]["wrong"], 311)
        self.assertEqual(timing["tests"]["flat"]["uncertain"], 1735)

    @unittest.skipUnless(shutil.which("node"), "Node is required for blind timing inference")
    def test_alignment_is_causal(self):
        script = """
        import {gunzipSync} from "node:zlib"
        import {readFileSync} from "node:fs"
        import assert from "node:assert/strict"
        import {currentAlignment,motorPolicy,motorModels} from "./web/motor-policy.mjs"
        const model=motorModels(JSON.parse(gunzipSync(readFileSync("docs/assets/motor.pack"))))
        const original=JSON.parse(readFileSync("benchmark/results/motor_log.json")).readings
        assert.equal(currentAlignment(original.map(r=>({...r,current:[0,0]}))).samples, null)
        for (const lag of [0,1,2,3,4]) {
          const blind=motorPolicy(model,{alignCurrent:true}), reference=motorPolicy(model)
          for (let k=0;k<original.length;k++) {
            const row=original[k]
            const delayed=original[Math.max(0,k-lag)]
            blind.observe({...row,current:delayed.current})
            if (k>=lag) reference.observe(delayed)
            assert.deepEqual(blind.decision,reference.decision)
            if (k<59+lag) assert.equal(blind.decision,null)
            if (k===59+lag) assert.equal(blind.signal.alignment.samples,lag)
          }
        }
        """
        subprocess.run(
            ["node", "--input-type=module", "-e", script], cwd=ROOT, timeout=60, check=True
        )

    def test_register_timing(self):
        combined = result("_combined")
        study = result("_register")
        reference = result("_native_register")
        self.assertEqual(study["randomSeed"], combined["randomSeed"])
        self.assertEqual(len(study["trials"]), 488)
        self.assertEqual(set(reference), {"fresh", "aligned", "lag", "mean"})
        for kind, native in reference.items():
            group = [r for r in study["trials"] if r["register"] == kind]
            self.assertEqual(len(group), 122)
            self.assertEqual(len(native), 6)
            for run in native:
                self.assertEqual(run["register"], kind)
                self.assertEqual(run["verified_commands"], 2430)
                if run["step_ms"] != 1:
                    continue
                r = group[int(run["disableSlip"])]
                self.assertEqual(r["events"], result()["events"])
                self.assertEqual(r["alarm"], run["warning"]["k"])
                self.assertEqual(r["onset"], run["onset"])
                self.assertEqual(r["loss"], run["loss_before_crossing"])
                self.assertAlmostEqual(r["set_mm"], run["permanent_mm"], places=5)
                self.assertAlmostEqual(r["peak_N"], run["peak_N"], places=5)
            for r in group[2:]:
                original = combined["trials"][r["original"]]
                self.assertEqual(r["events"], original["events"])
                self.assertEqual(r["mode"], original["mode"])
            for i in range(2, 122, 3):
                full, disabled, control = group[i : i + 3]
                self.assertEqual(disabled["events"], full["events"])
                self.assertEqual(disabled["alarm"], full["alarm"])
                self.assertEqual(control["events"][2]["target"][1], 0.70)
            for selection in [group[2::3], group[3::3], group[4::3]]:
                label = selection[0]["name"] + " " + selection[0]["mode"]
                summary = study["summary"][label]
                self.assertEqual(summary["n"], 40)
                self.assertEqual(
                    summary["delivered"], sum(r["outcome"] == "Delivered" for r in selection)
                )
                self.assertEqual(summary["alarmed"], sum(r["alarm"] is not None for r in selection))
        self.assertEqual(reference["fresh"][0]["warning"]["k"], 2279)
        self.assertEqual(reference["aligned"][0]["warning"]["k"], 2280)
        for i in range(3):
            for mode in ("fresh", "aligned"):
                caught = reference[mode][i]
                missed = reference[mode][i + 3]
                self.assertLess(caught["onset"], caught["warning"]["k"])
                self.assertIsNone(caught["loss_before_crossing"])
                self.assertEqual(caught["final_contact_bits"], 8)
                self.assertEqual(caught["warning"]["k"], missed["warning"]["k"])
                self.assertLess(missed["warning"]["k"], missed["loss_before_crossing"])
            wrong = reference["lag"][i]
            self.assertLess(wrong["warning"]["k"], wrong["onset"])
            self.assertIsNotNone(wrong["loss_before_crossing"])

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
    def test_current_words(self):
        for word in (40, 0x8000 | 40):
            self.assertEqual(sts_magnitude_ma(word), 260.0)
        self.assertEqual(sts_magnitude_ma(0x8000), 0)
        for word in (-1, 0x10000, 0.1, True):
            with self.assertRaises(ValueError):
                sts_magnitude_ma(word)

        # 6.5 mA register magnitudes, then rounded to 10 mA policy units.
        for mode, second in [("fresh", [13, 7]), ("lag", [26, 13]), ("mean", [20, 10])]:
            read = current_reader(mode)
            self.assertEqual(read([-0.26, 0.13]), [26, 13])
            self.assertEqual(read([0.13, -0.065]), second)
        with self.assertRaises(ValueError):
            current_reader("fresh")([0.0, 1000.0])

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
        self.assertNotIn("nominal_sts_phase_current", info)
        records[1]["current"]["gripper"] |= 0x8000
        decoded = inspect(records, sts_words=True)
        self.assertEqual(decoded["raw_current"]["gripper"]["maximum"], 0x8000 + 12)
        signal = decoded["nominal_sts_phase_current"]["gripper"]
        self.assertEqual(signal["maximum_magnitude_mA"], 78.0)
        self.assertEqual(signal["direction_bit_set"], 1)
        self.assertEqual(signal["distinct_magnitudes"], 1)
        with self.assertRaises(ValueError):
            inspect(reversed(records))
        with self.assertRaises(ValueError):
            inspect([])
        records[0]["current"].pop("gripper")
        with self.assertRaises(ValueError):
            inspect(records)


if __name__ == "__main__":
    unittest.main()
