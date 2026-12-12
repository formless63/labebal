/** Only physical parameters and built-in catalogue IDs travel. No user strings,
 * CSS, network addresses, tag identifiers, device keys or usage counters. */
import { z } from "zod";
import {
  feedOf, MATERIALS, PRINTERS, PRINT_TASK_NAMES, RIBBONS, SIZES, sizeFits, stableJson, usableSizes,
  type LabelSize, type PrinterProfile, type Swatch,
} from "@labebal/core";
import type { PrintContext } from "../labels/print";
import type { PrintSettings } from "../labels/store";
import { offsetFor } from "../labels/calibration";
import { designStamp } from "../labels/print-stamp";
import { labelSizeSchema, modelDefaultsSchema, swatchSchema } from "../settings/model";
import type { ModelDefaults } from "./store";

const dimension = z.number().min(5).max(300);
const customSize = labelSizeSchema.pick({
  gapMm: true, radiusMm: true, printableMm: true, media: true, kind: true, perRoll: true,
}).extend({ widthMm: dimension, heightMm: dimension, feed: z.enum(["left", "top"]) }).strict();
const customColor = swatchSchema.pick({
  rgb: true, finish: true, densityOffset: true, thermal: true, media: true, alpha: true,
}).strict();
const dot = z.number().int().min(-200).max(200);
const portable = z.strictObject({
  format: z.literal("labebal-printer-v1"),
  model: z.string().refine((m) => m === "zpl" || PRINTERS.some((p) => p.model === m)),
  dpi: z.number().int().positive(), headDots: z.number().int().positive(),
  size: z.union([z.string().refine((id) => SIZES.some((s) => s.id === id)), customSize]),
  stock: z.union([z.string().refine((id) => MATERIALS.some((m) => m.id === id)), customColor]),
  ribbon: z.union([z.string().refine((id) => RIBBONS.some((m) => m.id === id)), customColor]),
  density: z.number().int(), marginMm: z.number().min(0).max(5),
  offset: z.strictObject({ x: dot, y: dot }),
  mediaKind: modelDefaultsSchema.shape.mediaKind,
  printTask: z.enum(PRINT_TASK_NAMES).optional(),
});

const modelOf = (printer: PrinterProfile) => printer.family === "zpl" ? "zpl" : printer.model;
function physicalSize(size: LabelSize) {
  const { widthMm, heightMm, gapMm, radiusMm, printableMm, media, kind, perRoll } = size;
  return { widthMm, heightMm, gapMm, radiusMm, printableMm, media, kind, perRoll, feed: feedOf(size) };
}
function color(s: Swatch) {
  const { rgb, finish, densityOffset, thermal, media, alpha } = s;
  return { rgb, finish, densityOffset, thermal, media, alpha };
}

export function exportProfile(ctx: PrintContext, defaults: ModelDefaults) {
  const { printer, size, settings } = ctx;
  const stock = settings.customMaterials?.find((m) => m.id === settings.material);
  const ribbon = settings.customRibbons?.find((m) => m.id === settings.ribbon);
  if (size.id !== settings.sizeId || printer.model !== settings.printer || !sizeFits(size, printer))
    throw new Error("Select an available printer and compatible size first.");
  const profile = portable.parse({
    format: "labebal-printer-v1", model: modelOf(printer), dpi: printer.dpi, headDots: printer.headDots,
    size: size.custom ? physicalSize(size) : size.id,
    stock: stock ? color(stock) : settings.material, ribbon: ribbon ? color(ribbon) : settings.ribbon,
    density: settings.density, marginMm: settings.marginMm, offset: offsetFor(settings, printer.model),
    mediaKind: defaults.mediaKind, printTask: printer.family === "niimbot" ? defaults.printTask : undefined,
  });
  const text = JSON.stringify(profile, null, 2);
  readProfile(text, printer, settings);
  return text;
}

function checkPrinter(profile: z.infer<typeof portable>, printer: PrinterProfile) {
  if (profile.model !== modelOf(printer) || profile.dpi !== printer.dpi || profile.headDots !== printer.headDots)
    throw new Error("Choose a matching " + profile.model + " printer (" + profile.dpi + " dpi, " + profile.headDots + " dots).");
  if (profile.density < printer.densityMin || profile.density > printer.densityMax)
    throw new Error("Darkness is outside this printer’s range.");
  if (profile.printTask && printer.family !== "niimbot") throw new Error("Unsupported printer protocol.");
}

function resolveColor(value: z.infer<typeof portable>["stock"], builtin: Swatch[], local: Swatch[]) {
  if (typeof value === "string") return builtin.find((m) => m.id === value)!;
  const found = local.find((m) => stableJson(color(m)) === stableJson(value));
  if (found) return found;
  const css = "#" + value.rgb.map((n) => n.toString(16).padStart(2, "0")).join("");
  return { ...value, css, name: "Imported " + css, id: "profile-" + designStamp(value) };
}

function include<T extends { id: string }>(list: T[] = [], item: T) {
  if (list.includes(item)) return list;
  if (list.some((v) => v.id === item.id)) throw new Error("A different item already uses this ID.");
  return [...list, item];
}

/** Resolve a complete change for review without touching the stores. */
export function readProfile(text: string, printer: PrinterProfile, settings: PrintSettings) {
  if (text.length > 16384) throw new Error("Profile is too large.");
  const parsed = portable.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error("Invalid printer profile. Use an exported printer profile file.");
  const p = parsed.data;
  checkPrinter(p, printer);
  let size: LabelSize | undefined;
  if (typeof p.size === "string") {
    size = usableSizes(printer.model).find((s) => s.id === p.size);
  } else {
    const { widthMm, heightMm, printableMm, radiusMm, feed } = p.size;
    const across = feed === "left" ? heightMm : widthMm;
    if ((printableMm && printableMm > across) || (radiusMm && radiusMm * 2 > Math.min(widthMm, heightMm)))
      throw new Error("Invalid printable area or corner radius.");
    size = settings.customSizes?.find((s) => stableJson(physicalSize(s)) === stableJson(p.size)) ?? {
      ...p.size, id: "profile-" + designStamp(p.size), printer: printer.model, name: widthMm + " × " + heightMm + " mm", group: "Custom",
    };
  }
  if (!size || !sizeFits(size, printer) || p.marginMm * 2 >= Math.min(size.widthMm, size.heightMm))
    throw new Error("The label size or margin does not fit this printer.");
  const stock = resolveColor(p.stock, MATERIALS, settings.customMaterials ?? []);
  const ribbon = resolveColor(p.ribbon, RIBBONS, settings.customRibbons ?? []);
  if (printer.thermal === "direct" && stock.thermal === "transfer") throw new Error("This stock requires a ribbon.");
  const patch: Partial<PrintSettings> = {
    printer: printer.model, sizeId: size.id, material: stock.id, ribbon: ribbon.id, density: p.density, marginMm: p.marginMm,
    densityPresets: { ...settings.densityPresets, [printer.model + ":" + stock.id]: p.density },
    ...(typeof p.size !== "string" && { customSizes: include(settings.customSizes, size) }),
    ...(typeof p.stock !== "string" && { customMaterials: include(settings.customMaterials, stock) }),
    ...(typeof p.ribbon !== "string" && { customRibbons: include(settings.customRibbons, ribbon) }),
  };
  return { size, stock, ribbon, patch, offset: p.offset, defaults: { mediaKind: p.mediaKind, printTask: p.printTask } };
}
