"""Build the simulation-track Squeeze brief, with links and a QR code."""

import argparse
from PIL import Image
from io import BytesIO
from pathlib import Path
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from art import BLUE, DUST, ICE, INK, MUTE, NAME, REPO, ROOT, SITE, instance, logo, qr

W, H = 612, 792


def brief(folder, out):
    for w in [450, 530, 650, 740, 800]:
        pdfmetrics.registerFont(TTFont("DM" + str(w), str(instance(folder, w))))
    out.parent.mkdir(parents=True, exist_ok=True)
    c = Canvas(str(out), pagesize=(W, H), pageCompression=1, invariant=1)
    c.setTitle("Squeeze | How hard should a robot squeeze?")
    c.setSubject(
        "A simulation study of friction and counterfactual grip selection on a Cyberwave SO-101 scene."
    )
    c.setAuthor(NAME)

    def rect(x, y, w, h, fill=ICE, r=0):
        c.setFillColor(HexColor(fill))
        c.roundRect(x, H - y - h, w, h, r, fill=1, stroke=0)

    def image(p, x, y, w):
        data = BytesIO()
        p.save(data, format="PNG")
        data.seek(0)
        h = w * p.height / p.width
        c.drawImage(ImageReader(data), x, H - y - h, width=w, height=h, mask="auto")

    def text(x, y, s, size=11.4, weight=450, fill=INK, right=False, limit=None, url=None):
        font = "DM" + str(weight)
        width = pdfmetrics.stringWidth(s, font, size)
        if limit and width > limit:
            size *= limit / width
            width = limit
        if right:
            x -= width
        assert x >= 0 and x + width < W - 5, (s, x, width)
        c.setFillColor(HexColor(fill))
        c.setFont(font, size)
        c.drawString(x, H - y, s)
        if url:
            c.linkURL(url, (x, H - y - 3, x + width, H - y + size), relative=0, thickness=0)

    def lines(x, y, items, width=537, leading=15.5, size=11.4, fill=INK):
        for i, s in enumerate(items):
            if pdfmetrics.stringWidth(s, "DM450", size) > width + 0.5:
                raise ValueError(
                    f"Line too long ({pdfmetrics.stringWidth(s, 'DM450', size):.2f}/{width}) {s}"
                )
            text(x, y + leading * i, s, size, 450, fill)

    rect(0, 0, W, 246)
    image(logo(148), 34, 24, 22)
    text(61, 41, "Squeeze", 19, 800)
    text(
        577, 39, "Cyberwave Builders    /    Cohort 3    /    Simulation", 10, 650, MUTE, right=True
    )
    for j, (shot, label) in enumerate(
        [("redTest", "Carton   /   150 g"), ("blueTest", "Parcel   /   75 g")]
    ):
        x = 349 + 116 * j
        with Image.open(folder / "renders" / f"{shot}-0060.png") as frame:
            image(frame.crop((199, 0, 651, 610)), x, 60, 112)
        text(x + 12, 228, label, 10.6, 650, BLUE if j else "#b92637")

    text(34, 90, "How hard should", 31, 800)
    text(34, 124, "a robot squeeze?", 31, 800, BLUE)
    lines(
        35,
        155,
        [
            "The robot squeezes the lighter parcel harder.",
            "Both packages arrive intact. Then we swap just",
            "the grips. The blue parcel falls 34 mm. The red",
            "carton dents as the robot sets it down.",
        ],
        width=308,
        leading=16.5,
        size=11.8,
    )
    text(35, 228, NAME, 10.6, 650, MUTE)
    text(35, 280, "One probe, many possible pickups", 18.4, 740)
    lines(
        35,
        302,
        [
            "The simulated SO-101 tries one tiny lift per object, then lets go. A learned model uses the six",
            "joint histories at 100 Hz and pickup side to predict load, wall travel and lift for different grips.",
            "It chooses one jaw position or declines. We replay alternatives from the same released state.",
        ],
    )
    text(35, 371, "What changes when only friction changes?", 18.4, 740)
    lines(
        35,
        394,
        [
            "We kept size, mass, walls and pose fixed within 512 pairs. In 373 pairs both probes passed and",
            "the model chose both grips. We ran each pickup twice, changing only the jaw command.",
        ],
    )
    for y, name, count, col in [(437, "Own grip", 737, BLUE), (465, "Swapped grip", 418, MUTE)]:
        text(35, y, name, 11.3, 650)
        rect(136, y - 9, 325, 10, DUST, 4)
        rect(136, y - 9, 325 * count / 746, 10, col, 4)
        text(577, y + 1, f"{count} / 746 intact", 12, 740, col, right=True)
    text(
        35,
        489,
        "Including declines, 810 of 1,024 arrived intact with their own grip versus 419 after the swap.",
        10.7,
        530,
        MUTE,
    )
    rect(35, 506, 542, 0.8, DUST)
    text(35, 535, "Is a continuous grip worth it?", 18.4, 740)
    lines(
        35,
        557,
        [
            "On 1,024 fresh cartons, eight grips came close on ordinary pickups. We then asked for two",
            "intact deliveries at different forces. A network that predicted the grip directly tied the planner.",
        ],
    )
    for x, label, k in [
        (35, "Native MuJoCo", False),
        (355, "Planner", True),
        (464, "Direct network", True),
        (577, "Eight positions", True),
    ]:
        text(x, 599, label, 10.3, 650, MUTE, right=k)
    rect(35, 606, 542, 0.7, DUST)
    for y, name, own, direct, eight in [
        (623, "Intact delivery", "796", "—", "791"),
        (643, "Both force targets within ±0.10 N", "182", "182", "77"),
    ]:
        text(35, y, name, 11.3, 530)
        text(355, y, own, 12.5, 740, BLUE, True)
        text(464, y, direct, 12.5, 740, INK, True)
        text(577, y, eight, 12.5, 740, INK, True)
    text(
        35,
        664,
        "All three tried both targets on the same 312 cartons. Declined and infeasible requests scored zero.",
        10.6,
        530,
        MUTE,
        limit=541,
    )
    rect(0, 685, 612, 107, ICE)
    lines(
        35,
        706,
        [
            "We ran a Cyberwave scene in local MuJoCo. The film uses two selected sizes.",
            "The scores above use a separate, fixed size. A dent means 1 mm of wall travel.",
            "The paper crease illustrates that motion. We have yet to test a real arm.",
        ],
        width=446,
        leading=14,
        size=10.4,
        fill=MUTE,
    )
    for x, name, url in [
        (35, "Run the swap", SITE + "parcels/"),
        (149, "Watch 60 seconds", SITE + "squeeze.mp4"),
        (283, "Try a force target", SITE + "live/"),
        (414, "Code and data", REPO),
    ]:
        text(x, 766, name, 10.6, 740, BLUE, url=url)
    image(qr(SITE + "parcels/", scale=9), 504, 701, 77)
    c.linkURL(SITE + "parcels/", (504, H - 778, 581, H - 701), relative=0, thickness=0)
    c.showPage()
    c.save()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--out", type=Path, default=ROOT / "docs/Squeeze.pdf")
    args = p.parse_args()
    brief(args.folder, args.out)
