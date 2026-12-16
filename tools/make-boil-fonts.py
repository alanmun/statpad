#!/usr/bin/env python3
"""Builds the three "boil" copies of the handwriting font.

Usage: make-boil-fonts.py SOURCE.ttf OUTPUT_DIR

Copy 0 is the font as drawn. Copies 1 and 2 have every letter shape bent very
slightly, each in a different way. Swapping between the three a few times a
second makes text flicker like hand-drawn animation.

Letter widths are left untouched in all three, so swapping never moves a line.
Needs: pip install fonttools brotli
"""
import math
import random
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

# Basic Latin plus the few extra marks the dashboard uses.
KEEP = list(range(0x20, 0x7F)) + [0xA0, 0xB0, 0xB7, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026]
FAMILY = "Statpad Hand"
# Movement as a fraction of the letter height. At the 150 px clock this is
# about one and a half pixels. At 30 px text it is under half a pixel.
AMOUNT = 0.011


def load(source):
    font = TTFont(source)
    options = subset.Options()
    options.layout_features = ["kern", "liga"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    sub = subset.Subsetter(options)
    sub.populate(unicodes=KEEP)
    sub.subset(font)
    return font


def rename(font, index):
    # The original name is reserved by its license, so modified copies get a new one.
    for record in font["name"].names:
        if record.nameID in (1, 4, 16):
            record.string = f"{FAMILY} {index}"
        elif record.nameID == 6:
            record.string = f"StatpadHand{index}"
        elif record.nameID == 3:
            record.string = f"StatpadHand{index}-boil"


def bend(font, index):
    if index == 0:
        return
    em = font["head"].unitsPerEm
    amp = AMOUNT * em
    wave = em * 0.55
    glyf = font["glyf"]
    hmtx = font["hmtx"]
    for name in font.getGlyphOrder():
        glyph = glyf[name]
        if glyph.isComposite() or glyph.numberOfContours <= 0:
            continue
        rnd = random.Random(f"{name}/{index}")
        p1, p2, p3, p4 = (rnd.uniform(0, math.tau) for _ in range(4))
        coords = glyph.coordinates
        for i, (x, y) in enumerate(coords):
            dx = amp * (math.sin(y / wave * math.tau + p1) + 0.5 * math.sin(x / wave * math.tau + p3))
            dy = amp * (math.sin(x / wave * math.tau + p2) + 0.5 * math.sin(y / wave * math.tau + p4))
            coords[i] = (round(x + dx), round(y + dy))
        glyph.recalcBounds(glyf)
        advance, _ = hmtx[name]
        hmtx[name] = (advance, glyph.xMin)


def main():
    source, out_dir = sys.argv[1], Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    widths = None
    for index in range(3):
        font = load(source)
        bend(font, index)
        rename(font, index)
        these = {name: font["hmtx"][name][0] for name in font.getGlyphOrder()}
        assert widths is None or widths == these, "letter widths differ between copies"
        widths = these
        font.flavor = "woff2"
        font.save(out_dir / f"hand-{index}.woff2")
        print(f"hand-{index}.woff2: {len(these)} glyphs")


if __name__ == "__main__":
    main()
