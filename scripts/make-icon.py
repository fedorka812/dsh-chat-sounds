from PIL import Image, ImageDraw

S = 720  # draw at 4x, then downscale to 180
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded amber tile with a subtle vertical gradient
for y in range(S):
    t = y / (S - 1)
    r = int(246 + (224 - 246) * t)
    g = int(178 + (138 - 178) * t)
    b = int(74 + (34 - 74) * t)
    d.line([(0, y), (S, y)], fill=(r, g, b, 255))

mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=160, fill=255)
img.putalpha(mask)

d = ImageDraw.Draw(img)
dark = (26, 19, 5, 255)
cx = S // 2 - 24

# bell body (slightly left of centre to leave room for the sound arcs)
d.pieslice([cx - 132, 190, cx + 132, 454], 180, 360, fill=dark)
d.rectangle([cx - 132, 322, cx + 132, 458], fill=dark)
d.polygon([(cx - 132, 458), (cx + 132, 458), (cx + 170, 528), (cx - 170, 528)], fill=dark)
d.rounded_rectangle([cx - 180, 506, cx + 180, 552], radius=22, fill=dark)
# clapper
d.ellipse([cx - 42, 552, cx + 42, 642], fill=dark)
d.rectangle([cx - 24, 532, cx + 24, 580], fill=dark)
# handle
d.ellipse([cx - 38, 160, cx + 38, 238], outline=dark, width=24)

# two sound arcs on the right
for radius, width in ((128, 22), (206, 22)):
    d.arc([cx + 118 - radius, 370 - radius, cx + 118 + radius, 370 + radius], -48, 48,
          fill=(255, 231, 178, 240), width=width)

img = img.resize((180, 180), Image.LANCZOS)
img.save("docs/icon-180.png", optimize=True)
print("wrote docs/icon-180.png", img.size)
