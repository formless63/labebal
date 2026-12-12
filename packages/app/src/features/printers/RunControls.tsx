"use client";
import { useCan } from "../auth/me-client";
/** Progress of running prints (per printer) with pause / resume / cancel, and stopped runs to continue. */
import { useState } from "react";
import { IconPlayerPause, IconPlayerPlay, IconPlayerStop, IconRefresh, IconX } from "@tabler/icons-react";
import { toast } from "sonner";
import type { Library } from "@labebal/core";
import { confirmDialog } from "../../components/dialogs";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { usePrinters } from "../labels/printer";
import { getScope } from "../auth/session";
import { recoverHistory } from "../labels/print";
import { beginRun, finishRun, withRunLock } from "../labels/print-storage";
import { useLabelStore } from "../labels/store";
import { printOn, useRunStore, type StoppedRun } from "./runs";
import { printerKey, shortModel } from "./targets";

/** One bar per printer that is printing. */
export function RunProgress() {
  const list = usePrinters();
  const busy = list.filter((p) => p.busy && p.progress);
  if (!busy.length) return null;
  return (
    <div className="space-y-3 border-t px-3 py-2 text-xs">
      {busy.map((p) => {
        const pr = p.progress!;
        return (
          <div key={p.id} className="space-y-1" aria-live="polite">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                {list.length > 1 && <b>{shortModel(p.model)}: </b>}
                {p.paused ? "Paused" : `Label ${Math.min(pr.done + 1, pr.total)} of ${pr.total}`}
                {!p.paused && pr.current ? ` · ${pr.current}` : ""}
              </span>
              {p.paused ? (
                <Button size="icon-sm" variant="ghost" title="Resume printing" onClick={() => p.connection.resume()}>
                  <IconPlayerPlay />
                </Button>
              ) : (
                <Button size="icon-sm" variant="ghost" title="Pause after the labels being printed now" onClick={() => p.connection.pause()}>
                  <IconPlayerPause />
                </Button>
              )}
              <Button size="icon-sm" variant="ghost" title="Stop printing" onClick={() => p.connection.cancel()}>
                <IconPlayerStop />
              </Button>
            </div>
            <progress className="w-full" max={pr.total} value={pr.done} />
            {p.paused && <p className="text-muted-foreground">The printer finishes the few labels already sent, then waits. Press play to go on.</p>}
          </div>
        );
      })}
    </div>
  );
}

/** Runs that stopped part-way: continue from label N, or dismiss. */
export function StoppedRuns({ lib }: { lib: Library }) {
  const stopped = useRunStore((s) => s.stopped);
  if (!stopped.length) return null;
  return (
    <div className="space-y-2 border-t px-3 py-2">
      {stopped.map((r) => (
        <StoppedRunCard key={r.id + ":" + r.outcome.startAt + ":" + r.outcome.printed} run={r} lib={lib} />
      ))}
    </div>
  );
}

function StoppedRunCard({ run, lib }: { run: StoppedRun; lib: Library }) {
  const list = usePrinters();
  const dismiss = useRunStore((s) => s.dismiss);
  const removeItems = useLabelStore((s) => s.removeItems);
  const o = run.outcome;
  const next = o.nextLabel ?? o.total + 1;
  const done = next - 1;
  const [last, setLast] = useState(o.uncertain ? "" : String(done));
  const [busy, setBusy] = useState(false);
  const valid = last !== "" && Number.isInteger(+last) && +last >= 0 && +last <= done + o.uncertain;
  const from = +last + 1;
  const conn = list.find((p) => p.connected && p.model === run.ctx.printer.model &&
    (run.printerKey ? printerKey(p) === run.printerKey : p.id === run.printerId));
  const allowed = useCan("printer");
  const ready = allowed && !!conn && !conn.busy && !busy;

  if (o.handoff) return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
      <p><b>History pending</b> on {run.printerName} · {done} confirmed · {o.uncertain} uncertain · {o.unsent} unsent</p>
      <p>Save this result before continuing. No labels will print.</p>
      <Button size="sm" disabled={busy || !allowed} onClick={async () => {
        setBusy(true);
        try {
          const outcome = await recoverHistory(run);
          if (outcome.status === "done" && run.queueIds?.length && !run.opts.range?.trim()) removeItems(run.queueIds);
          toast.success("Print history saved");
        } catch (e) { toast.error(String(e)); }
        finally { setBusy(false); }
      }}>Save history</Button>
    </div>
  );

  async function go() {
    if (!conn || !valid || !ready) return;
    setBusy(true);
    try {
      const out = await printOn(lib, { id: conn.connection.id, key: printerKey(conn), name: run.printerName, ctx: run.ctx, connection: conn.connection },
        [], { ...run.opts, plan: run.plan, startAt: from, previous: o }, run.queueIds);
      if (out.status === "done") {
        dismiss(run.id);
        toast.success(`Finished · ${out.total} labels`);
        if (run.queueIds?.length && !run.opts.range?.trim()) removeItems(run.queueIds);
      } else setLast(out.uncertain ? "" : String((out.nextLabel ?? 1) - 1));
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
      <div className="flex items-start gap-1">
        <p className="min-w-0 flex-1">
          <b>{o.status === "cancelled" ? "Stopped" : "Printing stopped"}</b> on the {run.printerName} · {done} confirmed · {o.uncertain} uncertain · {o.unsent} unsent
          {o.error ? `: ${o.error}` : "."}
        </p>
        <Button size="icon-sm" variant="ghost" className="size-6" title="Dismiss" disabled={busy} onClick={async () => { if (await confirmDialog({ title: "Discard this prepared run?", description: "The queue will be unlocked. Check for duplicates before starting again.", confirmLabel: "Discard" })) {
            const scope = getScope();
            if (scope) try {
              await withRunLock(run.id, async () => {
                await beginRun(scope, run, o);
                await finishRun(scope, run.id);
              });
              dismiss(run.id);
            } catch (e) { toast.error(String(e)); }
          } }}>
          <IconX />
        </Button>
      </div>
      <p>Wait for the printer to stop. Enter the last legible copy number, or 0 if none printed.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="number" className="h-7 w-20" min={0} max={done + o.uncertain} value={last}
          onChange={(e) => setLast(e.target.value)} aria-label="Last legible copy number" />
        <Button size="sm" className="h-7" disabled={!ready || !valid} onClick={go}>
          <IconRefresh /> {valid ? from > o.total ? "Mark complete" : `Continue from ${from}` : "Continue"}
        </Button>
      </div>
      {!conn && <p>Reconnect the original printer.</p>}
    </div>
  );
}
