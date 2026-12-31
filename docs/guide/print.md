# Print labels

![The print screen](/screens/print-light.png)

For Phomemo D30 and Q30 printers, see the [Bluetooth setup guide](/printers/PHOMEMO).

Choose a label on the left. Set the printer, label size, stock and ribbon in
the toolbar. Check the physical roll, especially if the printer can't read its
tag. The dashed line in the preview marks the printable area.

Editors can change fields under the preview. Open **Compare sizes** to check
other rolls. Review warnings about clipped text, barcode size and content
outside the printable area. Quantity and **Print now** stay at the bottom as
you scroll. Changing labels resets the starting number.

## Queue several labels

Use **+** to add one label. For a batch, check labels, Shift-click another
checkbox to select a range, then choose **Queue**. Adjust copies and untick
lines to hold them for later. Check the source, SKU, lot and target before
printing. If a design or source changed, review the affected copies.

Approved Inbox requests keep their own values and quantities. Two lots of
one SKU stay separate. Lines already printing stay locked while new requests
arrive. Only completed lines leave the queue automatically. A selected range
leaves its lines in place, so check History before printing again.

**Save as run** remembers label IDs and quantities. Each stock run uses
current library values. Finish approved requests before saving the queue as
a run. A missing label needs attention before the run can print.

## Print a one-off label

Choose **New one-off** on Boards or under the label list. It starts empty
at the current size, stock and ribbon. Nothing goes into the library unless
you save it.

**Rows** stacks text, icons, pictures, codes and lines. Each text row has its
own font, size, weight and alignment, and shrinks to fit. An icon, picture or
2D code can take its own row or sit left or right of the text next to it.
**Canvas** edits the same label with the template editor's tools. Choose
**Place freely** there to drag anything anywhere. Rows then offers to stack
the parts again, and Undo brings the layout back.

For printers that use the system print dialog or a phone app, choose **System print / PNG**.
Select the paper size, check the preview and either print at 100% with no margins
or save a PNG. These copies use the same image and stay out of History.

Set the copies and print. The print appears in History with its picture and
can be reprinted from there, saved or not.

**Save** asks for a name and adds a normal label with its own design, tagged
`one-off`. Saving needs the editor role. Later changes wait for the next
**Save**. Leaving forgets a label that was printed, saved or empty. Otherwise
you can save it, discard it or keep editing. Uploaded pictures stay in the
picture library either way.

## Check the proof

A simple label can print immediately. Boards, stock runs and the
Print screen all ask for required print-time values. For variable output
or warnings, review the printer, size, answers, first and last copies and
any affected positions. Counter numbers are already reserved. Canceling
leaves those numbers unused.

For a multi-copy proof, choose **Print copy 1**. Inspect that label and scan
its barcode or QR code into the check field, or leave the field blank after
a visual check. After a mismatch, scan a matching code or cancel to pause.
**Continue from 2** uses the same prepared copies and number range.

A run accepts up to 50,000 copies. Large runs produce separate History
entries of up to 5,000 copies each. Check the batch before replaying it.

## Recover a stopped run

Pause, resume or stop from the print queue. After a jam, timeout or lost
connection, wait for the printer to stop and inspect the output.

Niimbot printers get one copy at a time. The next copy is sent once the
previous one is finished. If a label makes no progress for 20
seconds, the run stops and names that label.

- **Confirmed** counts copies the printer reported complete or you verified.
- **Uncertain** counts copies sent without a reliable completion signal.
- **Unsent** counts copies still waiting for handoff.

Reconnect the original printer with the same roll, stock and ribbon. Enter
the position of the last legible copy in this run, or **0** if none printed.
Check the next position shown on **Continue**. Choose **Mark complete** if
all copies printed. Recovery uses the saved output, even if the design has
changed. Dismissing recovery discards that plan and unlocks its queue lines.
Check for duplicates before starting over.

On upgrade, an older browser queue may have no operator. On a shared
installation an administrator can choose **Recover older queue**. Recovered
lines start unticked. Check them against History before selecting any.

## Connect printers

| Printer | Connection |
| --- | --- |
| Niimbot N1 / B18, M2 | Bluetooth or USB, depending on browser support |
| Niimbot B1, D110 | Bluetooth or USB through the browser driver. Hardware unverified. |
| Brother PT-D610BT | Pair first, then select the Bluetooth serial port |
| Zebra and other ZPL printers | Network through the labebal server |

With several printers, check the suggested target on each queue line or
choose a specific printer. Use **Settings > Printers** to print a test
pattern and adjust position. This browser remembers your printer selection,
size, stock, ribbon and darkness. Local devices may still need pairing.

## Remember a roll

Use [guided setup](./start) to confirm the size and stock for an unknown
tag. N1 rolls may report a width without the label length. Read both
dimensions from the roll. Choose **Remember roll and continue** when
available. A compatible, recognized tag can apply the selection the next
time it is loaded. A suggested match still needs confirmation. Use the
roll control in Print to forget a mistaken match.

## Move a printer profile

In **Settings → Printers → Portable printer profile**, check the active
printer and choose **Export profile**. The JSON carries physical parameters such as
size, stock, ribbon, darkness, margin, offsets and supported media settings.
It excludes network addresses, device IDs, RFID tags and operator details.

On the receiving system, select a matching printer. An editor can choose
**Import profile**, check the proposed changes and choose **Apply profile**.
Model, resolution and head width must match. Network printers use the
generic ZPL model. The import can update shared stock, darkness presets and
printer calibration. It sends no print job. Verify with a fresh pattern.

## On a phone or packing station

Phones open **Boards**. Choose **Print** in the menu for every label and the
queue; the phone then opens there until you choose Boards again.

An administrator can choose what opens first for everyone, phones included,
under **Settings → Printers → Start page**: Print, Boards or one board. If that
board is deleted, the list of boards opens instead.

**Boards** reopens your last board on this browser. Use the back arrow to
choose a different one. Load and select the size on a tile before tapping
it. A ready printer can still need answers or a proof for a particular job.

For a dedicated screen, [set up a station](./stations) with the saved
board. A station requires an active server connection and never queues
offline taps.

## Work offline

Sign in online first. Open the labels or boards you need while
connected so the browser can cache their designs and artwork. Keep
the same tab open. Offline access lasts up to eight hours from the last
successful identity check, with at most print access. A new tab, changed
operator, expired session or refused sign-in requires online verification.

The app checks cached pictures, icons, fonts and barcode support per
label. Missing assets, new counter reservations and network printers need
a connection. Check the preview and physical stock before using a local
printer offline.

The header shows unsent History records. Reconnect as the same operator
and use **Retry** if needed. Keep the browser data until the records sync.
If local storage fails, keep the tab open and verify output before retrying.

## History and station measurements

**Reprint original** uses the recorded dots and order of confirmed copies
with the original setup. It repeats serial numbers. Older records without
the final dots cannot reproduce the original. **Print current** uses today's
library and reserves new numbers. Resolve uncertain
copies in the queue before reprinting. Mark a
misprint **Void** to preserve its record.

**Settings > You** shows your reprint jobs, uncertain jobs, proof conflicts
and average time from a scan lookup to confirmation of its queued line.
Timing covers scans queued and completed in the same session. Measurements
stay in this browser for this operator. They contain no scanned codes.
