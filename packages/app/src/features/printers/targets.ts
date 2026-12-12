"use client";
/**
 * Connected printers -> what to print on each: label size, stock, darkness,
 * label type, print task and calibration offset.
 *
 * The first printer follows the print toolbar. Other printers use their saved
 * profile (Settings > Printers), else the size their roll's RFID tag matches.
 */
import { useMemo } from "react";
import {
  labelPixels,
  matchRoll,
  mediaKindById,
  printerFor,
  sizesFor,
  usableSizes,
  type MediaKind,
  type PrintTaskName,
  type LabelPrinter,
  type PrinterSnapshot,
} from "@labebal/core";
import { presetDensity } from "../labels/calibration";
import type { PrintContext } from "../labels/print";
import { printers, usePrinters } from "../labels/printer";
import { useLabelStore, type PrintSettings } from "../labels/store";
import { usePrinterStore, type SavedPrinter } from "./store";

import { configuredPrinter, printerKey, shortModel, type PrinterState } from "./setup";
export { printerKey, shortModel };

export interface PrinterTarget {
  /** Connection id. */
  id: string;
  key: string | null;
  name: string;
  primary: boolean;
  connection: LabelPrinter;
  snapshot: PrinterSnapshot;
  ctx: PrintContext;
  mediaKind: MediaKind;
  /** Why this label type (for tooltips). */
  mediaSource: "printer" | "model" | "auto";
  printTask?: PrintTaskName;
  profile?: SavedPrinter;
  /** Printable area, mm (routing). */
  area: { w: number; h: number };
}

export function resolveTarget(snapshot: PrinterSnapshot, connection: LabelPrinter, primary: boolean, settings: PrintSettings, ps: PrinterState): PrinterTarget | null {
  if (!snapshot.connected) return null;
  const key = printerKey(snapshot);
  const profile = key ? ps.profiles[key] : undefined;
  let s: PrintSettings;
  if (primary || !snapshot.model) {
    s = settings;
  } else {
    const model = snapshot.model;
    const sizes = usableSizes(model);
    const match = snapshot.roll ? matchRoll(snapshot.roll, printerFor(model), settings.learnedRolls) : null;
    const sizeId = [match?.sure ? match.sizeId : undefined, profile?.sizeId, match?.sizeId].find((id) => id && sizes.some((z) => z.id === id)) ?? (model === settings.printer ? settings.sizeId : sizes[0]?.id ?? "");
    const material = (match?.sure ? match.materialId : undefined) ?? profile?.material ?? match?.materialId ?? (model === settings.printer ? settings.material : "white");
    s = { ...settings, printer: model, sizeId, material, density: model === settings.printer && material === settings.material ? settings.density : presetDensity(settings, model, material) };
  }
  const printer = printerFor(s.printer);
  const size = usableSizes(printer.model).find((z) => z.id === s.sizeId) ?? sizesFor(printer.model)[0];
  const setup = printerSetup(snapshot, { settings: s, printer, size }, ps);
  const px = labelPixels(size, printer);
  return {
    id: connection.id,
    key,
    name: profile?.name || shortModel(snapshot.model),
    primary,
    connection,
    snapshot,
    ...setup,
    area: { w: px.w / px.dpmm - 2 * s.marginMm, h: px.h / px.dpmm - 2 * s.marginMm },
  };
}

export function printerSetup(snapshot: PrinterSnapshot, ctx: PrintContext, ps: PrinterState = usePrinterStore.getState()) {
  return configuredPrinter(snapshot, ctx, ps);
}

/** Targets for all connected printers (first printer first). */
export function usePrinterTargets(): PrinterTarget[] {
  const list = usePrinters();
  const settings = useLabelStore((s) => s.settings);
  const models = usePrinterStore((s) => s.models);
  const profiles = usePrinterStore((s) => s.profiles);
  return useMemo(
    () => list.map((p, i) => resolveTarget(p, p.connection, i === 0, settings, { models, profiles })).filter((t): t is PrinterTarget => !!t),
    [list, settings, models, profiles],
  );
}

/** Non-React: target for one connection (print pipeline). */
export function targetForConnection(connection: LabelPrinter, settings: PrintSettings): PrinterTarget | null {
  return resolveTarget(connection.getSnapshot(), connection, connection === printers.primary, settings, usePrinterStore.getState());
}

export const mediaKindLabel = (k: MediaKind) => mediaKindById(k).name;
