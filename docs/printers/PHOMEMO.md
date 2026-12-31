# Phomemo D30 and Q30

The [online label maker](/) and the installed app (0.6.0 and later) support
Bluetooth Low Energy versions of the D30 and Q30 experimentally. Physical
output has yet to be verified. In the installed workspace, use **Connect
printer → Phomemo D30 / Q30**. On a dedicated station, tap **Pair Phomemo**.

1. Turn on the printer and close any app already connected to it.
2. In Chrome on Android or a computer with Web Bluetooth, choose **Connect printer → Pair Phomemo via Bluetooth**. Select your D30 or Q30.
3. Choose the size printed on the roll. A pack marked **12 × 40 mm** uses
   **40 × 12 mm** online and **12 × 40 mm** in the installed app, with the long edge horizontal.
4. Print one copy and check the placement. The editor assumes a 12 mm
   printable band even on 14 or 15 mm stock. It cannot detect the roll.

“Sent” means the Bluetooth transfer completed. Check the paper before sending
another copy, especially after a disconnect. If a transfer stops partway
through, restart the printer before reconnecting.

If your model doesn't appear, or you're on an iPhone, use **Save PNG**
and import the file into the printer app. Choose the matching label size
there. The system print dialog also works with printers installed on your device.

## Protocol references

The printer receives a clockwise-rotated monochrome raster at 8 dots/mm.
The driver uses service FF00, characteristic FF02 and acknowledged writes
of up to 128 bytes. It sends ESC @, GS v 0, the raster and ESC d 0.

- [D30 dimensions and capture notes](https://github.com/polskafan/phomemo_d30)
- [D30 Web Bluetooth demo](https://github.com/odensc/phomemo-d30-web-bluetooth)
- [D30 and Q30 web label printer](https://github.com/dmsc/web-label-printer)
