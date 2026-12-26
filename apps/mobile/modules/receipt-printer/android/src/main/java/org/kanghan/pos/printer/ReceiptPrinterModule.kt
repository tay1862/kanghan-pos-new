package org.kanghan.pos.printer

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.ceil

@SuppressLint("MissingPermission") // The caller requests CONNECT; the OS enforces it on each operation.
class ReceiptPrinterModule : Module() {
  private val context get() = checkNotNull(appContext.reactContext)
  private val adapter: BluetoothAdapter?
    get() = context.getSystemService(BluetoothManager::class.java)?.adapter

  override fun definition() = ModuleDefinition {
    Name("KanghanReceiptPrinter")

    AsyncFunction("bondedDevices") Coroutine { ->
      withContext(Dispatchers.IO) {
        classicDevices()?.map { device ->
          mapOf("address" to device.address, "name" to device.name.orEmpty().take(80))
        }?.sortedBy { it["name"] }
      }
    }

    AsyncFunction("printPdf") Coroutine { address: String, uri: String, width: Int, cut: Boolean ->
      withContext(Dispatchers.IO) { printPdf(address, uri, width, cut) }
    }
  }

  private fun classicDevices(): List<BluetoothDevice>? {
    val radio = adapter?.takeIf { it.isEnabled } ?: return null
    return radio.bondedDevices.filter {
      it.type == BluetoothDevice.DEVICE_TYPE_CLASSIC || it.type == BluetoothDevice.DEVICE_TYPE_DUAL
    }
  }

  private fun printPdf(address: String, uri: String, width: Int, cut: Boolean): String {
    if (!printing.compareAndSet(false, true)) return "busy"
    var started = false
    try {
      val device = classicDevices()?.find { it.address == address } ?: return "unsent"
      val path = Uri.parse(uri).takeIf { it.scheme == "file" }?.path ?: return "unsent"
      val file = File(path).canonicalFile
      if (!file.path.startsWith(context.cacheDir.canonicalPath + File.separator) ||
        !file.isFile || file.length() !in 1L..MAX_PDF_BYTES) return "unsent"
      val frames = rasterize(file, width)
      if (frames.isEmpty()) return "unsent"
      device.createRfcommSocketToServiceRecord(SPP).use { socket ->
        val timeout = AtomicBoolean(false)
        val deadline = watchdog.schedule({
          timeout.set(true)
          runCatching { socket.close() }
        }, 25, TimeUnit.SECONDS)
        try {
          socket.connect()
          if (timeout.get()) return "unsent"
          val output = socket.outputStream
          started = true
          output.write(byteArrayOf(0x1b, 0x40))
          for (frame in frames) {
            for (offset in frame.indices step 512) {
              output.write(frame, offset, minOf(512, frame.size - offset))
            }
          }
          output.write(byteArrayOf(0x1b, 0x64, 4))
          if (cut) output.write(byteArrayOf(0x1d, 0x56, 0))
          output.flush()
          return if (timeout.get()) "unknown" else "sent"
        } finally {
          deadline.cancel(false)
        }
      }
    } catch (_: SecurityException) {
      return if (started) "unknown" else "permission"
    } catch (_: IOException) {
      return if (started) "unknown" else "unsent"
    } catch (_: IllegalArgumentException) {
      return if (started) "unknown" else "unsent"
    } finally {
      printing.set(false)
    }
  }

  private fun rasterize(file: File, width: Int): List<ByteArray> {
    require(width == 512 || width == 576)
    val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    val renderer = try {
      PdfRenderer(descriptor)
    } catch (error: Exception) {
      descriptor.close()
      throw error
    }
    return renderer.use { pdf ->
      require(pdf.pageCount in 1..12)
      val frames = mutableListOf<ByteArray>()
      for (index in 0 until pdf.pageCount) {
        pdf.openPage(index).use { page ->
          val scale = width.toFloat() / page.width
          val height = ceil(page.height * scale).toInt()
          require(height in 1..1536)
          val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
          val pixels = IntArray(width * height)
          try {
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, Matrix().apply { setScale(scale, scale) }, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
            bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
          } finally {
            bitmap.recycle()
          }
          val firstInk = pixels.indexOfFirst(::ink)
          if (firstInk >= 0) {
            val firstRow = maxOf(0, firstInk / width - 8)
            val endRow = minOf(height, pixels.indexOfLast(::ink) / width + 9)
            for (y in firstRow until endRow step 128) {
              frames.add(rasterBand(pixels, width, y, minOf(128, endRow - y)))
            }
          }
        }
      }
      frames
    }
  }

  private companion object {
    val SPP: UUID = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb")
    val printing = AtomicBoolean(false)
    val watchdog = Executors.newSingleThreadScheduledExecutor()
    const val MAX_PDF_BYTES = 8L * 1024 * 1024
  }
}
