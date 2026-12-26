"""Compose the 60-second Squeeze film. Rendered frames are indexed from zero."""

import argparse
from functools import lru_cache
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw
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
    RED,
    ROOT,
    SKY,
    TEAL,
    W,
    WHITE,
    cover,
    cutout,
    ease,
    paper,
    qr,
)

PLAN = [
    (0, "intro"),
    (4, "test"),
    (9, "predict"),
    (13, "own"),
    (20, "swap"),
    (27, "reveal"),
    (32, "friction"),
    (39, "matched"),
    (44, "goal"),
    (50, "precision"),
    (56, "outro"),
]
END = 60
PAIR = {
    "test": (
        "01    /    Test lift",
        "The arm probes each carton, then lets go.",
        "It sees six joint angles at 100 Hz and the pickup side. Mass, friction and wall strength stay hidden.",
    ),
    "own": (
        "02    /    Pickup",
        "Now use each carton’s chosen grip.",
        "The arm must clear the divider and let go on the green pad. A wall moving in by 1 mm counts as a dent.",
    ),
    "swap": (
        "03    /    Counterfactual",
        "What if we swap the grips?",
        "Each pickup restarts from the same release. Only the jaw command changes.",
    ),
    "friction": (
        "04    /    Friction test",
        "Same slippery carton. Two possible grips.",
        "The right arm uses a grip chosen for a less slippery carton with the same mass, walls and starting pose.",
    ),
    "goal": (
        "05    /    Force test",
        "Can it deliver at two different forces?",
        "One probe, two requests. Each delivery must arrive intact and within 0.10 N per finger of its target.",
    ),
}


