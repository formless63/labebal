# Labels from data

![A table of parts with a label previewed for each row](/screens/data-light.png)

**Settings → Data** keeps tables of records, such as drawer contents, stock or
products, and turns each row into a label.

## Bring in rows

- Import a CSV, Excel or OpenDocument file.
- Paste from a spreadsheet.
- Follow a **live source**: a Google Sheet, a CSV link or a JSON API, synced on a
  schedule.
- Push rows from another system with the [REST API](/rest).

Choose a **key column** such as a part number. Matching is exact, including
case, punctuation and spaces. Each dataset has its own keys. To use the same
labels as the public API, enable **Share this template’s API keys** on
**Label design**.

Use **Review import** or **Review sync** to see counts and sample changes.
Resolve duplicate or blank keys before applying. A keyed sync keeps rows
missing from the feed. Without a key, replacing every row always requires
manual review. Empty, malformed and oversized feeds stop the sync.

**Undo import / sync** restores the previous rows and columns until the next
table edit. Saved labels are kept. Review their status before applying rows
again. A schedule can reapply the feed, so turn it off while investigating.

## Turn rows into labels

1. On **Label design**, pick a template and match its fields to your columns.
2. On **Rules**, change the look by what is in the row: for example, when
   *Category* is *Nuts*, use the nut icon.
3. On **Preview**, compare each row with its saved label. Expand changed
   fields to see the previous and proposed values.
4. Select rows or leave the selection empty for all rows. Choose **Create /
   update labels**, **Add all to print queue**, or **Queue new & changed**.

The editor saves pending changes before these actions. If a save fails, use
**Retry save**. Independent edits and older labels without a saved baseline
require confirmation before replacement. A scheduled sync with automatic
label updates stops on conflicts. Omitted labels stay in the library.

Each queued row keeps its own values and quantity. Queue lot A, update the
same row to lot B and queue it again, and both lots remain in the queue.
Print warns when the saved label or design changes. It uses the current
design with the queued values. Restore a missing design before printing.

## Let other systems ask for labels

Create a token in **Settings > Integrations**, then:

- push labels and rows,
- reserve numbers from a counter so nothing is ever used twice,
- ask for a print. It waits in **Settings > Inbox** until someone at a browser approves it.

Webhooks tell your systems when something is printed, approved or voided. See the
[REST API guide](/api).
