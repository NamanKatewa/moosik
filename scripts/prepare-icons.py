from pathlib import Path
import math
from PIL import Image
from PIL import ImageChops, ImageDraw

root = Path(__file__).resolve().parent.parent
source = Image.open(root / "assets" / "app-icon-source.png").convert("RGBA")
width, height = source.size
if width != height:
    raise ValueError("App icon source must be square")

# Apply one antialiased superellipse mask so every platform gets the same squircle.
scale = 4
mask = Image.new("L", (width * scale, height * scale), 0)
radius = (width - 1) * scale / 2
center = radius
exponent = 4
points = []
for step in range(2048):
    angle = 2 * math.pi * step / 2048
    cosine, sine = math.cos(angle), math.sin(angle)
    x = center + radius * math.copysign(abs(cosine) ** (2 / exponent), cosine)
    y = center + radius * math.copysign(abs(sine) ** (2 / exponent), sine)
    points.append((x, y))
ImageDraw.Draw(mask).polygon(points, fill=255)
mask = mask.resize(source.size, Image.Resampling.LANCZOS)
source.putalpha(ImageChops.multiply(source.getchannel("A"), mask))

source.save(
    root / "moosik.ico",
    format="ICO",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
source.save(root / "moosik.icns", format="ICNS")
source.resize((256, 256), Image.Resampling.LANCZOS).save(root / "moosik.png")
icons = root / "build" / "icons"
icons.mkdir(parents=True, exist_ok=True)
source.resize((512, 512), Image.Resampling.LANCZOS).save(icons / "512x512.png")
