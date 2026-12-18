"""Create the 3x3 year covers from archived SR episode images.

Run from any directory: python/thumbnails.py 2023 2024 2025 2026
Requires Pillow: python -m pip install -r python/requirements.txt
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
from pathlib import Path
import urllib.request

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
OVERRIDES_PATH = ROOT / "playlist_creation" / "image-overrides.json"
IMAGE_OVERRIDES = json.loads(OVERRIDES_PATH.read_text()) if OVERRIDES_PATH.exists() else {}


def download_image(episode):
    portrait = IMAGE_OVERRIDES.get(str(episode.get("srEpisodeId")))
    if portrait:
        return Image.open(ROOT / portrait["assetPath"]).convert("RGB")
    request = urllib.request.Request(episode["imageurl"], headers={"User-Agent": "Sommarprat-archive/1.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        image = Image.open(BytesIO(response.read())).convert("RGB")
        return image


def create_thumbnail(year):
    source = ROOT / "playlist_creation" / "source" / f"{year}.json"
    if source.exists():
        archive = json.loads(source.read_text())
        if not archive.get("complete"):
            raise ValueError(f"SR import for {year} is incomplete")
        episodes = archive["episodes"]
    else:
        episodes = json.loads((ROOT / "playlist_creation" / "data" / f"{year}.json").read_text())
    episodes = sorted(episodes, key=lambda episode: episode["date"])
    if not episodes:
        raise ValueError(f"No episodes available for {year}")
    selected = episodes[18:27] if len(episodes) >= 27 else episodes[:9]
    selected = [selected[index % len(selected)] for index in range(9)]
    canvas = Image.new("RGB", (360, 360))
    with ThreadPoolExecutor(max_workers=3) as executor:
        images = list(executor.map(download_image, selected))
    if len({image.resize((32, 32)).tobytes() for image in images}) == 1:
        # SR sometimes serves the same programme artwork for every host.
        # Use that artwork once instead of a grid of nine identical tiles.
        canvas = ImageOps.fit(images[0], (360, 360))
    else:
        for index, image in enumerate(images):
            canvas.paste(ImageOps.fit(image, (120, 120)), ((index // 3) * 120, (index % 3) * 120))
    output = ROOT / "python" / "thumbnails" / f"{year}.jpg"
    output.parent.mkdir(exist_ok=True)
    canvas.save(output, quality=90)
    print(f"Saved {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("years", nargs="*", type=int, default=[2023, 2024, 2025, 2026])
    args = parser.parse_args()
    for year in args.years:
        create_thumbnail(year)
