<p align="center">
  <img src="docs/public/screens/muncher.png" width="520" alt="A printed label: a small monster with the word SNACKS in its mouth">
</p>

<h1 align="center">labebal</h1>

<p align="center">
  Design and print labels from the browser. Niimbot, Phomemo, Brother P-touch and Zebra.<br>
  <a href="https://formless63.github.io/labebal/">Make a label</a> ·
  <a href="https://formless63.github.io/labebal/overview">Docs</a> ·
  <a href="https://formless63.github.io/labebal/guide/start">Get started</a> ·
  <a href="https://formless63.github.io/labebal/rest">REST API</a> ·
  <a href="https://formless63.github.io/labebal/embedding">Embed it</a>
</p>

<p align="center">
  <a href="https://github.com/formless63/labebal/actions/workflows/ci.yml"><img src="https://github.com/formless63/labebal/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/@labebal/app"><img src="https://img.shields.io/npm/v/@labebal/app?label=%40labebal%2Fapp" alt="npm"></a>
  <a href="https://github.com/formless63/labebal/pkgs/container/labebal"><img src="https://img.shields.io/badge/ghcr.io-labebal-2496ed?logo=docker&logoColor=white" alt="Container"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-green" alt="MIT"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/public/screens/print-dark.png">
  <img src="docs/public/screens/print-light.png" alt="The print screen: labels, the exact dot preview, and the print queue">
</picture>

- **Nothing to install to print.** Open it in Chrome or Edge, connect a printer over Bluetooth or USB, print.
- **One design, every size.** Templates reflow from a 14 mm tape to a 4 x 6 inch label.
- **What you see is what prints.** The preview is the exact dot image sent to the printer, with warnings before you waste a label.
- **Labels from data.** Spreadsheets, Google Sheets, JSON APIs, rules, counters and a REST API.
- **Run it or embed it.** One container with its own database, or a React component plus a request handler in your app.

## Make a label online

Open the [label maker](https://formless63.github.io/labebal/) on a phone or computer.
Choose text, QR code or barcode, then match the size to your roll. Use **Connect printer**
for supported Niimbot and Brother models or experimental [Phomemo D30 and Q30](docs/printers/PHOMEMO.md) pairing. Use **Print label** for the system print dialog.
For app-only printers, use **Save PNG** and import the image in the printer app.

The public editor runs locally in your browser. Reloading clears the design.
Run the full app below for saved libraries, templates, network printing and automation.

## Run it

For a new install, save [compose.yaml](https://raw.githubusercontent.com/formless63/labebal/main/compose.yaml) in an empty directory
and run these commands there. Docker Compose pulls the published image.
If you already have a library, [reuse its existing volume](https://formless63.github.io/labebal/deploy#reuse-an-existing-library)
before starting.

```sh
docker compose pull
docker compose up -d --wait
```

Open http://localhost:3000. The example is local only. Everyone has admin
access by default. For other devices, use an authenticated HTTPS reverse proxy
and configure roles as described in
[deploying](https://formless63.github.io/labebal/deploy).

## Set up your workspace

Open **Settings → Getting started** to browse templates, pair a printer,
check the roll and print a calibration pattern. See the [first print
guide](docs/guide/start.md) and [portable profiles](docs/guide/print.md).

- [Touchscreen stations](docs/guide/stations.md) use server-managed boards.
  One tap sends a tile's quantity. Use a network printer for startup without
  pairing. Dedicated screens require a live server connection.
- [Design and edit labels](docs/guide/design.md) with gallery filters and a
  spreadsheet-style grid. Try [community templates and icons](docs/guide/community.md)
  in Settings → Library.
- [Automation](docs/guide/automation.md) routes manual, timed, dataset-change
  and restock jobs in order. Jobs require review by default. Unattended
  dispatch needs explicit administrator opt-in and a network printer.
- [Recovery](docs/guide/recovery.md) covers local backups and operator-managed,
  encrypted off-host copies with periodic restore checks.

## Embed it

```sh
npm install @labebal/app @labebal/core drizzle-orm
```

```ts
import { createLabebalServer } from "@labebal/app/server";

export const labebal = createLabebalServer({ db, basePath: "/labels", user: async (req) => yourUser(req) });
// send requests under /labels/api/ to labebal.handler(request)
```

```tsx
import { LabebalApp } from "@labebal/app";

<LabebalApp basePath="/labels" chrome="embedded" />;
```

Works in any React 18.3 / 19 app with a Postgres database: [embedding guide](https://formless63.github.io/labebal/embedding).

## A look around

| Design | Labels from data |
| --- | --- |
| ![The template editor](docs/public/screens/editor-light.png) | ![A table of parts with a label for each row](docs/public/screens/data-light.png) |
| **Start from a design** | **See it on the object** |
| ![The new label dialog](docs/public/screens/new-label-light.png) | ![A label mocked up on a parts drawer](docs/public/screens/mockups-light.png) |

## Printers

| Printer | Connects by |
| --- | --- |
| Niimbot N1 / B18, M2 | Bluetooth or USB, from the browser |
| Niimbot B1, D110 | Browser Bluetooth or USB driver, physical hardware unverified |
| Brother P-touch PT-D610BT | Its Bluetooth serial port, from the browser |
| Zebra and other ZPL printers | The network, through the server |

## Develop

Needs Node 22 or newer and pnpm.

```sh
pnpm install
pnpm dev        # http://localhost:3000
pnpm test
pnpm typecheck
```

| Path | What |
| --- | --- |
| `packages/core` | `@labebal/core`: the label engine, free of any framework. |
| `packages/app` | `@labebal/app`: the screens and the API as a module. |
| `apps/web` | The standalone app the container runs. |
| `examples/vite-host` | The module in a Vite app with a plain Node server. |
| `docs` | The documentation and the site that publishes it. |

Design notes: [architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md).

## Licence

MIT, see [LICENSE](LICENSE). Fonts and libraries: [THIRD-PARTY.md](THIRD-PARTY.md).
Not affiliated with Niimbot, Brother or Zebra.
