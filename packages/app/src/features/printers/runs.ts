"use client";
/**
 * Queue printing across printers: route each queue item to a printer, print,
 * and remember runs that stopped part-way so they can continue from label N.
 */
import { routeItems, type Label, type Library } from "@labebal/core";
import { PrintStoppedError, printLabels, type PrintContext, type PrintOptions, type PrintOutcome } from "../labels/print";
import type { QueueItem } from "../labels/store";
import type { PrinterTarget } from "./targets";

export { useRunStore, type StoppedRun } from "../labels/print-recovery";
import type { Item } from "../labels/print-jobs";

export interface RoutedItem {
  item: QueueItem;
  label: Label;
  /** Target id (connection id) or null when no printer is connected. */
  target: string | null;
  /** True when picked by hand. */
  pinned: boolean;
}

/** Route ticked queue items to connected printers (hand-picked printer first, else best size fit). */
export function routeQueue(lib: Library, items: { item: QueueItem; label: Label }[], targets: PrinterTarget[]): RoutedItem[] {
  const designs = new Map(lib.templates.map((t) => [t.id, t.design]));
  const routeTargets = targets.map((t) => ({ id: t.id, w: t.area.w, h: t.area.h, available: !t.snapshot.busy }));
  const pinnedId = (key?: string) => (key ? targets.find((t) => t.key === key)?.id : undefined);
  const ids = routeItems(
    items.map(({ item, label }) => ({ design: designs.get(label.templateId), pinned: pinnedId(item.printerKey) })),
    routeTargets,
  );
  return items.map((x, i) => ({ ...x, target: ids[i], pinned: !!pinnedId(x.item.printerKey) }));
}

/**
 * Print on one printer. Returns the outcome; a cancelled / failed run is
 * remembered (useRunStore) and its outcome returned instead of thrown.
 * Other errors (bad range, not connected) are thrown.
 */
export async function printOn(
  lib: Library,
  target: { id: string; key?: string | null; name: string; ctx: PrintContext; connection: PrinterTarget["connection"] },
  items: Item[],
  opts: PrintOptions,
  queueIds?: string[],
): Promise<PrintOutcome> {
  try {
    return await printLabels(lib, items, target.ctx, { ...opts, queueIds, connection: target.connection });
  } catch (e) {
    if (!(e instanceof PrintStoppedError)) throw e;
    return e.outcome;
  }
}
