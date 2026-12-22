# Builds the Android launcher icons and splash screens from assets/icon.png.
# The adaptive icon foreground sits inside the launcher safe zone on a navy tile.
import os
from PIL import Image

SRC = "assets/icon.png"
RES = "android/app/src/main/res"
NAVY = (16, 18, 23, 255)
os.makedirs(RES, exist_ok=True)
src = Image.open(SRC).convert("RGBA")

DENSITIES = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}

for name, scale in DENSITIES.items():
    folder = os.path.join(RES, f"mipmap-{name}")
    os.makedirs(folder, exist_ok=True)
    size = int(48 * scale)
    icon = src.resize((size, size), Image.LANCZOS)
    icon.save(os.path.join(folder, "ic_launcher.png"), optimize=True)
    # Round launcher icon: same tile, clipped to a circle.
    mask = Image.new("L", (size, size), 0)
    from PIL import ImageDraw
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    round_icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    round_icon.paste(icon, (0, 0), mask)
    round_icon.save(os.path.join(folder, "ic_launcher_round.png"), optimize=True)
    # Adaptive icon foreground: 108dp canvas with the mark in the centre safe zone.
    fg_size = int(108 * scale)
    inner = int(fg_size * 0.62)
    fg = Image.new("RGBA", (fg_size, fg_size), (0, 0, 0, 0))
    mark = src.resize((inner, inner), Image.LANCZOS)
    fg.alpha_composite(mark, ((fg_size - inner) // 2, (fg_size - inner) // 2))
    fg.save(os.path.join(folder, "ic_launcher_foreground.png"), optimize=True)

# Splash screens keep their existing pixel sizes so every orientation fits.
for path in sorted(
    os.path.join(root, f)
    for root, _, files in os.walk(RES)
    for f in files
    if f == "splash.png"
):
    with Image.open(path) as old:
        w, h = old.size
    splash = Image.new("RGBA", (w, h), NAVY)
    icon_size = int(min(w, h) * 0.28)
    mark = src.resize((icon_size, icon_size), Image.LANCZOS)
    splash.alpha_composite(mark, ((w - icon_size) // 2, (h - icon_size) // 2))
    splash.convert("RGB").save(path, optimize=True)

print("android icons and splash screens written")
