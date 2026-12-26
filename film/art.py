"""Drawing primitives shared by the demo, cover and one-page brief."""

from functools import lru_cache
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
import numpy as np
import qrcode

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "docs/assets"
SITE = "https://filobayesian.github.io/squeeze/"
REPO = "https://github.com/filobayesian/squeeze"
NAME = "Filippo Gombac & Vittorio Garavelli"
W, H, FPS = 1600, 900, 24
INK = "#102944"
BLUE = "#1958df"
MUTE = "#49617a"
TEAL = "#006c58"
RED = "#b1391e"
DUST = "#dce6f0"
SKY = "#e5eeff"
ICE = "#f6f9fd"
WHITE = "#ffffff"


@lru_cache(None)
def instance(folder, weight):
    here = Path(folder) / "fonts"
    here.mkdir(exist_ok=True, parents=True)
    file = here / f"dm-{weight}.ttf"
    if not file.exists():
        source = TTFont(ASSETS / "dm-sans.woff2", recalcTimestamp=False)
        typ = instantiateVariableFont(source, {"wght": weight})
        typ.recalcTimestamp = False
        typ.flavor = None
        # Give each static weight a distinct PostScript name inside PDF subsets.
        for rec in typ["name"].names:
            if rec.nameID == 6:
                rec.string = f"DMSans-{weight}".encode(rec.getEncoding())
        typ.save(file)
    return file


@lru_cache(None)
def typeface(folder, size, weight):
    return ImageFont.truetype(
        str(instance(folder, weight)), size, layout_engine=ImageFont.Layout.BASIC
    )


def ease(x):
    x = max(0.0, min(1.0, x))
    return 1.0 - (1.0 - x) ** 3


def qr(url=SITE + "twins/", scale=7):
    code = qrcode.QRCode(
        error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=scale, border=4
    )
    code.add_data(url)
    code.make(fit=True)
    return code.make_image(fill_color=INK, back_color=WHITE).convert("RGB")


def logo(size=46):
    def xy(x, y):
        return (round(x * 8), round(y * 8))

    def pts(a):
        return [xy(*p) for p in a]

    im = Image.new("RGBA", (336, 336))
    d = ImageDraw.Draw(im)
    d.polygon(pts([(21, 11), (31, 16), (21, 21.3), (11, 16)]), fill=BLUE)
    d.polygon(pts([(11, 18), (20, 22.8), (20, 33), (11, 28)]), fill="#407df4")
    d.polygon(pts([(31, 18), (22, 22.8), (22, 33), (31, 28)]), fill="#1544b2")
    for x, side in [(3, 1), (39, -1)]:
        path = [(x + 9 * side, 5), (x, 5), (x, 36), (x + 9 * side, 36)]
        d.line(pts(path), fill=INK, width=34, joint="curve")
        for p in path:
            a, b = xy(*p)
            d.ellipse((a - 17, b - 17, a + 17, b + 17), fill=INK)
    return im.resize((size, size), Image.Resampling.LANCZOS)


def color(hexcode):
    return np.array([int(hexcode[i : i + 2], 16) for i in [1, 3, 5]])


@lru_cache(None)
def paper():
    y, x = np.ogrid[0:H, 0:W]
    shade = np.clip(1.0 - np.hypot((x - 1250) / 1260, (y - 410) / 1120), 0, 1) ** 1.5
    return Image.fromarray(
        np.uint8(color(ICE) + shade[..., None] * (color("#d2e3f7") - color(ICE)))
    )


@lru_cache(None)
def cutout(width):
    img = Image.open(ASSETS / "arm.webp").convert("RGBA")
    return img.resize((width, round(width * img.height / img.width)), Image.Resampling.LANCZOS)


class Canvas:
    def __init__(self, folder, im=None):
        self.folder = folder
        self.im = Image.new("RGB", (W, H), ICE) if im is None else im.copy()
        self.d = ImageDraw.Draw(self.im)

    def paste(self, img, x, y):
        self.im.paste(img, (round(x), round(y)), img if img.mode == "RGBA" else None)

    def text(
        self, x, y, txt, size=32, weight=550, fill=INK, align="left", limit=None, tracking=None
    ):
        # y is the centre of the capitals, independent of ascenders or descenders.
        txt = str(txt)
        f = typeface(self.folder, size, weight)
        gap = tracking if tracking is not None else -max(0, round((size - 21) * 0.038))

        def measure(font):
            return sum(font.getlength(c) for c in txt) + gap * max(0, len(txt) - 1)

        w = measure(f)
        while limit and w > limit and size > 12:
            size -= 1
            f = typeface(self.folder, size, weight)
            w = measure(f)
        x0 = round(x - w * {"left": 0, "center": 0.5, "right": 1}[align])
        baseline = round(y - f.getbbox("H", anchor="ls")[1] / 2)
        if x0 < -3 or x0 + w > W + 3:
            raise ValueError(f"{txt} overflows frame at {x0} + {w}")
        if gap == 0:
            self.d.text((x0, baseline), txt, font=f, fill=fill, anchor="ls")
        else:
            for c in txt:
                self.d.text((x0, baseline), c, font=f, fill=fill, anchor="ls")
                x0 += f.getlength(c) + gap
        return w

    def rect(self, x, y, w, h, fill, r=0):
        if w >= 1 and h >= 1:
            self.d.rounded_rectangle(
                (x, y, x + w - 1, y + h - 1),
                radius=max(0, min(r, int(w / 2), int(h / 2))),
                fill=fill,
            )

    def brand(self, x=48, y=51, size=44):
        self.paste(logo(size), x, y - size / 2)
        self.text(x + size + 11, y, "Squeeze", round(0.87 * size), 780)

    def header(self, part):
        self.brand()
        self.text(1552, 51, part, 26, 650, MUTE, "right")
        self.rect(48, 93, 1504, 2, DUST)

    def tag(self, x, y, txt, size=26, bg=INK, fill=WHITE, pad=20):
        w = int(typeface(self.folder, size, 700).getlength(txt)) + 2 * pad
        self.rect(x, y, w, 54, bg, 12)
        self.text(x + w / 2, y + 26, txt, size, 700, fill, "center")
        return w


def cover(folder):
    c = Canvas(folder, paper())
    c.brand(73, 86, 59)
    c.paste(cutout(955), 644, 43)
    c.text(74, 261, "How hard", 101, 780)
    c.text(74, 366, "should a robot", 101, 780, limit=696)
    c.text(74, 474, "squeeze?", 116, 780, BLUE)
    c.text(76, 621, "Two identical-looking cartons.", 38, 550, MUTE, limit=585)
    c.text(76, 678, "One test lift each.", 38, 550, MUTE)
    c.text(76, 820, "SO-101    /    Cyberwave scene    /    MuJoCo", 28, 650, INK)
    return c.im
