"use client";
import {
  consumableKey, feedOf, mediaKindById, parseLabelRange, thermalFor, usageEstimate, usageLevel, validateQuantities, stableJson, sha256Hex,
  type PrintPage, type RunResult,
  type Collation,
  type LabelSize,
  type Library,
  type MediaKind,
  type PrintTaskName,
  type LabelPrinter,
  type PrinterProfile,
  type RollInfo,
  type ReservedRange,
  type RunStatus,
} from "@labebal/core";
import { toast } from "sonner";
import { confirmDialog } from "../../components/dialogs";
import { printerKey, printerSetup, shortModel } from "../printers/targets";
import { hardwareIssue } from "../station/hardware";
import { usePrinterStore } from "../printers/store";
import { useRunStore, type StoppedRun } from "./print-recovery";
import { reviewProof, verifyProof } from "./print-proof";
import { prepareHistory, recordHistory, type HistoryHandoff } from "./history-client";
import { decodeDots, preparePages, type Item, type Prepared } from "./print-jobs";
import { printers } from "./printer";
import { queueSaved, type QueueItem, type PrintSettings } from "./store";
import { canPrint, getScope } from "../auth/session";
import { beginRun, checkpoint, finishRun, withRunLock } from "./print-storage";

export interface PrintContext {
  settings: PrintSettings;
  printer: PrinterProfile;
  size: LabelSize;
}

export interface PrintOptions {
  /** First sequence number for {{seq}} tokens. */
  seqStart?: number;
  /** Where the print was started from (for history), e.g. "queue", "label", "run:<id>". */
  source?: string;
  /** Print-time form answers, template id -> field key -> value (from `askForPrintValues`). */
  printValues?: Record<string, Record<string, string>>;
  /** Mixed lots retain their known values. These answers fill blanks only. */
  fillMissing?: Record<string, string[]>;
  /** Persistent counter numbers reserved for this print (set by `preparePrint`, recorded in history). */
  counters?: ReservedRange[];
  /** Order of multiple copies: "grouped" 1,1,2,2 (default) or "collated" 1,2,1,2. */
  collation?: Collation;
  /** Only these labels of the run, e.g. "40-80, 95" (numbers in print order; empty = all). */
  range?: string;
  /** Continue a stopped run from label N (of the labels selected by `range`). */
  startAt?: number;
  /** Printer to print on (default: the first printer). */
  connection?: LabelPrinter;
  /** Cancels the run. */
  signal?: AbortSignal;
  plan?: Prepared;
  queueIds?: string[];
  queueLines?: QueueItem[];
  previous?: PrintOutcome;
}

/** How a run ended (also passed to history). Label numbers count the labels selected for this print. */
export interface PrintOutcome {
  status: RunStatus;
  /** Labels printed by this call. */
  printed: number;
  uncertain: number;
  unsent: number;
  operatorVerified?: boolean;
  interrupted?: boolean;
  /** Each physical attempt has its own identity, even for the same job and copy. */
  attemptId?: string;
  /** A finalized outcome waiting for durable history, never a request to print. */
  handoff?: HistoryHandoff;
  /** Labels in the selection (range applied). */
  total: number;
  /** First label printed by this call (1 unless continuing). */
  startAt: number;
  /** Next label to print when the run did not finish (for "continue from label N"). */
  nextLabel?: number;
  error?: string;
  /** Printer, label type and print task used. */
  printerId: string;
  printerName: string;
  mediaKind: MediaKind;
  printTask?: PrintTaskName;
}

/** Thrown when a run was cancelled or failed part-way; carries where it stopped. */
export class PrintStoppedError extends Error {
  constructor(readonly outcome: PrintOutcome) {
    super(
      outcome.status === "cancelled"
        ? `Printing canceled after ${outcome.startAt - 1 + outcome.printed} of ${outcome.total} labels`
        : `Printing stopped after ${outcome.startAt - 1 + outcome.printed} of ${outcome.total} labels${outcome.error ? `: ${outcome.error}` : ""}`,
    );
    this.name = "PrintStoppedError";
  }
}

