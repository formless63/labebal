"use client";
import { useCan } from "../auth/me-client";
import { useDeferredValue, useState } from "react";
import { useRouter } from "../../lib/router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconBan, IconHistory, IconPlaylistAdd, IconPrinter, IconRestore, IconSearch, IconUser } from "@tabler/icons-react";
import { toast } from "sonner";
import type { HistoryEntry } from "../../server/history";
import type { FrozenCopy } from "../labels/print-jobs";
import { materialById, ribbonById } from "@labebal/core";
import { Page } from "../../components/app-shell";
import { promptDialog } from "../../components/dialogs";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { cn } from "../../lib/utils";
import { json } from "../data/api";
import { Hint, Pick } from "../data/ui";
import { useLibrary } from "../labels/api";
import { usePrintContext } from "../labels/context";
import { whoHeader } from "../labels/history-client";
import { printLabels } from "../labels/print";
import { usePrinter } from "../labels/printer";
import { useLabelStore } from "../labels/store";
import { useRuns } from "../runs/api";
import { apiRoot } from "../../lib/base";

const PAGE = 50;

const SOURCES = [
  { value: "queue", label: "Print queue" },
  { value: "label", label: "Single label" },
  { value: "run:", label: "Stock runs" },
  { value: "dataset:", label: "Data" },
  { value: "reprint:", label: "Reprints" },
];

const VOIDED = [
  { value: "exclude", label: "Hide voided" },
  { value: "only", label: "Only voided" },
];

