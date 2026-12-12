"use client";
import type { FrozenCopy, Prepared } from "./print-jobs";
import { getWho } from "../history/who";
import { sendHistory } from "../pwa/history-queue";
import type { PrintContext, PrintOutcome } from "./print";

export interface HistoryHandoff {
  printedAt: string;
  batches: { start: number; end: number; eventId: string }[];
}

/** "Chrome 142 on Windows" from the user agent (no full UA string stored). */
export function clientSummary(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): string {
  const browsers: [RegExp, string][] = [
    [/Edg\/(\d+)/, "Edge"],
    [/OPR\/(\d+)/, "Opera"],
    [/Chrome\/(\d+)/, "Chrome"],
    [/Firefox\/(\d+)/, "Firefox"],
    [/Version\/(\d+).*Safari\//, "Safari"],
  ];
  let browser = "Browser";
  for (const [re, name] of browsers) {
    const m = re.exec(ua);
    if (m) {
      browser = `${name} ${m[1]}`;
      break;
    }
  }
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /CrOS/.test(ua) ? "ChromeOS" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** Header sent with saves so versions / voids record who did it. */
export const whoHeader = (): Record<string, string> => {
  const w = getWho();
  return w ? { "x-labebal-who": encodeURIComponent(w) } : {};
};

/** Save the exact boundaries and event IDs before any batch leaves this attempt. */
export function prepareHistory(plan: Prepared, outcome: PrintOutcome): HistoryHandoff {
  const first = outcome.startAt - 1;
  const end = first + outcome.printed + outcome.uncertain;
  const batches: HistoryHandoff["batches"] = [];
  for (let at = first; at < end;) {
    const start = at;
    let bytes = 0;
    while (at < end && at - start < 5000 && bytes < 3_000_000) {
      bytes += JSON.stringify(plan.pages[at++]).length;
    }
    batches.push({ start, end: at, eventId: crypto.randomUUID() });
  }
  return { printedAt: new Date().toISOString(), batches };
}

/** Replaying this handoff can only enqueue the same events, never new physical output. */
export async function recordHistory(plan: Prepared, ctx: PrintContext, source: string, pending: PrintOutcome, scope: string) {
  const { handoff, ...outcome } = pending;
  if (!handoff) throw new Error("No history handoff saved.");
  const first = outcome.startAt - 1;
  const who = getWho();
  for (const { start, end, eventId } of handoff.batches) {
    const items: FrozenCopy[] = [];
    const ids = new Set<string>();
    for (let at = start; at < end; at++) {
      const item = plan.pages[at];
      const uncertain = at >= first + outcome.printed;
      items.push({ ...item, qty: uncertain ? 0 : 1, uncertain, thumb: items.length < 60 ? item.thumb : undefined });
      ids.add(item.labelId);
    }
    const counters = plan.counters?.filter((r) => !r.labelId || ids.has(r.labelId));
    await sendHistory({
      scope, source, eventId, printedAt: handoff.printedAt, printer: ctx.printer.name, sizeId: ctx.size.id, sizeName: ctx.size.name,
      material: ctx.settings.material, ribbon: ctx.settings.ribbon, density: ctx.settings.density,
      invertAll: ctx.settings.invertAll, client: clientSummary(), who,
      counters: counters && counters.length <= 10_000 ? counters : undefined,
      printValues: plan.answers,
      outcome: { ...outcome, jobId: plan.jobId, target: plan.target, preparedAt: plan.preparedAt, batchStart: start + 1, batchEnd: end,
        model: ctx.printer.model, dpi: ctx.printer.dpi, width: ctx.size.widthMm, height: ctx.size.heightMm },
      items,
    });
  }
}
