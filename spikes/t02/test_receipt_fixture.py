import unittest

from PIL import Image

from receipt_fixture import FONT_DIR, pack_raster, render


class RasterFixtureTests(unittest.TestCase):
    def test_black_pixels_use_the_correct_polarity_and_bit_order(self):
        image = Image.new("1", (8, 2), 1)
        image.putpixel((0, 0), 0)
        image.putpixel((7, 1), 0)
        self.assertEqual(pack_raster(image), bytes.fromhex("1D 76 30 00 01 00 02 00 80 01"))

    def test_rejects_widths_with_partial_bytes(self):
        with self.assertRaisesRegex(ValueError, "byte-aligned"):
            pack_raster(Image.new("1", (9, 1)))

    def test_fixtures_round_trip_across_bands(self):
        for width in (512, 576):
            for long_receipt in (False, True):
                with self.subTest(width=width, long_receipt=long_receipt):
                    image = render(width, 10, long_receipt, FONT_DIR)
                    payload = pack_raster(image)
                    self.assertGreater(image.height, 128)
                    offset = 0
                    rows = 0
                    restored = bytearray()
                    while offset < len(payload):
                        self.assertEqual(payload[offset : offset + 4], b"\x1dv0\x00")
                        stride = int.from_bytes(payload[offset + 4 : offset + 6], "little")
                        band_height = int.from_bytes(payload[offset + 6 : offset + 8], "little")
                        self.assertEqual(stride, width // 8)
                        self.assertGreater(band_height, 0)
                        self.assertLessEqual(band_height, 128)
                        first = offset + 8
                        offset = first + stride * band_height
                        self.assertLessEqual(offset, len(payload))
                        restored.extend(value ^ 255 for value in payload[first:offset])
                        rows += band_height
                    self.assertEqual(rows, image.height)
                    self.assertEqual(bytes(restored), image.tobytes())


if __name__ == "__main__":
    unittest.main()
