"""Render synthetic Lao and Thai receipt fixtures for the printer spike."""

import argparse
import struct
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, features


FONT_DIR = Path("/usr/share/fonts/truetype/noto")
COMMAND = bytes.fromhex("1D 76 30 00")
BAND_ROWS = 128


@dataclass(frozen=True)
class Item:
    name: str
    quantity: int
    unit_lak: int


ITEMS = (
    Item("ກາເຟນົມເຢັນ", 1, 25_000),
    Item("ເຂົ້າຜັດໝູ", 2, 30_000),
    Item("ນ້ຳດື່ມ", 1, 5_000),
)
LONG_NOTE = (
    "ໝາຍເຫດຈຳລອງ ກະລຸນາແຍກນ້ຳແຂງ ແລະ ຫຼຸດຄວາມຫວານ "
    "ເພື່ອກວດສະຫຼະ ແລະ ວັນນະຍຸດ ໃນລາຍການຍາວ"
)


def make_font(font_dir, family, weight, size):
    return ImageFont.truetype(
        str(font_dir / f"{family}-{weight}.ttf"),
        size,
        layout_engine=ImageFont.Layout.RAQM,
    )


class Receipt:
    def __init__(self, width):
        self.width = width
        self.margin = width // 24
        self.image = Image.new("L", (width, 4096), "white")
        self.draw = ImageDraw.Draw(self.image)
        self.y = 18

    def bounds(self, text, font, language):
        return self.draw.textbbox((0, 0), text, font=font, language=language)

    def ink_width(self, text, font, language):
        left, _, right, _ = self.bounds(text, font, language)
        return right - left

    def place(self, text, font, language, x):
        left, top, right, bottom = self.bounds(text, font, language)
        width, height = right - left, bottom - top
        if x < self.margin or x + width > self.width - self.margin:
            raise ValueError(f"Text exceeds receipt margins: {text}")
        if self.y + height >= self.image.height:
            raise ValueError("Receipt fixture exceeds the canvas height")
        self.draw.text((x - left, self.y - top), text, fill=0, font=font, language=language)
        return height

    def line(self, text, font, language, *, center=False, gap=9):
        left = self.margin
        if center:
            left = (self.width - self.ink_width(text, font, language)) // 2
        self.y += self.place(text, font, language, left) + gap

    def amount_row(self, label, amount, label_font, amount_font):
        amount_text = f"{amount:,}"
        amount_x = self.width - self.margin - self.ink_width(amount_text, amount_font, "en")
        if self.margin + self.ink_width(label, label_font, "lo") + 12 > amount_x:
            raise ValueError(f"Label overlaps its amount: {label}")
        label_height = self.place(label, label_font, "lo", self.margin)
        amount_height = self.place(amount_text, amount_font, "en", amount_x)
        self.y += max(label_height, amount_height) + 8

    def paragraph(self, text, font, language):
        available = self.width - self.margin * 2
        line = ""
        for word in text.split():
            candidate = f"{line} {word}" if line else word
            if line and self.ink_width(candidate, font, language) > available:
                self.line(line, font, language)
                line = word
            else:
                line = candidate
        if line:
            self.line(line, font, language)

    def rule(self):
        self.y += 6
        self.draw.line((self.margin, self.y, self.width - self.margin, self.y), fill=0, width=2)
        self.y += 19

    def edge_marks(self):
        self.draw.rectangle((8, self.y, 26, self.y + 3), fill=0)
        self.draw.rectangle((self.width - 27, self.y, self.width - 9, self.y + 3), fill=0)
        self.y += 19

    def finish(self):
        area = self.image.crop((0, 0, self.width, self.y + 7))
        return area.point(lambda ink: 255 if ink >= 128 else 0, "1")


def render(width, sequence, long_receipt, font_dir):
    if not features.check_feature("raqm"):
        raise RuntimeError("Pillow with libraqm is required for Lao and Thai shaping")

    latin = make_font(font_dir, "NotoSans", "Regular", 22)
    bold = make_font(font_dir, "NotoSans", "Bold", 31)
    lao = make_font(font_dir, "NotoSansLao", "Regular", 25)
    lao_title = make_font(font_dir, "NotoSansLao", "Bold", 31)
    thai = make_font(font_dir, "NotoSansThai", "Regular", 24)
    receipt = Receipt(width)

    receipt.edge_marks()
    receipt.line("KANGHAN VALLEY", bold, "en", center=True, gap=16)
    receipt.line("ທົດສອບເຄື່ອງພິມ", lao_title, "lo", center=True)
    receipt.line("ทดสอบเครื่องพิมพ์", thai, "th", center=True, gap=13)
    variant = "LONG" if long_receipt else "STANDARD"
    receipt.line(f"T02 · {sequence:02d} · {variant}", latin, "en", center=True)
    receipt.rule()
    receipt.line("ຂໍ້ມູນຈຳລອງ", lao_title, "lo", gap=14)

    groups = 4 if long_receipt else 1
    for _ in range(groups):
        for item in ITEMS:
            receipt.amount_row(item.name, item.quantity * item.unit_lak, lao, latin)
            receipt.line(f"{item.quantity} × {item.unit_lak:,}", latin, "en", gap=15)
        if long_receipt:
            receipt.paragraph(LONG_NOTE, lao, "lo")
            receipt.line("หมายเหตุจำลอง แยกน้ำแข็ง", thai, "th", gap=16)

    receipt.rule()
    total_lak = groups * sum(item.quantity * item.unit_lak for item in ITEMS)
    receipt.amount_row("ລວມຈຳລອງ", total_lak, lao_title, bold)
    receipt.line("LAK · TEST DATA", latin, "en", center=True, gap=10)
    receipt.line("ข้อมูลจำลอง", thai, "th", center=True, gap=14)
    receipt.line(f"{width} DOTS", latin, "en", center=True)
    receipt.edge_marks()
    return receipt.finish()


def pack_raster(image):
    """Pack a mode-1 preview into normal-scale GS v 0 bands."""
    if image.mode != "1" or image.width == 0 or image.width % 8 or image.height == 0:
        raise ValueError("Expected a nonempty 1-bit image with a byte-aligned width")
    stride = image.width // 8
    output = bytearray()
    for top in range(0, image.height, BAND_ROWS):
        band = image.crop((0, top, image.width, min(top + BAND_ROWS, image.height)))
        output.extend(COMMAND)
        output.extend(struct.pack("<HH", stride, band.height))
        # Pillow uses 0 for black. ESC/POS uses a set bit for a printed dot.
        output.extend(pixel_byte ^ 0xFF for pixel_byte in band.tobytes())
    return bytes(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--width", type=int, choices=(512, 576), required=True)
    parser.add_argument("--sequence", type=int, choices=range(1, 11), default=1)
    parser.add_argument("--long", action="store_true", dest="long_receipt")
    parser.add_argument("--font-dir", type=Path, default=FONT_DIR)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    image = render(args.width, args.sequence, args.long_receipt, args.font_dir)
    raster = pack_raster(image)
    variant = "long" if args.long_receipt else "standard"
    args.output.mkdir(parents=True, exist_ok=True)
    basename = args.output / f"t02-{args.width}-{variant}-{args.sequence:02d}"
    image.save(basename.with_suffix(".png"), dpi=(203.2, 203.2))
    basename.with_suffix(".bin").write_bytes(raster)
    print(f"{basename.name}: {image.width} × {image.height} dots, {len(raster)} command bytes")


if __name__ == "__main__":
    main()
