"""Edit the new 60 s film and a short shareable cut from Blender image sequences.

Run after takes.py and render.py --packages. No animation moves the robot or
its cargo here. We join shots, align typography and draw the readouts.
"""

import argparse
from functools import lru_cache
import json
import math
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFilter
import numpy as np
from art import (
    BLUE,
    Canvas,
    DUST,
    FPS,
    H,
    ICE,
    INK,
    MUTE,
    NAME,
    ROOT,
    SITE,
    TEAL,
    W,
    WHITE,
    ease,
    paper,
    qr,
)

APPLE = "#c12737"
BAD = "#b23128"
GOOD = "#007459"
MINT = "#c7f5e6"
WARM = "#ffe4df"
URL = SITE + "parcels/"
MIDPOINTS = (399, 1201)
SPECS = (("tall", "Apple carton", APPLE), ("short", "Air parcel", BLUE))


def fade(x):
    u = min(1.0, max(0.0, x))
    return u * u * (3 - 2 * u)


@lru_cache(12)
def blend(width):
    a = np.arange(width)
    t = np.clip((a - 5) / 245, 0, 1)
    return Image.fromarray(np.tile(np.uint8(255 * t * t * (3 - 2 * t)), (H, 1)))


@lru_cache(32)
def shadow(w):
    g = Image.new("RGBA", (w * 2, 220))
    d = ImageDraw.Draw(g)
    d.ellipse((w * 0.36, 79, w * 1.65, 128), fill=(34, 55, 78, 42))
    g = g.filter(ImageFilter.GaussianBlur(radius=26))
    h = Image.new("RGBA", g.size)
    ImageDraw.Draw(h).ellipse((w * 0.53, 84, w * 1.47, 121), fill=(30, 42, 61, 65))
    return Image.alpha_composite(g, h.filter(ImageFilter.GaussianBlur(radius=11)))


