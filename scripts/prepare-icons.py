from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
source = Image.open(root / "moosik.ico").convert("RGBA")
source.save(root / "moosik.icns", format="ICNS")
source.resize((256, 256), Image.Resampling.LANCZOS).save(root / "moosik.png")
icons = root / "build" / "icons"
icons.mkdir(parents=True, exist_ok=True)
source.resize((512, 512), Image.Resampling.LANCZOS).save(icons / "512x512.png")
