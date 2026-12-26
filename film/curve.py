"""Recreate the grip response figure from the release and the two Blender frames."""

import argparse
import json
from pathlib import Path
import sys

from PIL import Image, ImageDraw

from art import ROOT, Canvas, BLUE, INK, WHITE, RED, MUTE, DUST, qr

sys.path.insert(0, str(ROOT / "benchmark"))
from simulate import Case, Experiment


def sweep():
    audit = json.loads((ROOT / "benchmark/results/resolution.json").read_text())
    test = Experiment.probe(Case(150.0, 0.60, 1.80))
    assert test.fingerprint == audit["release_sha256"]
    commands = [
        (f"alternative{i}", row["closure_mrad"], None) for i, row in enumerate(audit["runs"])
    ]
    tr = test.execute(commands)["branches"]
    assert len(tr) == 15 and sum(r["outcome"] == "intact" for r in tr) == 4
    for result, known in zip(tr, audit["runs"], strict=True):
        assert result["outcome"] == known["baseline"]
        assert abs(result["wall_mm"] - known["steps"][0]["peak_wall_mm"]) < 1e-6
    tips = audit["runs"][6]["steps"]
    assert len(tips) == 4 and all(s["tipped"] for s in tips) and sum(s["dent"] for s in tips) == 3
    return tr


def draw(folder, out):
    tr = sweep()
    chosen = tr[6]
    c = Canvas(folder)
    c.header("Cyberwave Builders     /     SO-101 simulation     /     15 grips")
    c.text(48, 154, "Why did a looser grip dent the carton?", 59, 770, limit=1480)
    c.text(
        50,
        223,
        "One 150 g carton. We tested 15 jaw positions from the same release. Four delivered it intact.",
        30,
        530,
        MUTE,
        limit=1490,
    )
    for i, (k, title) in enumerate(
        [(126, "1    The carton tips."), (219, "2    A finger presses it down.")]
    ):
        x = 48 + 352 * i
        y = 285
        pic = Image.open(folder / f"rgb/tipA-{k:04d}.png").convert("RGB")
        mask = Image.new("L", (336, 342))
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, 335, 341), radius=18, fill=255)
        centerx = 360
        pic = pic.crop((centerx - 236, 0, centerx + 236, 480)).resize(
            (336, 342), Image.Resampling.LANCZOS
        )
        c.im.paste(pic, (x, y), mask)
        c.text(x, 669, title, 25, 690, limit=333)
    x0, y0 = 779, 270
    c.rect(x0, y0, 772, 427, WHITE, 20)
    c.text(806, 312, "Peak wall travel (mm)", 28, 710)
    c.rect(1159, 311, 34, 4, BLUE)
    c.text(1205, 313, "Forecast", 22, 600)
    c.d.ellipse([1342, 305, 1358, 321], fill=INK)
    c.text(1371, 313, "Simulation", 22, 600)
    ax, bx, top, bottom = 854, 1500, 358, 602

    def x(n):
        return ax + (n - 12) / (30 - 12) * (bx - ax)

    def y(f):
        return bottom - f / 7 * (bottom - top)

    for k in (0, 1, 2, 4, 6):
        for i in range(ax, bx, 15 if k == 1 else 650):
            c.rect(i, y(k), min(bx - i, 8 if k == 1 else 650), 2, "#f1a190" if k == 1 else DUST)
        c.text(ax - 18, y(k), str(k), 21, 570, RED if k == 1 else MUTE, "right")
    for k in (12, 15, 18, 21, 24, 27, 30):
        c.text(x(k), 631, str(k), 21, 530, MUTE, "center")
    c.text((ax + bx) / 2, 672, "Jaw closure (mrad)", 22, 610, MUTE, "center")
    c.text(864, y(1) - 19, "Dent threshold", 20, 620, RED)
    c.d.line(
        [(x(r["command_mrad"]), y(r["predicted_wall_mm"])) for r in tr],
        fill=BLUE,
        width=4,
        joint="curve",
    )
    for i, r in enumerate(tr):
        xx = x(r["command_mrad"])
        yy = y(r["wall_mm"])
        rad = 10 if i == 6 else 7
        c.d.ellipse(
            (xx - rad, yy - rad, xx + rad, yy + rad),
            fill=RED if i == 6 else INK,
            outline=WHITE,
            width=2,
        )
    xx = x(chosen["command_mrad"])
    yy = y(chosen["wall_mm"])
    c.d.line([(xx + 12, yy), (xx + 31, yy)], fill=RED, width=2)
    c.text(
        xx + 41,
        yy,
        f"{chosen['wall_mm']:.2f} mm at {chosen['command_mrad']:.2f} mrad",
        25,
        720,
        RED,
        limit=311,
    )
    c.text(
        xx + 41,
        yy + 40,
        f"The model predicted {chosen['predicted_wall_mm']:.2f} mm.",
        21,
        530,
        MUTE,
        limit=311,
    )
    c.rect(48, 732, 1504, 2, DUST)
    c.text(
        50,
        779,
        "The weaker grip was outside the range the robot recommended.",
        33,
        720,
        INK,
        limit=1245,
    )
    c.text(
        50,
        842,
        "The carton tipped at all four simulation step sizes. Three runs crossed the dent threshold.",
        26,
        530,
        MUTE,
        limit=1265,
    )
    code = qr("https://filobayesian.github.io/squeeze/film/#failure", 3)
    c.paste(code, 1550 - code.width, 807 - code.height // 2)
    c.im.save(out, optimize=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("frames", type=Path)
    parser.add_argument("--out", type=Path, default=ROOT / "docs/assets/grip-curve.png")
    args = parser.parse_args()
    draw(args.frames, args.out)
