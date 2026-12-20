# One-tap print stations

Use a station for a fixed set of labels at a packing bench or parts cabinet.
Tap a preview once to print the quantity on the tile. An administrator
controls the board and printer remotely. The screen needs a live connection
to the server.

For a device that starts unattended, use a **network ZPL printer** and the
[Raspberry Pi launcher](#raspberry-pi-desktop). An Android tablet with Chrome
is a quick way to try the screen with the same printer.

## Set up the station

1. In **Boards**, create a board. Add labels, set each size and quantity, and
   save. Start with one copy per tile and use the stock loaded in the printer.
   Use [Print](./print) for jobs that need questions, numbering or proof review.
2. As an administrator, open **Stations** and choose **New station**. Give the screen a
   name, choose its board, printer and maximum number of columns. Try three
   columns on an 800 × 480 display. Narrow screens use fewer columns.
3. Choose **Create station → Copy link**. Open the link directly on the
   touchscreen. Each link ends in `/station/<id>`. Give each device its own
   station if you want to control it separately.
4. Verify the board name, printer and physical roll. Wait for **Ready** and
   an enabled tile. Tap one tile, check the printed label and confirm the entry
   in **History**. A check mark indicates the printer reported completion.

**Pair on the touchscreen** uses a browser connection instead. Choose a pairing
button on the station and select the device in the browser prompt. Available
transports depend on the browser and hardware. Expect to pair again after
a reload or restart. Keep a keyboard or other input device available for
sign-in and pairing during setup.

### Access and privacy

The link identifies the station. Access still follows the site's login and
role settings. Use HTTPS and a dedicated account with the **printer** role
for the touchscreen. Keep administrator access on a separate device. With
identity checks disabled, everyone has administrator rights. A full-screen
browser alone cannot restrict which pages a user can visit.

The station uses memory for the active board and prepared labels. It does
not install an offline service worker or persist a queue, designs or operator
preferences. A regular browser may retain cookies, history and cached files.
Use a separate browser profile for the touchscreen. Avoid opening the normal
workspace on it.

## Raspberry Pi desktop

Use Raspberry Pi OS Desktop with labwc, Chromium, curl and flock. Configure
the desktop to start automatically for a dedicated unprivileged account.
The launcher only needs the station link and a local script. Copy
`tools/kiosk/labebal-kiosk` from the source tree to the device, then run
the following in that file's directory as the desktop user.

```sh
install -Dm755 labebal-kiosk "$HOME/.local/bin/labebal-kiosk"
install -d -m 700 "$HOME/.config/labebal"
umask 077
nano "$HOME/.config/labebal/station.url"
```

Paste the single HTTPS link from **Copy link**. Save the file. The launcher
rejects links with embedded credentials, query strings or fragments. Never
put passwords or tokens in the URL.

Add this line once to `$HOME/.config/labwc/autostart`, preserving the existing
entries. The [Raspberry Pi kiosk guide](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/)
describes how labwc starts applications when the desktop opens.

```sh
"$HOME/.local/bin/labebal-kiosk" "$HOME/.config/labebal/station.url" &
```

Reboot and confirm the screen reaches **Ready**. If the site requires an
interactive proxy login, sign in again after each fresh browser launch.
Unattended startup requires the site's access controls to recognize the
device without a saved browser session. Keep authentication enabled.

The launcher waits for network access and restarts Chromium five seconds
after it exits. It creates a new profile, home and cache in the desktop's
private tmpfs runtime directory. It refuses to start without that directory.
The launcher and station link remain on disk. If the device must keep all
session data off disk, also check system swap, crash reporting and logging.
For maintenance, remove the autostart line and sign out of the desktop.

## Android tablet

Open the copied link in a fresh Chrome session. Use **Full screen** if
available. To keep Chrome in view, enable
[Android app pinning](https://support.google.com/android/answer/9455138?hl=en)
and pin Chrome from Overview. Pinning applies to the whole app. It does
not reopen the page after a restart. For unattended use, configure a managed
browser to reopen the station link on boot and clear browsing data on exit.

Keep the display powered. The station requests a screen wake lock when
supported. Check that power saving and the device's screen timeout allow
it to remain awake through an idle period.

## Control the screen remotely

| Action in Stations | What happens |
| --- | --- |
| **Edit** | Change the board, printer or layout. The visible screen checks for updates about every two seconds. Changes saved in Boards also appear automatically. |
| **Pause** | Hide labels and refuse new taps until **Resume**. Wait for any current job to finish first. |
| **Reload screen** | Reload the page on connected devices. A local printer may need pairing again. |
| **Resolve print** | After checking output, release a held station without sending another job. |

**Online** means the server recently heard from the screen. Check **Ready**
on the device for the printer state. If the server disconnects, the screen
clears its labels and retries automatically. Use **Check now** after restoring
connectivity or **Reload page** if you need to sign in again. Offline taps
are never queued.

If a job stops or confirmation is lost, wait for the printer to stop. Count
the usable labels and check **History** before sending anything else. A lost
connection during a job can leave **Printing** visible until the job times
out. When **Resolve print** appears, verify the label and quantity, then
select **I checked the output**. Print only the remaining copies from
[Print](./print) if needed.
