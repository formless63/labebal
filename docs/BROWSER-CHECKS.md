# Production browser check

The browser job runs on pull requests and pushes to main. Use Node 24 and the pinned pnpm version. From a clean checkout with no application environment files, run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps --only-shell chromium
env -u DATABASE_URL NEXT_TELEMETRY_DISABLED=1 LABEBAL_SCHEDULER=off LABEBAL_BACKUP_INTERVAL_HOURS=0 pnpm build
node scripts/browser.mjs
```

The script starts the optimized app on a temporary loopback port with a fresh PGlite directory. It checks readiness, the seeded library and a bundled icon. A synthetic keyed dataset exercises Preview, an immediate edit and queue action, saved values and queue recovery after reload.

Playwright intercepts the network printer endpoints. The simulated printer reports a jam on the first handoff. After confirming zero legible copies, the check compares the retry payload and verifies the saved history against the prepared copy in IndexedDB. It then warms the Print screen, reloads the same tab offline and opens the edited label. Physical output, transport pairing and device feedback still need hardware verification.
