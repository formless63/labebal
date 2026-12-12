"use client";
/**
 * Labels -> print jobs (counters and runs).
 *
 * Templates using {{seq}} / {{copy}} / {{counter:...}} are rendered once per
 * copy with their own context; everything else renders once and prints `qty`
 * copies.
 *
 * Sequence numbers: a "Start #" typed when printing (`opts.seqStart`) wins;
 * otherwise a template with `seqCounter` takes its numbers from that persistent
 * counter; otherwise they start at 1 and continue across items.
 *
 * `preparePrint` (async, before building jobs) reserves persistent counter
 * numbers on the server for exactly the copies being printed and stores them on
 * `opts.counters` (history records them). `reservedByItem` maps those ranges
 * back to items. Preparation freezes final dots in physical copy order.
 * Print-time form answers (`opts.printValues`, features/print-form) replace the
 * label's values for this print only.
 */
import {
  countersUsed, loadFonts,
  labelPixels,
  needsPerCopyRender,
  renderLabel,
  resolveLabel,
  usesSequence,
  type Label,
  type Library,
  bitmapThumb, canvasBitmap, createCanvas, expandCopies, feedOf, fromBase64,
  parseLabelRange, pickPositions, preflight, preloadAssets, resolveTemplate, sha256Hex, stableJson,
  type ReservedRange,
  type RenderContext,
  type Template,
} from "@labebal/core";
import type { HistoryItem } from "../../db/schema";
import { applyCalibration, feedPadding, lostDots, offsetFor } from "./calibration";
import { missingAsset } from "../station/assets";
import { uploadedFontsReady } from "../fonts/fonts-client";
import { askForPrintValues } from "../print-form/ask";
import { reserveCounters, type ReserveItem } from "../counters/api";
import { isInverted } from "./context";
import type { PrintContext, PrintOptions } from "./print";

export type Item = { label: Label; qty: number; lineId?: string; requestId?: string; changed?: string };

/** Reserved numbers for one item's copies: first {{seq}} number and first number per counter id. */
export interface ItemReservation {
  seqFrom?: number;
  counters: Record<string, { from: number; format?: string }>;
}

/** The label with this print's form answers applied (not saved). */
export function withPrintValues(label: Label, opts: Pick<PrintOptions, "printValues" | "fillMissing">): Label {
  const pv = opts.printValues?.[label.templateId];
  if (!pv) return label;
  const blanks = opts.fillMissing?.[label.templateId] ?? [];
  const answers = Object.entries(pv).filter(([k]) => !blanks.includes(k) || !label.values[k]?.trim());
  return { ...label, values: { ...label.values, ...Object.fromEntries(answers) } };
}

const manualSeq = (opts: PrintOptions) => opts.seqStart !== undefined && Number.isFinite(opts.seqStart);

/** Counter reservations a print needs, in a fixed order (item, then seq counter, then {{counter:...}} ids). */
function counterRequests(lib: Library, items: Item[], opts: PrintOptions) {
  const templates = new Map(lib.templates.map((t) => [t.id, t]));
  const out: { item: number; kind: "seq" | "counter"; req: ReserveItem }[] = [];
  items.forEach(({ label: raw, qty }, item) => {
    const t = templates.get(raw.templateId);
    if (!t || qty < 1) return;
    const label = withPrintValues(raw, opts);
    const ids = [...countersUsed(t, label)];
    const wantsSeq = !!t.seqCounter && !manualSeq(opts) && usesSequence(t, label);
    if (!ids.length && !wantsSeq) return;
    const values = keyValues(t, label);
    const req = (counter: string): ReserveItem => ({ counter, n: qty, templateId: t.id, values, labelId: label.id });
    if (wantsSeq) out.push({ item, kind: "seq", req: req(t.seqCounter!.toLowerCase()) });
    for (const id of ids) out.push({ item, kind: "counter", req: req(id) });
  });
  return out;
}

/** Resolve rules with the rendered copy context for History. Scope lookup precedes reservation. */
function keyValues(t: Template, label: Label, context?: RenderContext): Record<string, string> {
  const resolved = resolveLabel(t, label, context) ?? label;
  return { ...Object.fromEntries(t.fields.map((f) => [f.key, f.default ?? ""])), ...resolved.values };
}