/** How many labels a print will produce (after collation and range); error text for a bad range. */
export function countRun(items: { qty: number }[], range?: string) {
  let total: number;
  try {
    total = validateQuantities(items.map((i) => i.qty));
  } catch (e) {
    return { total: 0, count: 0, error: (e as Error).message };
  }
  const r = parseLabelRange(range ?? "", total);
  return r.ok ? { total, count: r.count, error: null } : { total, count: 0, error: r.error };
}

const inUse = new Set<LabelPrinter>();

export async function printLabels(lib: Library, items: Item[], ctx: PrintContext, opts: PrintOptions = {}): Promise<PrintOutcome> {
  const scope = getScope();
  if (!scope || !canPrint()) throw new Error("Sign in with print access first.");
  await queueSaved(scope);
  const connection = opts.connection ?? printers.primary;
  if (inUse.has(connection)) throw new Error("This printer already has a job in progress.");
  inUse.add(connection);
  try {
    const jobId = opts.plan?.jobId ?? crypto.randomUUID();
    return await withRunLock(jobId, () => dispatch(lib, items, ctx, opts, connection, scope, jobId));
  } finally {
    inUse.delete(connection);
  }
}

async function dispatch(lib: Library, items: Item[], ctx0: PrintContext, opts: PrintOptions, connection: LabelPrinter, scope: string, jobId: string): Promise<PrintOutcome> {
  if (opts.previous) await connection.refresh();
  const snap = connection.getSnapshot();
  if (!snap.connected || snap.busy) throw new Error("Printer disconnected or busy.");
  if (snap.model && snap.model !== ctx0.printer.model)
    throw new Error(`The connected printer is a ${shortModel(snap.model)}. Select it in the toolbar first.`);
  const key = printerKey(snap);
  const setup = printerSetup(snap, ctx0);
  const ctx = setup.ctx;
  const issue = hardwareIssue(snap, ctx, globalThis.navigator?.onLine !== false);
  if (issue) throw new Error(issue);
  const thermal = thermalFor(ctx.printer, ctx.settings.material, snap.live?.thermal);
  if (thermal.problem && !(await confirmDialog({ title: "Stock and printer don't match", description: thermal.problem, confirmLabel: "Print anyway" })))
    throw new Error("Print canceled.");
  const target = await sha256Hex(stableJson({
    key, model: ctx.printer.model, dpi: ctx.printer.dpi, headDots: ctx.printer.headDots,
    width: ctx.size.widthMm, height: ctx.size.heightMm, direction: feedOf(ctx.size), gap: ctx.size.gapMm,
    media: setup.mediaKind, material: ctx.settings.material, ribbon: ctx.settings.ribbon, thermal: thermal.kind,
    roll: snap.roll?.barcode, cassette: snap.media, printTask: setup.printTask,
  }));
  if (opts.plan && opts.plan.target !== target) throw new Error("Reconnect the original printer and select the original roll, stock and ribbon.");
  const plan = opts.plan ?? { ...await preparePages(lib, items, ctx, opts), jobId, target };
  const total = plan.pages.length;
  const startAt = opts.startAt ?? 1;
  if (!Number.isSafeInteger(startAt) || startAt < 1 || startAt > total + 1) throw new Error("Invalid start position.");
  const source = opts.source ?? "label";
  const printerName = setup.profile?.name || shortModel(snap.model);
  const emit = (kind: string) => {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("labebal:print", { detail: { kind, jobId: plan.jobId, source, queueIds: [...new Set(plan.pages.map((p) => p.lineId).filter(Boolean))] } }));
  };
  const proof = opts.startAt === undefined && (plan.variable || plan.issues.length > 0 || total > 5000);
  if (proof) {
    const description = [printerName, ctx.size.name, ctx.settings.material, snap.roll?.barcode ?? snap.media?.type].filter(Boolean).join(" · ");
    if (!(await reviewProof(plan, description))) {
      if (plan.issues.length) emit("proof-conflict");
      throw new Error("Print canceled before dispatch.");
    }
  }
  if (source.startsWith("reprint:") && opts.startAt === undefined) emit("reprint");
  if (opts.previous?.handoff) throw new Error("Save the previous history before continuing.");
  const base = { attemptId: crypto.randomUUID(), total, startAt, printerId: connection.id, printerName, mediaKind: setup.mediaKind, printTask: setup.printTask };
  if (scope !== getScope() || !canPrint()) throw new Error("The print session changed.");
  const recovery = {
    id: jobId, printerId: connection.id, printerKey: key, printerName, plan, ctx,
    opts: { source, range: opts.range }, queueIds: opts.queueIds,
    outcome: { ...base, status: "failed" as const, nextLabel: startAt, printed: 0, uncertain: 0, unsent: total - startAt + 1 },
  };
  await beginRun(scope, recovery, opts.previous, opts.queueLines);
  let printed = 0;
  async function send(from: number, to: number): Promise<RunResult> {
    const current = connection.getSnapshot();
    if (!current.connected || current.busy || printerKey(current) !== key || current.model !== snap.model || current.roll?.barcode !== snap.roll?.barcode || stableJson(current.media ?? null) !== stableJson(snap.media ?? null))
      return { status: "failed", error: "The printer or roll changed. Reconnect before continuing.", printed: 0, total: to - from };
    const issue = hardwareIssue(current, ctx, globalThis.navigator?.onLine !== false);
    if (issue) return { status: "failed", error: issue, printed: 0, total: to - from };
    const jobs: PrintPage[] = [];
    for (let i = from; i < to; i++) {
      const page = plan.pages[i];
      if (i > from && page.dots === plan.pages[i - 1].dots && page.name === plan.pages[i - 1].name) jobs[jobs.length - 1].qty++;
      else jobs.push({ load: () => decodeDots(page.dots), qty: 1, name: page.name });
    }
    try {
      return await connection.print(jobs, {
        density: ctx.settings.density, direction: feedOf(ctx.size), labelType: mediaKindById(setup.mediaKind).labelType,
        printTask: setup.printTask, signal: opts.signal, mediaKind: setup.mediaKind, thermal: thermal.kind,
        beforeChunk: async (confirmed, count) => {
          if (scope !== getScope() || !canPrint()) throw new Error("Print session expired.");
          const nextLabel = from + confirmed + 1;
          await checkpoint(scope, jobId, {
            ...base, status: "failed", interrupted: true, nextLabel, printed: nextLabel - startAt,
            uncertain: count, unsent: total - nextLabel + 1 - count, error: "Interrupted during handoff. Check the last legible copy.",
          });
        },
        label: { widthMm: ctx.size.widthMm, heightMm: ctx.size.heightMm, gapMm: ctx.size.gapMm },
      });
    } catch (e) {
      // Third-party drivers may throw outside the normal RunResult contract.
      return { status: "failed", error: String(e), printed: 0, total: to - from, uncertain: to - from };
    }
  }
  const verifiedFrom = opts.previous?.interrupted ? opts.previous.startAt : opts.previous?.nextLabel;
  if (verifiedFrom && startAt > verifiedFrom) {
    // Verification can itself be interrupted. Persist the decision before advancing
    // to the next physical attempt so recovery cannot count those copies twice.
    const verified: PrintOutcome = {
      ...base, attemptId: crypto.randomUUID(), status: startAt > total ? "done" : "cancelled",
      operatorVerified: true, startAt: verifiedFrom, printed: startAt - verifiedFrom,
      uncertain: 0, unsent: total - startAt + 1, nextLabel: startAt > total ? undefined : startAt,
    };
    await saveOutcome(scope, { ...recovery, outcome: verified });
    if (startAt > total) return verified;
  }
  const first = startAt - 1;
  const checkFirst = proof && total > 1;
  let result: RunResult = first === total ? { status: "done", printed: 0, total: 0 } : await send(first, checkFirst ? 1 : total);
  printed += result.printed;
  if (checkFirst && result.status === "done" && printed === 1) {
    if (await verifyProof(plan, () => emit("proof-conflict"))) {
      result = await send(1, total);
      printed += result.printed;
    } else result = { status: "cancelled", printed: 0, total: total - 1 };
  }
  const uncertain = result.uncertain ?? 0;
  const unsent = total - first - printed - uncertain;
  const status = result.status === "done" && (uncertain || unsent) ? "failed" : result.status;
  const outcome: PrintOutcome = {
    ...base, status, printed, uncertain, unsent, error: result.error,
    nextLabel: status === "done" ? undefined : startAt + printed,
  };
  if (uncertain) emit("uncertain");
  if (status === "done") emit("confirmed");
  if (printed && snap.roll) countUsage(snap.roll, printed);
  await saveOutcome(scope, { ...recovery, outcome });
  if (status !== "done" && scope === getScope()) useRunStore.getState().add({ ...recovery, outcome });
  if (status !== "done") throw new PrintStoppedError(outcome);
  return outcome;
}

