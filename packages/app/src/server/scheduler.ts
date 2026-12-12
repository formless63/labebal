/**
 * In-process background work for scheduled data-source syncs and webhook
 * retries plus due backups. One timer per server process (started from `instrumentation.ts`,
 * and lazily by the inbox / sources routes as a fallback). Limits: it only
 * runs while the Node server runs (not on serverless), and with several
 * server instances against one Postgres each instance would sync too.
 */

import { runDueBackup } from "./backup";
import { env, host } from "./host";

const TICK_MS = 30_000;

const g = globalThis as unknown as { __labebalScheduler?: ReturnType<typeof setInterval> };

/** One round of background work. Hosts with their own job runner (jobs: "host") call this every ~30 s. */
export function runJobs(): Promise<void> {
  return running ??= runDueWork().finally(() => { running = undefined; });
}

async function runDueWork() {
  await runDueBackup();
  const [{ syncDueSources }, { processDueDeliveries }] = await Promise.all([import("./sources"), import("./webhooks")]);
  await processDueDeliveries().catch((e) => console.error("webhook retries", e));
  await syncDueSources().catch((e) => console.error("scheduled syncs", e));
  const { evaluateRules } = await import("./automation");
  await evaluateRules().catch(() => console.error("Automation evaluation failed."));
}

let running: Promise<void> | undefined;

export function ensureScheduler() {
  if (g.__labebalScheduler || host().jobs === "host" || env().LABEBAL_SCHEDULER === "off") return;
  g.__labebalScheduler = setInterval(() => {
    void runJobs().catch((e) => console.error("background jobs", e));
  }, TICK_MS);
  g.__labebalScheduler.unref?.();
}
