"""Print and fold two original miniature cartons for the size challenge.

The model has no visual inputs. This is display geometry only. The physical
two-part shells, contact and deformation measurements are in showcase.py.
The camera faces local +X, the gripper closes along local Y, and Z is up.
"""

import argparse
import json
from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw

from art import ROOT, typeface

sys.path.insert(0, str(ROOT / "benchmark"))
from showcase import PARCELS

WHITE = "#fff8de"
RED = "#e32634"
DARK = "#9c1724"
BLUE = "#155ceb"
DEEP = "#133898"
NAVY = "#102a5d"
LEAF = "#186846"
U = 34


def panel(name, face, width, height, folder):
    w, h = round(width * U), round(height * U)
    red = name == "tall"
    im = Image.new("RGB", (w, h), RED if red else BLUE)
    draw = ImageDraw.Draw(im)

    def box(x, y, a, b, c, r=0):
        draw.rounded_rectangle((x * U, y * U, a * U, b * U), radius=r * U, fill=c)

    def dot(x, y, r, c):
        draw.ellipse(((x - r) * U, (y - r) * U, (x + r) * U, (y + r) * U), fill=c)

    def poly(verts, c):
        draw.polygon([(x * U, y * U) for x, y in verts], c)

    def line(verts, c, d):
        draw.line([(x * U, y * U) for x, y in verts], c, round(d * U), joint="curve")

    def text(x, y, s, size, c, weight=850):
        draw.text(
            (U * x, U * y), s, anchor="mm", fill=c, font=typeface(folder, round(size * U), weight)
        )

    def code(x, y, sx, sy):
        # Decorative bars, not a product identifier.
        for n in range(37):
            if (n * 13 + 1) % 7 in [1, 3, 6]:
                continue
            u = x + sx * n / 37
            box(u, y, u + sx * (0.008 + 0.003 * (n % 5)), y + sy, NAVY)

    mid = width / 2
    if red and face < 4:
        # A folded, flat-topped paper drink carton. The flaps and ink follow
        # the moving panel instead of floating above the changing surface.
        box(0, 0, width, 4.8, WHITE)
        box(0, 4.4, width, 4.8, "#f1bc86")
        box(0, 5.6, width, 5.98, WHITE)
        box(0, height - 4.9, width, height, WHITE)
        box(0, height - 6.1, width, height - 5.67, WHITE)
        for k in range(-2, 10):
            x = k * 4
            poly([(x, 0), (x + 1.6, 0), (x + 4.4, 4.4), (x + 2.8, 4.4)], "#f6533d")
            poly(
                [(x, height), (x + 1.6, height), (x + 4.5, height - 5), (x + 2.9, height - 5)],
                "#f35443",
            )
        if face in [0, 1]:
            # Apple silhouette with an asymmetric leaf.
            dot(mid, 21.7, 9.7, WHITE)
            for x in [mid - 2.25, mid + 2.25]:
                dot(x, 22.0, 4.44, RED)
                dot(x * 0.88 + mid * 0.12, 24.05, 3.54, RED)
            box(mid - 3, 20, mid + 3, 26.8, RED)
            line([(mid + 0.3, 19.5), (mid - 0.6, 16.3), (mid - 1.6, 15.2)], "#512423", 0.77)
            poly(
                [
                    (mid, 17.4),
                    (mid + 0.6, 16.0),
                    (mid + 2.4, 14.7),
                    (mid + 4.9, 14.3),
                    (mid + 4.1, 16.1),
                    (mid + 2.8, 17.1),
                ],
                LEAF,
            )
            line([(mid - 4.8, 22.3), (mid - 4.35, 21.0), (mid - 3.68, 20.56)], WHITE, 0.64)
            text(mid, 35.6, "apple", 6.5, WHITE)
            text(mid, 41, "P R E S S", 1.82, WHITE, 750)
            box(mid - 4.7, 8.35, mid + 4.7, 9.04, WHITE, 0.33)
        else:
            box(2.4, 10, width - 2.4, 26, WHITE, 1)
            text(mid, 13.2, "apple", 4.45, RED)
            for n in range(6):
                box(4.0, 16.5 + 1.18 * n, width - 4.0 - (n % 3) * 1.12, 16.86 + 1.18 * n, DARK)
            box(3.2, 32, width - 3.2, 42.4, WHITE, 0.43)
            code(4.1, 33.6, width - 8.2, 5.5)
            text(mid, 40.5, "S Q U E E Z E", 1.29, DARK)
        for k in (0, width):
            poly([(k, 0), (mid, 2.7), (k, 5.55)], "#ffc897")
            poly([(k, height), (mid, height - 1.4), (k, height - 3.8)], "#efb58a")
    elif red:
        box(0, 0, width, height, WHITE)
        for k, sgn in [(0, 1), (height, -1)]:
            poly([(0, k), (width, k), (mid, k + sgn * height * 0.42)], "#ffc99f")
            line([(0, k), (mid, k + sgn * height * 0.42), (width, k)], "#b85041", 0.17)
        box(mid - 1.68, 0, mid + 1.68, height, "#f75b46")
        for i in range(-3, 4):
            line([(mid + i * 0.42, 0), (mid + i * 0.42, height)], "#ad303a", 0.09)
        dot(4.4, height * 0.5, 2.25, "#daa16c")
        dot(4.4, height * 0.5, 1.9, "#f5d2af")
        dot(4.4, height * 0.5, 1.47, "#827e73")
    elif face < 4:
        # Sealed cobalt mailer with wraparound tape and upright arrows.
        box(0, 1.3, width, 1.67, "#507eff")
        box(0, height - 1.36, width, height - 1.03, DEEP)
        if face in [0, 1]:
            box(0, 0, width, 6.1, DEEP)
            box(mid - 3.5, 0, mid + 3.5, 8.55, "#9fddfa")
            line([(0, 8.75), (mid, 15.55), (width, 8.75)], "#90c9ff", 0.17)
            line([(0, 8.41), (mid, 15.2), (width, 8.41)], DEEP, 0.23)
            box(1.82, 11.44, width - 1.82, 29.3, "#f5fcff", 1.7)
            for x in [mid - 3.73, mid + 3.73]:
                poly(
                    [
                        (x, 13),
                        (x + 3.15, 17.6),
                        (x + 1.36, 17.6),
                        (x + 1.36, 24.1),
                        (x - 1.36, 24.1),
                        (x - 1.36, 17.6),
                        (x - 3.15, 17.6),
                    ],
                    NAVY,
                )
            box(mid - 7.15, 25.35, mid + 7.15, 27.28, NAVY, 0.46)
        else:
            box(0, 0, width, 4.4, DEEP)
            box(2.65, 7.8, 24.5, 28.7, "#fbfefe", 1.05)
            text(13.45, 12.41, "AIR", 6.91, NAVY, 980)
            for i in range(3):
                box(5.1, 16.2 + 1.28 * i, 22.5 - i * 1.5, 16.74 + 1.28 * i, NAVY)
            code(5.1, 21.3, 17.2, 5.45)
            for j in range(3):
                x = 28 + j * 4.4
                poly(
                    [
                        (x, 13),
                        (x + 2, 13),
                        (x + 4.1, 17.4),
                        (x + 2, 21.8),
                        (x, 21.8),
                        (x + 2.1, 17.4),
                    ],
                    "#c8f2ff",
                )
            line([(0, 4.88), (width, 4.88)], "#78b4ff", 0.17)
    else:
        box(0, 0, width, height, DEEP)
        box(mid - 3.5, 0, mid + 3.5, height, "#a3dcfa")
        line([(mid, 0), (mid, height)], "#4e99ce", 0.23)
        for k, sgn in [(0, 1), (height, -1)]:
            line([(0, k + sgn * 6.2), (width, k + sgn * 6.2)], "#749fef", 0.22)
    return im


