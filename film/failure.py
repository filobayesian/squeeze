"""A 15-second failure analysis of two commands from the same probe."""

import argparse
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw

from art import BLUE, Canvas, DUST, FPS, H, INK, MUTE, RED, ROOT, TEAL, W, WHITE, qr

DURATION = 15
MOTION = 10 * FPS


class Failure:
    def __init__(self, folder):
        self.folder = folder
        self.traces = [json.loads((folder / f"tip{i}.json").read_text()) for i in "AB"]
        a, b = self.traces
        assert a["info"]["release_sha256"] == b["info"]["release_sha256"]
        self.branches = a["info"]["branches"]
        assert [x["outcome"] for x in self.branches] == ["dented", "intact"]
        assert all(len(x["time_s"]) == MOTION for x in self.traces)
        self.dent = next(i for i, d in enumerate(a["peak_wall_mm"]) if d >= 1.0)
        self.tip = next(i for i, v in enumerate(a["tilt_deg"]) if v > 45)
        self.press = next(
            i for i in range(self.tip, MOTION) if a["bits"][i] & 8 and a["bits"][i] & 3
        )
        assert self.tip < self.press < self.dent and max(a["peak_pad_N"]) > 20
        self.mask = Image.new("L", (744, 480))
        ImageDraw.Draw(self.mask).rounded_rectangle((0, 0, 743, 479), radius=17, fill=255)
        audit = json.loads((ROOT / "benchmark/results/resolution.json").read_text())
        steps = audit["runs"][6]["steps"]
        assert audit["runs"][6]["closure_mrad"] == self.branches[0]["command_mrad"]
        assert audit["release_sha256"] == a["info"]["release_sha256"]
        assert (
            len(steps) == 4
            and all(r["tipped"] for r in steps)
            and sum(r["dent"] for r in steps) == 3
        )
        self.end = self.takeaway()

    def takeaway(self):
        c = Canvas(self.folder)
        c.header("SO-101 simulation     /     One missed landing")
        c.text(50, 173, "It got the force right and missed the tip.", 65, 770, INK, limit=1495)
        c.text(
            52,
            255,
            "The carton tipped at all four simulation step sizes. It crossed the dent limit at three.",
            35,
            530,
            MUTE,
            limit=1485,
        )
        c.rect(48, 325, 1504, 278, WHITE, 24)
        for i, (label, x) in enumerate(
            [("Looser grip at a 2 ms step", 84), ("Forecast", 1058), ("Simulation", 1505)]
        ):
            c.text(x, 376, label, 31, 680, MUTE, "right" if i else "left")
        c.rect(84, 412, 1422, 2, DUST)
        row = self.branches[0]
        for j, (title, pred, meas, unit, shade) in enumerate(
            [
                ("Mean load per finger", row["predicted_N"], row["carry_N"], "N", TEAL),
                ("Peak wall travel", row["predicted_wall_mm"], row["wall_mm"], "mm", RED),
            ]
        ):
            y = 466 + 83 * j
            c.text(84, y, title, 39, 620)
            c.text(1058, y, f"{pred:.2f} {unit}", 44, 690, BLUE, "right")
            c.text(1505, y, f"{meas:.2f} {unit}", 44, 730, shade, "right")
        c.text(
            52,
            682,
            "A spike in simulated contact force makes the damage estimate uncertain.",
            33,
            560,
            MUTE,
            limit=1265,
        )
        c.text(52, 785, "Try the same carton", 41, 750)
        c.text(52, 839, "Probe carton     /     Test 15 grips     /     Wall travel", 29, 650, BLUE)
        code = qr("https://filobayesian.github.io/squeeze/live/", 5)
        c.paste(code, 1552 - code.width, 742 - code.height / 2)
        return c.im

    def draw(self, n):
        if n >= MOTION:
            return self.end
        c = Canvas(self.folder)
        c.header("SO-101 simulation     /     Same release     /     Variable speed")
        if n < 82:
            title = "Why did the looser grip dent the carton?"
            line = "One 150 g carton. Both forecasts put wall travel below the 1 mm limit."
        elif n < self.press:
            title = "Watch the carton on the left."
            line = "It loses contact with the fingers and tips onto its side."
        else:
            title = "The arm keeps lowering."
            line = "One finger presses the carton against the landing pad."
        c.text(48, 148, title, 53, 770, limit=1500)
        c.text(50, 218, line, 32, 545, MUTE, limit=1500)
        for j, (trace, row, label) in enumerate(
            zip(self.traces, self.branches, ["Looser", "Firmer"])
        ):
            x = 44 + 768 * j
            y = 264
            path = self.folder / f"rgb/tip{'AB'[j]}-{n:04d}.png"
            with Image.open(path) as src:
                c.im.paste(src, (x, y), self.mask)
            c.tag(x + 16, y + 16, f"{label}    {row['command_mrad']:.2f} mrad", 25)
            wall = trace["peak_wall_mm"][n]
            if j == 0 and n >= self.dent:
                c.tag(x + 16, y + 410, "Dent limit crossed", 25, RED)
            elif j == 1 and n >= self.dent:
                c.tag(x + 16, y + 410, "Delivered intact", 25, TEAL)
            elif j == 0 and self.tip <= n < self.press:
                c.tag(x + 16, y + 410, "Tipped", 25, RED)
            c.text(x + 4, 796, "Peak wall travel", 28, 630, MUTE)
            c.text(x + 738, 796, f"{wall:.2f} mm", 43, 740, RED if wall >= 1 else INK, "right")
            c.rect(x + 5, 842, 731, 10, DUST, 5)
            c.rect(x + 5, 842, round(731 * min(wall, 1)), 10, RED if wall >= 1 else BLUE, 5)
            c.text(x + 737, 873, "1 mm", 18, 620, MUTE, "right")
        return c.im


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--out", type=Path, default=ROOT / "docs/failure.mp4")
    parser.add_argument(
        "--preview", type=int, nargs="+", help="Render only these frame indices as PNG."
    )
    args = parser.parse_args()
    image = Failure(args.folder)
    if args.preview:
        for i in args.preview:
            image.draw(i).save(args.folder / f"failure-{i}.png")
        return
    args.out.parent.mkdir(exist_ok=True, parents=True)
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
        "4",
        "-crf",
        "19",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-metadata",
        "title=Squeeze | Why did the looser grip dent the carton?",
        str(tmp),
    ]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        for i in range(DURATION * FPS):
            encoder.stdin.write(image.draw(i).tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise SystemExit("FFmpeg failed")
    tmp.replace(args.out)
    print(args.out, args.out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
