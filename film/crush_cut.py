"""A 24-second comparison and a nine-second release intervention on the free flex.

Only the edit clock and the drawn labels change between frames. The camera
takes read the same MuJoCo logs that produce the quantitative report.
"""

import argparse
from functools import lru_cache
import json
from pathlib import Path

import numpy as np

from art import BLUE, RED, Canvas, DUST, FPS, INK, MUTE, ROOT, WHITE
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
        self.torques = [p["torque_mNm"] for p in self.plans]
        self.branches = [self.audit["changed"][name] for name in ("old", "new")]
        self.strength = [self.audit[k]["strength"] for k in ("original", "changed")]
        if self.torques != [b["torque_mNm"] for b in self.branches]:
            raise ValueError("Check probe selection")
        for a, b in (("crushOld", "crushNew"), ("crushOldRoute", "crushNewRoute")):
            if self.data[a]["time_s"] != self.data[b]["time_s"]:
                raise ValueError("Mismatched timestamps")
        self.width = self.audit["dims_mm"][1]
        if self.data["crushOld"]["time_s"] != self.data["crushEarly"]["time_s"]:
            raise ValueError("Mismatched timing in release control")

    def force_trace(self):
        """Plot every measured sample through release. Use the same time origin on both panels."""
        c = Canvas(self.base)
        root = self.base / "runs" / "changed"
        with np.load(root / "opened.npz") as f:
            start = float(f["opening"]) * 0.01
        curves = []
        for name, colour in (("early", BLUE), ("old", RED)):
            with np.load(root / (name + ".npz")) as f:
                dt = float(f["dt"])
                time = np.arange(len(f["q"])) * dt - start
                keep = (time >= -1e-8) & (time <= 3.2 + 1e-8)
                force = f["normal"][keep].min(axis=1)
                width = f["widths"][keep].min(axis=1)
                opening = float(f["opening"]) * 0.01 - start
                curves.append((time[keep], force, width, opening, colour))
        split = curves[0][3]
        mask = curves[0][0] < split - 1e-8
        for field in (1, 2):
            assert np.array_equal(curves[0][field][mask], curves[1][field][mask])
        c.text(
            57, 62, "What happens if the gripper lets go sooner?", 60, 790, limit=1480
        )
        c.text(
            60,
            126,
            f"Same carton. Same {self.torques[0]:.0f} mN·m torque limit. The two runs match until the first opening command.",
            33,
            555,
            MUTE,
            limit=1480,
        )
        lo, hi = 162, 1316

        def x(t):
            return lo + (hi - lo) * t / 3.2

        for t, _, _, opening, colour in curves:
            c.text(
                x(opening),
                204,
                ("Open early" if colour == BLUE else "Open later")
                + f"  ·  {opening:.2f} s",
                29,
                750,
                colour,
                "center",
            )
            for y in range(228, 767, 15):
                c.rect(round(x(opening)) - 1, y, 3, 7, colour)
        for bottom, top, limits, marks, field in [
            (439, 241, (0, 3.2), [0, 1.2, 2.4, 3], 1),
            (754, 535, (7, 23), [9, 11, 17, 22], 2),
        ]:

            def y(v):
                return bottom - (v - limits[0]) * (bottom - top) / (
                    limits[1] - limits[0]
                )

            c.text(
                60,
                204 if field == 1 else 501,
                "Squeeze force" if field == 1 else "Carton width",
                31,
                740,
                INK,
            )
            for value in marks:
                level = round(y(value))
                c.text(
                    lo - 20,
                    level,
                    f"{value:g} " + ("N" if field == 1 else "mm"),
                    24,
                    620,
                    MUTE,
                    "right",
                )
                c.rect(lo, level, hi - lo, 2, DUST)
            if field == 1:
                level = round(y(self.strength[1]))
                for cx in range(lo, hi, 16):
                    c.rect(cx, level, 10, 3, MUTE)
                c.text(hi + 21, level, "Force limit", 28, 650, MUTE)
            for t, force, width, opening, colour in curves:
                seq = force if field == 1 else width
                line = [(round(px), round(py)) for px, py in zip(x(t), y(seq))]
                k = int(mask.sum())
                c.d.line(line[:k], fill=INK, width=5)
                c.d.line(line[k - 1 :], fill=colour, width=5)
                if field == 2:
                    label = "Dented" if colour == BLUE else "Crushed"
                    c.text(hi + 21, round(y(seq[-1])), label, 31, 740, colour)
        for step in np.arange(0, 3.21, 0.4):
            c.text(x(step), 787, f"{step:.1f}", 25, 600, MUTE, "center")
        c.text(
            (lo + hi) / 2,
            845,
            "Seconds since the gripper started closing",
            30,
            680,
            INK,
            "center",
        )
        return c.im

    def split(self, keys, i, title, sub):
        c = Canvas(self.base)
        c.text(800, 54, title, 65, 780, INK, "center", limit=1510)
        c.text(800, 119, sub, 33, 565, MUTE, "center", limit=1520)
        for side, key in enumerate(keys):
            c.paste(self.frame(key, i).crop((27, 0, 823, 610)), side * 804, 154)
        return c

    def labels(self, c, keys, k, ending=False, control=False):
        limit = self.strength[1]
        for j, key in enumerate(keys):
            values = self.data[key]
            width = values["width"][k]
            pinch = values["peak" if ending else "pinch"][k]
            over = pinch > limit
            crushed = values["set_mm"][k] >= self.audit["law"]["crush_mm"]
            text = ("Old grip", "New grip")[j]
            if control:
                text = ("Keep closing", "Open early")[j]
            if ending:
                text = "Crushed" if crushed else ("Dented" if control else "Intact")
            left = 36 + 804 * j
            col = BAD if over else GOOD
            c.text(left, 810, text, 39, 765, INK, limit=260)
            c.text(
                left + 383,
                810,
                (
                    (">" if over and round(pinch, 2) == limit else "")
                    + f"{pinch:.2f} N"
                    + (" peak" if ending else "")
                ),
                39,
                770,
                col,
                "center",
                limit=223,
            )
            c.text(left + 721, 810, f"{width:.1f} mm", 39, 740, INK, "right")
            scale = 721 / (limit * 1.35)
            c.rect(left, 855, 721, 14, DUST, 7)
            c.rect(left, 855, max(0, round(min(721, pinch * scale))), 14, col, 7)
            x = round(left + limit * scale)
            c.rect(x - 6, 846, 12, 32, WHITE, 4)
            c.rect(x - 3, 846, 6, 32, INK, 3)
        return c.im

    def pinch(self, k, hook=False):
        keys = ("crushOld", "crushNew")
        if hook:
            title = "Same fragile carton. Two grips."
            sub = "SO-101    /    Cyberwave scene    /    MuJoCo simulation"
        else:
            title = "Watch the width between the fingers."
            sub = f"Red means both fingers exceed {self.strength[1]:.1f} N. Only the motor torque limit changes."
        return self.labels(self.split(keys, k, title, sub), keys, k)

    def intervention(self, i):
        # The two runs are identical until the opening command. Pause before
        # that command so viewers have time to compare the matching grips.
        keys = ("crushOld", "crushEarly")
        seconds = i / FPS
        switch = self.data["crushEarly"]["opened_s"]
        same = max(
            k for k, t in enumerate(self.data["crushEarly"]["time_s"]) if t <= switch
        )
        if seconds < 2.7:
            frame = round(same * seconds / 2.7)
            title = "Will it keep crushing after release?"
            sub = f"Same {self.torques[0]:.0f} mN·m grip. Same carton. Both fingers must exceed {self.strength[1]:.1f} N for lasting damage."
        elif seconds < 3.65:
            frame = same
            title = "Now open the gripper on the right."
            sub = "Both cartons have experienced the same squeeze up to this point."
        elif seconds < 6.95:
            frame = round(
                same
                + (len(self.data[keys[0]]["time_s"]) - 1 - same)
                * (seconds - 3.65)
                / 3.3
            )
            title = "Only the left gripper keeps squeezing."
            sub = "The force bar turns red when both fingers exceed the limit. The number on the right shows width."
        else:
            keys = ("crushWhite", "crushEarlyEnd")
            frame = 0
            title = "The early release stops the crush."
            sub = "The dent remains.    /    Cyberwave SO-101    /    MuJoCo with a custom material rule"
        return self.labels(
            self.split(keys, frame, title, sub),
            keys,
            frame,
            ending=seconds >= 6.95,
            control=True,
        )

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
        c.text(54, 498, f"Force limit {self.strength[0]:.1f} N", 39, 600, MUTE)
        c.text(50, 639, f"{self.torques[0]:.0f} mN·m", 79, 790, INK)
        c.text(54, 718, "Motor torque limit", 37, 580, MUTE)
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
            c.text(
                x,
                868,
                f"{self.audit['grams']} g    /    Friction 0.70",
                28,
                595,
                MUTE,
                "center",
            )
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
            return round(441 + 1030 * (v - 120) / 195)

        for j, p in enumerate(self.plans):
            a = p["torque_mNm"]
            lo, hi = p["low_mNm"], p["high_mNm"]
            y = 381 + j * 222
            col = APPLE if j else INK
            c.text(67, y - 23, ("Original", "More fragile")[j], 43, 740, col)
            c.text(67, y + 37, f"{self.strength[j]:.1f} N wall", 35, 590, MUTE)
            c.rect(x(120), y - 6, x(315) - x(120), 12, DUST, 6)
            c.rect(x(lo), y - 17, x(hi) - x(lo), 34, "#92ddc8", 12)
            c.text(x(lo), y + 60, f"{lo:.0f}", 31, 595, MUTE, "center")
            c.text(x(hi), y + 60, f"{hi:.0f}", 31, 595, MUTE, "center")
            c.rect(x(a) - 4, y - 34, 8, 68, col, 4)
            c.text(x(a), y - 76, f"{a:.0f} mN·m", 42, 750, col, "center")
        for y in range(469, 636, 21):
            c.rect(x(self.torques[0]) - 2, y, 4, 11, MUTE)
        c.text(x(self.torques[0]), 676, "Old grip", 31, 675, MUTE, "center")
        c.text(
            800,
            806,
            "The green band shows the predicted range of usable motor torques.",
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
            "The left gripper opens when the jaws get too close. The right one carries the carton to green.",
        )
        for j, key in enumerate(keys):
            flags = self.data[key]["flags"][k]
            where = (
                "On white"
                if flags & 4
                else (
                    "On green"
                    if flags & 8
                    else "In grip" if flags & 3 else "No contact"
                )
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
    cli.add_argument(
        "--intervention", type=Path, help="Also encode the early-release control"
    )
    cli.add_argument(
        "--trace", type=Path, help="Also plot force and width from the raw release logs"
    )
    opts = cli.parse_args()
    cut = SleeveCut(opts.folder)
    (opts.out / "assets").mkdir(parents=True, exist_ok=True)
    cut.endcard().save(
        opts.out / "assets/crush.jpg", quality=95, subsampling=0, optimize=True
    )
    encode(opts.out / "fragility.mp4", 24 * FPS, cut.draw, opts)
    if opts.trace:
        opts.trace.parent.mkdir(parents=True, exist_ok=True)
        cut.force_trace().save(opts.trace, optimize=True)
    if opts.intervention:
        encode(opts.intervention, 9 * FPS, cut.intervention, opts)