def atlas(name, dims, folder):
    side = 864
    pad = 9
    img = Image.new("RGB", (side * 3, side * 2))
    x, y, z = dims
    for i, (w, h) in enumerate([(y, z)] * 2 + [(x, z)] * 2 + [(y, x)] * 2):
        pic = panel(name, i, w, h, folder).resize(
            (side - 2 * pad, side - 2 * pad), Image.Resampling.LANCZOS
        )
        p = np.pad(np.asarray(pic), ((pad, pad), (pad, pad), (0, 0)), mode="edge")
        img.paste(Image.fromarray(p), ((i % 3) * side, (i // 3) * side))
    return img


def vertices(dims, red):
    """Carton surfaces in mm. One unit of 'close' is 1 mm of slider travel.

    'fold' is an illustrative surface mode for the paper sleeve. It is rendered
    only and cannot enter the contact model, policy, or grading code.
    """
    half = np.array(dims, dtype=float) * 0.5

    def grid(radius):
        return (
            np.r_[
                0,
                0.18,
                0.38,
                0.66,
                np.linspace(1, 2 * radius - 1, round((2.9 if red else 1.33) * radius) + 1),
                2 * radius - np.array([0.66, 0.38, 0.18, 0]),
            ]
            / radius
            - 1
        )

    def ease(lo, hi, t):
        x = np.clip((t - lo) / (hi - lo), 0.0, 1.0)
        return x * x * (3 - 2 * x)

    ix = []
    points = []
    uv = []
    for f, (ia, ib) in enumerate([(1, 2), (1, 2), (0, 2), (0, 2), (1, 0), (1, 0)]):
        a, b = grid(half[ia]), grid(half[ib])
        us, vs = np.meshgrid(a, b)
        u, v = us.flatten(), vs.flatten()
        s = np.ones(len(u))
        pos = ((s, u, v), (-s, -u, v), (u, -s, v), (-u, s, v), (-v, u, s), (v, u, -s))[f]
        base = sum(len(arr) for arr in points)
        points.append(np.column_stack(pos))
        pad = 9.0 / 864
        uv.append(
            np.column_stack(
                ((f % 3 + 0.5 + (0.5 - pad) * u) / 3, 1 - (f // 3 + 0.5 - (0.5 - pad) * v) / 2)
            )
        )
        for j in range(len(b) - 1):
            for i in range(len(a) - 1):
                k = base + j * len(a) + i
                ix.extend([[k, k + 1, k + len(a) + 1], [k, k + len(a) + 1, k + len(a)]])
    box = np.concatenate(points)
    x, y, z = box.T
    xyz = box * half
    radius = 0.62 if red else 0.46
    inner = np.clip(xyz, -half + radius, half - radius)
    delta = xyz - inner
    shape = inner + radius * delta / np.linalg.norm(delta, axis=1, keepdims=True)
    # Shallow sealing rib, inset within the collision envelope.
    rib = 1 - ease(0.08, 0.15, abs(y))
    shape[:, 2] -= ease(0.966, 0.999, z) * (0.32 if red else 0.15) * (1 - rib)
    # The Y extremes at the finger contacts track the exact wall displacement.
    close = np.zeros_like(box)
    close[:, 1] = -(shape[:, 1] / half[1] + 1) * 0.5
    # Fold the free printed end of the sleeve into an asymmetric gusset. The
    # centre under the pads stays flat. No scale factor is applied to the
    # measured motion of the sliding shell itself.
    fold = np.zeros_like(box)
    cuff = ease(0.695, 1, abs(x))
    j = z - 0.10 - 0.085 * y
    span = np.maximum(0, 1 - np.abs(j) / 0.64)
    folds = np.minimum(1 - abs(y), span)
    breakline = np.maximum(0, 1 - abs(j + 0.145 * y) / 0.23)
    diag = np.maximum(0, 1 - np.abs(j - 0.34 * np.abs(y) + 0.17) / 0.15)
    ridge = np.maximum(0, 1 - abs(j + 0.235 * y + 0.025) / 0.07)
    wing = np.maximum(0, 1 - abs(j - 0.188 * y + 0.04) / 0.065)
    # Paper facets meet along diagonal ridges on the end panel.
    sink = (2.1 * folds + 0.57 * breakline + 0.61 * diag + 0.69 * wing + 2.0 * ridge) * cuff * span
    fold[:, 0] = -np.sign(x) * (sink + 0.62 * cuff * breakline)
    fold[:, 1] = (
        -np.sign(y)
        * cuff
        * abs(y) ** 1.35
        * (0.66 * span + 2.35 * breakline + 1.00 * diag + 0.40 * wing + 0.34 * ridge)
    )
    fold[:, 2] = -cuff * (1 - 0.37 * abs(y)) * diag * 0.74 + cuff * breakline * 0.75

    def array(a, digits=5):
        return np.round(a, digits).tolist()

    return dict(
        pos=array(shape),
        close=array(close),
        fold=array(fold),
        uv=array(np.concatenate(uv), 7),
        faces=ix,
    )


def export(folder, assets):
    import gzip

    assets.mkdir(parents=True, exist_ok=True)
    sheets = {}
    for name, (dims, _) in PARCELS.items():
        skin = vertices(dims, name == "tall")
        sheets[name] = dict(dims=list(dims), **skin)
        img = atlas(name, dims, folder)
        img.save(folder / (name + ".png"), optimize=True)
        img.resize((1296, 864), Image.Resampling.LANCZOS).save(
            assets / (name + ".webp"), lossless=True, method=6
        )
    book = dict(fold_start_mm=0.90, fold_full_mm=1.17, packages=sheets)
    data = json.dumps(book, separators=(",", ":"), allow_nan=False).encode()
    (folder / "cartons.json").write_bytes(data)
    (assets / "cartons.pack").write_bytes(gzip.compress(data, compresslevel=8, mtime=0))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--assets", type=Path, default=ROOT / "docs/assets")
    args = p.parse_args()
    args.folder.mkdir(exist_ok=True, parents=True)
    export(args.folder, args.assets)
