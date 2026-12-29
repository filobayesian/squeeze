"""Verify the bundled fixtures, paired scores, evidence tables and release assets."""

import csv
import gzip
import hashlib
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from urllib.parse import unquote, urlparse
from zipfile import ZipFile
from tempfile import TemporaryDirectory
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
BENCH = ROOT / "benchmark"
TRAINING = ROOT / "training"
DATA = BENCH / "results"
SITE = ROOT / "docs"
sys.path[:0] = [str(BENCH), str(TRAINING)]
import cases
import cyberwave_scene
import create_scene
import twins
from simulate import KIT
import rate_study
import recovery
import inverse_test
import effects
import check_browser
import score_twins
from fit import check_data
from sparse import Sampled, Restore, TICK, complete


class SceneTests(unittest.TestCase):
    def test_portable_scene(self):
        result = cyberwave_scene.local()
        self.assertTrue(result["matches_release"])
        self.assertEqual(result["matching_meshes"], 13)
        self.assertEqual(create_scene.recipe()["boxes"], 19)
        self.assertEqual(create_scene.recipe()["visibility"], "private")

    def test_private_export_labels(self):
        xml = (BENCH / "scene/mujoco_scene.xml").read_bytes()
        sample = b"0" * 32
        renamed = xml.replace(
            b'model="Fragile Grip"', b'model="env_00000000-0000-0000-0000-000000000000"'
        )
        renamed = renamed.replace(b"so101__", sample + b"__").replace(b"shell__", b"1" * 32 + b"__")
        self.assertEqual(cyberwave_scene.portable(renamed), xml)
        with self.assertRaises(ValueError):
            cyberwave_scene.portable(b"<!DOCTYPE test>" + xml)

    def test_altered_archive_detected(self):
        buffer = io.BytesIO()
        with ZipFile(buffer, "w") as z:
            z.writestr("mujoco_scene.xml", (BENCH / "scene/mujoco_scene.xml").read_bytes())
            for name in cyberwave_scene.MANIFEST["meshes"]:
                z.writestr(name, b"truncated")
        result = cyberwave_scene.check_bundle(buffer)
        self.assertTrue(result["portable_xml_matches"])
        self.assertFalse(result["matches_release"])

    def test_material_disjointness_and_fixtures(self):
        for train, test in zip(cases.CALIBRATION, cases.WITHHELD, strict=True):
            for a, b in train:
                for c, d in test:
                    self.assertTrue(b < c or d < a)
        film = json.loads((BENCH / "film.json").read_text())
        held = cases.suite("withheld")
        self.assertEqual(film, [held[803], held[244]])
        check_data()
        for split, file, n in [("observer", "band-ramps", 3200), ("fit", "band-input", 2400)]:
            with np.load(TRAINING / f"data/{file}.npz", allow_pickle=False) as d:
                expected = [list(row.values()) for row in cases.suite(split, n)]
                np.testing.assert_array_equal(expected, d["cases"])

    def test_server_fixture_matches_material_pairs(self):
        packed = json.loads(gzip.decompress((SITE / "twins/cases.pack").read_bytes()))
        for block, (a, b) in zip(twins.design(), packed, strict=True):
            self.assertEqual(a, block["cases"][0])
            self.assertEqual(b, block["cases"][-1])

    def test_raw_log_controls(self):
        for letter in "AB":
            for variant in ["steady", "swap"]:
                f = BENCH / f"contact/{letter}-{variant}.csv.gz"
                rows = np.genfromtxt(f, delimiter=",", names=True)
                self.assertEqual(len(rows), 2086)
                np.testing.assert_allclose(np.diff(rows["time_s"]), 0.01, atol=1.0e-10)
                self.assertTrue(np.all(rows["shell_command"] == 0))
                self.assertTrue(np.all(rows["shell_actuation"] == 0))
                self.assertGreater(rows["fixed_pad_N"].max(), 0.0)
                self.assertEqual(
                    bool(rows["max_wall_mm"].max() >= 1), letter == "A" and variant == "swap"
                )


