"""Build the small reproducible motor-log demo without any scene or physics engine."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / "docs" / "motor-replay.zip"
FILES = (
    "LICENSE",
    "web/motor-kit.txt",
    "web/motor-servo.mjs",
    "web/motor-replay.mjs",
    "web/motor-policy.mjs",
    "web/grip-model.mjs",
    "web/replay-motors.mjs",
    "docs/assets/motor.pack",
    "benchmark/results/motor_log.json",
)


def bundle(path=KIT):
    with ZipFile(path, "w") as archive:
        for name in FILES:
            target = "Start here.txt" if name == "web/motor-kit.txt" else name
            info = ZipInfo("Squeeze-motors/" + target)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, (ROOT / name).read_bytes(), ZIP_DEFLATED, 9)


if __name__ == "__main__":
    bundle()
    print(KIT)
