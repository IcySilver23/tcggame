# Builds the home-screen / install icons under public/icons from assets/icon.png.
# Regular icons keep the rounded tile; maskable and Apple touch icons sit on the
# brand navy with the mark inside the safe zone so phone launchers can crop them.
import os
from PIL import Image

SRC = "assets/icon.png"
OUT = "public/icons"
NAVY = (15, 21, 40, 255)

os.makedirs(OUT, exist_ok=True)
src = Image.open(SRC).convert("RGBA")


def flattened(img):
    bg = Image.new("RGBA", img.size, NAVY)
    bg.alpha_composite(img)
    return bg


src.resize((192, 192), Image.LANCZOS).save(os.path.join(OUT, "icon-192.png"), optimize=True)
src.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, "icon-512.png"), optimize=True)
src.resize((32, 32), Image.LANCZOS).save(os.path.join(OUT, "favicon-32.png"), optimize=True)

maskable = Image.new("RGBA", (512, 512), NAVY)
inner = src.resize((408, 408), Image.LANCZOS)
maskable.alpha_composite(inner, ((512 - 408) // 2, (512 - 408) // 2))
maskable.save(os.path.join(OUT, "icon-maskable-512.png"), optimize=True)

apple = Image.new("RGBA", (180, 180), NAVY)
apple_inner = src.resize((144, 144), Image.LANCZOS)
apple.alpha_composite(apple_inner, ((180 - 144) // 2, (180 - 144) // 2))
apple.convert("RGB").save(os.path.join(OUT, "apple-touch-icon.png"), optimize=True)

print("public/icons written")