const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** What was printed, when, on what, from where. Entries keep a snapshot so they can be reprinted exactly, or voided. */
export function HistoryPage() {
  const [q, setQ] = useState("");
  const [source, setSource] = useState<string | undefined>();
  const [who, setWhoFilter] = useState<string | undefined>();
  const [voided, setVoided] = useState<string | undefined>();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const canPrint = useCan("printer");
  const [reprinting, setReprinting] = useState<HistoryEntry | null>(null);
  const search = useDeferredValue(q.trim());
  const { data: runs } = useRuns();
  const qc = useQueryClient();

  const people = useQuery({ queryKey: ["history", "people"], queryFn: () => fetch(`${apiRoot()}/history/people`).then((r) => json<{ who: string; jobs: number }[]>(r)) });
  const params = { q: search, source, who, voided, from, to };
  const hist = useInfiniteQuery({
    queryKey: ["history", params],
    initialPageParam: { before: "", beforeId: "" },
    queryFn: ({ pageParam }) => {
      const sp = new URLSearchParams({ limit: String(PAGE) });
      if (search) sp.set("q", search);
      if (source) sp.set("source", source);
      if (who) sp.set("who", who);
      if (voided) sp.set("voided", voided);
      if (from) sp.set("from", new Date(`${from}T00:00`).toISOString());
      if (to) sp.set("to", new Date(new Date(`${to}T00:00`).getTime() + 86_400_000).toISOString());
      if (pageParam.before) {
        sp.set("before", pageParam.before);
        sp.set("beforeId", pageParam.beforeId);
      }
      return fetch(`${apiRoot()}/history?${sp}`).then((r) => json<HistoryEntry[]>(r));
    },
    getNextPageParam: (last) => (last.length === PAGE ? { before: last[PAGE - 1].printedAt, beforeId: last[PAGE - 1].id } : undefined),
  });
  const entries = hist.data?.pages.flat() ?? [];
  const filtered = !!(q || source || who || voided || from || to);

  const sourceName = (s: string) => {
    if (s.startsWith("run:")) return `Run: ${runs?.find((r) => r.id === s.slice(4))?.name ?? "deleted run"}`;
    if (s.startsWith("dataset:")) return "Data";
    if (s.startsWith("reprint:")) return "Reprint";
    return SOURCES.find((x) => x.value === s)?.label ?? (s || "Unknown");
  };

  async function setVoid(e: HistoryEntry, v: boolean) {
    let reason = "";
    if (v) {
      const r = await promptDialog({ title: "Void this print?", description: "It stays in the history, marked as void (e.g. a mis-print or the wrong roll).", label: "Reason", placeholder: "Smudged, wrong roll…", confirmLabel: "Void" });
      if (r === null) return;
      reason = r;
    }
    const res = await fetch(`${apiRoot()}/history/${e.id}`, { method: "PATCH", headers: { "content-type": "application/json", ...whoHeader() }, body: JSON.stringify({ voided: v, reason }) });
    if (!res.ok) return toast.error(`Couldn't update: ${res.status}`);
    toast.success(v ? "Marked as void" : "No longer void");
    void qc.invalidateQueries({ queryKey: ["history"] });
  }

  return (
    <Page title="History">
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative">
          <IconSearch className="absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="w-64 pl-8" placeholder="Search label names" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Pick value={source} onChange={setSource} none="From anywhere" options={SOURCES} size="default" aria-label="Printed from" />
        <Pick
          value={who}
          onChange={setWhoFilter}
          none="By anyone"
          options={[...(people.data ?? []).map((p) => ({ value: p.who, label: `${p.who} (${p.jobs})` })), { value: "-", label: "Name not set" }]}
          size="default"
          aria-label="Printed by"
        />
        <Pick value={voided} onChange={setVoided} none="Voided too" options={VOIDED} size="default" aria-label="Voided prints" />
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          From <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          to <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        {filtered && (
          <Button variant="ghost" onClick={() => (setQ(""), setSource(undefined), setWhoFilter(undefined), setVoided(undefined), setFrom(""), setTo(""))}>
            Clear filters
          </Button>
        )}
      </div>

      {hist.error && <p className="text-destructive">Could not load history: {String(hist.error)}</p>}
      {hist.isLoading && <Hint>Loading…</Hint>}
      {!hist.isLoading && !entries.length && (
        <div className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          <IconHistory className="mx-auto mb-2" />
          {filtered ? "Nothing printed matches these filters." : "Nothing printed yet. Every print is listed here."}
        </div>
      )}

      <ul className="divide-y rounded-xl border bg-card">
        {entries.map((e) => (
          <li key={e.id} className={cn("flex flex-wrap items-start gap-4 p-4", e.voidedAt && "bg-muted/40")}>
            <div className="w-40 shrink-0 text-sm">
              <div className={cn("font-medium", e.voidedAt && "line-through decoration-destructive")}>{fmt.format(new Date(e.printedAt))}</div>
              <div className="text-xs text-muted-foreground">{sourceName(e.source)}</div>
              {e.who && (
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <IconUser className="size-3.5" /> {e.who}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              {e.voidedAt && (
                <div className="text-sm text-destructive">
                  Void{e.voidReason ? `: ${e.voidReason}` : ""}
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    ({fmt.format(new Date(e.voidedAt))}
                    {e.voidedBy ? `, ${e.voidedBy}` : ""})
                  </span>
                </div>
              )}
              {e.items.some((i) => i.thumb) && (
                <div className="flex flex-wrap gap-1.5">
                  {e.items
                    .filter((i) => i.thumb)
                    .slice(0, 8)
                    .map((i, n) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={n} src={i.thumb} alt={i.name} title={`${i.name} ×${i.qty}`} className="h-10 rounded-[2px] bg-white ring-1 ring-border" style={{ imageRendering: "pixelated" }} />
                    ))}
                </div>
              )}
              <div className="text-sm">
                {e.items.slice(0, 6).map((i, n) => (
                  <span key={n}>
                    {n > 0 && ", "}
                    {i.name}
                    <span className="text-muted-foreground"> ×{i.qty}</span>
                    {i.templateVersion && <span className="text-muted-foreground"> (v{i.templateVersion})</span>}
                    {i.invert && <span className="text-muted-foreground"> (inverted)</span>}
                  </span>
                ))}
                {e.items.length > 6 && <span className="text-muted-foreground"> and {e.items.length - 6} more</span>}
              </div>
              <div className="flex flex-wrap gap-1">
                <Badge variant="secondary">{e.totalQty} confirmed</Badge>
                {e.items.some((i) => i.uncertain) && <Badge variant="outline">{e.items.filter((i) => i.uncertain).length} uncertain</Badge>}
                {e.items[0]?.requestId && <Badge variant="outline">Request {e.items[0].requestId}</Badge>}
                {!!e.outcome?.batchStart && <Badge variant="outline">Copies {String(e.outcome.batchStart)}–{String(e.outcome.batchEnd)} of {String(e.outcome.total)}</Badge>}
                <Badge variant="outline">{e.printer}</Badge>
                <Badge variant="outline">{e.sizeName}</Badge>
                <Badge variant="outline">
                  {materialById(e.material).id === e.material ? materialById(e.material).name : e.material} stock, {ribbonById(e.ribbon).id === e.ribbon ? ribbonById(e.ribbon).name : e.ribbon} ribbon
                </Badge>
                {e.client && <Badge variant="outline">{e.client}</Badge>}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Button variant="outline" size="sm" disabled={!canPrint} onClick={() => setReprinting(e)}>
                <IconPlaylistAdd /> Reprint
              </Button>
              <Button variant="ghost" size="sm" disabled={!canPrint} onClick={() => void setVoid(e, !e.voidedAt)}>
                {e.voidedAt ? <IconRestore /> : <IconBan />} {e.voidedAt ? "Unvoid" : "Void"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {hist.hasNextPage && (
        <Button variant="outline" disabled={hist.isFetchingNextPage} onClick={() => void hist.fetchNextPage()}>
          Show older
        </Button>
      )}
      {canPrint && reprinting && <ReprintDialog entry={reprinting} onClose={() => setReprinting(null)} />}
    </Page>
  );
}

function ReprintDialog({ entry, onClose }: { entry: HistoryEntry; onClose: () => void }) {
  const [mode, setMode] = useState<"snapshot" | "current">("snapshot");
  const [busy, setBusy] = useState(false);
  const { data: lib } = useLibrary();
  const ctx = usePrintContext();
  const p = usePrinter();
  const enqueueMany = useLabelStore((s) => s.enqueueMany);
  const router = useRouter();
  const qc = useQueryClient();
  const snap = useQuery({ queryKey: ["history", "snapshot", entry.id], queryFn: () => fetch(`${apiRoot()}/history/${entry.id}`).then((r) => json<HistoryEntry>(r)), gcTime: 0 });
  const items = entry.items.filter((i) => i.qty > 0);
  const have = new Map(lib?.labels.map((l) => [l.id, l]));
  const original = snap.data?.items.filter((i): i is FrozenCopy => i.qty > 0 && !!i.dots) ?? [];
  const meta = entry.outcome;
  const complete = typeof meta?.target === "string" && items.length > 0 && original.length === items.length && original.every((i) => i.qty === 1);
  const compatible = entry.material === ctx.settings.material && entry.ribbon === ctx.settings.ribbon && meta?.model === ctx.printer.model && meta?.dpi === ctx.printer.dpi && entry.sizeId === ctx.size.id &&
    meta?.width === ctx.size.widthMm && meta?.height === ctx.size.heightMm;
  const snapshotOk = complete && compatible;
  const currentOk = items.length > 0 && items.every((i) => have.has(i.labelId));

  async function printNow() {
    if (!lib || (mode === "current" ? !currentOk : !snapshotOk)) return;
    setBusy(true);
    try {
      const source = `reprint:${entry.id}`;
      if (mode === "snapshot") {
        await printLabels(lib, [], { ...ctx, settings: { ...ctx.settings, density: entry.density ?? ctx.settings.density, invertAll: entry.invertAll } }, { source, plan: {
          jobId: crypto.randomUUID(), target: String(meta?.target), preparedAt: String(meta?.preparedAt ?? entry.printedAt), pages: original,
          variable: true, issues: [], answers: entry.printValues ?? undefined, counters: entry.counters ?? undefined,
        } });
      } else {
        await printLabels(lib, items.map((i) => ({ label: have.get(i.labelId)!, qty: i.qty, requestId: i.requestId, lineId: i.lineId })), ctx, { source });
      }
      toast.success(`Reprinted ${entry.totalQty} labels`);
      void qc.invalidateQueries({ queryKey: ["history"] });
      onClose();
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function toQueue() {
    const ok = items.filter((i) => have.has(i.labelId));
    try {
      await enqueueMany(ok.flatMap((i) => Array<string>(i.qty).fill(i.labelId)), "History", lib);
    } catch (e) {
      toast.error(String(e));
      return;
    }
    const gone = items.length - ok.length;
    toast.success(`Added ${ok.reduce((a, i) => a + i.qty, 0)} labels to the print queue`, {
      description: gone ? `${gone} label${gone === 1 ? " was" : "s were"} deleted since and skipped.` : undefined,
      action: { label: "Go to Print", onClick: () => router.push("/") },
    });
    onClose();
  }

  const sizeDiffers = entry.sizeId !== ctx.size.id;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Reprint</DialogTitle>
          <DialogDescription>
            {entry.totalQty} label{entry.totalQty === 1 ? "" : "s"} printed {fmt.format(new Date(entry.printedAt))} on {entry.sizeName}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <label className={cn("flex cursor-pointer gap-3 rounded-lg border p-3", mode === "snapshot" && "border-primary ring-1 ring-primary", !snapshotOk && "opacity-60")}>
            <input type="radio" name="mode" checked={mode === "snapshot"} disabled={!snapshotOk} onChange={() => setMode("snapshot")} />
            <span className="text-sm">
              <span className="font-medium">Reprint original</span>
              <span className="block text-muted-foreground">
                {snapshotOk ? "Original calibrated dots and copy order. Counters stay unchanged."
                  : snap.isLoading ? "Loading the original dots…"
                  : !complete ? "This entry lacks confirmed final dots. Exact reproduction is unavailable."
                  : "Select the original printer, size, stock and ribbon."}
              </span>
            </span>
          </label>
          <label className={cn("flex cursor-pointer gap-3 rounded-lg border p-3", mode === "current" && "border-primary ring-1 ring-primary")}>
            <input type="radio" name="mode" checked={mode === "current"} onChange={() => setMode("current")} />
            <span className="text-sm">
              <span className="font-medium">Print current</span>
              <span className="block text-muted-foreground">{currentOk ? "Current designs and values with new serials." : "Some original labels are missing or unconfirmed."}</span>
            </span>
          </label>
          {entry.items.some((i) => i.uncertain) && <p>Unconfirmed copies are excluded. Verify them in the print queue.</p>}
          {sizeDiffers && <p className="text-sm text-amber-600">Printed on {entry.sizeName}; the printer is now set to {ctx.size.name}.</p>}
          {!p.connected && <p className="text-sm text-muted-foreground">Connect the printer (top right) to print from here.</p>}
        </div>
        <DialogFooter>
          {mode === "current" && (
            <Button variant="outline" disabled={!currentOk} onClick={toQueue}>
              <IconPlaylistAdd /> Add to queue
            </Button>
          )}
          <Button disabled={!p.connected || p.busy || busy || !lib || (mode === "snapshot" ? !snapshotOk : !currentOk)} onClick={() => void printNow()}>
            <IconPrinter /> Print now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
