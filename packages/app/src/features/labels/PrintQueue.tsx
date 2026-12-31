"use client";
import { useCan } from "../auth/me-client";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconPrinter, IconX } from "@tabler/icons-react";
import { toast } from "sonner";
import type { Collation, Library } from "@labebal/core";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { useVirtualizer } from "@tanstack/react-virtual";
import { designStamp } from "./print-stamp";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { RunProgress, StoppedRuns } from "../printers/RunControls";
import { printOn, routeQueue, useRunStore } from "../printers/runs";
import { usePrinterTargets } from "../printers/targets";
import { Hint } from "../printers/ui";
import { SaveQueueAsRun } from "../runs/SaveQueueAsRun";
import { PreflightBadge } from "../preflight";
import { isInverted, usePrintContext } from "./context";
import { countRun } from "./print";
import { askForPrintValues } from "../print-form/ask";
import { restoreLegacy, useLabelStore } from "./store";
import { getSession } from "../auth/session";
import { confirmDialog } from "../../components/dialogs";

export function PrintQueue({ lib }: { lib: Library }) {
  const ctx = usePrintContext();
  const targets = usePrinterTargets();
  const legacyCount = useLabelStore((s) => s.legacyCount);
  const canPrint = useCan("printer");
  const ready = useLabelStore((s) => s.queueReady) && canPrint;
  const queue = useLabelStore((s) => s.queue);
  const collation: Collation = ctx.settings.collation ?? "grouped";
  const { setQty, removeFromQueue, clearQueue, updateItem, setAllTicked, removeItems, setSettings } = useLabelStore.getState();
  const [range, setRange] = useState("");
  const [active, setActive] = useState<string[]>([]);
  const stopped = useRunStore((s) => s.stopped);
  const locked = useMemo(() => new Set([...active, ...stopped.flatMap((r) => r.queueIds ?? [])]), [active, stopped]);
  const labels = useMemo(() => new Map(lib.labels.map((l) => [l.id, l])), [lib.labels]);
  const templates = useMemo(() => new Map(lib.templates.map((t) => [t.id, t])), [lib.templates]);
  const stamps = useMemo(() => new Map(lib.templates.map((t) => [t.id, designStamp(t)])), [lib.templates]);
  useEffect(() => {
    if (!ready || !queue.some((q) => !q.design && stamps.has(labels.get(q.labelId)?.templateId ?? ""))) return;
    useLabelStore.setState({ queue: queue.map((q) => {
      const label = labels.get(q.labelId);
      if (q.design || !label || !stamps.has(label.templateId)) return q;
      return { ...q, design: stamps.get(label.templateId), labelStamp: designStamp(label) };
    }) });
  }, [labels, queue, stamps, ready]);
  const items = useMemo(() => queue.flatMap((q) => {
    const label = q.snapshot ?? labels.get(q.labelId);
    return label ? [{ item: q, label }] : [];
  }), [labels, queue]);
  const missing = queue.length - items.length;
  const missingDesign = items.some(({ label, item }) => !item.off && item.qty > 0 && !templates.has(label.templateId));
  const scroll = useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({
    count: items.length, getScrollElement: () => scroll.current, estimateSize: () => 76,
    overscan: 5, getItemKey: (i) => items[i].item.id,
  });
  const ticked = useMemo(() => items.filter((i) => !locked.has(i.item.id) && !i.item.off && i.item.qty > 0), [items, locked]);
  const routed = useMemo(() => routeQueue(lib, ticked, targets), [lib, ticked, targets]);
  const routeOf = useMemo(() => new Map(routed.map((r) => [r.item.id, r])), [routed]);
  const groups = useMemo(() => {
    const byPrinter = new Map<string, typeof routed>();
    for (const r of routed) if (r.target) {
      const group = byPrinter.get(r.target);
      if (group) group.push(r);
      else byPrinter.set(r.target, [r]);
    }
    return byPrinter;
  }, [routed]);
  const multi = targets.length > 1;
  const rangeUsable = groups.size <= 1;
  const run = useMemo(() => countRun(ticked.map((i) => i.item), rangeUsable ? range : ""), [ticked, rangeUsable, range]);
  const anyBusy = targets.some((t) => t.snapshot.busy);
  const showOrder = ticked.length > 1 && ticked.some((i) => i.item.qty > 1);
  const allTicked = items.length > 0 && items.every((i) => !i.item.off);

  function sourceWarning(q: (typeof queue)[number]) {
    const current = labels.get(q.labelId);
    const changed = !current || (q.snapshot ? designStamp(current) !== designStamp(q.snapshot) : q.labelStamp && q.labelStamp !== designStamp(current));
    const template = q.snapshot?.templateId ?? current?.templateId;
    const design = q.design && template && q.design !== stamps.get(template);
    return [
      changed && (q.requestId ? "Source changed · approved values retained" : q.snapshot ? "Source changed · queued values retained" : "Source changed"),
      template && !templates.has(template) ? "Design unavailable" : design && "Design changed",
    ].filter(Boolean).join(" · ");
  }

  async function printTicked() {
    if (!ready || missing || missingDesign || run.error || !groups.size) return;
    setActive(ticked.map((i) => i.item.id));
    try {
      // On a single target preparation asks only about included copies.
      const asked = groups.size > 1 ? await askForPrintValues(lib, ticked.map((i) => ({ label: i.label, qty: i.item.qty }))) : {};
      if (!asked) return;
      const results = await Promise.allSettled(
        [...groups].map(async ([tid, rs]) => {
          const t = targets.find((x) => x.id === tid)!;
          const ids = rs.map((r) => r.item.id);
          const out = await printOn(lib, t, rs.map((r) => ({ label: r.label, qty: r.item.qty, lineId: r.item.id, requestId: r.item.requestId, changed: sourceWarning(r.item) })), { ...asked, collation, range: rangeUsable ? range : undefined, source: "queue", queueLines: rs.map((r) => r.item) }, ids);
          if (out.status === "done" && !(rangeUsable && range.trim())) removeItems(ids);
          return { ...out, transferOnly: t.connection.family === "phomemo" };
        }),
      );
      for (const r of results) {
        if (r.status === "rejected") toast.error(String(r.reason));
        else if (r.value.status === "done") toast.success(`${r.value.transferOnly ? "Sent" : "Printed"} ${r.value.printed} label${r.value.printed === 1 ? "" : "s"}${multi ? ` on the ${r.value.printerName}` : ""}`);
        else if (r.value.status === "failed") toast.error(`Printing stopped on the ${r.value.printerName}: ${r.value.error ?? "unknown error"}`);
      }
    } catch (e) {
      toast.error(String(e));
    } finally {
      setActive([]);
    }
  }

  if (!canPrint) return <aside className="border-l bg-card p-3 text-sm text-muted-foreground">Print access required to use the queue.</aside>;
  const printLabel = !rangeUsable || !range.trim() || run.error ? `Print ${run.total} label${run.total === 1 ? "" : "s"}` : `Print ${run.count} of ${run.total}`;

  return (
    <aside className="flex min-h-0 flex-col border-l bg-card">
      <div className="flex items-center gap-2 p-3">
        {items.length > 0 && <Checkbox disabled={!!locked.size} checked={allTicked} onCheckedChange={(v) => setAllTicked(v === true)} aria-label="Tick all labels" title="Tick or untick all" />}
        <h2 className="flex-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Print queue</h2>
        <span className="text-xs text-muted-foreground">
          {run.total} label{run.total === 1 ? "" : "s"}
        </span>
      </div>
      {legacyCount > 0 && <div className="space-y-1 px-3 text-xs">
        <p>{legacyCount} older queue lines have no operator. {getSession()?.enabled ? "Only an admin can recover this station backup." : "Review before printing."}</p>
        <Button size="sm" variant="outline" onClick={async () => {
          if (!(await confirmDialog({ title: "Recover this browser’s previous queue?", description: "Restored lines will be unticked. Check History before printing them.", confirmLabel: "Recover" }))) return;
          try { await restoreLegacy(); } catch (e) { toast.error(String(e)); }
        }}>Recover older queue</Button>
      </div>}
      {missing > 0 && <p className="px-3 text-xs text-destructive">{missing} unavailable. Restore the missing labels or clear the queue.</p>}
      {missingDesign && <p className="px-3 text-xs text-destructive">Restore missing designs or untick their labels before printing.</p>}
      {run.error && <p className="px-3 text-xs text-destructive">{run.error}</p>}
      <div ref={scroll} className="min-h-0 flex-1 overflow-auto">
        <ul className="relative" style={{ height: virt.getTotalSize() }}>
          {virt.getVirtualItems().map((row) => {
            const { item: q, label } = items[row.index];
            const t = templates.get(label.templateId);
            const warning = sourceWarning(q);
            const held = locked.has(q.id);
            const r = routeOf.get(q.id);
            const routedTo = r?.target ? targets.find((x) => x.id === r.target) : undefined;
            return (
              <li key={q.id} ref={virt.measureElement} data-index={row.index}
                style={{ transform: `translateY(${row.start}px)` }} className={`absolute top-0 w-full border-b space-y-1 px-3 py-2 ${q.off ? "opacity-60" : ""}`}>
                <div className="flex items-center gap-2">
                  <Checkbox disabled={held} checked={!q.off} onCheckedChange={(v) => updateItem(q.id, { off: v !== true })} aria-label={`Print ${label.name}`} title="Only ticked labels are printed" />
                  <span className="min-w-0 flex-1 text-sm">
                    {label.name}
                    {isInverted(label, t, ctx.settings.invertAll) && <span className="text-muted-foreground"> (inverted)</span>}
                  </span>
                  <PreflightBadge context={routedTo?.ctx} template={t} label={label} />
                  <Input disabled={held || !!q.requestId} type="number" className="h-8 w-16" min={0} max={999} value={q.qty} onChange={(e) => setQty(q.id, e.target.valueAsNumber || 0)} aria-label={`Copies of ${label.name}`} title="Copies" />
                  <Button size="icon-sm" disabled={held} variant="ghost" title="Remove" onClick={() => removeFromQueue(q.id)}>
                    <IconX />
                  </Button>
                </div>
                <p className="truncate pl-6 text-xs text-muted-foreground" title={q.requestId ?? label.id}>
                  {held ? "In run · " : ""}{q.source || "Library"} · {label.values.sku || label.values.SKU || label.id}
                  {(label.values.lot || label.values.Lot) && ` · Lot ${label.values.lot || label.values.Lot}`}
                </p>
                {warning && <p className="pl-6 text-xs text-amber-600">{warning}</p>}
                {multi && (
                  <div className="flex items-center gap-1 pl-6 text-xs text-muted-foreground">
                    <span>Printer</span>
                    <Select disabled={held} value={q.printerKey && targets.some((x) => x.key === q.printerKey) ? q.printerKey : "auto"} onValueChange={(v) => updateItem(q.id, { printerKey: v === "auto" ? undefined : v })}>
                      <SelectTrigger size="sm" className="h-7 min-w-0 flex-1 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">Best fit{routedTo && !r?.pinned ? ` (${routedTo.name}, ${routedTo.ctx.size.name})` : ""}</SelectItem>
                        {targets
                          .filter((x) => x.key)
                          .map((x) => (
                            <SelectItem key={x.id} value={x.key!}>
                              {x.name} · {x.ctx.size.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </li>
            );
          })}
          {!items.length && <li className="px-3 py-2 text-sm text-muted-foreground">Empty. Use + on a label, or &quot;Add to queue&quot;.</li>}
        </ul>
      </div>

      {ticked.length > 0 && (run.total > 1 || showOrder) && (
        <div className="space-y-2 border-t px-3 py-2 text-xs">
          {showOrder && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">Copies</span>
              <ToggleGroup type="single" variant="outline" size="sm" value={collation} onValueChange={(v) => v && setSettings({ collation: v as Collation })}>
                <ToggleGroupItem value="grouped" className="text-xs" title="All copies of a label one after another: A A B B">
                  Together
                </ToggleGroupItem>
                <ToggleGroupItem value="collated" className="text-xs" title="One of each label, then the next set: A B A B">
                  In sets
                </ToggleGroupItem>
              </ToggleGroup>
              <Hint>
                With several copies: <b>Together</b> prints A, A, B, B (copies side by side). <b>In sets</b> prints A, B, A, B, so each set comes off the roll complete.
              </Hint>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="print-range" className="text-muted-foreground">
              Only labels
            </label>
            <Input
              id="print-range"
              className="h-7 w-28 text-xs"
              placeholder="all"
              value={rangeUsable ? range : ""}
              disabled={!rangeUsable}
              onChange={(e) => setRange(e.target.value)}
            />
            <Hint>
              {rangeUsable
                ? "Print part of the run, e.g. 40-80, or 1-5, 12. Labels are numbered in the order they come out of the printer (all copies counted)."
                : "Not available while the labels go to more than one printer."}
            </Hint>
          </div>
        </div>
      )}

      {queue.length > 0 && <p className="px-3 text-xs text-muted-foreground">Up to 50,000 copies per run · history batches of up to 5,000</p>}
      <RunProgress />
      <StoppedRuns lib={lib} />

      <div className="flex flex-wrap gap-2 border-t p-3">
        <Button disabled={!ready || !targets.length || anyBusy || !!missing || missingDesign || !!active.length || !run.total || !!run.error || !groups.size} onClick={printTicked} title={targets.length ? "" : "Connect a printer first"}>
          <IconPrinter /> {printLabel}
        </Button>
        <Button variant="outline" disabled={!queue.length || !!locked.size} onClick={clearQueue}>
          Clear
        </Button>
        {!queue.some((q) => q.snapshot) && <SaveQueueAsRun />}
      </div>
      {multi && groups.size > 1 && (
        <p className="px-3 pb-3 text-xs text-muted-foreground">
          Prints on {groups.size} printers at once: {[...groups].map(([id, rs]) => `${targets.find((t) => t.id === id)?.name} (${rs.reduce((n, r) => n + r.item.qty, 0)})`).join(", ")}.
        </p>
      )}
    </aside>
  );
}