class Cut:
    def __init__(self, base, drafts=False):
        self.base = base
        self.renders = base / "renders"
        self.preview = drafts
        self.data = {
            p.stem: json.loads(p.read_text())
            for p in base.glob("*.json")
            if (base / (p.stem + ".npz")).is_file() and p.stem != "mesh"
        }
        result = json.loads((base / "runs" / "summary.json").read_text())
        self.parcels = result["parcels"]
        self.specs = result["inputs"]
        self.stats = json.loads((ROOT / "benchmark/results/twins.json").read_text())["axes"]["mu"]
        self.code = qr(URL, 7)

    @lru_cache(22)
    def frame(self, shot, i):
        source = self.renders / f"{shot}-{i:04d}.png"
        if self.preview and not source.is_file():
            source = min(
                self.renders.glob(f"{shot}-????.png"), key=lambda p: abs(int(p.stem[-4:]) - i)
            )
        with Image.open(source) as im:
            return im.copy()

    @lru_cache(14)
    def pack(self, name, i, height):
        im = self.frame(name + "Pack", i)
        w = round(im.width / im.height * height)
        new = im.resize((w, height), Image.Resampling.LANCZOS)
        return new.crop(new.getbbox())

    def parcel(self, c, name, i, x, y, height):
        obj = self.pack(name, i, height)
        w = round(obj.width / 12) * 12
        c.paste(shadow(w), x - w, y - 107)
        c.paste(obj, x - obj.width / 2, y - obj.height)
        return obj.width

    def full(self, name, i):
        c = Canvas(self.base)
        im = self.frame(name, i)
        c.im.paste(im, (W - im.width, 0), blend(im.width))
        return c

    def hook(self, name, i):
        blue = name == "blueHook"
        c = self.full(name, i)
        c.brand(62, 71, 51)
        c.text(60, 369, "Too loose." if blue else "Too tight.", 108, 810, INK, limit=565)
        show = fade((i - 20) / 7)
        if show > 0:
            overlay = Canvas(self.base, c.im)
            overlay.text(
                60,
                488 + (1 - show) * 26,
                "It falls." if blue else "It dents.",
                116,
                800,
                BLUE if blue else APPLE,
            )
            c.im = Image.blend(c.im, overlay.im, show)
            c.d = ImageDraw.Draw(c.im)
        c.text(65, 793, "SO-101 simulation", 31, 675)
        c.text(65, 841, "Slow motion", 28, 560, MUTE)
        return c.im

    def title(self, i):
        c = Canvas(self.base)
        c.brand(52, 57, 44)
        c.text(1542, 57, "SO-101    /    Cyberwave    /    MuJoCo", 27, 630, MUTE, "right")
        c.text(800, 154, "Which needs the tighter grip?", 82, 790, INK, "center", limit=1460)
        for j, (key, label, col) in enumerate(SPECS):
            x = 444 if not j else 1156
            self.parcel(c, key, i, x, 688, 576)
            c.text(x, 760, label, 42, 690, col, "center")
            c.text(x, 829, f"{self.specs[j]['grams']:.0f} g", 57, 780, INK, "center")
        return c.im

    def wide(self, i):
        c = self.full("wide", i)
        c.brand(58, 69, 50)
        c.text(56, 300, "One test lift", 86, 785, limit=505)
        c.text(56, 394, "per object.", 86, 785, BLUE, limit=505)
        c.text(60, 548, "The model only sees", 39, 550)
        c.text(60, 600, "six joint angles and", 39, 550)
        c.text(60, 652, "the pickup side.", 39, 550)
        c.text(60, 826, "SO-101    /    Cyberwave scene", 28, 630, MUTE)
        return c.im

    def pair(self, a, b, i, title, sub, labels, cols):
        c = Canvas(self.base)
        for j, key in enumerate((a, b)):
            im = self.frame(key, i)
            x = 0 if not j else 804
            c.paste(im.crop((27, 0, 823, 610)), x, 153)
        c.text(800, 75, title, 68, 775, INK, "center", limit=1480)
        for j, (label, col) in enumerate(zip(labels, cols, strict=True)):
            x = MIDPOINTS[j]
            c.text(x, 811 if sub else 826, label, 43, 710, col, "center", limit=728)
        if sub:
            # One line of context stays on the screen for the entire shot.
            c.text(800, 867, sub, 28, 555, MUTE, "center", limit=1450)
        return c.im

    def test(self, i):
        chosen = i >= 68
        labels = []
        for j, (key, label, col) in enumerate(SPECS):
            mm = self.parcels[key]["probe_mm"]
            labels.append(f"{label}    ·    {mm:.1f} mm lift" if chosen else label)
        return self.pair(
            "redTest",
            "blueTest",
            i,
            "It feels how each object resists." if i < 89 else "Then it puts both back.",
            "",
            labels,
            (APPLE, BLUE),
        )

    def predict(self, i):
        c = Canvas(self.base)
        c.text(
            800,
            89,
            "It predicts the force for different grips.",
            70,
            775,
            INK,
            "center",
            limit=1490,
        )
        c.text(800, 175, "The model chooses a grip for each object.", 37, 550, MUTE, "center")
        for j, (key, label, col) in enumerate(SPECS):
            x = MIDPOINTS[j]
            width = self.parcel(c, key, 58, x, 593, 449)
            v = fade((i - 5) / 25)
            for sign in (-1, 1):
                gap = width / 2 + 16 + (1 - v) * 64
                end = x + sign * gap
                y = 418 if not j else 470
                c.rect(end - 8, y - 57, 16, 114, col, 7)
                for k in range(j + 1):
                    dx = end + sign * (25 + 43 * k)
                    p = [(dx + 22 * sign, y - 25), (dx, y), (dx + 22 * sign, y + 25)]
                    c.d.line(p, fill=col, width=9, joint="curve")
            picked = self.parcels[key]["choice"]
            c.text(x, 690, "Gentler grip" if not j else "Firmer grip", 57, 770, col, "center")
            c.text(x, 779, f"{picked['predicted_N']:.2f} N per finger", 43, 680, INK, "center")
        c.text(800, 858, "Predicted force during the carry", 27, 600, MUTE, "center")
        return c.im

    def move(self, i):
        # No delivery label until both grippers have released on green.
        i = min(191, round(i * 1.095))
        end = all(self.data[key]["flags"][i] == 8 for key in ["redMove", "blueMove"])
        title = "The lighter parcel gets the firmer grip."
        if i >= 73:
            title = "Both have to reach green without damage."
        if end:
            title = "Two deliveries. Both intact."
        return self.pair(
            "redMove",
            "blueMove",
            i,
            title,
            "",
            ("Carton intact", "Parcel intact") if end else ("Gentler grip", "Firmer grip"),
            (TEAL, TEAL) if end else (APPLE, BLUE),
        )

    def angle(self, index):
        return f"{self.parcels[SPECS[index][0]]['choice']['closure_mrad']:.2f} mrad"

    def swap(self, i):
        c = Canvas(self.base)
        c.text(800, 78, "Now swap the grips.", 77, 780, INK, "center")
        c.text(
            800,
            158,
            "Same packages. Same start. Only the jaw positions change.",
            38,
            550,
            MUTE,
            "center",
        )
        f = fade((i - 9) / 42)
        for j, (key, _, col) in enumerate(SPECS):
            x = MIDPOINTS[j]
            self.parcel(c, key, 58, x, 567, 430)
        for j, (_, _, col) in enumerate(SPECS):
            x = MIDPOINTS[j] + (MIDPOINTS[1 - j] - MIDPOINTS[j]) * f
            y = 728 + (1 if j else -1) * 80 * math.sin(math.pi * f)
            c.rect(round(x - 226), round(y - 63), 452, 126, col, 27)
            c.text(
                x, y - 25, "Carton’s grip" if not j else "Parcel’s grip", 43, 730, WHITE, "center"
            )
            c.text(x, y + 26, self.angle(j), 34, 610, WHITE, "center")
        return c.im

    def comparison(self, keys, i, title, own):
        c = Canvas(self.base)
        c.text(800, 47, title, 61, 775, INK, "center", limit=1504)
        for j, key in enumerate(keys):
            source = own ^ j
            where = "Swapped" if j else "Original"
            grip = "parcel" if source else "carton"
            c.text(
                MIDPOINTS[j],
                117,
                f"{where}    ·    {grip} grip    /    {self.angle(source)}",
                34,
                675,
                SPECS[source][2],
                "center",
                limit=745,
            )
            im = self.frame(key, i)
            c.paste(im.crop((27, 0, 823, 610)), 804 * j, 153)
        return c

    @staticmethod
    def drop_shot(i):
        # The close-up ends on the same recorded step as the wide shot starts.
        # Keep both pads in the frame through the empty-handed trip and release.
        if i < 54:
            return ("blueHold", "blueDrop"), round(90 * i / 53)
        return ("blueGoal", "blueStart"), min(47, i - 54)

    def drop(self, i):
        keys, k = self.drop_shot(i)
        dropped = i >= 54 or self.data[keys[1]]["flags"][k] == 4
        landed = i >= 54 and self.data[keys[0]]["flags"][k] == 8
        title = "Same parcel. Watch the fingers." if i < 54 else "Only one parcel reaches green."
        c = self.comparison(keys, k, title, 1)
        if i < 54 and not dropped:
            c.text(
                800,
                829,
                "Slow motion    ·    The parcel slips out of the looser grip.",
                42,
                640,
                INK,
                "center",
            )
        else:
            c.text(
                MIDPOINTS[0],
                830,
                "Delivered to green" if landed else "Still in the gripper",
                48,
                745,
                GOOD,
                "center",
            )
            c.text(MIDPOINTS[1], 830, "Dropped back on white", 48, 745, BAD, "center")
        return c.im

    def dent(self, i):
        keys = ("redSafe", "redDent")
        hurt = self.data[keys[1]]["peak"][i] >= 1
        title = (
            "The carton dents at 1 mm of compression."
            if not hurt
            else "Both reach green. Only one arrives intact."
        )
        c = self.comparison(keys, i, title, 0)
        for x, key in zip(MIDPOINTS, keys, strict=True):
            peak = self.data[key]["peak"][i]
            color = BAD if peak >= 1 else GOOD
            label = ("Dented" if peak >= 1 else "Intact") if hurt else "Peak compression"
            c.text(x, 805, f"{label}    ·    {peak:.2f} mm", 41, 740, color, "center")
            # The vertical line stays at 1 mm on a shared 0–1.5 mm scale.
            c.rect(x - 310, 851, 495, 16, DUST, 8)
            c.rect(x - 310, 851, round(330 * peak), 16, color, 8)
            c.rect(x + 17, 840, 6, 39, INK, 3)
            c.text(x + 205, 859, "1 mm", 29, 660, MUTE)
        return c.im

    def reveal(self, i):
        c = Canvas(self.base)
        c.text(800, 86, "Two intact before the swap. Zero after.", 73, 780, INK, "center")
        c.text(
            800,
            172,
            "The lighter parcel has half the friction coefficient and stronger walls.",
            38,
            550,
            MUTE,
            "center",
            limit=1460,
        )
        for j, (key, label, col) in enumerate(SPECS):
            x = MIDPOINTS[j]
            self.parcel(c, key, round(88 - 67 * fade(i / 118)), x, 604, 456)
            s = self.specs[j]
            c.text(
                x,
                687,
                f"{s['grams']:.0f} g    ·    " + ("Gentler grip" if not j else "Firmer grip"),
                49,
                760,
                col,
                "center",
            )
            c.text(
                x,
                768,
                f"Friction  {s['mu']:.2f}        Wall yield  {s['strength']:.1f} N",
                35,
                590,
                INK,
                "center",
            )
        c.text(
            800,
            855,
            "The crease illustrates the measured compression of the sliding wall.",
            29,
            575,
            MUTE,
            "center",
        )
        return c.im

    def evidence(self, i):
        c = Canvas(self.base)
        s = self.stats["both_chosen"]
        n = s["deliveries"]
        c.text(72, 81, "SEPARATE EXPERIMENT", 28, 755, BLUE, tracking=2)
        c.text(68, 196, "What if only friction changes?", 81, 780, INK, limit=1460)
        c.text(
            72,
            301,
            "Same size, weight, wall strength and start position in each pair.",
            39,
            550,
            MUTE,
            limit=1450,
        )
        for j, (label, key, col) in enumerate(
            [("Robot’s own grips", "own", TEAL), ("Swapped grips", "swapped", BAD)]
        ):
            y = 434 + j * 181
            k = s[key]["intact"]
            c.text(72, y, label, 45, 710, INK)
            c.text(1520, y, f"{k} / {n} intact", 49, 750, col, "right")
            c.rect(72, y + 52, 1452, 36, DUST, 15)
            c.rect(72, y + 52, round(1452 * k / n * ease((i - 3 * j) / 26)), 36, col, 15)
        c.text(
            72,
            822,
            f"Of 512 simulated pairs, the robot chose grips for both objects in {n // 2}.",
            33,
            585,
            MUTE,
            limit=1470,
        )
        return c.im

    @lru_cache(1)
    def end(self):
        c = Canvas(self.base, paper())
        c.brand(62, 73, 55)
        arm = self.frame("hero", 2)
        arm = arm.crop(arm.getbbox())
        arm = arm.resize((910, round(910 * arm.height / arm.width)), Image.Resampling.LANCZOS)
        c.paste(arm, 669, (900 - arm.height) / 2)
        c.text(57, 232, "Try the swap.", 99, 785, BLUE, limit=685)
        c.text(63, 330, "Run the simulation in your browser.", 39, 550, limit=665)
        c.paste(self.code, 59, 402)
        c.text(381, 513, "Scan to pick", 39, 650)
        c.text(381, 567, "a grip", 39, 650)
        c.text(64, 775, "filobayesian.github.io/squeeze", 36, 700, BLUE)
        c.text(64, 837, NAME, 29, 575, MUTE)
        return c.im

    def draw(self, n):
        if n < 60:
            return self.hook("blueHook", n)
        if n < 120:
            return self.hook("redHook", n - 60)
        if n < 9 * FPS:
            return self.title(n - 120)
        if n < 12 * FPS:
            return self.wide(n - 9 * FPS)
        if n < 18 * FPS:
            return self.test(n - 12 * FPS)
        if n < 22 * FPS:
            return self.predict(n - 18 * FPS)
        if n < 30 * FPS:
            return self.move(n - 22 * FPS)
        if n < 33 * FPS:
            return self.swap(n - 30 * FPS)
        if n < 38 * FPS:
            return self.drop(n - 33 * FPS)
        if n < 43 * FPS:
            return self.dent(n - 38 * FPS)
        if n < 48 * FPS:
            return self.reveal(n - 43 * FPS)
        if n < 55 * FPS:
            return self.evidence(n - 48 * FPS)
        return self.end()

    def portrait(self, n):
        """26-second phone version. Stack the two physical trials vertically."""
        c = Canvas(self.base, Image.new("RGB", (900, 1600), ICE))

        def top(txt, size=78, y=117):
            c.text(450, y, txt, size, 780, INK, "center", limit=825)

        def pair(red, blue, i, labels, colors):
            for j, (key, label, col) in enumerate(zip([red, blue], labels, colors, strict=True)):
                y = 223 + 589 * j
                im = self.frame(key, i).resize((900, 646), Image.Resampling.LANCZOS)
                c.paste(im.crop((0, 35, 900, 618)), 0, y)
                c.tag(27, y + 23, label, 33, col, WHITE, 20)

        if n < 120:
            blue = n < 60
            i = n % 60
            c.brand(48, 87, 53)
            c.text(851, 87, "SO-101 simulation", 35, 660, MUTE, "right")
            im = self.frame("blueHook" if blue else "redHook", i)
            c.paste(im.crop((80, 0, 980, 900)), 0, 337)
            top("Too loose." if blue else "Too tight.", 108, 226)
            y = 1354
            if i >= 21:
                c.text(
                    450,
                    y,
                    "It falls." if blue else "It dents.",
                    111,
                    805,
                    BLUE if blue else APPLE,
                    "center",
                )
            c.text(450, 1490, "Slow motion", 35, 580, MUTE, "center")
        elif n < 192:
            i = round((n - 120) * 1.32)
            c.brand(54, 99, 58)
            top("Which needs the", 91, 349)
            top("tighter grip?", 99, 458)
            for j, (key, label, col) in enumerate(SPECS):
                x = 225 + 450 * j
                self.parcel(c, key, i, x, 1072, 605)
                c.text(x, 1188, label, 48, 700, col, "center")
                c.text(x, 1295, f"{self.specs[j]['grams']:.0f} g", 77, 785, INK, "center")
            c.text(450, 1474, "Make your guess.", 47, 605, MUTE, "center")
        elif n < 276:
            i = round((n - 192) * 143 / 83)
            top("One test lift each.")
            pair("redTest", "blueTest", i, ("150 g", "75 g"), (APPLE, BLUE))
            c.text(
                450, 1483, "The model reads six joint angles.", 42, 610, INK, "center", limit=813
            )
        elif n < 408:
            i = min(191, round((n - 276) * 191 / 117))
            done = all(self.data[key]["flags"][i] == 8 for key in ["redMove", "blueMove"])
            top("Both land intact." if done else "The lighter one.")
            pair("redMove", "blueMove", i, ("Gentler grip", "Firmer grip"), (APPLE, BLUE))
            c.text(
                450,
                1480,
                "The model squeezes the parcel harder.",
                41,
                620,
                INK,
                "center",
                limit=823,
            )
        elif n < 492:
            u = n - 408
            keys, i = self.drop_shot(round(u * 119 / 83))
            top("Same parcel.", 78, 70)
            c.text(450, 160, "Swap in the carton’s grip.", 48, 635, INK, "center")
            pair(*keys, i, ("Original  ·  parcel grip", "Swapped  ·  carton grip"), (BLUE, APPLE))
            if u < 38:
                c.text(
                    450,
                    1477,
                    "Watch the fingers in slow motion.",
                    44,
                    635,
                    INK,
                    "center",
                    limit=820,
                )
            else:
                c.text(450, 1467, "The loose grip drops it.", 53, 740, BAD, "center")
                c.text(450, 1534, "It stays on the white pad.", 37, 600, INK, "center")
        elif n < 576:
            i = round((n - 492) * 119 / 83)
            top("Same carton.", 78, 70)
            c.text(450, 160, "Swap in the parcel’s grip.", 48, 635, INK, "center")
            keys = ("redSafe", "redDent")
            hurt = self.data[keys[1]]["peak"][i] >= 1
            pair(*keys, i, ("Original  ·  carton grip", "Swapped  ·  parcel grip"), (APPLE, BLUE))
            for j, key in enumerate(keys):
                peak = self.data[key]["peak"][i]
                label = ("Dented" if peak >= 1 else "Intact") if hurt else "Peak"
                c.tag(
                    27,
                    724 + 589 * j,
                    f"{label}   {peak:.2f} mm",
                    34,
                    BAD if peak >= 1 else GOOD,
                    WHITE,
                )
            c.text(
                450,
                1465,
                "Both land. One dents." if hurt else "1 mm counts as a dent.",
                57,
                735,
                INK,
                "center",
                limit=817,
            )
            c.text(450, 1537, "The fold shows wall compression.", 36, 555, MUTE, "center")
        else:
            c.brand(52, 94, 58)
            top("Intact deliveries", 86, 272)
            for j, (key, label, col) in enumerate(SPECS):
                x = 225 + 450 * j
                self.parcel(c, key, round(65 - 32 * fade((n - 576) / 48)), x, 879, 571)
            for j, (label, score, col) in enumerate(
                [("Original grips", "2 of 2", GOOD), ("Swapped grips", "0 of 2", BAD)]
            ):
                c.text(72, 1035 + 123 * j, label, 53, 670, INK)
                c.text(828, 1035 + 123 * j, score, 68, 775, col, "right")
            c.text(450, 1340, "Try the swap.", 71, 760, BLUE, "center")
            c.text(450, 1429, "filobayesian.github.io/squeeze", 43, 680, INK, "center", limit=820)
            c.text(450, 1510, NAME, 32, 570, MUTE, "center")
        return c.im

    def cover(self):
        c = Canvas(self.base)
        c.brand(52, 54, 49)
        c.text(1544, 55, "SO-101    /    Cyberwave    /    MuJoCo", 28, 650, MUTE, "right")
        c.text(800, 145, "Which needs the tighter grip?", 87, 790, INK, "center", limit=1460)
        for j, (key, label, col) in enumerate(SPECS):
            x = MIDPOINTS[j]
            im = self.frame("blueTest" if j else "redTest", 60)
            c.paste(im.crop((27, 37, 823, 592)), 0 if not j else 804, 217)
            c.text(
                x,
                832,
                f"{label}     ·     {self.specs[j]['grams']:.0f} g",
                57,
                780,
                col,
                "center",
                limit=728,
            )
        return c.im

    def art(self, dest):
        self.cover().save(dest / "cover.jpg", quality=96, optimize=True, subsampling=0)
        for sid, file in [("tallPack", "apple"), ("shortPack", "parcel"), ("hero", "carry")]:
            im = self.frame(sid, 41 if sid != "hero" else 2)
            im.save(dest / (file + ".webp"), quality=94, method=6, alpha_quality=100)
        self.dent(117).save(dest / "dent.jpg", quality=95, subsampling=0, optimize=True)
        self.drop(117).save(dest / "drop.jpg", quality=95, subsampling=0, optimize=True)


