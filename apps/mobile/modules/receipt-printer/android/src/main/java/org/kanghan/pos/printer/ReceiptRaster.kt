package org.kanghan.pos.printer

internal fun rasterBand(pixels: IntArray, width: Int, firstRow: Int, rows: Int): ByteArray {
  require(width == 512 || width == 576)
  require(rows in 1..128 && firstRow >= 0 && firstRow + rows <= pixels.size / width)
  val stride = width / 8
  val frame = ByteArray(8 + stride * rows)
  val header = byteArrayOf(0x1d, 0x76, 0x30, 0, stride.toByte(), 0, rows.toByte(), 0)
  header.copyInto(frame)
  for (y in 0 until rows) {
    for (x in 0 until width) {
      if (ink(pixels[(firstRow + y) * width + x])) {
        val index = 8 + y * stride + x / 8
        frame[index] = (frame[index].toInt() or (0x80 shr (x % 8))).toByte()
      }
    }
  }
  return frame
}

internal fun ink(pixel: Int): Boolean {
  val red = (pixel shr 16) and 0xff
  val green = (pixel shr 8) and 0xff
  val blue = pixel and 0xff
  return 299 * red + 587 * green + 114 * blue < 175_000
}
