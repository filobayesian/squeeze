"""The two sizes must reach MuJoCo, while the policy only sees encoders and side."""

import gzip
import json
from pathlib import Path
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
BENCH = ROOT / "benchmark"
ASSETS = ROOT / "docs" / "assets"
sys.path.insert(0, str(BENCH))

from showcase import PARCELS, package_scenes, replay, run, specimens
from simulate import Case, Experiment, Regrasp
from plant import Station
from walls import run as wall_demo


def load(name):
    with gzip.open(ASSETS / (name + ".pack"), "rt") as f:
        return json.load(f)


class TwoPackages(unittest.TestCase):
    def test_graphics_follow_physical_dimensions(self):
        skins = load("cartons")
        cases = package_scenes()
        self.assertEqual(load("parcels"), cases)
        self.assertLess(skins["fold_start_mm"], 1.0)
        self.assertGreater(skins["fold_full_mm"], 1.0)
        for case in cases:
            scene = Station(dims=tuple(case["dims"]))
            self.assertIn('assetdir="assets"', case["xml"])
            root = ET.fromstring(case["xml"])
            self.assertTrue(
                all(
                    not Path(e.attrib["file"]).is_absolute()
                    for e in root.findall(".//mesh")
                    if "file" in e.attrib
                )
            )
            shell = scene.m.geom_size[scene.geoms[0]] * np.array([2000, 4000, 2000])
            np.testing.assert_allclose(shell, np.tile(case["dims"], (2, 1)))
            spec = skins["packages"][case["id"]]
            self.assertEqual(spec["dims"], case["dims"])
            pos = np.array(spec["pos"])
            self.assertEqual(pos.shape, (len(spec["uv"]), 3))
            self.assertEqual(np.array(spec["fold"]).shape, pos.shape)
            np.testing.assert_allclose(np.ptp(pos, axis=0), case["dims"], atol=0.1)
            closed = pos + np.asarray(spec["close"])
            self.assertAlmostEqual(np.ptp(closed[:, 1]), 21.0, delta=0.1)

    def test_frozen_commands_trade_places(self):
        published = json.loads((BENCH / "results/showcase.json").read_text())
        self.assertEqual(specimens(), published["inputs"])
        fresh = run(None)
        tall, short = PARCELS.keys()
        for key, other in [(tall, short), (short, tall)]:
            p = fresh["parcels"][key]
            recipient = p["runs"]["own"]
            swap = p["runs"]["swapped"]
            self.assertEqual(recipient["command_mrad"], p["choice"]["closure_mrad"])
            self.assertEqual(
                swap["command_mrad"], fresh["parcels"][other]["choice"]["closure_mrad"]
            )
            self.assertEqual(recipient["outcome"], "intact")
            self.assertEqual(swap["outcome"], "dented" if key == tall else "slipped")
            self.assertIsNone(swap["predicted_N"])
            for label, row in p["runs"].items():
                saved = published["parcels"][key]["runs"][label]
                self.assertAlmostEqual(row["command_mrad"], saved["command_mrad"], delta=0.001)
                self.assertAlmostEqual(row["wall_mm"], saved["wall_mm"], delta=0.03)
                self.assertEqual([r["dt_ms"] for r in saved["steps"]], [2.0, 1.0, 0.5, 0.25])
                for r in saved["steps"]:
                    self.assertEqual(row["outcome"], r["outcome"])
                    self.assertLess(r["peak_pad_N"], 20)
                    self.assertLess(r["max_penetration_mm"], 2)
                    if row["outcome"] == "slipped":
                        self.assertAlmostEqual(r["airborne_without_grip_mm"], 34, delta=1)
        self.assertTrue(published["parcels"][tall]["runs"]["swapped"]["steps"][0]["dent_on_dock"])
        self.assertLess(
            fresh["parcels"][tall]["choice"]["closure_mrad"],
            fresh["parcels"][short]["choice"]["closure_mrad"],
        )

    def test_previous_grip_on_a_changed_surface(self):
        """Check the live friction edit independently of the browser and renderer."""
        dims, _ = PARCELS["short"]
        old, new = (
            Experiment.probe(Case(75.0, mu, 4.5), robot=Regrasp(dims=dims)) for mu in (0.60, 0.30)
        )
        self.assertFalse(np.array_equal(old.ticks, new.ticks))
        first = old.choice["closure_mrad"]
        second = new.choice["closure_mrad"]
        self.assertAlmostEqual(first, 20.04, delta=0.01)
        self.assertAlmostEqual(second, 29.25, delta=0.01)
        # Both alternatives use the slippery parcel's state after its new probe.
        # Finer steps replay the exact motor commands of each 2 ms pickup.
        for command, outcome in [(first, "slipped"), (second, "intact")]:
            rows = replay(new, command, (1, 2, 4, 8))
            self.assertEqual([r["dt_ms"] for r in rows], [2, 1, 0.5, 0.25])
            for row in rows:
                self.assertEqual(row["outcome"], outcome)
                self.assertLess(row["peak_pad_N"], 20)
                self.assertLess(row["max_penetration_mm"], 2)
                if outcome == "slipped":
                    self.assertGreater(row["airborne_without_grip_mm"], 25)
                else:
                    self.assertAlmostEqual(row["carry_N"], 1.85, delta=0.02)

    def test_only_wall_resistance_changes(self):
        """Neither command depends on a delivery or the material settings."""
        result = wall_demo(audit=True)
        a, b = result["original"], result["changed"]
        self.assertEqual(result["rule"], "jawHigh")
        self.assertEqual(result["fraction"], 0.82)
        self.assertTrue(a["probe_ok"] and b["probe_ok"])
        self.assertNotEqual(a["release_sha256"], b["release_sha256"])
        self.assertEqual([k for k in a["carton"] if a["carton"][k] != b["carton"][k]], ["strength"])
        self.assertEqual([x["carton"]["strength"] for x in (a, b)], [4.5, 1.6])
        (initial,) = a["branches"]
        old, new = b["branches"]
        self.assertEqual(initial["command_mrad"], old["command_mrad"])
        self.assertGreater(old["command_mrad"], new["command_mrad"])
        for trial, pickup in [(a, initial), (b, new)]:
            plan = trial["choice"]
            expected = 0.18 * plan["low_mrad"] + 0.82 * plan["high_mrad"]
            self.assertAlmostEqual(pickup["command_mrad"], expected)
        for record, outcome, peak in [
            (initial, "intact", 0.18),
            (old, "dented", 1.18),
            (new, "intact", 0.95),
        ]:
            self.assertAlmostEqual(record["wall_mm"], peak, delta=0.01)
            self.assertEqual([r["dt_ms"] for r in record["steps"]], [2, 1, 0.5, 0.25])
            for row in record["steps"]:
                self.assertEqual(row["outcome"], outcome)
                self.assertLess(row["peak_pad_N"], 20)
                self.assertLess(row["max_penetration_mm"], 2)
                self.assertEqual(row["dent_on_dock"], outcome == "dented")
                self.assertEqual(row["final_wall_mm"] >= 1, outcome == "dented")

    @unittest.skipUnless(
        shutil.which("node") and (ROOT / "web/node_modules/@mujoco/mujoco/package.json").is_file(),
        "Run npm ci in web/ first",
    )
    def test_browser_engine(self):
        subprocess.run(
            ["node", str(ROOT / "web/check-parcels.mjs")], check=True, capture_output=True
        )

    @unittest.skipUnless(shutil.which("ffprobe"), "FFmpeg needed to check the film exports")
    def test_phone_and_fragility_cuts(self):
        for name, width, height, seconds in [
            ("short.mp4", 900, 1600, 26),
            ("fragility.mp4", 1600, 900, 24),
            ("dent.mp4", 1600, 900, 24),
        ]:
            with self.subTest(film=name):
                meta = subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-show_streams",
                        "-of",
                        "json",
                        str(ROOT / "docs" / name),
                    ]
                )
                (stream,) = json.loads(meta)["streams"]
                self.assertEqual(stream["codec_name"], "h264")
                self.assertEqual(stream["pix_fmt"], "yuv420p")
                self.assertEqual((stream["width"], stream["height"]), (width, height))
                self.assertEqual(float(stream["duration"]), seconds)
                self.assertEqual(int(stream["nb_frames"]), seconds * 24)


if __name__ == "__main__":
    unittest.main()
