"""Encode a Spotify cover without cropping the original portrait."""
import base64
from io import BytesIO
import sys
from PIL import Image, ImageOps


def encode_cover(image):
    image = ImageOps.exif_transpose(image).convert("RGB")
    # Fit the whole portrait onto a square canvas rather than discarding edges.
    image = ImageOps.pad(image, (640, 640), color=(27, 62, 106))
    for size in (640, 512, 384, 256):
        resized = image.resize((size, size), Image.Resampling.LANCZOS)
        for quality in (90, 80, 70, 60, 45):
            output = BytesIO()
            resized.save(output, format="JPEG", quality=quality, optimize=True)
            data = output.getvalue()
            if len(base64.b64encode(data)) <= 256 * 1024:
                return data
    raise ValueError("Could not fit cover into Spotify's 256 KB base64 payload limit")


if __name__ == "__main__":
    with Image.open(sys.argv[1]) as image:
        data = encode_cover(image)
    with open(sys.argv[2], "wb") as output:
        output.write(data)
