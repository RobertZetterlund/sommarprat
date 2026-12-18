import base64
from io import BytesIO
import unittest
from PIL import Image
from spotify_cover import encode_cover


class CoverTests(unittest.TestCase):
    def test_large_noisy_image_fits_encoded_limit(self):
        image = Image.effect_noise((2200, 1300), 100).convert("RGB")
        data = encode_cover(image)
        self.assertLessEqual(len(base64.b64encode(data)), 256 * 1024)
        with Image.open(BytesIO(data)) as result:
            self.assertEqual(result.format, "JPEG")
            self.assertEqual(result.width, result.height)
        self.assertEqual(image.size, (2200, 1300))

    def test_portrait_is_padded_without_losing_its_top_or_bottom(self):
        image = Image.new("RGBA", (100, 300), (240, 20, 20, 255))
        with Image.open(BytesIO(encode_cover(image))) as result:
            self.assertGreater(result.getpixel((result.width // 2, 2))[0], 200)
            self.assertGreater(result.getpixel((result.width // 2, result.height - 3))[0], 200)
            self.assertLess(result.getpixel((2, result.height // 2))[0], 60)


if __name__ == "__main__":
    unittest.main()