class ScoreTests(unittest.TestCase):
    def recorded(self, name):
        return json.loads((DATA / (name + ".json")).read_text())

    def test_recompute_material_scores(self):
        blocks = twins.design()
        rows = score_twins.read(DATA / "twins.csv", blocks)
        result = score_twins.analyze(rows)
        self.assertEqual(result, self.recorded("twins"))
        friction = result["axes"]["mu"]
        self.assertEqual(friction["paired_cartons"], 373)
        self.assertEqual(friction["both_chosen"]["own"]["intact"], 737)
        self.assertEqual(friction["both_chosen"]["swapped"]["intact"], 418)
        self.assertEqual(friction["all"]["own"]["intact"], 810)

    def test_unmatched_intervention_rejected(self):
        with (DATA / "twins.csv").open(newline="") as src:
            source = csv.DictReader(src)
            first = [next(source) for _ in range(32)]
            first[1]["release_sha256"] = "0" * 64
        with TemporaryDirectory() as temp:
            path = Path(temp) / "bad.csv"
            with path.open("w", newline="") as out:
                w = csv.DictWriter(out, fieldnames=first[0].keys())
                w.writeheader()
                w.writerows(first)
            with self.assertRaisesRegex(ValueError, "physical start"):
                score_twins.read(path, twins.design(1))

    def test_timing(self):
        self.assertEqual(rate_study.summarize(DATA / "rate.csv"), self.recorded("rate"))
        self.assertEqual(recovery.summarize(DATA / "recovery.csv"), self.recorded("recovery"))

    def test_alternative_controllers(self):
        result = inverse_test.summarize(DATA / "inverse.csv")
        self.assertEqual(result, self.recorded("inverse"))
        full = result["suites"]["full"]
        self.assertEqual(full["attempted_both"], 312)
        self.assertEqual(full["methods"]["world"]["both_hit"], 182)
        self.assertEqual(full["methods"]["eight"]["both_hit"], 77)

    def test_impact_forecast(self):
        result = effects.summarize(DATA / "effects.csv")
        self.assertEqual(result, self.recorded("effects"))
        self.assertEqual(round(result["errors"]["paired"]["change_mae_N"], 3), 0.055)

    def test_browser_counts(self):
        result = check_browser.compare(DATA / "browser.csv")
        # Percentiles can differ in the last bit across numerical libraries.
        ref = self.recorded("browser")
        self.assertEqual(result["force_pairs"], ref["force_pairs"])
        for variant in ["steady", "target0", "target1"]:
            self.assertEqual(result[variant]["wasm"], ref[variant]["wasm"])
            self.assertEqual(
                result[variant]["outcome_changed_indices"], ref[variant]["outcome_changed_indices"]
            )


class SamplingTests(unittest.TestCase):
    def test_dropped_packets_never_reach_predictor(self):
        with np.load(KIT / "results/band-observer.npz", allow_pickle=False) as d:
            ref = d["ref"]
        ticks = np.loadtxt(KIT / "data/squeeze-A-lane-0.csv", delimiter=",", dtype=int)
        model = Restore()
        for phase in range(3):
            s = Sampled(phase, ref, 0, model)
            observed = []
            for i, packet in enumerate(ticks):
                received = s.receives(i)
                if not received:
                    with self.assertRaises(ValueError):
                        s.read(i, packet * TICK)
                reading = s.read(i, packet * TICK if received else None)
                observed.append(np.rint(reading / TICK).astype(int))
                if received:
                    np.testing.assert_array_equal(observed[-1], packet)
            self.assertEqual(s.count, 94)
            counts = np.stack(observed)
            restored = complete(counts, 123, 62, 12.0, phase, model)
            keep = [i for i in range(len(ticks)) if s.receives(i)]
            np.testing.assert_array_equal(restored[keep], ticks[keep])
            np.testing.assert_array_equal(restored[:124], counts[:124])


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.ids = set()

    def handle_starttag(self, tag, attributes):
        opts = dict(attributes)
        if "id" in opts:
            self.ids.add(opts["id"])
        for name in ["src", "href", "poster"]:
            if name in opts:
                self.links.append(opts[name])