/** The saved checkpoint bridges the station and outbox databases. Never post
 * until recovery knows the final outcome and every batch's permanent ID. */
async function saveOutcome(scope: string, run: StoppedRun) {
  const pending = { ...run, outcome: { ...run.outcome, handoff: prepareHistory(run.plan, run.outcome) } };
  try {
    await checkpoint(scope, run.id, pending.outcome);
  } catch {
    throw new Error("Could not save the final print checkpoint. Reload and verify output before continuing.");
  }
  try {
    await commitHistory(scope, pending);
  } catch (error) {
    if (scope === getScope()) useRunStore.getState().add(pending);
    throw error;
  }
}

async function commitHistory(scope: string, run: StoppedRun) {
  await recordHistory(run.plan, run.ctx, run.opts.source ?? "label", run.outcome, scope);
  const { handoff: _saved, ...outcome } = run.outcome;
  if (outcome.status === "done") await finishRun(scope, run.id, run.opts.range?.trim() ? undefined : run.queueIds);
  else await checkpoint(scope, run.id, outcome);
  return outcome;
}

/** History-only recovery. A stale tab must first prove it still owns the checkpoint. */
export async function recoverHistory(run: StoppedRun) {
  const scope = getScope();
  if (!scope || !canPrint() || !run.outcome.handoff) throw new Error("No pending history for this operator.");
  return withRunLock(run.id, async () => {
    await beginRun(scope, run, run.outcome);
    const outcome = await commitHistory(scope, run);
    if (scope !== getScope()) throw new Error("The print session changed.");
    if (outcome.status === "done") useRunStore.getState().dismiss(run.id);
    else useRunStore.getState().add({ ...run, outcome });
    return outcome;
  });
}

