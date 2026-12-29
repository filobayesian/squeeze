"""The offline copy must work from a clean directory and include only public site files."""

import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "web"))
from rehearse import assets, bundle, byte_range


class RehearsalTests(unittest.TestCase):
    def test_film_ranges(self):
        for request, expected in {
            "bytes=0-0": (0, 1),
            "bytes=150-199": (150, 200),
            "bytes=42-": (42, 200),
            "bytes=-21": (179, 200),
            "bytes=60-3500": (60, 200),
            "bytes=200-": None,
            "bytes=60-5": None,
            "bytes=-0": None,
            "bytes=-": None,
        }.items():
            with self.subTest(request=request):
                self.assertEqual(byte_range(request, 200), expected)

    def test_portable_download(self):
        with tempfile.TemporaryDirectory() as directory:
            dest = Path(directory) / "rehearsal.zip"
            with contextlib.redirect_stdout(io.StringIO()):
                bundle(dest)
            with self.assertRaises(FileExistsError):
                bundle(dest)
            with ZipFile(dest) as z:
                prefix = "Squeeze-live/"
                files = set(z.namelist())
                start = prefix + "Start Squeeze.command"
                self.assertTrue((z.getinfo(start).external_attr >> 16) & 0o100)
                expected = {
                    "LICENSE",
                    "THIRD_PARTY.md",
                    "web/rehearse.py",
                    "web/rehearsal.txt",
                    "Start here.txt",
                    "Start Squeeze.command",
                }
                for name, file in assets():
                    self.assertTrue(file.is_relative_to(ROOT / "docs"))
                    self.assertNotIn("/.", "/" + name)
                    expected.add("docs/" + name)
                    self.assertEqual(z.read(prefix + "docs/" + name), file.read_bytes())
                self.assertEqual(files, {prefix + item for item in expected})
                for name in (
                    "adapt/index.html",
                    "adapt/adapt.js",
                    "adapt/adapt.css",
                    "assets/adapt.worker.js",
                    "assets/adapt.pack",
                    "assets/motor.pack",
                    "assets/motor-scene.pack",
                    "assets/motor-check.worker.js",
                    "motor-grip.mp4",
                    "motor-replay.zip",
                    "signal.html",
                    "assets/motor-grip.jpg",
                    "assets/motor-fork.jpg",
                    "grip-challenge.mp4",
                    "assets/grip-challenge.jpg",
                    "lift/index.html",
                    "lift/lift.js",
                    "lift/lift.css",
                    "assets/lift.worker.js",
                    "assets/lift.pack",
                    "mid-lift.mp4",
                    "parcels/index.html",
                    "parcels/parcels.js",
                    "assets/parcels.worker.js",
                    "assets/parcels.pack",
                    "assets/cartons.pack",
                    "short.mp4",
                    "assets/sleeve.pack",
                    "assets/sleeve-mesh.pack",
                    "fragility.mp4",
                    "open-early.mp4",
                    "twins/index.html",
                    "live/index.html",
                    "assets/station.pack",
                    "assets/mujoco.wasm",
                    "assets/model.pack",
                    "squeeze.mp4",
                    "failure.mp4",
                    "Squeeze.pdf",
                    "assets/NOTICE.txt",
                ):
                    self.assertIn(prefix + "docs/" + name, files)


if __name__ == "__main__":
    unittest.main()
