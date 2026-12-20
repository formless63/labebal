# Recover a library

Administrators can open **Settings → Backup** to check the schedule, download a
ZIP, or save a fresh copy on the server. A backup contains the whole library,
uploaded files, history, settings and integration credentials. Treat it like a
password. Use a pack to share selected items.

## Keep a second copy

Server backups share the storage and failure risks of the server. Arrange a
separate, encrypted copy on another machine. This is an operator task. Installing
Labebal does not enable a transfer or a restore timer.

1. Pick the latest completed scheduled ZIP daily. Check its age, stable size and
   timestamp, ZIP integrity, manifest, row counts and binary references. Alert on
   missed backups or incomplete files.
2. Encrypt it locally with age for both the restore operator and an independent
   recovery key. Keep that second key separate from the server. Transfer only the
   ciphertext over an authenticated connection. Compare its SHA-256 on both ends
   before making it available. Keep older verified copies.
3. Once a week, retrieve a recent copy, verify its digest and decrypt it into
   temporary storage. Use a disposable container running the deployed image,
   with an empty database, no network or host mounts, no published ports,
   scheduling off and automatic backups disabled. Preview the restore, replace
   the empty database and export it again. Compare table counts and binary
   payloads. Check that rules are paused and no jobs are queued. Destroy the
   container and plaintext. Separately test access with the recovery key.

Monitor both jobs. A successful transfer alone gives no evidence that the
library can be restored. Keep deployment configuration, external database
backups and recovery keys under their own recovery plan.

## Restore after an incident

1. Stop printing and external scheduling. Check outstanding station prints
   against physical output and resolve any uncertain results. Save the current
   library before changing it.
2. Verify the archive on a disposable instance first. On the destination, use
   **Settings → Backup → Restore from file** or **Restore** beside a server
   copy. Review the timestamp, affected tables and warnings.
3. **Replace everything** clears the affected library tables. Existing station
   receipts and serial number safeguards are retained. To add missing records
   while keeping existing records, cancel the replacement prompt and review
   **Merge**. Dependent tables can block replacement.
4. Reconcile serials in **Settings → Library → Counters** against the last numbers used.
   Recovery can add paused scopes from the allocation log. Inspect station
   assignments and any uncertain prints before reconnecting devices. Restored
   rules are paused and queued jobs are canceled. Preview each rule before
   re-enabling it. Verify printers, integrations and backup scheduling.

## Keep private data out of releases

Use a clean checkout of the reviewed commit. The local check requires a private
denylist at `~/.config/publish-gate/denylist.txt`, one term per line. Keep it
outside the checkout and CI. First run `python3 scripts/privacy-check.py`.
Review flagged locations locally without copying matches to logs. Acknowledge
public project links and package or license authorship only after verifying
them for this exact revision.

Build the image from the Git archive so local files cannot enter its context.
Use the frozen workspace dependencies for the target platform. Keep candidate
artifacts in ignored storage. For example, after packing both packages and
building the docs, run the following from the repository root.

```sh
mkdir -p .data
git archive HEAD | docker build -t labebal-check -
docker image save labebal-check -o .data/candidate.tar
python3 scripts/privacy-check.py --public-links-for "$(git rev-parse HEAD)" \
  --npm out/*.tgz --pages docs/.vitepress/dist --image .data/candidate.tar
```

Use a separate preflight for outgoing commits. Set the base to the last
published revision. This check also reads the remote visibility with the
GitHub CLI. It does not push.

```sh
python3 scripts/privacy-check.py --public-links-for "$(git rev-parse HEAD)" \
  --outgoing-from origin/main
```

The hosted checks apply public patterns to source and release artifacts. They
cannot check private terms. The image check covers its configuration and every
application layer under `/app`, including overwritten files. For a vendor
email or build path it checks the exact bytes against the frozen dependency
installation. Private matches still block publication, even in fonts, icons
and vendor bytecode. Trace each match to its source, compare against the
locked upstream artifact, and keep the release on hold until reviewed. Never
upload a flagged artifact to investigate it or add a permanent exception.
