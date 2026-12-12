"use client";
import type { Prepared } from "./print-jobs";
import { getWho } from "../history/who";
import { sendHistory } from "../pwa/history-queue";
import type { PrintContext, PrintOutcome } from "./print";

import { historyEvents } from "./history-events";
export { clientSummary, prepareHistory, type HistoryHandoff } from "./history-events";

/** Header sent with saves so versions / voids record who did it. */
export const whoHeader = (): Record<string, string> => {
  const w = getWho();
  return w ? { "x-labebal-who": encodeURIComponent(w) } : {};
};

/** Replaying this handoff can only enqueue the same events, never new physical output. */
export async function recordHistory(plan: Prepared, ctx: PrintContext, source: string, pending: PrintOutcome, scope: string) {
  const who = getWho();
  for (const event of historyEvents(plan, ctx, source, pending)) await sendHistory({ ...event, who, scope });
}