/**
 * Reserve persistent counter numbers for a print; returns options with `counters` set.
 * `items[i].qty` must be the number of copies actually printed for that item.
 */
export async function preparePrint(lib: Library, items: Item[], opts: PrintOptions): Promise<PrintOptions> {
  const reqs = counterRequests(lib, items, opts);
  if (!reqs.length) return { ...opts, counters: [] };
  const ranges: ReservedRange[] = [];
  for (let at = 0; at < reqs.length; at += 5000) {
    const batch = reqs.slice(at, at + 5000);
    const allocated = await reserveCounters(batch.map((r) => r.req), opts.source ? `print:${opts.source}` : "print")
      .catch((e) => { throw new Error(`Counter reservation failed. Nothing printed. Earlier reservations remain allocated. ${(e as Error).message}`); });
    if (allocated.length !== batch.length) throw new Error("Incomplete reservation. Nothing printed.");
    ranges.push(...allocated);
  }
  return { ...opts, counters: ranges };
}

/** Map `opts.counters` (from preparePrint with the same items) back to items by index. */
export function reservedByItem(lib: Library, items: Item[], opts: PrintOptions): Map<number, ItemReservation> {
  const reqs = counterRequests(lib, items, opts);
  if (reqs.length && (opts.counters?.length ?? 0) !== reqs.length) throw new Error("Counter numbers were not reserved for this print (call preparePrint first).");
  const byItem = new Map<number, ItemReservation>();
  reqs.forEach((r, i) => {
    const range = opts.counters![i];
    const e = byItem.get(r.item) ?? { counters: {} };
    if (r.kind === "seq") e.seqFrom = range.from;
    else e.counters[r.req.counter] = { from: range.from, format: range.format };
    byItem.set(r.item, e);
  });
  return byItem;
}

export type FrozenCopy = HistoryItem & { dots: string };
export interface Prepared {
  jobId: string;
  target?: string;
  preparedAt: string;
  pages: FrozenCopy[];
  variable: boolean;
  issues: string[];
  answers?: PrintOptions["printValues"];
  counters?: ReservedRange[];
}

/** No template rendering or reservations during replay or recovery. */
export async function decodeDots(dots: string) {
  if (!dots.startsWith("data:image/png;base64,")) throw new Error("Missing original dots");
  const bytes = fromBase64(dots.slice(22));
  const header = new DataView(bytes.buffer);
  const w = header.getUint32(16), h = header.getUint32(20);
  if (!w || !h || w * h > 16_000_000 || bytes[24] !== 1 || bytes[25] !== 0) throw new Error("Invalid original label image");
  const image = await createImageBitmap(new Blob([bytes as BlobPart], { type: "image/png" }));
  try {
    const canvas = createCanvas(w, h);
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas;
  } finally {
    image.close();
  }
}

async function freezePage(t: Template, item: Item, ctx: PrintContext, context: RenderContext, revision: string) {
  const { label } = item;
  const invert = isInverted(label, t, ctx.settings.invertAll);
  const px = labelPixels(ctx.size, ctx.printer);
  const options = { ...px, invert, marginMm: ctx.settings.marginMm, labelMm: { w: ctx.size.widthMm, h: ctx.size.heightMm }, context };
  await preloadAssets(t, [label], context);
  const rendered = renderLabel(t, label, options);
  const missing = missingAsset(rendered.layout.items);
  if (missing) throw new Error(`${label.name} · ${missing}. Nothing printed. Check the design and connection before retrying. Reserved numbers remain allocated.`);
  const issues = preflight(t, label, options, rendered).filter((i) => i.severity !== "info").map((i) => i.message);
  const { x, y } = offsetFor(ctx.settings, ctx.printer.model);
  const { dx, dy } = feedPadding(feedOf(ctx.size), x, y);
  const lost = lostDots(rendered.canvas, dx, dy);
  if (lost) issues.push(`Calibration clips ${lost} dots.`);
  const [{ canvas }] = applyCalibration([{ name: label.name, qty: 1, canvas: rendered.canvas }], ctx);
  if (canvas.width * canvas.height > 16_000_000) throw new Error("Label exceeds the 16 megapixel print limit.");
  const bitmap = canvasBitmap(canvas);
  const dots = await bitmapThumb(bitmap, Infinity);
  if (dots.length > 4_000_000) throw new Error("Label exceeds the history image limit.");
  const codes = rendered.layout.items.flatMap((i) => i.node.type === "code" && i.text && rendered.facts.get(i.node.id)?.code?.symbol ? [i.text] : []);
  const snapshot: FrozenCopy = {
    lineId: item.lineId, requestId: item.requestId, labelId: label.id, name: label.name,
    templateId: label.templateId, templateName: t.name, revision, qty: 1, invert,
    values: keyValues(t, label, context), overrides: label.overrides,
    dots, thumb: bitmap.w * bitmap.h <= 160_000 ? dots : await bitmapThumb(bitmap),
    codes, seq: context.seq, numbers: context.counters,
  };
  return { snapshot, issues };
}

