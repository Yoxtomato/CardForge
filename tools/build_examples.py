"""Build the six bundled PDFs and derive exact excerpt boxes from their text layout."""
import json
import math
import os
import re
import tempfile
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont as VariableFont
from fontTools.varLib.instancer import instantiateVariableFont
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

OUT = Path(__file__).resolve().parents[1] / "study" / "examples"
FONT = Path(os.environ.get("CARDFORGE_CJK_FONT", "C:/Windows/Fonts/NotoSansSC-VF.ttf"))
W, H = 540, 860
NAVY, GRAY, ORANGE = "#172943", "#495D72", "#BD5327"


def register_fonts(copy, temp):
    # Reduce the variable font to just the characters used before instancing it.
    chars = copy + Path(__file__).read_text(encoding="utf-8") + ''.join(map(chr, range(32, 127)))
    font = VariableFont(FONT)
    sub = subset.Subsetter()
    sub.populate(text=chars)
    sub.subset(font)
    for name, weight in (("Body", 420), ("Head", 680)):
        face = instantiateVariableFont(font, {"wght": weight}, inplace=False)
        face["name"].setName("CardForgeSC-" + name, 6, 3, 1, 0x409)
        file = str(Path(temp) / (name + ".ttf"))
        face.save(file)
        pdfmetrics.registerFont(TTFont(name, file))


def wrap(text, size, width):
    lines, line = [], ""
    for token in re.findall(r'[a-zA-Z0-9.]+|.', text):
        if pdfmetrics.stringWidth(line + token, "Body", size) > width and token not in '，。？！、）':
            lines.append(line.rstrip())
            line = ""
        line += token if line else token.lstrip()
    if line:
        lines.append(line)
    return lines


