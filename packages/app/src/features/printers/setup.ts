/** Printer identity and calibration shared by the workspace and stateless stations. */
import { findPrinter, resolveMediaKind, type PrinterSnapshot } from "@labebal/core";
import type { PrintContext } from "../labels/print";
import type { ModelDefaults, SavedPrinter, SharedCalibration } from "./store";

/** Short printer name: "N1", "M2", or the name given to a network / other printer. */
export const shortModel = (model: string | null | undefined) =>
  model === "M2_H" ? "M2" : model === "N1" ? "N1" : (findPrinter(model)?.name ?? model ?? "Printer");

/** Stable key of a physical printer: serial, else Bluetooth name, else null (not identified yet). */
export function printerKey(s: Pick<PrinterSnapshot, "device" | "model">): string | null {
  const serial = s.device?.serial?.trim();
  if (serial) return `sn:${serial}`;
  const name = s.device?.name?.trim();
  if (name) return `name:${name}`;
  return null;
}

export interface PrinterState {
  models: Record<string, ModelDefaults>;
  profiles: Record<string, SavedPrinter>;
  shared?: Record<string, SharedCalibration>;
}

/**
 * What a print on this printer needs beyond the label settings: its own offset
 * (shared calibration by serial, else this browser's profile; replaces the model
 * offset), label type and print task.
 */
export function configuredPrinter(snapshot: PrinterSnapshot, ctx: PrintContext, ps: PrinterState) {
  const key = printerKey(snapshot);
  const profile = key ? ps.profiles[key] : undefined;
  const model = ctx.printer.model;
  // The shared calibration saved against this printer's serial wins, then this browser's own.
  const own = (key ? ps.shared?.[key]?.offset : undefined) ?? profile?.offset;
  const settings = own ? { ...ctx.settings, offsets: { ...(ctx.settings.offsets ?? {}), [model]: own } } : ctx.settings;
  const modelDefaults = ps.models[model];
  // Only trust the roll tag when the printer is the model we print for.
  const rollType = snapshot.model === model ? snapshot.roll?.type : undefined;
  const mediaKind = resolveMediaKind({ override: profile?.mediaKind ?? modelDefaults?.mediaKind, rollType, sizeId: ctx.size.id, materialId: settings.material });
  return {
    ctx: { ...ctx, settings },
    mediaKind,
    mediaSource: (profile?.mediaKind ? "printer" : modelDefaults?.mediaKind ? "model" : "auto") as "printer" | "model" | "auto",
    printTask: profile?.printTask ?? modelDefaults?.printTask,
    profile,
  };
}