/** Only one canvas is rendered at a time. Repeated static copies share a PNG. */
export async function preparePages(lib: Library, items: Item[], ctx: PrintContext, options: PrintOptions): Promise<Prepared> {
  if (options.seqStart !== undefined && !Number.isSafeInteger(options.seqStart)) throw new Error("Use a whole starting number.");
  const entries = expandCopies(items.map((i) => i.qty), options.collation);
  const range = parseLabelRange(options.range ?? "", entries.length);
  if (!range.ok) throw new Error(range.error);
  const selected = pickPositions(entries, range.ranges);
  if (!selected.length) throw new Error("Select at least one copy.");
  const counts = items.map((i) => ({ ...i, qty: 0 }));
  for (const e of selected) counts[e.item].qty++;
  const asked = options.printValues ? options : await askForPrintValues(lib, counts);
  if (!asked) throw new Error("Print canceled.");
  await uploadedFontsReady();
  await loadFonts();
  const now = new Date();
  const templates = new Map(lib.templates.map((t) => [t.id, t]));
  const revisions = new Map<string, string>();
  for (const { label, qty } of counts) {
    if (!qty || revisions.has(label.templateId)) continue;
    const t = templates.get(label.templateId);
    if (!t) throw new Error(`Template missing for ${label.name}`);
    const resolved = resolveTemplate(t);
    templates.set(t.id, resolved);
    revisions.set(t.id, await sha256Hex(stableJson(resolved)));
  }
  const resolvedLib = { ...lib, templates: [...templates.values()] };
  const opts = await preparePrint(resolvedLib, counts, { ...options, ...asked });
  const reserved = reservedByItem(resolvedLib, counts, opts);
  const perCopy = counts.map(({ label }) => {
    const t = templates.get(label.templateId);
    return !!t && needsPerCopyRender(t, withPrintValues(label, opts));
  });
  let seq = Math.trunc(opts.seqStart ?? 1);
  const seqAt = entries.map((e) => perCopy[e.item] ? seq++ : seq);
  const pages: FrozenCopy[] = [];
  const issues: string[] = [];
  const offsets = counts.map(() => 0);
  const once = new Map<number, Awaited<ReturnType<typeof freezePage>>>();
  for (const e of selected) {
    if (opts.signal?.aborted) throw new Error("Print canceled.");
    const i = e.item, r = reserved.get(i), offset = offsets[i]++;
    const label = withPrintValues(items[i].label, opts);
    const context: RenderContext = {
      now, labelId: label.id, copy: e.copy, copies: e.copies,
      seq: r?.seqFrom === undefined ? seqAt[e.position - 1] : r.seqFrom + offset,
      counters: r && Object.fromEntries(Object.entries(r.counters).map(([id, c]) => [id, { n: c.from + offset, format: c.format }])),
    };
    const frozen = once.get(i) ?? await freezePage(templates.get(label.templateId)!, { ...items[i], label }, ctx, context, revisions.get(label.templateId)!);
    if (!perCopy[i]) once.set(i, frozen);
    pages.push({ ...frozen.snapshot, position: e.position, copy: e.copy, copies: e.copies });
    const warnings = items[i].changed ? [items[i].changed, ...frozen.issues] : frozen.issues;
    if (warnings.length) issues.push(`#${pages.length} ${label.name} · ${warnings.join(" ")}`);
  }
  return {
    jobId: crypto.randomUUID(), preparedAt: now.toISOString(), pages, issues, answers: opts.printValues, counters: opts.counters,
    variable: !!opts.printValues || selected.some((e) => perCopy[e.item] || e.item !== selected[0].item || !!items[e.item].requestId),
  };
}
