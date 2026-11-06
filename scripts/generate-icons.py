"""Derive desktop icons from the approved Ride day artwork (Pillow 11.3.0)."""

import hashlib
from pathlib import Path

from PIL import Image


root = Path(__file__).resolve().parents[1]
icons = root / "assets" / "icons"
source = icons / "ride-day-source.png"
expected_hash = "1600f9e532f879d1204c19436bd9f436e4c6d52b3387f9e4562a95317747f95a"
if hashlib.sha256(source.read_bytes()).hexdigest() != expected_hash:
    raise ValueError("The source must be the approved second-batch Ride day PNG.")

with Image.open(source) as image:
    if image.mode != "RGBA" or image.size != (1254, 1254):
        raise ValueError("Expected the original square RGBA artwork.")
    # Keep the entire canvas, including its transparent inset and rounded corners.
    icon = image.resize((1024, 1024), Image.Resampling.LANCZOS)
    icon.save(icons / "icon.png", optimize=True)
    icon.save(icons / "icon.icns")
    icon.save(
        icons / "icon.ico",
        sizes=[(size, size) for size in (16, 24, 32, 48, 64, 128, 256)],
    )

print("Generated PNG, ICNS and ICO assets from the approved Ride day artwork.")
