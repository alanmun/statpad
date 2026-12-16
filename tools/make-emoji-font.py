#!/usr/bin/env python3
"""Builds the emoji font (Twemoji, the set Twitter and Discord use).

Usage: make-emoji-font.py Twemoji.ttf TWEMOJI_72x72_DIR OUTPUT.woff2

Emoji fonts come as layered shapes (COLR) or as small pictures (CBDT). The
browser engine in Android 9 draws the first kind as blanks, so this has to be
the second kind. The newest ready-made one is Fedora's twitter-twemoji-fonts,
from 2022. This adds every single-character emoji it lacks, from the pictures
in https://github.com/jdecked/twemoji (assets/72x72), and draws all of them a
little smaller so that they fit a line of text.
Needs: pip install fonttools brotli pillow
"""
import copy
import io
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image

# Pixels of picture per letter height. The source font says 61, which makes an
# emoji taller than the line it sits in.
PPEM = 66

source, pictures, output = sys.argv[1:4]
font = TTFont(source)
cmap = font.getBestCmap()
strike = font["CBLC"].strikes[0]
images = font["CBDT"].strikeData[0]
model_name = cmap[0x1F600]
model = images[model_name]
model.imageData  # touching it makes the library read the glyph in
width, height = model.metrics.width, model.metrics.height

added = []
order = font.getGlyphOrder()[:]
for file in sorted(Path(pictures).glob("*.png")):
    if "-" in file.stem:
        continue
    code = int(file.stem, 16)
    if code < 0x2190 or code in cmap:
        continue
    canvas = Image.new("RGBA", (width, height))
    picture = Image.open(file).convert("RGBA")
    canvas.paste(picture, ((width - picture.width) // 2, (height - picture.height) // 2))
    png = io.BytesIO()
    canvas.save(png, "PNG", optimize=True)
    name = f"u{code:04X}"
    glyph = copy.copy(model)
    glyph.metrics = copy.copy(model.metrics)
    glyph.imageData = png.getvalue()
    images[name] = glyph
    order.append(name)
    added.append((code, name))

font.setGlyphOrder(order)
for code, name in added:
    font["hmtx"][name] = font["hmtx"][model_name]
    font["vmtx"][name] = font["vmtx"][model_name]
    for table in font["cmap"].tables:
        if table.isUnicode() and (code < 0x10000 or table.format in (12, 13)):
            table.cmap[code] = name
if added:
    index = copy.copy(strike.indexSubTables[-1])
    index.names = [name for _, name in added]
    strike.indexSubTables.append(index)

advance = round(model.metrics.Advance / PPEM * font["head"].unitsPerEm)
for name, (old, side) in font["hmtx"].metrics.items():
    if name in images:
        font["hmtx"][name] = (advance, side)
strike.bitmapSizeTable.ppemX = strike.bitmapSizeTable.ppemY = PPEM

font.flavor = "woff2"
font.save(output)
print(f"added {len(added)}: " + " ".join(chr(code) for code, _ in added))
