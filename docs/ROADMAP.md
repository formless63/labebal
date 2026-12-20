# Roadmap

These three areas describe the work in this source tree. Check the build
you run before relying on a feature in a published package or image.

## One-tap stations

[Touchscreen stations](guide/stations.md) get a board and printer assignment
from the server. Administrators can pause or reload screens remotely. The
device keeps the active board in memory and stops taking taps when it loses
the server. A tap requires a fresh claim. An uncertain handoff stays on hold
until someone checks the output.

Use a network ZPL printer for startup without a pairing prompt. The guide
covers an Android tablet and a Raspberry Pi launcher with an ephemeral
browser profile. A local printer can require pairing after every reload.
The usual [Print workspace](guide/print.md) handles jobs needing proofs,
answers or numbering. [Printing offline](guide/print.md#work-offline) is a separate workflow.

## Setup, library and recovery

- [Guided setup](guide/start.md) connects the printer, checks media, prints
  an alignment pattern and sends a first label. Known or remembered roll
  tags restore compatible settings. A width alone cannot identify an N1
  label's length.
- [Templates](guide/design.md) and the gallery filter by purpose, printer
  and media. The label grid supports spreadsheet paste, bulk changes and
  reviewing duplicates before saving.
- [Recovery](guide/recovery.md) covers local backups and operator-managed
  encrypted off-host copies with periodic restore checks. Verify a restore
  in isolation before depending on a backup. Publication checks cover
  source and release artifacts. Running these checks does not publish a build.

## Automation and sharing

- [Automation](guide/automation.md) routes manual, scheduled, dataset-change
  and restock jobs to station tiles. Review is the default. Unattended
  dispatch requires explicit administrator opt-in and a network printer.
  The guide includes API and webhook examples.
- [Community packs](guide/community.md) include opt-in handling labels,
  a portable SVG icon collection, previews and selective import. [Printer
  profiles](guide/print.md) transfer physical settings separately.
- **Settings → Getting started** is a repeatable checklist with links
  tailored to each role. It stays outside the station screen.

## Verification still needed

Niimbot B1 and D110 have driver profiles and browser connection paths.
Physical output and firmware behavior still need verification. For each
printer and stock combination check the pattern, first label, barcode
readability and recovery after an interrupted print. A network handoff
cannot prove a label came out. Test device startup, sign-in, screen wake
and reconnection on the actual touchscreen before relying on it.