class Lesson:
    def __init__(self, key, topic):
        self.key, self.topic = key, topic
        self.accent, self.tint = ("#006D63", "#EDF7F3") if key == "zh" else ("#3455AB", "#EFF4FF")
        self.root = 1000 if key == "zh" else 2000
        self.cards = []
        self.add(self.root, None, topic["name"], topic["intro"])

    def add(self, number, parent, title, body, doc=None, rects=None):
        self.cards.append(dict(id=number, parent=parent, title=title, body=body, doc=doc, rects=rects or []))

    def text(self, x, y, value, size=13, color=NAVY, bold=False, align="left"):
        face = "Head" if bold else "Body"
        self.c.setFont(face, size)
        self.c.setFillColor(HexColor(color))
        width = pdfmetrics.stringWidth(value, face, size)
        x -= {"left": 0, "center": .5, "right": 1}[align] * width
        assert x >= 0 and x + width <= W, value
        self.c.drawString(x, H-y, value)
        return width

    def line(self, x, y, u, v, color, width=1, dash=False):
        self.c.setLineWidth(width)
        self.c.setStrokeColor(HexColor(color))
        self.c.setDash([4, 3] if dash else [])
        self.c.line(x, H-y, u, H-v)

    def tile(self, x, y, w, h, color, r=8):
        self.c.setFillColor(HexColor(color))
        self.c.roundRect(x, H-y-h, w, h, r, stroke=0, fill=1)

    def dot(self, x, y, r, color):
        self.c.setFillColor(HexColor(color))
        self.c.circle(x, H-y, r, stroke=0, fill=1)

    def tree(self, n):
        base = 364
        self.line(65, base, 475, base, "#92B9AF", 1)
        # Parallel rays on flat ground. Enlarged reference at the right.
        ratio = (1.2 if n == 6 else 1.5)
        labels = [
            ("树高", "树影", "杆高", "杆影"), ("H", "L", "h", "l"),
            ("待测", "6.00 m", "1.20 m", "0.80 m"), ("9.00 m", "6.00 m", "1.20 m", "0.80 m"),
            ("8.85 – 9.15 m", "5.90 – 6.10 m", "1.20 m", "0.80 m"),
            ("9.00 m", "7.50 m", "1.20 m", "1.00 m")
        ][n-1]
        for j, (x, height) in enumerate(((169 if n == 5 else 150, 134), (372, 72))):
            y, end = base-height, x+height/ratio
            if j == 0 and n != 2:
                self.tile(x-3, y+52, 6, height-52, "#886146", 2)
                for dx, dy, radius, color in [(-16, 56, 22, "#93CDB0"), (12, 47, 26, "#5FAF8E"),
                                              (-4, 25, 23, "#2B926E"), (2, 65, 18, "#358A6E")]:
                    self.dot(x+dx, y+dy, radius, color)
                self.line(x, y, x, base, self.accent, 1.3, True)
            else:
                self.line(x, y, x, base, self.accent, 3.2)
            self.line(x, base, end, base, NAVY, 3)
            self.line(x, y, end, base, ORANGE, 1.8, True)
            self.line(x+1, base-9, x+9, base-9, self.accent)
            self.line(x+9, base-9, x+9, base-1, self.accent)
            self.dot(end, base, 3.4, ORANGE)
            self.dot(x, y, 3, self.accent)
            self.text(x-(10 if j or n==2 else 44), base-height*.36, labels[2*j],
                      10.5 if n==5 else 12, self.accent, True, "right")
            self.text((x+end)/2, base+21, labels[2*j+1], 11.5, NAVY, True, "center")
        self.text(464, 229, "同一时刻  /  示意图", 10, GRAY, False, "right")
        self.line(359, 250, 380, 250, ORANGE, 1.6, True)
        self.text(387, 254, "光线方向", 10, ORANGE)
        self.text(461, 395, "标杆局部放大", 9, GRAY, False, "right")

    def wave(self, n):
        double = n in (4, 5)
        left, right = (142 if double else 83), 457
        end = 10 if n == 6 else 12
        step = (right-left)/end
        for i in range(end+1):
            x = left+i*step
            self.line(x, 251, x, 368, "#D2DEF3")
            if not i % 2:
                self.text(x, 385, str(i), 10, GRAY, False, "center")
        self.text(461, 232, "时间 / ms", 10, GRAY, False, "right")
        self.text(75, 232, "声压变化", 10, GRAY, True)
        for j, baseline in enumerate([272, 340] if double else [309]):
            period = 2 if n == 6 or (j and n == 4) else 4
            amplitude = (13 if n == 5 and not j else 26) if double else 43
            color = ORANGE if j else self.accent
            if double:
                label = ["振幅 1 格", "振幅 2 格"][j] if n == 5 else ["250 Hz", "500 Hz"][j]
                self.text(70, baseline+4, label, 11, color, True)
            if n == 5:
                for k in (-2, -1, 1, 2):
                    self.line(left, baseline+13*k, right, baseline+13*k, "#D2DEF3", .55)
            self.line(left, baseline, right, baseline, "#93A9CD", 1.1)
            path = self.c.beginPath()
            for i in range(361):
                t = end*i/360
                y = baseline-amplitude*math.cos(2*math.pi*t/period)
                (path.lineTo if i else path.moveTo)(left+t*step, H-y)
            self.c.setStrokeColor(HexColor(color))
            self.c.setLineWidth(2)
            self.c.drawPath(path)
            for i in range(0, end+1, period):
                self.dot(left+i*step, baseline-amplitude, 2.8, color)
            if not double:
                for i in range(0, end, period):
                    x = left+i*step
                    self.line(x+4, 246, x+period*step-4, 246, ORANGE)
                    self.text(x+period*step/2, 256, "一轮" if n == 1 else str(period)+" ms",
                              9.5, ORANGE, True, "center")

    def page(self, chapter, ci, page, pi):
        num = (ci-1)*2+pi
        page_id = self.root+ci*100+pi*10
        self.add(page_id, self.root+ci*100, page["title"], page["lead"])
        self.tile(40, 31, 7, 15, self.accent, 2)
        self.text(55, 44, "CardForge   /   "+self.topic["name"], 12, self.accent, True)
        self.text(500, 44, f'{ci:02}    {chapter["title"]}', 11, GRAY, False, "right")
        self.line(40, 62, 500, 62, "#D3DFE6")
        self.text(40, 109, page["title"], 25, NAVY, True)
        intro = wrap(page["lead"], 14, 450)
        assert len(intro) <= 2
        for i, line in enumerate(intro):
            self.text(40, 144+i*24, line, 14, GRAY)
        self.tile(40, 193, 460, 218, self.tint, 12)
        (self.tree if self.key == "zh" else self.wave)(num)
        for i, item in enumerate(page["items"], 1):
            y = 456+(i-1)*136
            self.text(40, y, f"{i:02}", 12, self.accent, True)
            self.text(71, y, item["title"], 17, NAVY, True)
            rects = []
            lines = wrap(item["text"], 14, 423)
            assert len(lines) <= 4
            for k, line in enumerate(lines):
                baseline = y+27+k*22
                w = self.text(71, baseline, line, 14)
                rects.append([pi, 70, H-baseline-3, round(w+2, 2), 16])
            self.add(page_id+i, page_id, item["title"], item["note"], ci, rects)
        self.tile(40, 718, 460, 72, self.tint)
        self.text(58, 742, "试一试", 11, self.accent, True)
        self.text(58, 770, page["question"], 13, NAVY, True)
        self.text(40, 825, "CARDFORGE     /     FIELD NOTES", 9, GRAY, True)
        self.text(500, 825, f"{num:02}    /    06", 10, self.accent, True, "right")
        self.c.showPage()

    def build(self):
        titles = []
        for ci, chapter in enumerate(self.topic["chapters"], 1):
            titles.append(chapter["title"])
            self.add(self.root+ci*100, self.root, chapter["title"], chapter["summary"])
            self.c = Canvas(str(OUT / f"{self.key}-{ci:02}.pdf"), pagesize=(W, H), invariant=1)
            self.c.setTitle(self.topic["name"]+" · "+chapter["title"])
            self.c.setAuthor("CardForge")
            for pi, page in enumerate(chapter["pages"], 1):
                self.page(chapter, ci, page, pi)
            self.c.save()
        obj = dict(name=self.topic["name"], titles=titles, cards=self.cards)
        (OUT / (self.key+".json")).write_text(
            json.dumps(obj, ensure_ascii=False, indent=2)+"\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    source = (OUT / "lessons.json").read_text(encoding="utf-8")
    with tempfile.TemporaryDirectory() as tmp:
        register_fonts(source, tmp)
        for key, topic in json.loads(source).items():
            Lesson(key, topic).build()
