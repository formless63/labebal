"use client";
import { useEffect, useRef } from "react";
import {
  allMaterials, findPrinter, matchRoll, sizeFits, tapeWidthMm, thermalFor, usableSizes,
  type PrinterSnapshot, type RollInfo,
} from "@labebal/core";
import { useLabelStore } from "../labels/store";
import { presetDensity } from "../labels/calibration";
import { printerKey } from "./setup";
import { usePrinterStore } from "./store";

export const canLearn = (roll: RollInfo) => /^[\w.-]{1,64}$/.test(roll.barcode);

export function forgetRoll(roll: RollInfo) {
  const store = useLabelStore.getState();
  const learnedRolls = { ...store.settings.learnedRolls };
  delete learnedRolls[roll.barcode];
  store.setSettings({ learnedRolls });
}

export function selectRoll(p: PrinterSnapshot, primary: boolean, sizeId: string, material: string, remember: boolean) {
  const printer = findPrinter(p.model);
  if (!p.connected || !printer || p.busy) throw new Error("Connect an idle printer.");
  const size = usableSizes(printer.model).find((s) => s.id === sizeId);
  const width = p.media?.widthMm ?? p.roll?.widthMm;
  if (!size || !sizeFits(size, printer) || (width && Math.abs(width - tapeWidthMm(size)) >= 0.6))
    throw new Error("Select a size that matches the loaded roll.");
  if (!allMaterials().some((m) => m.id === material)) throw new Error("Select an available stock.");
  const thermal = thermalFor(printer, material, p.live?.thermal);
  if (thermal.problem) throw new Error(thermal.problem);
  const store = useLabelStore.getState();
  const key = printerKey(p);
  const model = printer.model;
  const settings = store.settings;
  const roll = p.roll;
  const learned = remember && roll && canLearn(roll)
    ? { learnedRolls: { ...settings.learnedRolls, [roll.barcode]: { sizeId, materialId: material } } } : {};
  const selection = primary ? {
    printer: model, sizeId, material, density: presetDensity(settings, model, material),
    ...(p.media?.ribbonId && { ribbon: p.media.ribbonId }),
    ...(!thermal.ribbon && { ribbon: "black" }),
  } : {};
  store.setSettings({ ...selection, ...learned });
  if (key && remember) usePrinterStore.getState().saveProfile(key, { model, sizeId, material });
}

/** Apply only confirmed tag matches, once per loaded roll. A heartbeat, a usage
 * increment or a manual darkness adjustment must not reset the toolbar. */
export function useDetectedRoll(p: PrinterSnapshot) {
  const applied = useRef("");
  const learned = useLabelStore((s) => s.settings.learnedRolls);
  const custom = useLabelStore((s) => s.settings.customSizes);
  const stock = useLabelStore((s) => s.settings.customMaterials);
  const { roll, model, connected, busy } = p;
  useEffect(() => {
    const printer = findPrinter(model);
    if (!connected || !printer || !roll) {
      applied.current = "";
      return;
    }
    if (busy) return;
    const match = matchRoll(roll, printer, learned);
    if (!match?.sure) {
      applied.current = "";
      return;
    }
    const id = JSON.stringify([printerKey(p), model, roll.serial, roll.barcode, match.sizeId, match.materialId]);
    if (applied.current === id) return;
    const material = match.materialId || (printer.thermal === "direct" ? "white-dt" : "white");
    try {
      selectRoll(p, true, match.sizeId, material, false);
      applied.current = id;
    } catch {
      // A deleted stock or a changed printer needs a fresh operator choice.
    }
  }, [connected, model, busy, roll, learned, custom, stock]);
}