def encode(target, count, render, args, size=(W, H)):
    w, h = size
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".partial.mp4")
    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{w}x{h}",
        "-r",
        str(FPS),
        "-i",
        "-",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-threads",
        str(args.threads),
        "-crf",
        str(args.crf),
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-metadata",
        "title=Squeeze | Only the wall changes"
        if target.name in ("fragility.mp4","dent.mp4")
        else "title=Squeeze | Open early" if target.name=="open-early.mp4"
        else "title=Squeeze | Which needs the tighter grip?",
        str(tmp),
    ]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as enc:
        for i in range(count):
            if i % 120 == 0:
                print(target.name, i, "/", count, flush=True)
            enc.stdin.write(render(i).tobytes())
        enc.stdin.close()
        if enc.wait():
            raise SystemExit("FFmpeg failed")
    tmp.replace(target)
    print(target, target.stat().st_size, "bytes")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--out", type=Path, default=ROOT / "docs")
    p.add_argument("--preview", nargs="+", type=float, help="Seconds to write as still frames only")
    p.add_argument("--art", action="store_true", help="Save the web artwork only")
    p.add_argument("--short", action="store_true", help="Encode only the shorter version")
    p.add_argument("--crf", type=int, default=19)
    p.add_argument("--threads", type=int, default=5)
    args = p.parse_args()
    cut = Cut(args.folder, args.preview is not None)
    if args.preview:
        for t in args.preview:
            (cut.portrait if args.short else cut.draw)(round(t * FPS)).save(
                args.folder / f"preview-{t:g}.png"
            )
    else:
        (args.out / "assets").mkdir(parents=True, exist_ok=True)
        cut.art(args.out / "assets")
        if not (args.short or args.art):
            encode(args.out / "squeeze.mp4", 60 * FPS, cut.draw, args)
        if not args.art:
            encode(args.out / "short.mp4", 26 * FPS, cut.portrait, args, (900, 1600))
