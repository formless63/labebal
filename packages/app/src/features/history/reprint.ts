"use client";
/** Reprinting a history entry from its own snapshot: the dots that were printed, whatever happened to the label since. */
import { useQuery } from "@tanstack/react-query";
import type { HistoryEntry } from "../../server/history";
import { apiRoot } from "../../lib/base";
import { json } from "../data/api";
import { usePrintContext } from "../labels/context";
import type { FrozenCopy, Prepared } from "../labels/print-jobs";
import type { PrintContext } from "../labels/print";

/** Loads the snapshot of `id` (null: nothing to load) and says whether it can print as set up now. */
export function useSnapshot(id: string | null) {
  const ctx = usePrintContext();
  const { data: entry, isLoading, error } = useQuery({
    queryKey: ["history", "snapshot", id],
    queryFn: () => fetch(`${apiRoot()}/history/${id}`).then((r) => json<HistoryEntry>(r)),
    enabled: !!id,
    gcTime: 0,
  });
  const items = entry?.items.filter((i) => i.qty > 0) ?? [];
  const pages = items.filter((i): i is FrozenCopy => !!i.dots);
  const meta = entry?.outcome;
  const complete = typeof meta?.target === "string" && items.length > 0 && pages.length === items.length && pages.every((i) => i.qty === 1);
  const compatible = !!entry && entry.material === ctx.settings.material && entry.ribbon === ctx.settings.ribbon && meta?.model === ctx.printer.model && meta?.dpi === ctx.printer.dpi &&
    entry.sizeId === ctx.size.id && meta?.width === ctx.size.widthMm && meta?.height === ctx.size.heightMm;
  const ok = complete && compatible;
  return {
    entry,
    pages,
    ok,
    message: ok ? "Original calibrated dots and copy order. Counters stay unchanged."
      : isLoading ? "Loading the original dots…"
      : error ? "Could not load the original dots."
      : !complete ? "This entry lacks confirmed final dots. Exact reproduction is unavailable."
      : "Select the original printer, size, stock and ribbon.",
  };
}

/** What `printLabels` needs to print the snapshot `times` times, at the darkness it was printed with. */
export function snapshotJob(entry: HistoryEntry, pages: FrozenCopy[], ctx: PrintContext, times = 1): { ctx: PrintContext; plan: Prepared } {
  return {
    ctx: { ...ctx, settings: { ...ctx.settings, density: entry.density ?? ctx.settings.density, invertAll: entry.invertAll } },
    plan: {
      jobId: crypto.randomUUID(),
      target: String(entry.outcome?.target),
      preparedAt: String(entry.outcome?.preparedAt ?? entry.printedAt),
      pages: Array.from({ length: times }, () => pages).flat(),
      variable: true,
      issues: [],
      answers: entry.printValues ?? undefined,
      counters: entry.counters ?? undefined,
    },
  };
}
