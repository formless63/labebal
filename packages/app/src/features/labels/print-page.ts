/** Freeze exactly what will be sent to the device, without queues, forms or reservations. */
import {
  bitmapThumb, canvasBitmap, createCanvas, feedOf, fromBase64, labelInvert, labelPixels,
  preflight, preloadAssets, renderLabel, resolveLabel, type Label, type RenderContext, type Template,
} from "@labebal/core";
import type { HistoryItem } from "../../db/schema";
import { applyCalibration, feedPadding, lostDots, offsetFor } from "./calibration";
import { missingAsset } from "../station/assets";
import type { PrintContext } from "./print";

export type Item = { label: Label; qty: number; lineId?: string; requestId?: string; changed?: string };

/** Resolve rules with the rendered copy context for History. Scope lookup precedes reservation. */
export function keyValues(t: Template, label: Label, context?: RenderContext): Record<string, string> {
  const resolved = resolveLabel(t, label, context) ?? label;
  return { ...Object.fromEntries(t.fields.map((f) => [f.key, f.default ?? ""])), ...resolved.values };
}

export type FrozenCopy = HistoryItem & { dots: string };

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

export async function freezePage(t: Template, item: Item, ctx: PrintContext, context: RenderContext, revision: string) {
  const { label } = item;
  const invert = labelInvert(t, label) !== ctx.settings.invertAll;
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
