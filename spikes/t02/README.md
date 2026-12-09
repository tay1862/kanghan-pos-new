# T02 printer fixtures

Generate a monochrome PNG and a raw, normal-scale ESC/POS `GS v 0` raster file from the same synthetic receipt. The short fixture checks Lao and Thai glyph shaping, prices, and both paper edges. The long fixture checks wrapped notes and the transitions between raster bands. The sequence number identifies which sample reached paper during a consecutive print run.

## Reproduce the samples

Use Python 3 and Pillow with libraqm. The checked environment used Pillow 13.0.0 with libraqm 0.11.0. Supply Noto Sans, Noto Sans Lao and Noto Sans Thai fonts in the regular and bold weights through `--font-dir`. The default points to the Debian Noto font directory.

```sh
python3 spikes/t02/receipt_fixture.py --width 576 --sequence 1 --output /tmp/kanghan-t02-samples
python3 spikes/t02/receipt_fixture.py --width 512 --long --sequence 10 --output /tmp/kanghan-t02-samples
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s spikes/t02 -v
```

Choose 512 or 576 dots according to the device's **printable width** once the exact model and configuration are available. At a nominal 8 dots/mm the fixtures occupy 64 or 72 mm of an 80 mm paper path. The PNG records this nominal density and includes edge marks. The model and firmware determine the actual paper width, dot density, graphics command and transfer limits. Epson lists `GS v 0` as a legacy command with model-specific limits. Use the verified printer's graphics command during the hardware test. [Epson raster command reference](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/gs_lv_0.html)

The binary contains only raster frames. Each frame stores width in bytes, height in dots and up to 128 rows with the high bit at the left edge. Keep the data in order across transport writes. Begin at a print line boundary in the printer's standard mode as specified by its command reference. The connection, pacing and status checks belong to the native hardware test.

## Hardware checks

1. Record the printer's exact model, firmware, interface, paper size, DPI and printable dots from its label or built-in self-test. Record the phone model, OS and probe or vendor SDK version. Use the exact device manual for the self-test procedure.
2. Verify the printer's transport and command set before sending a fixture. A successful system pairing establishes the link setup only. A successful vendor demo gives evidence for that app's path. The native test needs a successful write through its own confirmed connection.

| Route | Evidence to collect |
|---|---|
| Android classic Bluetooth | Paired device, matching service UUID and an RFCOMM connection that accepts the confirmed printer command. Record Nearby devices permission on versions that require it. [Android RFCOMM](https://developer.android.com/develop/connectivity/bluetooth/connect-bluetooth-devices) · [Bluetooth permissions](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions) |
| BLE on iOS or Android | Vendor-confirmed GATT service, writable characteristic, supported write mode, chunk size and acknowledgement or status behavior. [Apple Core Bluetooth](https://developer.apple.com/documentation/corebluetooth) |
| iOS vendor route | Exact vendor-supported iOS flow, SDK or MFi External Accessory protocol identifier. General Core Bluetooth Classic support by itself cannot establish the M804's print protocol. [Core Bluetooth Classic](https://developer.apple.com/documentation/corebluetooth/using-core-bluetooth-classic) · [Apple External Accessory](https://developer.apple.com/documentation/externalaccessory) |
| Android USB host | Phone OTG/host support, cable and power, device permission, declared interface/endpoints and the printer command accepted on that path. [Android USB host](https://developer.android.com/develop/connectivity/usb/host) |

3. After one readable sample, print the short samples numbered 01 through 10 consecutively, one job per sequence. Record the connection time, last byte accepted, and when the complete page appears. Inspect all 10 pages for the expected sequence, Lao and Thai marks, totals and edge marks. Capture the long fixture separately and check for missing rows, clipped marks and unexpected gaps between bands.
4. Record reconnection time and behavior following a normal disconnect and printer power cycle. Run paper-out and a mid-write disconnect on synthetic jobs. Track accepted bytes and the last page seen. A completed write is `SENT`. Use `PHYSICALLY_CONFIRMED` for an observed complete page and `UNKNOWN` when delivery cannot be determined. Check paper before a manual retry of an uncertain job.
5. If the tested iPhone route is unsuitable, record the observed limitation and test an Android Owner device as a separate candidate, or validate a vendor-supported network route. Obtain Owner approval for a fallback before treating it as the shop's printing path.