class PublicFiles(unittest.TestCase):
    def test_site_links(self):
        pages = list(SITE.rglob("*.html"))
        self.assertGreaterEqual(len(pages), 5)
        for p in pages:
            html = Links()
            html.feed(p.read_text())
            for value in html.links:
                u = urlparse(value)
                if u.scheme or u.netloc:
                    self.assertEqual(u.scheme, "https")
                    continue
                dest = (p.parent / unquote(u.path)).resolve()
                self.assertTrue(dest.is_relative_to(SITE))
                if u.path:
                    if dest.is_dir():
                        dest /= "index.html"
                    self.assertTrue(dest.is_file(), f"{p.name} -> {value}")
                elif p == SITE / "adapt/index.html" and u.fragment.startswith("run="):
                    # A shared replay encodes physics events in its fragment.
                    # Verify every tick and property against the recorded miss.
                    self.assertEqual(u.query, "case=miss")
                    study = json.loads((DATA / "motor_combined.json").read_text())
                    trial = study["trials"][203]
                    self.assertEqual(trial["outcome"], "Dropped")
                    self.assertLess(trial["alarm"], trial["loss"])
                    with gzip.open(SITE / "assets/motor-scene.pack", "rt") as file:
                        start = json.load(file)["settings"]["start"]
                    expected = []
                    target = None
                    for event in trial["events"]:
                        target = event.get("target", target)
                        g, mu, wall = target
                        values = [
                            event["k"] - start,
                            g,
                            round(mu * 100),
                            round(wall * 100),
                            int(event.get("place", False)),
                        ]
                        expected.append(".".join(map(str, values)))
                    self.assertEqual(u.fragment, "run=" + ",".join(expected))
                elif u.fragment:
                    self.assertIn(u.fragment, html.ids)

    def test_film_and_brief(self):
        for asset in ["squeeze.mp4", "Squeeze.pdf"]:
            self.assertEqual(
                hashlib.sha256((KIT / asset).read_bytes()).digest(),
                hashlib.sha256((SITE / asset).read_bytes()).digest(),
            )
        self.assertLess((SITE / "squeeze.mp4").stat().st_size, 10_000_000)
        self.assertTrue((SITE / "assets/cover.jpg").is_file())
        if shutil.which("ffprobe"):
            payload = subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_streams",
                    "-of",
                    "json",
                    str(SITE / "squeeze.mp4"),
                ]
            )
            streams = json.loads(payload)["streams"]
            self.assertEqual(len(streams), 1)
            self.assertEqual(streams[0]["codec_name"], "h264")
            self.assertEqual(float(streams[0]["duration"]), 60.0)

    @unittest.skipUnless(shutil.which("node"), "Install Node for the browser mesh test")
    def test_browser_meshes(self):
        subprocess.run(["node", str(ROOT / "web/check-meshes.mjs")], check=True)

    @unittest.skipUnless(
        shutil.which("node") and (ROOT / "web/node_modules/@mujoco/mujoco/package.json").is_file(),
        "Install web dependencies for the independent WASM smoke test",
    )
    def test_wasm_pickup(self):
        case = cases.suite()[196]
        goals = cases.requests()[196]
        result = subprocess.run(
            ["node", str(ROOT / "web/check-engine.mjs")],
            input=json.dumps({"cases": [case], "goals": [goals.tolist()]}),
            text=True,
            capture_output=True,
            check=True,
        )
        rows = list(csv.DictReader(io.StringIO(result.stdout)))
        self.assertEqual([x["policy"] for x in rows], ["steady", "target0", "target1"])
        for v, r in zip(goals, rows[1:], strict=True):
            self.assertEqual(r["outcome"], "intact")
            self.assertAlmostEqual(float(r["carry_N"]), v, delta=0.1)


if __name__ == "__main__":
    unittest.main()
