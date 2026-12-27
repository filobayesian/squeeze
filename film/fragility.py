"""Edit the separate wall-only clip from the three simulated delivery logs."""

import argparse
import json
from pathlib import Path
from functools import lru_cache

from art import Canvas, DUST, FPS, INK, MUTE, ROOT, WHITE
from cut import APPLE, BAD, GOOD, MIDPOINTS, Cut, encode


class WallCut(Cut):
    def __init__(self, base):
        super().__init__(base)
        result = json.loads((base / "walls/summary.json").read_text())
        self.original = result["original"]["branches"][0]
        self.runs = result["changed"]["branches"]
        self.cases = [result[k]["carton"] for k in ("original", "changed")]
        self.plans = [result[k]["choice"] for k in ("original", "changed")]
        self.angles = [b["command_mrad"] for b in self.runs]
        self.fraction = result["fraction"]
        if self.original["command_mrad"] != self.angles[0]:
            raise ValueError("The original grip changed")
        if [k for k in self.cases[0] if self.cases[0][k] != self.cases[1][k]] != ["strength"]:
            raise ValueError("Only wall resistance may differ")
        for a, b in [("wallOldTrip", "wallNewTrip"), ("wallOldDent", "wallNewDent")]:
            if self.data[a]["steps"] != self.data[b]["steps"]:
                raise ValueError("The two replays must share a clock")

    def initial(self, i):
        # Reach the last recorded pose before the cut and let it read.
        i = min(95, round(i * 1.16))
        c = Canvas(self.base)
        c.header("SO-101    /    Cyberwave scene    /    MuJoCo simulation")
        c.text(57, 200, "How tight is too tight?", 79, 790, INK, limit=1480)
        c.text(60, 339, "Original carton", 53, 755, APPLE)
        s = self.cases[0]
        c.text(62, 419, f"{s['grams']:.0f} g    ·    Friction {s['mu']:.2f}", 39, 600, MUTE)
        c.text(62, 484, f"Wall resistance {s['strength']:.1f} N", 39, 600, MUTE)
        c.text(59, 637, f"{self.angles[0]:.2f} mrad", 79, 775, INK)
        c.text(62, 715, "Original jaw closure", 37, 580, MUTE)
        c.paste(self.frame("wallBeforeMove", i), 704, 264)
        if self.data["wallBeforeMove"]["flags"][i] == 8:
            c.tag(62, 784, "Delivered intact", 35, GOOD, WHITE)
        return c.im

    def tests(self, i):
        return self.pair(
            "wallStrongTest",
            "wallWeakTest",
            i,
            "Now weaken just the wall.",
            "One test lift each. The model sees only the six joint angles and pickup side.",
            tuple(
                f"{name}   ·   {case['strength']:.1f} N wall"
                for name, case in zip(("Original", "More fragile"), self.cases, strict=True)
            ),
            (INK, APPLE),
        )

    @lru_cache(1)
    def forecasts(self):
        c = Canvas(self.base)
        c.text(800, 92, "The robot chooses a gentler grip.", 78, 780, INK, "center", limit=1460)
        c.text(
            800, 189, "The old grip is outside the new predicted range.", 42, 560, MUTE, "center"
        )

        def x(value):
            return round(443 + 1030 * (value - 14) / 15)

        for i, plan in enumerate(self.plans):
            a = self.angles[i]
            lo, hi = plan["low_mrad"], plan["high_mrad"]
            y = 371 + i * 235
            color = INK if i == 0 else APPLE
            c.text(68, y - 30, "Original" if i == 0 else "More fragile", 42, 735, color)
            c.text(68, y + 31, f"{self.cases[i]['strength']:.1f} N wall", 35, 600, MUTE)
            c.rect(x(14), y - 6, x(29) - x(14), 12, DUST, 6)
            c.rect(x(lo), y - 17, x(hi) - x(lo), 34, "#92ddc8", 12)
            c.text(x(lo), y + 58, f"{lo:.2f}", 31, 595, MUTE, "center")
            c.text(x(hi), y + 58, f"{hi:.2f}", 31, 595, MUTE, "center")
            c.rect(x(a) - 4, y - 34, 8, 68, color, 4)
            c.text(x(a), y - 77, f"{a:.2f} mrad", 40, 740, color, "center")
        for y in range(413, 643, 22):
            c.rect(x(self.angles[0]) - 2, y, 4, 11, MUTE)
        c.text(
            800,
            782,
            "Green shows the model’s preferred range of jaw positions.",
            34,
            610,
            INK,
            "center",
        )
        c.text(
            800,
            840,
            f"Both choices use the firm option, {self.fraction:.0%} along that range.",
            31,
            570,
            MUTE,
            "center",
        )
        return c.im

    def replay(self, i, moment):
        c = Canvas(self.base)
        shots = ("wallOld" + moment, "wallNew" + moment)
        landing = moment == "Dent"
        crossed = self.data[shots[0]]["peak"][i] >= 1
        title = "Same fragile carton. Two grips."
        if landing:
            title = (
                "At 1 mm, the wall counts as dented."
                if not crossed
                else "Only the old grip dents the carton."
            )
        c.text(800, 51, title, 64, 775, INK, "center", limit=1510)
        for j, key in enumerate(shots):
            mid = MIDPOINTS[j]
            label = "New grip" if j else "Old grip"
            c.text(mid, 119, f"{label}    ·    {self.angles[j]:.2f} mrad", 39, 690, INK, "center")
            c.paste(self.frame(key, i).crop((27, 0, 823, 610)), 804 * j, 153)
            if landing:
                peak = self.data[key]["peak"][i]
                color = BAD if peak >= 1 else GOOD
                label = ("Dented" if peak >= 1 else "Intact") if crossed else "Peak compression"
                c.text(mid, 805, f"{label}    ·    {peak:.2f} mm", 42, 740, color, "center")
                c.rect(mid - 310, 851, 495, 16, DUST, 8)
                c.rect(mid - 310, 851, round(330 * peak), 16, color, 8)
                c.rect(mid + 17, 840, 6, 39, INK, 3)
                c.text(mid + 205, 859, "1 mm", 29, 660, MUTE)
        if not landing:
            s = self.cases[1]
            c.text(
                800,
                829,
                f"Both start from the same test lift.   {s['grams']:.0f} g    ·    Friction {s['mu']:.2f}    ·    {s['strength']:.1f} N wall",
                37,
                620,
                MUTE,
                "center",
                limit=1430,
            )
        return c.im

    @lru_cache(1)
    def endcard(self):
        c = Canvas(self.base)
        c.text(800, 78, "Both land. Only one arrives intact.", 75, 780, INK, "center", limit=1490)
        for j, key in enumerate(["wallOldDent", "wallNewDent"]):
            mid = MIDPOINTS[j]
            c.paste(self.frame(key, 119).crop((47, 31, 803, 610)), mid - 378, 144)
            label = "New grip" if j else "Old grip"
            status = "intact" if j else "dented"
            c.text(
                mid,
                774,
                f"{label}    ·    {self.runs[j]['wall_mm']:.2f} mm    ·    {status}",
                42,
                735,
                GOOD if j else BAD,
                "center",
            )
        c.text(
            800,
            856,
            "The crease illustrates simulated wall motion.   ·   filobayesian.github.io/squeeze",
            29,
            580,
            MUTE,
            "center",
            limit=1470,
        )
        return c.im

    def draw(self, n):
        if n < 4 * FPS:
            return self.initial(n)
        if n < 9 * FPS:
            return self.tests(n - 4 * FPS)
        if n < 12 * FPS:
            return self.forecasts()
        if n < 16 * FPS:
            return self.replay(n - 12 * FPS, "Trip")
        if n < 21 * FPS:
            return self.replay(n - 16 * FPS, "Dent")
        return self.endcard()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--out", type=Path, default=ROOT / "docs")
    parser.add_argument("--crf", type=int, default=18)
    parser.add_argument("--threads", type=int, default=5)
    opts = parser.parse_args()
    cut = WallCut(opts.folder)
    (opts.out / "assets").mkdir(parents=True, exist_ok=True)
    cut.endcard().save(opts.out / "assets/walls.jpg", quality=95, subsampling=0, optimize=True)
    encode(opts.out / "fragility.mp4", 24 * FPS, cut.draw, opts)
