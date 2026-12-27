"""24-second silent split-screen cut of the physical sleeve experiment.

Only the edit clock and the drawn labels change between frames. The camera
takes read the same MuJoCo logs that produce the quantitative report.
"""

import argparse
from functools import lru_cache
import json
from pathlib import Path

from art import Canvas, DUST, FPS, INK, MUTE, ROOT, WHITE
from cut import APPLE, BAD, GOOD, MIDPOINTS, Cut, encode


class SleeveCut(Cut):
    def __init__(self, base, draft=False):
        self.base = base
        self.renders = base / ("inspect" if draft else "renders")
        self.preview = draft
        self.data = {
            p.stem: json.loads(p.read_text()) for p in base.glob("crush*.json")
        }
        self.audit = json.loads((base / "runs/summary.json").read_text())
        self.plans = [self.audit[k]["plan"] for k in ("original", "changed")]
        self.angles = [p["closure_mrad"] for p in self.plans]
        self.branches = [self.audit["changed"][name] for name in ("old", "new")]
        self.strength = [self.audit[k]["strength"] for k in ("original", "changed")]
        if self.angles != [b["command_mrad"] for b in self.branches]:
            raise ValueError("Check probe selection")
        for a, b in (("crushOld", "crushNew"), ("crushOldRoute", "crushNewRoute")):
            if self.data[a]["time_s"] != self.data[b]["time_s"]:
                raise ValueError("Mismatched timestamps")
        self.height = self.audit["dims_mm"][2]

    def split(self, keys, i, title, sub):
        c = Canvas(self.base)
        c.text(800, 54, title, 65, 780, INK, "center", limit=1510)
        c.text(800, 119, sub, 33, 565, MUTE, "center", limit=1520)
        for side, key in enumerate(keys):
            c.paste(self.frame(key, i).crop((27, 0, 823, 610)), side * 804, 154)
        return c

    def labels(self, c, keys, k, ending=False):
        for j, key in enumerate(keys):
            h = self.data[key]["height"][k]
            loss = self.height - h
            danger = loss >= self.height / 2
            label = ("Old grip", "New grip")[j]
            text = label + f"   ·   {self.angles[j]:.1f} mrad"
            if ending:
                text = "Crushed on white" if danger else "Intact on green"
            left = 39 + 804 * j
            col = BAD if danger else GOOD if ending else INK
            c.text(left, 819, text, 40, 735, col, limit=504)
            c.text(left + 715, 819, f"{h:.1f} mm tall", 40, 750, col, "right")
            c.rect(left, 861, 715, 14, DUST, 7)
            c.rect(
                left,
                861,
                max(0, round(715 * min(1, h / self.height))),
                14,
                BAD if danger else GOOD,
                7,
            )
        return c.im

    def pinch(self, k, hook=False):
        keys = ("crushOld", "crushNew")
        if hook:
            title = "Same fragile carton. Two grips."
            sub = "SO-101    /    Cyberwave scene    /    MuJoCo simulation"
        else:
            title = "Watch the lid as the fingers close."
            sub = "Same starting state. Only the jaw command changes. The collapse plays at 1/12 speed."
        c = self.split(keys, k, title, sub)
        return self.labels(c, keys, k)

    def strong(self, k):
        c = Canvas(self.base)
        c.brand(52, 78, 56)
        c.text(47, 223, "This grip works", 70, 770, limit=618)
        c.text(47, 302, "on a sturdy carton.", 70, 770, limit=621)
        c.text(
            54,
            442,
            f"{self.audit['grams']} g   ·   Friction {self.audit['mu']:.2f}",
            39,
            600,
            MUTE,
        )
        c.text(54, 498, f"Wall resistance {self.strength[0]:.1f} N", 39, 600, MUTE)
        c.text(50, 639, f"{self.angles[0]:.1f} mrad", 79, 790, INK)
        c.text(54, 718, "Original jaw closure", 37, 580, MUTE)
        c.paste(self.frame("crushOriginal", k), 704, 145)
        if self.data["crushOriginal"]["flags"][k] == 8:
            c.tag(54, 785, "Delivered intact", 33, GOOD, WHITE)
        return c.im

    def tests(self, k):
        c = self.split(
            ("crushBeforeTest", "crushAfterTest"),
            k,
            "Now weaken just the walls.",
            "One test lift each. The model sees only the arm’s six joint angles.",
        )
        for j, (key, label) in enumerate(
            [("crushBeforeTest", "Original"), ("crushAfterTest", "More fragile")]
        ):
            x = MIDPOINTS[j]
            c.text(
                x,
                813,
                f"{label}   ·   {self.strength[j]:.1f} N wall",
                43,
                745,
                APPLE if j else INK,
                "center",
            )
            c.text(x, 868, "150 g    /    Friction 0.70", 28, 595, MUTE, "center")
        return c.im

    @lru_cache(1)
    def forecasts(self):
        c = Canvas(self.base)
        c.text(
            800,
            105,
            "The robot chooses a gentler grip.",
            78,
            780,
            INK,
            "center",
            limit=1510,
        )
        c.text(
            800,
            201,
            "The old grip is outside the new predicted range.",
            42,
            560,
            MUTE,
            "center",
        )

        def x(v):
            return round(441 + 1070 * (v - 14) / 12)

        for j, p in enumerate(self.plans):
            a = p["closure_mrad"]
            lo, hi = p["low_mrad"], p["high_mrad"]
            y = 381 + j * 222
            col = APPLE if j else INK
            c.text(67, y - 23, ("Original", "More fragile")[j], 43, 740, col)
            c.text(67, y + 37, f"{self.strength[j]:.1f} N wall", 35, 590, MUTE)
            c.rect(x(14), y - 6, x(26) - x(14), 12, DUST, 6)
            c.rect(x(lo), y - 17, x(hi) - x(lo), 34, "#92ddc8", 12)
            c.text(x(lo), y + 60, f"{lo:.1f}", 31, 595, MUTE, "center")
            c.text(x(hi), y + 60, f"{hi:.1f}", 31, 595, MUTE, "center")
            c.rect(x(a) - 4, y - 34, 8, 68, col, 4)
            c.text(x(a), y - 76, f"{a:.1f} mrad", 42, 750, col, "center")
        for y in range(469, 636, 21):
            c.rect(x(self.angles[0]) - 2, y, 4, 11, MUTE)
        c.text(x(self.angles[0]), 676, "Old grip", 31, 675, MUTE, "center")
        c.text(
            800,
            806,
            "More milliradians means the fingers close further.",
            36,
            605,
            INK,
            "center",
        )
        return c.im

    def transfer(self, k):
        keys = ("crushOldRoute", "crushNewRoute")
        c = self.split(
            keys,
            k,
            "Only one carton leaves the pad.",
            "The arm repeats the same motion in both trials. The green pad is the goal.",
        )
        for j, key in enumerate(keys):
            flags = self.data[key]["flags"][k]
            where = (
                "On white"
                if flags & 4
                else "On green"
                if flags & 8
                else "In grip"
                if flags & 3
                else "No contact"
            )
            col = BAD if not j else GOOD
            c.text(
                MIDPOINTS[j],
                826,
                ("Old grip" if not j else "New grip") + "   ·   " + where,
                46,
                730,
                col,
                "center",
            )
        return c.im

    @lru_cache(1)
    def endcard(self):
        keys = ("crushWhite", "crushGreen")
        c = self.split(
            keys,
            0,
            "Only the gentler grip delivers.",
            "Squeeze    /    SO-101 simulation    /    filobayesian.github.io/squeeze",
        )
        return self.labels(c, keys, 0, True)

    def draw(self, i):
        if i < 2 * FPS:
            return self.pinch(round(27 + i * 76 / (2 * FPS - 1)), True)
        if i < 6 * FPS:
            return self.strong(i - 2 * FPS)
        if i < 10 * FPS:
            return self.tests(i - 6 * FPS)
        if i < 12.5 * FPS:
            return self.forecasts()
        if i < 17.5 * FPS:
            return self.pinch(i - int(12.5 * FPS))
        if i < 21.5 * FPS:
            return self.transfer(i - int(17.5 * FPS))
        return self.endcard()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("folder", type=Path)
    cli.add_argument("--out", type=Path, default=ROOT / "docs")
    cli.add_argument("--crf", type=int, default=17)
    cli.add_argument("--threads", type=int, default=5)
    opts = cli.parse_args()
    cut = SleeveCut(opts.folder)
    (opts.out / "assets").mkdir(parents=True, exist_ok=True)
    cut.endcard().save(
        opts.out / "assets/crush.jpg", quality=95, subsampling=0, optimize=True
    )
    encode(opts.out / "fragility.mp4", 24 * FPS, cut.draw, opts)