class Film:
    def __init__(self, folder):
        self.folder = folder
        self.traces = {
            p.stem: json.loads(p.read_text())
            for p in folder.glob("*.json")
            if (p.stem[:-1] in PAIR and p.stem[-1:] in {"A", "B"}) or p.stem == "intro"
        }
        self.stats = {
            n: json.loads((ROOT / f"benchmark/results/{n}.json").read_text())
            for n in ["twins", "native"]
        }
        self.card = qr()
        self._intro_mask = Image.fromarray(
            np.uint8(
                255
                * np.repeat(
                    np.interp(
                        np.arange(1120), [0, 135, 308, 470, 800, 1120], [1, 0.98, 0.44, 0, 0, 0]
                    )[None, :],
                    H,
                    axis=0,
                )
            )
        )
        self.mask = Image.new("L", (744, 480))
        ImageDraw.Draw(self.mask).rounded_rectangle((0, 0, 743, 479), radius=17, fill=255)
        self.check()

    def check(self):
        for shot, seq in self.traces.items():
            n = len(seq["time_s"])
            if not all((self.folder / f"rgb/{shot}-{i:04d}.png").exists() for i in range(n)):
                raise FileNotFoundError(f"Missing render for {shot}")
        for letter in "AB":
            expected = [
                "intact",
                "dented" if letter == "A" else "slipped",
                "intact" if letter == "A" else "slipped",
                "intact",
            ]
            for key, reason in zip(["own", "swap", "friction", "goal"], expected):
                info = self.policy(key + letter)
                assert info["outcome"] == reason
                if key == "goal":
                    assert abs(info["carry_N"] - info["target_N"]) <= 0.1
            assert (
                self.traces["own" + letter]["info"]["release_sha256"]
                == self.traces["swap" + letter]["info"]["release_sha256"]
            )
            assert (
                self.policy("swap" + letter)["command_mrad"]
                == self.policy("own" + ("B" if letter == "A" else "A"))["command_mrad"]
            )
        assert (
            self.traces["frictionA"]["info"]["release_sha256"]
            == self.traces["frictionB"]["info"]["release_sha256"]
        )
        assert (
            self.traces["goalA"]["info"]["release_sha256"]
            == self.traces["goalB"]["info"]["release_sha256"]
        )
        assert self.stats["native"]["steady_intact"]["full"] == 796
        mu = self.stats["twins"]["axes"]["mu"]["both_chosen"]
        assert (mu["deliveries"], mu["own"]["intact"], mu["swapped"]["intact"]) == (746, 737, 418)

    def policy(self, shot):
        tr = self.traces[shot]
        return next(x for x in tr["info"]["branches"] if x["policy"] == tr["branch"])

    def rgb(self, shot, i):
        with Image.open(self.folder / f"rgb/{shot}-{i:04d}.png") as im:
            return im.convert("RGB")

    def draw(self, n):
        start, shot = next((x for x in reversed(PLAN) if n >= FPS * x[0]))
        i = n - start * FPS
        if shot in PAIR:
            c = self.pair(shot, i)
        else:
            c = getattr(self, shot)(i)
        c.rect(0, H - 6, max(1, round(W * (n + 1) / (END * FPS))), 6, BLUE)
        return c.im

    def intro(self, i):
        c = Canvas(self.folder)
        rgb = self.rgb("intro", i)
        rgb.paste(ICE, (0, 0, *rgb.size), self._intro_mask)
        c.paste(rgb, 480, 0)
        c.brand(62, 76, 54)
        dy = round(24 * (1 - ease(i / 14)))
        c.text(65, 241 + dy, "How hard", 101, 780)
        c.text(65, 347 + dy, "should a robot", 101, 780, limit=697)
        c.text(65, 459 + dy, "squeeze?", 116, 780, BLUE)
        c.text(66, 603, "Two identical-looking cartons.", 38, 550, MUTE, limit=586)
        c.text(66, 657, "One test lift each.", 38, 550, MUTE)
        c.text(66, 820, "SO-101    /    Cyberwave scene    /    MuJoCo", 28, 650)
        return c

    @lru_cache(None)
    def pair_base(self, key):
        c = Canvas(self.folder)
        part, head, sub = PAIR[key]
        c.header("SO-101 simulation      /      " + part)
        c.text(48, 148, head, 60, 740, limit=1500)
        c.text(49, 214, sub, 30, 530, MUTE, limit=1500)
        return c.im

    def pair(self, key, i):
        c = Canvas(self.folder, self.pair_base(key))
        for letter, x in zip("AB", [44, 812]):
            shot = key + letter
            t = self.traces[shot]
            y = 264
            c.im.paste(self.rgb(shot, i), (x, y), self.mask)
            if key == "test":
                c.tag(x + 16, y + 16, f"Carton {letter}")
                self.tick_plot(c, x, t, i)
                continue
            act = self.policy(shot)
            outcome = act["outcome"]
            cmd = act["command_mrad"]
            peak = t["peak_wall_mm"][i]
            end = len(t["time_s"])
            slip = outcome == "slipped" and t["time_s"][i] > 14.95 and t["normal_N"][i] < 0.15
            final = i >= end - 31
            if key == "friction":
                label = "Its own grip" if letter == "A" else "Borrowed grip"
            elif key == "goal":
                label = f"Target  {act['target_N']:.2f} N"
            else:
                label = f"Carton {letter}"
            width = c.tag(x + 16, y + 16, label)
            c.tag(x + width + 25, y + 16, f"{cmd:.2f} mrad", bg=WHITE, fill=INK)
            if final or peak >= 1 or slip:
                clean = outcome == "intact"
                verdict = {"dented": "Dented", "slipped": "Slipped", "intact": "Delivered"}[outcome]
                if key == "goal":
                    verdict = "Delivered on target"
                c.tag(x + 16, y + 409, verdict, 29, TEAL if clean else RED)
            if key == "goal":
                # Report the transport mean only after the measurement window.
                # End of the fixed averaging interval for this trajectory (8.45 + 7.99 s).
                finished = t["time_s"][i] >= 16.44
                text = f"{act['carry_N']:.2f} N" if finished else f"{t['normal_N'][i]:.2f} N"
                desc = "Mean during transport" if finished else "Current load per finger"
                c.text(x + 2, 819, desc, 32, 570, MUTE)
                c.text(x + 737, 819, text, 50, 720, TEAL if finished else INK, "right")
            else:
                self.wall(c, x, peak)
        return c

    def tick_plot(self, c, x, t, i):
        c.text(x + 3, 802, "Gripper encoder", 27, 620, MUTE)
        c.text(x + 3, 847, f"{t['encoder'][i]} counts", 31, 680)
        xx = x + 245
        c.rect(xx, 848, 488, 2, DUST)
        pts = [
            (xx + round(487 * j / (len(t["encoder"]) - 1)), round(843 - 0.19 * v))
            for j, v in enumerate(t["encoder"][: i + 1])
        ]
        c.d.line(pts, fill=BLUE, width=5, joint="curve")
        ax, ay = pts[-1]
        c.d.ellipse((ax - 6, ay - 6, ax + 6, ay + 6), fill=BLUE)

    def wall(self, c, x, val):
        w = 734
        c.text(x + 3, 792, "Peak wall travel", 29, 600, MUTE)
        c.text(x + 739, 792, f"{val:.2f} mm", 36, 720, RED if val >= 1 else INK, "right")
        c.rect(x + 4, 828, w, 14, DUST, 7)
        scale = w / 1.26
        c.rect(x + 4, 828, max(2, round(scale * val)), 14, RED if val >= 1 else BLUE, 7)
        c.rect(x + 4 + round(scale), 820, 4, 30, RED, 2)
        c.text(x + 4 + round(scale), 870, "Dent at 1 mm", 22, 650, RED, "center")

    def predict(self, i):
        c = Canvas(self.folder)
        c.header("SO-101 simulation      /      Grip forecast")
        c.text(57, 182, "What would a tighter grip do?", 75, 750)
        c.text(
            59,
            264,
            "The model predicts load, wall travel and lift height across a range of jaw positions.",
            36,
            500,
            MUTE,
            limit=1460,
        )
        x0 = 342
        scale = 35.2
        for letter, y in zip("AB", [465, 662]):
            j = self.traces["own" + letter]["info"]["choice"]
            x = x0 + (j["closure_mrad"] - 15) * scale
            lo = x0 + (j["low_mrad"] - 15) * scale
            hi = x0 + (j["high_mrad"] - 15) * scale
            c.text(60, y, "Carton " + letter, 42, 690)
            c.rect(x0, y - 6, 880, 12, DUST, 6)
            c.rect(lo, y - 11, max(5, (hi - lo) * ease(i / 15)), 22, "#8cb9fe", 11)
            r = round(16 * ease((i - 2) / 11))
            if r:
                c.d.ellipse((x - r, y - r, x + r, y + r), fill=BLUE)
            c.text(x, y - 63, f"{j['closure_mrad']:.2f} mrad", 36, 710, BLUE, "center")
            c.text(1533, y - 17, f"{j['predicted_N']:.2f} N", 47, 720, INK, "right")
            c.text(1533, y + 38, "forecast per finger", 25, 580, MUTE, "right")
        for tick in range(15, 41, 5):
            x = x0 + (tick - 15) * scale
            c.text(x, 740, str(tick), 28, 590, MUTE, "center")
        c.rect(60, 826, 48, 17, "#8cb9fe", 8)
        c.text(123, 834, "Predicted usable range", 28, 600)
        c.d.ellipse((510, 822, 534, 846), fill=BLUE)
        c.text(552, 834, "Chosen grip", 28, 600)
        c.text(1534, 834, "Jaw closure in milliradians", 28, 550, MUTE, "right")
        return c

    def reveal(self, i):
        c = Canvas(self.folder)
        c.header("SO-101 simulation      /      Hidden properties")
        c.text(59, 183, "The lighter carton got a firmer grip.", 74, 760, limit=1482)
        c.text(
            60,
            270,
            "It was more slippery, and its walls could take a harder squeeze.",
            38,
            530,
            MUTE,
        )
        columns = [
            (65, "Carton"),
            (596, "Mass"),
            (894, "Friction"),
            (1215, "Wall yield"),
            (1530, "Chosen grip"),
        ]
        for x, label in columns:
            c.text(x, 396, label, 31, 640, MUTE, "left" if x == 65 else "right")
        for letter, y in zip("AB", [496, 644]):
            case = self.traces["own" + letter]["info"]["carton"]
            act = self.policy("own" + letter)
            if letter == "B":
                c.rect(46, y - 69, round(1508 * ease(i / 14)), 138, SKY, 19)
            else:
                c.rect(46, 428, 1508, 2, DUST)
            for (x, _), val in zip(
                columns,
                [
                    letter,
                    f"{case['grams']:.1f} g",
                    f"{case['mu']:.3f}",
                    f"{case['strength']:.2f} N",
                    f"{act['command_mrad']:.2f} mrad",
                ],
            ):
                c.text(
                    x,
                    y,
                    val,
                    47,
                    690,
                    BLUE if letter == "B" else INK,
                    "left" if x == 65 else "right",
                )
        c.text(
            60,
            812,
            "We picked this pair for the demo. Two of 331 tested positions worked on both cartons.",
            31,
            500,
            MUTE,
            limit=1475,
        )
        return c

    def matched(self, i):
        c = Canvas(self.folder)
        c.header("SO-101 simulation      /      Matched pairs")
        c.text(57, 182, "How often did the swap matter?", 72, 760)
        c.text(
            59,
            265,
            "Only friction differed within each pair. The robot chose both grips in 373 of 512 pairs.",
            36,
            520,
            MUTE,
            limit=1480,
        )
        for y, label, value, color, n in [
            (406, "Own grip", 737, BLUE, 0),
            (614, "Swapped grip", 418, MUTE, 4),
        ]:
            c.text(60, y, label, 43, 680)
            c.text(1535, y, f"{value} / 746 intact", 54, 720, color, "right")
            c.rect(60, y + 64, 1475, 41, DUST, 14)
            c.rect(
                60, y + 64, max(1, round(1475 * value / 746 * ease((i - n) / 18))), 41, color, 14
            )
        c.text(
            60,
            821,
            "Across all 1,024 cartons, including declines, the score was 810 versus 419.",
            32,
            570,
            MUTE,
            limit=1475,
        )
        return c

    def precision(self, i):
        c = Canvas(self.folder)
        c.header("SO-101 simulation      /      1,024 fresh cartons")
        c.text(58, 176, "Where does fine control help?", 70, 760)
        for x, kind, values in [
            (59, "Intact delivery", [796, 791]),
            (837, "Both force targets met", [182, 77]),
        ]:
            c.text(x, 326, kind, 46, 690, limit=686)
            for j, (s, val, col) in enumerate(
                zip(["Continuous", "Eight positions"], values, [BLUE, MUTE])
            ):
                y = 438 + j * 159
                c.text(x, y, s, 34, 580)
                c.text(x + 684, y, f"{val} / 1,024", 39, 720, col, "right")
                c.rect(x, y + 47, 685, 29, DUST, 11)
                c.rect(
                    x, y + 47, max(1, round(685 * val / 1024 * ease((i - 3 * j) / 19))), 29, col, 11
                )
        c.rect(798, 289, 2, 407, DUST)
        c.text(60, 772, "Both methods attempted both targets on the same 312 cartons.", 34, 640)
        c.text(
            60,
            833,
            "Declines and infeasible requests counted as misses. Results come from local MuJoCo.",
            30,
            530,
            MUTE,
        )
        return c

    @lru_cache(None)
    def ending(self):
        c = Canvas(self.folder, paper())
        c.brand(68, 78, 56)
        c.paste(cutout(927), 698, 47)
        c.text(68, 245, "Try the swap.", 99, 780, BLUE, limit=689)
        c.text(70, 344, "Run the physics in your browser.", 39, 550, limit=690)
        c.paste(self.card, 65, 422)
        c.text(388, 525, "Scan for the", 39, 670)
        c.text(388, 582, "friction test", 39, 670)
        c.text(68, 775, "filobayesian.github.io/squeeze", 36, 710, BLUE)
        c.text(68, 835, NAME, 28, 570, MUTE)
        return c.im

    def outro(self, i):
        return Canvas(self.folder, self.ending())


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--out", type=Path, default=ROOT / "docs/squeeze.mp4")
    p.add_argument("--cover", type=Path, default=ROOT / "docs/assets/cover.jpg")
    p.add_argument("--preview", nargs="+", type=float, help="Seconds to write as still frames only")
    p.add_argument("--crf", type=int, default=20)
    p.add_argument("--threads", type=int, default=5)
    args = p.parse_args()
    args.cover.parent.mkdir(parents=True, exist_ok=True)
    cover(args.folder).save(args.cover, quality=95, subsampling=0, optimize=True)
    film = Film(args.folder)
    if args.preview:
        for t in args.preview:
            path = args.folder / f"check-{t:g}.png"
            film.draw(int(round(t * FPS))).save(path)
            print(path)
        return
    args.out.parent.mkdir(parents=True, exist_ok=True)
    tmp = args.out.with_suffix(".partial.mp4")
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
        f"{W}x{H}",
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
        "title=Squeeze | How hard should a robot squeeze?",
        str(tmp),
    ]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as enc:
        for n in range(END * FPS):
            if n % 120 == 0:
                print(f"{n}/{END * FPS}", flush=True)
            enc.stdin.write(film.draw(n).tobytes())
        enc.stdin.close()
        if enc.wait():
            raise SystemExit("FFmpeg failed")
    tmp.replace(args.out)
    print(args.out, args.out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