/** Count printed labels on the roll and ribbon; warn when either runs low. */
function countUsage(roll: RollInfo, n: number) {
  const parts = [
    { kind: "roll" as const, key: consumableKey("roll", roll.serial, roll.barcode), tag: roll, what: "label roll" },
    // The ribbon tag counts in its own unit (a real N1 reported 83/1600 with 5 labels on the roll),
    // so only the tag figure is used for it, shown as a percentage.
    ...(roll.ribbon ? [{ kind: "ribbon" as const, key: consumableKey("ribbon", roll.ribbon.serial, roll.ribbon.barcode), tag: roll.ribbon, what: "ribbon (ink)" }] : []),
  ];
  for (const p of parts) {
    if (p.kind === "roll") usePrinterStore.getState().recordUsage(p.key, { kind: p.kind, barcode: p.tag.barcode, total: p.tag.total, used: p.tag.used }, n);
    const est = p.kind === "roll" ? usageEstimate(usePrinterStore.getState().usage[p.key], p.tag) : { left: Math.max(0, p.tag.total - p.tag.used), total: p.tag.total };
    const level = usageLevel(est.left, est.total);
    if (level === "low" || level === "empty")
      toast.warning(level === "empty" ? `The ${p.what} looks used up` : `The ${p.what} is running low`, {
        id: `low:${p.key}`,
        description: p.kind === "roll" ? `About ${est.left} of ${est.total} labels left. Have a new one ready.` : `About ${est.total ? Math.round((est.left / est.total) * 100) : 0}% left. Have a new one ready.`,
      });
  }
}
