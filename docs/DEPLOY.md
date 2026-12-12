# Deploying labebal

labebal is one container: the Next.js server plus an embedded Postgres
(PGlite) whose files live in a volume. Printing happens in the user's browser
over Web Bluetooth / Web Serial; the server only talks to network (ZPL) printers.

## Run it

For a new installation, save [compose.yaml](https://raw.githubusercontent.com/formless63/labebal/main/compose.yaml)
in an empty directory. This one file runs the published image on amd64 or
arm64. For an upgrade, [check the existing volume](#reuse-an-existing-library)
first. Run the following commands from the directory containing the file.

```sh
docker compose pull
docker compose up -d --wait
docker compose ps
curl -i http://127.0.0.1:3000/api/ready
```

Open <http://localhost:3000>. The readiness check initializes the database,
runs migrations and prepares built-in packs. It returns HTTP 204 when ready.
The image tag `latest` tracks the main branch. To pin a release, replace
`latest` in the image reference with a published version number without the
leading `v`.

The default port is bound to loopback. Anyone who reaches the unconfigured
app has administrator privileges, including archive download. For shared use,
remove the host port, configure roles and put an authenticated HTTPS reverse
proxy on the private Docker network. See [Behind Pangolin](#behind-pangolin).

### Reuse an existing library

The default Compose project is `labebal`. Its volume key `labebal-data`
creates the Docker volume `labebal_labebal-data` at `/data`. The build and
Pangolin overrides keep this mapping. Keep using the same project name and
files for every command. For a previous custom project, use
`docker compose -p PROJECT` throughout or set `COMPOSE_PROJECT_NAME` in
`.env`. A new project name creates separate storage.

Before switching, [back up](#backups) the old installation. Inspect the
existing container, using its name or ID in place of `labebal` if necessary.

```sh
docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Type}} {{.Name}} {{.Source}}{{end}}{{end}}' labebal
```

For an earlier `docker run` installation, the volume may be named
`labebal-data` without a project prefix. Verify the exact name with
`docker volume inspect labebal-data`. Replace the top-level `volumes`
section at the bottom of your copy of `compose.yaml` with the following,
using the name you verified. An external volume must already exist, so a
typo stops startup. For a bind mount, keep its original host directory
mapped to `/data` instead.

```yaml
volumes:
  labebal-data:
    external: true
    name: labebal-data
```

Check that the resolved volume name matches the original. With `jq` installed,
you can display just that name without showing the service environment.

```sh
docker compose config --format json | jq -er '.volumes["labebal-data"].name'
```

Disable automatic restarts on the old standalone container with
`docker update --restart=no labebal`, then run `docker stop labebal`.
If the new deployment requires the same container name, rename the stopped
container with `docker rename labebal labebal-old`. Only one process can open
an embedded database. Start Compose and verify the library before retiring
the old container. Avoid `docker compose down -v`, which deletes managed volumes.

### Build from source

From a checkout, use the explicit build override. It builds `labebal:local`
from the Dockerfile and leaves the published image tag alone.

```sh
docker compose -f compose.yaml -f compose.build.yaml up -d --wait
```

Use a separate project name and a free loopback port for a development
instance alongside an existing install.

### Configuration

| Variable | Default | |
| --- | --- | --- |
| `LABEBAL_DATA_DIR` | `/data/pglite` | Embedded database directory (keep it on the `/data` volume). |
| `DATABASE_URL` | unset | Use a real Postgres instead (same schema; migrations run on start). See the commented `postgres` service in `compose.yaml`. |
| `PORT` / `HOSTNAME` | `3000` / `0.0.0.0` | Listen address. |
| `LABEBAL_PUBLIC_URL` | unset | The address people open labebal on, e.g. `https://labels.example.com`. QR codes made with `{{labelUrl}}` print `<this>/l/<label id>` (the label's page), so set it to an address phones can reach (through the proxy). Unset: the address of the browser that prints. Changing it later does not change labels already printed. |

## HTTPS is required

Web Bluetooth and Web Serial only work in **Chrome / Edge** on **HTTPS** pages
(or `http://localhost`). Opening `http://<server-ip>:3000` from another
machine shows the app but the *Connect printer* button stays disabled. Put it
behind a TLS reverse proxy.

### Behind Pangolin

Place [compose.pangolin.yaml](https://raw.githubusercontent.com/formless63/labebal/main/compose.pangolin.yaml)
beside the base file. Use a current Docker Compose plugin that supports
`!reset` and an existing external `pangolin` network. The override removes
the host port and sets the container name to `labebal`. Set
`COMPOSE_FILE=compose.yaml:compose.pangolin.yaml` in `.env` on Linux to
apply it to all commands, or specify both files each time.

```sh
docker compose -f compose.yaml -f compose.pangolin.yaml pull
docker compose -f compose.yaml -f compose.pangolin.yaml up -d --wait
docker compose -f compose.yaml -f compose.pangolin.yaml ps
```

Use the container health status and the authenticated HTTPS address for
checks. There is no loopback port with this override. For a source build,
include `-f compose.build.yaml` between the two files and skip the pull.

1. In Pangolin, add a resource (HTTP) for a hostname such as
   `labels.example.com`, targeting `labebal:3000` on the shared network.
2. Pangolin terminates TLS, so the browser sees HTTPS and Bluetooth works.
3. Leave the port unpublished (`ports:` removed) if Newt reaches the container
   on a shared network; then the only way in is through Pangolin.
4. Authentication: labebal has no login of its own. Turn on Pangolin's resource
   authentication (SSO users / roles, or a PIN / password) for the resource,
   and optionally let labebal read who is signed in (next section).

### Users and roles (from the proxy)

With SSO in front, the proxy tells the app who the user is in request headers.
labebal can use them to record **who printed** (History) and to apply
**roles**. It is off by default: with none of these variables set, headers are
ignored and everyone can do everything, as before.

Only turn it on when the proxy is the *only* way in (port not published) and it
**overwrites** these headers on every request, otherwise anyone can claim to be
anyone by sending them. Pangolin, Authelia, oauth2-proxy and authentik all
replace them.

| Variable | Default | |
| --- | --- | --- |
| `LABEBAL_AUTH_HEADERS` | unset | `true` turns identity on with the default header names below. |
| `LABEBAL_HEADER_USER` | `Remote-User, X-Forwarded-User, X-Auth-Request-User, X-authentik-username, X-Remote-User` | Username header(s), first one present wins. Setting any `LABEBAL_HEADER_*` also turns identity on and replaces that list. |
| `LABEBAL_HEADER_EMAIL` | `Remote-Email, X-Forwarded-Email, X-Auth-Request-Email, X-authentik-email` | |
| `LABEBAL_HEADER_NAME` | `Remote-Name, X-Forwarded-Preferred-Username, X-Auth-Request-Preferred-Username, X-authentik-name` | Display name. |
| `LABEBAL_HEADER_GROUPS` | `Remote-Groups, Remote-Role, X-Forwarded-Groups, X-Auth-Request-Groups, X-authentik-groups` | Comma, semicolon or `\|` separated (or a JSON array). |
| `LABEBAL_ROLE_ADMIN` / `_EDITOR` / `_PRINTER` / `_VIEWER` | unset | Comma-separated group names (case-insensitive) for each role; `user:<name or e-mail>` matches one person, `*` everyone signed in. The highest matching role wins. |
| `LABEBAL_DEFAULT_ROLE` | `admin` without role variables, else `viewer` | Signed-in users who match no group. |
| `LABEBAL_ANONYMOUS_ROLE` | same as the default role | Requests without a user header (e.g. Pangolin PIN / password access). |

What the proxies send: **Pangolin** forwards `Remote-User`, `Remote-Email`,
`Remote-Name` and `Remote-Role` for SSO logins (e-mail one-time-passcode logins
only send `Remote-Email`, which labebal then uses as the user; PIN / password
access sends none). **Authelia** / Caddy `forward_auth` send `Remote-User`,
`Remote-Groups`, `Remote-Email`, `Remote-Name`. **oauth2-proxy** (e.g. with
Pocket ID as the OIDC provider) sends `X-Forwarded-User` / `-Email` /
`-Preferred-Username` / `-Groups` with `--pass-user-headers`, or
`X-Auth-Request-*` with `--set-xauthrequest`. **authentik** sends
`X-authentik-username` / `-email` / `-name` / `-groups` (`|` separated).
Pocket ID groups reach the app through whichever proxy sits in front.

Roles (each includes the ones before it):

| Role | Can |
| --- | --- |
| viewer | Browse and preview. No printing (history won't record) and no changes; edit buttons are hidden. |
| printer | Print (records history), stock runs, quick print. |
| editor | Templates, labels, data, pictures, imports. |
| admin | Everything, including API tokens and deleting history. |

`GET /api/me` shows what the app sees (`{ enabled, signedIn, user, email,
name, groups, role, display }`); Settings > You shows it too. Example for
Pangolin with two Pangolin roles:

```yaml
environment:
  LABEBAL_AUTH_HEADERS: "true"
  LABEBAL_ROLE_ADMIN: "Admin"
  LABEBAL_ROLE_PRINTER: "Member"
```

Printing itself happens in the browser over Bluetooth, so roles can't stop a
determined user from printing; they control what the server accepts (saves,
history, tokens) and what the UI offers.

### Install as an app, offline printing

Chrome / Edge (desktop and Android) offer **Install** for labebal (HTTPS
required). The installed app caches the app shell, fonts, icons and the label
library, so a phone can keep printing labels it has seen while offline
(Bluetooth is local). Print history made offline is kept in the browser and
sent when the connection is back (the header shows "Offline · N prints to
record"). Changes to templates and labels need a connection. On phones use
**Quick print** (`/quick`): pick a label, stock run or recent print, set
copies, connect, print.

**Boards** (`/boards` in the menu; editors set them up): a saved set of labels, each at
its own size and quantity. Open a board (its link, `/boards/<id>`, can be
bookmarked on the packing station) and tap a label: it prints straight away on the
connected printer that takes that size, preferring one already set up for it. Taps
while a printer is busy wait their turn. Editors add labels one by one or a whole folder.

### Optional: Pocket ID

Configure Pocket ID as an OIDC identity provider in Pangolin
(Server Admin → Identity Providers → OIDC: issuer `https://id.example.com`,
client id / secret from a Pocket ID OIDC client whose callback URL is the one
Pangolin shows). Then restrict the labebal resource to those users. Passkeys
from Pocket ID work fine on the same Chrome profile used for printing.

## GitHub (pack sharing)

Settings > Packs > GitHub lets people connect GitHub, publish their packs to a
repo and follow other people's pack repos (user guide: [packs](PACKS.md)).
**Connect GitHub** uses the labebal GitHub App
([github.com/apps/labebal](https://github.com/apps/labebal)) through GitHub's
device flow: the app shows a code, the person types it on github.com. No
client secret, no callback URL and no inbound connection are needed, so it
works on any self-hosted install out of the box. **Use a token instead**
(fine-grained personal access token) always works too.

| Variable | Default | |
| --- | --- | --- |
| `LABEBAL_GITHUB_CLIENT_ID` | the labebal App (`Iv23licwijxvaX2N90lh`, in `packages/app/src/features/github/app-config.ts`) | Client id of the GitHub App used by Connect GitHub. Empty string hides the button (tokens only). |
| `LABEBAL_GITHUB_APP_SLUG` | `labebal` | The App's URL name, for the "Choose repositories" links (`https://github.com/apps/<slug>/installations/new`). |
| `LABEBAL_PACK_CHECK_MINUTES` | `10` | Pack sources older than this are re-checked when an admin's browser asks for update prompts (it asks at most every 5 minutes, on focus / navigation). GitHub sources read with an account first ask for the commit SHA with an ETag, so an unchanged repo costs one 304 answer. |
| `LABEBAL_GITHUB_API_URL` / `LABEBAL_GITHUB_URL` | `https://api.github.com` / `https://github.com` | **Tests and development only**: point GitHub calls at a fake server (`packages/app/src/test/mock-github.ts`). Ignored in production builds (`NODE_ENV=production`), so tokens only ever go to GitHub. |

Who can do what: anyone signed in can connect / disconnect **their own**
accounts (kept per user when identity headers are on; one shared set for the
instance when they are off). Publishing needs **editor**; adding sources and
applying updates need **admin**. Viewers see nothing new.

Tokens stay on the server (never sent to the browser or logged) and go only to
`api.github.com`, `github.com` and `raw.githubusercontent.com` over HTTPS.
Backups include them (`label_github_accounts`, like webhook secrets and
pasted source tokens), so keep backups private. A token GitHub stops accepting
(revoked) marks the account "needs reconnecting".

### Registering your own GitHub App (optional)

Only needed if you don't want to use the labebal App. On GitHub: Settings >
Developer settings > GitHub Apps > New GitHub App:

- **Homepage URL**: anything (e.g. your labebal URL).
- **Callback URL**: leave empty. **Request user authorization (OAuth) during installation**: off.
- **Enable Device Flow**: **on**.
- **Expire user authorization tokens**: **off** (labebal doesn't refresh tokens and has no client secret).
- **Webhook**: **Active off** (no webhook URL or secret).
- **Repository permissions**: **Contents: Read and write**, **Metadata: Read-only** (mandatory), **Administration: Read and write** (only for "Create a repo for my packs"; without it labebal sends people to a prefilled github.com/new page instead).
- No organization or account permissions, no events.
- **Where can this GitHub App be installed?**: Any account (so friends can use it too).

Then set `LABEBAL_GITHUB_CLIENT_ID` to its client id and
`LABEBAL_GITHUB_APP_SLUG` to its URL name. Don't generate a client secret or
private key: nothing uses them.

The App only sees repositories it is installed on. People pick them on the
App's install page ("Only select repositories" is fine); the app links there
as "Choose repositories" when it can't see any, and after creating a repo that
the installation doesn't cover yet.

## Printers

| Printer | How it connects | Where it works |
| --- | --- | --- |
| Niimbot N1 / B18, M2 | Bluetooth (or USB) from the browser | Chrome / Edge on a computer or Android |
| Brother P-touch PT-D610BT | Its Bluetooth serial port, from the browser (**Connect printer** > P-touch; on Windows pick "Standard Serial over Bluetooth link") | Chrome / Edge on a computer |
| Zebra and other ZPL printers | Over the network, **through the server** (raw printing, port 9100) | Any browser, phones included |

Every kind of printer is under the one **Connect printer** menu (a **+** once one is
connected, to add another). Network printers are added by an admin in Settings > Network printers (IP address, then
Detect: the printer reports its resolution and head width). The labebal server opens the
connection, so the container must be able to reach the printer's address. With Docker's
default bridge network that works for printers on the host's LAN; check with Detect.
Only printers saved there are ever contacted.

Each printer and each stock is marked **direct thermal** (no ribbon, heat-sensitive stock)
or **thermal transfer** (ribbon). The toolbar shows DT / TT and asks before printing stock
that needs a ribbon on a printer without one. Teams add their own stock and ribbons in
Settings > Stock and ribbons.

## Backups

### Built in

Only admins can list, create, download or restore archives. **Settings > Backup**
includes integration credentials, webhook secrets and connected account tokens.
For ordinary sharing use **Export as pack**, which includes selected designs and
content without integration credentials. Review the selected data before sharing.
If earlier versions were shared with less trusted users, review proxy logs for
access to `/api/backup` and its subpaths. Rotate exposed credentials if needed.

Rehearse recovery in an isolated empty database with outbound jobs disabled
(`LABEBAL_SCHEDULER=off`). Back up the destination first. Stop active printing
and edits, then inspect the affected tables and warnings before confirming.
**Replace** clears only application tables and refuses external foreign key
dependencies. **Merge** adds missing records. Both hold database locks during
restore. Replace retains existing counter definitions absent from the archive.

After either operation, open **Settings > Counters**. For each paused scope,
check printed labels and external records, enter the highest number already
used and confirm the next number. The first reservation starts above that
number and all known reservations. Configured automatic resets then resume.
If recovering onto a new database, also enter any counters and scopes created
since the backup before allowing prints. Keep a separate record of those
numbers. A database backup cannot account for later physical output.

While the server runs it also writes **scheduled backups** to the data volume:

| Variable | Default | |
| --- | --- | --- |
| `LABEBAL_BACKUP_INTERVAL_HOURS` | `24` in production, `0` (off) in `next dev` | Hours between backups; `0` turns them off. The first one is written ~30 s after start when the newest is older than the interval. |
| `LABEBAL_BACKUP_DIR` | `/data/backups` (next to `LABEBAL_DATA_DIR`) | Where they go (`labebal-backup-<UTC time>.zip`). |
| `LABEBAL_BACKUP_KEEP` | `14` | How many to keep; older ones are deleted. |

Stored backups are listed in Settings > Backup (download / restore). Copy
`/data/backups` off the machine now and then (e.g. `docker cp` or a host
backup job): a backup on the same disk doesn't survive the disk.

```sh
(
  set -eu
  umask 077
  mkdir -p .data/recovery
  chmod 700 .data/recovery
  dest=$(mktemp -d .data/recovery/scheduled.XXXXXXXX)
  docker compose cp labebal:/data/backups/. "$dest/"
  chmod -R go-rwx "$dest"
  printf 'Copied to %s\n' "$dest"
)
```

### Whole volume

For the default embedded database, stop the server for a consistent copy.
This Bash example reads the selected container's actual `/data` mount.
For an old standalone container set `cid=labebal` instead of the Compose
lookup. Run it from the deployment directory and protect the archive.

```bash
(
  set -euo pipefail
  set -C
  umask 077
  cid=$(docker compose ps -q labebal)
  test -n "$cid"
  mount=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$cid")
  test -n "$mount"
  mkdir -p .data/recovery
  chmod 700 .data/recovery
  file=".data/recovery/labebal-data-$(date -u +%Y%m%dT%H%M%SZ).tgz"
  test ! -e "$file"
  test ! -e "$file.part"
  docker stop "$cid"
  trap 'docker start "$cid" >/dev/null' EXIT
  docker cp "$cid:/data/." - | gzip > "$file.part"
  tar -tzf "$file.part" | grep -E '(^|/)pglite/PG_VERSION$'
  mv -n "$file.part" "$file"
  test ! -e "$file.part"
)
```

The server restarts on exit. The script checks that the archive contains
the database version file before renaming it. Copy the archive off the host
securely and [rehearse recovery](guide/recovery.md).
To restore, stop the service, extract the archive into an empty volume
preserving ownership, point the service at that volume and verify the library.
Keep the original volume until recovery is confirmed.

With `DATABASE_URL`, back up Postgres separately with `pg_dump`. The
built-in logical backups still work. Keep `LABEBAL_BACKUP_DIR` on mounted
storage.

## Updating

Back up before updating. For the published image, run the following using
the same project and overrides as at installation. If you pinned a version,
change the tag to the desired release first.

```sh
docker compose pull
docker compose up -d --wait
docker compose ps
```

For a source build, update the checkout and rebuild with the same override.

```sh
git pull --ff-only
docker compose -f compose.yaml -f compose.build.yaml up -d --wait
```

Migrations run automatically on start; seeds only add missing templates and
never overwrite your edits.

### Host settings file (Pangolin override)

`compose.pangolin.yaml` loads `labebal.env` next to it (not in git) for
host-specific settings such as the sign-in roles above and
`LABEBAL_PUBLIC_URL`. Example for Pangolin + Pocket ID, where Pangolin sends
the user's org role in `Remote-Role`:

```
LABEBAL_AUTH_HEADERS=true
LABEBAL_ROLE_ADMIN=Admin,Owner
LABEBAL_DEFAULT_ROLE=printer
LABEBAL_ANONYMOUS_ROLE=printer
```

Open `/api/me` after signing in to see the identity and role labebal sees.
