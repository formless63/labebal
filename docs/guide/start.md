# Get started

The example below runs labebal in Docker. Use **Chrome or Edge** with
Web Bluetooth or Web Serial for a local printer. With a network ZPL printer
the server sends the job, so a phone or tablet can print too.

## Run it

For a new install, save [compose.yaml](https://raw.githubusercontent.com/formless63/labebal/main/compose.yaml) in an empty directory
and run these commands there. Docker Compose pulls the published image.
If you already have a library, [reuse its existing volume](/deploy#reuse-an-existing-library)
before starting.

```sh
docker compose pull
docker compose up -d --wait
```

Open <http://localhost:3000>. A new labebal opens on the Label Muncher, so you
have something to print straight away.

::: warning Other devices need HTTPS
Browsers only allow Bluetooth and USB on `localhost` or HTTPS pages. To print
from another device, use an authenticated HTTPS reverse proxy and configure
roles. Everyone has full admin access by default. See
[Deploy](/deploy).
:::

## Print your first label

Choose **Get started** on Print or **Settings → Getting started**. The
checklist shows the steps available to your role. Open a step, follow its
link, then go Back and mark it done. You can dismiss the invitation and
reopen the checklist in Settings. **Start over** clears the check marks.
Progress stays in this browser for the current operator.

1. Browse **Templates** to find a design, or use Label Muncher on Print.
2. Open **Settings → Start guided setup**. Turn on the printer, close other
   printer apps and choose the device. A network printer needs to be
   configured in **Settings → Printers → Network printers** first.
3. Compare the selected size and stock with the physical roll. Confirm them
   before choosing **Remember roll and continue** or **Use stock and continue**.
4. Choose **Print one pattern**. Adjust the offsets in dots and repeat the
   pattern until the cross is centered. Choose **Looks centered · save**.
5. Select a label, check the preview and choose **Print one label**. Inspect
   the output and check **Settings → History**. A network job can be sent successfully
   even when the printer needs attention.

For repeated one-tap jobs, use **Boards → New board**, add labels, set
the quantity on each tile and save. An admin can then assign it to a
[dedicated touchscreen](./stations).

## Where to go next

- [Print labels](/guide/print): queues, sizes, stock and printer settings.
- [Design labels](/guide/design): the editor and how designs reflow.
- [Labels from data](/guide/data): spreadsheets, rules and live sources.
- [Community packs](./community) for the Handling labels and matching icons.
- [Automation](./automation) for scheduled work and conditional routing.
- [Recovery](./recovery) for backups and restore checks.
- [Embed in your app](/embedding): labebal inside another React app.
