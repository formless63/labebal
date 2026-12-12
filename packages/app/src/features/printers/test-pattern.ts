import {
  feedOf, labelPixels, mediaKindById, renderTestPattern, sizeFits, thermalFor,
  type LabelPrinter, type LabelSize, type PrinterProfile, type PrintTaskName,
} from "@labebal/core";
import { canPrint } from "../auth/session";
import { feedPadding, padCanvas, shiftCanvas, type Offset } from "../labels/calibration";
import type { PrintContext } from "../labels/print";
import { hardwareIssue } from "../station/hardware";
import { printerSetup } from "./targets";

export function alignmentPattern(printer: PrinterProfile, size: LabelSize, off: Offset, density: number) {
  const f = feedPadding(feedOf(size), off.x, off.y);
  const fmt = (n: number) => (n >= 0 ? "+" + n : String(n));
  const model = printer.family === "zpl" ? "ZPL" : printer.model === "M2_H" ? "M2" : printer.model;
  const caption = model + " D" + density + " " + fmt(off.x) + "/" + fmt(off.y);
  const base = renderTestPattern({ ...labelPixels(size, printer), caption });
  return padCanvas(f.dx || f.dy ? shiftCanvas(base, f.dx, f.dy) : base, f.padLeft, f.padTop);
}

/** Diagnostic output, with the same device, media and access checks as a label. */
export async function printAlignment(connection: LabelPrinter, ctx: PrintContext, off: Offset, task?: PrintTaskName) {
  const p = connection.getSnapshot();
  const { printer, size, settings } = ctx;
  if (!canPrint()) throw new Error("Sign in with print access.");
  if (!p.connected || p.model !== printer.model || !sizeFits(size, printer)) throw new Error("Check printer and label size.");
  const thermal = thermalFor(printer, settings.material, p.live?.thermal);
  const issue = hardwareIssue(p, ctx, navigator.onLine) || thermal.problem;
  if (issue) throw new Error(issue);
  const { mediaKind, printTask } = printerSetup(p, ctx);
  const density = settings.density;
  if (density < printer.densityMin || density > printer.densityMax) throw new Error("Check darkness for this printer.");
  const canvas = alignmentPattern(printer, size, off, density);
  const result = await connection.print([{ canvas, qty: 1, name: "Test pattern D" + density }], {
    density, direction: feedOf(size), mediaKind, thermal: thermal.kind, labelType: mediaKindById(mediaKind).labelType,
    printTask: task ?? printTask, label: { widthMm: size.widthMm, heightMm: size.heightMm, gapMm: size.gapMm },
  });
  if (result.uncertain) throw new Error("Test print unconfirmed. Check the printer before trying again.");
  if (result.printed !== 1 || result.status !== "done") throw new Error(result.error || "Test print stopped.");
}
