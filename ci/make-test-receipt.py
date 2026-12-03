# Draws a fake Estonian receipt (slightly tilted, grey on grey) for the automatic reading test.
from PIL import Image, ImageDraw, ImageFont
import glob, sys
font = ImageFont.truetype(glob.glob('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf')[0], 26)
rows = ["RIMI Mustamäe", "Reg.kood 10263574", "Kehtib kuni 02.12.26", "Piim 2,5% 1L        1,29 A",
        "Rukkileib Õie       2,15 A", "Šokolaad Äädikas    3,49 A", "Banaan", "1,234 kg x 1,29      1,59 A",
        "Allahindlus         -0,30", "VAHESUMMA           8,22", "KM 22%              1,48",
        "KOKKU EUR           8,22", "Kaardimakse         8,22", "30.11.2026 14:22"]
im = Image.new('L', (620, 60 + len(rows) * 40), 225)
d = ImageDraw.Draw(im)
for i, r in enumerate(rows):
    d.text((30, 30 + i * 40), r, font=font, fill=60)
im.rotate(1.5, expand=True, fillcolor=225).convert('RGB').save(sys.argv[1])
