"""Convert the raw wiki downloads into app-ready icon PNGs."""
from pathlib import Path

from PIL import Image

ICONS = Path(r"C:\Users\Sonny Taylor\Projects\ModFortress\public\icons")

CLASSES = [
    "scout",
    "soldier",
    "pyro",
    "demoman",
    "heavy",
    "engineer",
    "medic",
    "sniper",
    "spy",
]


def main() -> None:
    for name in CLASSES:
        source = ICONS / f"_raw_icon_{name}.jpg"
        with Image.open(source) as image:
            image = image.convert("RGB")
            image = image.resize((96, 96), Image.LANCZOS)
            image.save(ICONS / f"{name}.png")

    with Image.open(ICONS / "_raw_team_fortress_2_logo.png") as logo:
        logo = logo.convert("RGBA")
        logo.resize((128, 128), Image.LANCZOS).save(ICONS / "tf2-logo.png")

    for raw in ICONS.glob("_raw_*"):
        raw.unlink()

    print("icons ready")


if __name__ == "__main__":
    main()
