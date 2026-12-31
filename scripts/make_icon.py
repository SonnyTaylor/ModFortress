"""Generate ModFortress app icons (rounded dark tile + orange fortress mark)."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = str(ROOT / "src-tauri" / "icons")
PUBLIC = str(ROOT / "public")

S = 1024


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))


def vertical_gradient(size, top, bottom):
    img = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        draw.line([(0, y), (size, y)], fill=lerp(top, bottom, t))
    return img


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=radius, fill=255
    )
    return mask


def build():
    size = S
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    # Dark tile background.
    background = vertical_gradient(size, (18, 23, 31), (7, 10, 14))
    corner = int(size * 0.225)
    mask = rounded_mask(size, corner)
    canvas.paste(background, (0, 0), mask)

    # Warm glow behind the mark.
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse(
        [size * 0.14, size * 0.30, size * 0.86, size * 0.98],
        fill=(249, 115, 22, 110),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.07))
    canvas.alpha_composite(Image.composite(glow, Image.new("RGBA", (size, size), (0, 0, 0, 0)), mask))

    # Fortress geometry.
    left, right = size * 0.20, size * 0.80
    base_top, base_bottom = size * 0.455, size * 0.845
    merlon_top = size * 0.285
    merlon_width = size * 0.145
    gap = (right - left - 3 * merlon_width) / 2

    mark = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mark)
    md.rectangle([left, base_top, right, base_bottom], fill=255)
    x = left
    for _ in range(3):
        md.rectangle([x, merlon_top, x + merlon_width, base_top], fill=255)
        x += merlon_width + gap

    # Doorway arch cut out of the wall.
    door_w = size * 0.135
    door_h = size * 0.235
    dx = size / 2 - door_w / 2
    dy = base_bottom - door_h
    md.rectangle([dx, dy + door_w / 2, dx + door_w, base_bottom], fill=0)
    md.ellipse([dx, dy, dx + door_w, dy + door_w], fill=0)

    # Orange -> red gradient clipped to the mark.
    gradient = vertical_gradient(size, (249, 158, 45), (219, 60, 40))
    canvas.paste(gradient, (0, 0), mark)

    # Subtle top highlight along the mark edge.
    highlight = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    hd = ImageDraw.Draw(highlight)
    hd.rectangle(
        [left, merlon_top, right, merlon_top + size * 0.012],
        fill=(255, 255, 255, 70),
    )
    canvas.alpha_composite(Image.composite(highlight, Image.new("RGBA", (size, size), (0, 0, 0, 0)), mark))

    # Crop tiny transparent fringe, then export.
    icon = canvas.resize((S, S), Image.LANCZOS)

    sizes = {
        "32x32.png": 32,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 1024,
        "Square150x150Logo.png": 150,
        "Square44x44Logo.png": 44,
        "StoreLogo.png": 50,
    }
    for name, px in sizes.items():
        icon.resize((px, px), Image.LANCZOS).save(f"{OUT}\\{name}")

    # Multi-resolution Windows icon.
    icon.save(
        f"{OUT}\\icon.ico",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    icon.resize((256, 256), Image.LANCZOS).save(f"{PUBLIC}\\icon.png")
    print("icons written")


build()
