import { matchRoll, thermalFor, type PrinterSnapshot } from "@labebal/core";
import type { PrintContext } from "../labels/print";

export function hardwareIssue(p: PrinterSnapshot, ctx: PrintContext, online: boolean) {
  if (ctx.printer.family === "zpl" && !online) return "Network printing requires a connection.";
  if (p.model && p.model !== ctx.printer.model) return "Select the connected printer.";
  if (p.busy) return "Printing…";
  if (p.live?.problem) return p.live.problem;
  if (p.live?.paused || p.paused) return "Resume the printer.";
  if (p.live?.lidClosed === false) return "Close the printer lid.";
  if (p.live?.paperInserted === false) return "Load a roll.";
  if (p.live?.ribbonInserted === false && thermalFor(ctx.printer, ctx.settings.material, p.live.thermal).ribbon) return "Load a ribbon.";
  const match = p.roll && matchRoll(p.roll, ctx.printer, ctx.settings.learnedRolls);
  if ((match && match.sizeId !== ctx.size.id) || (p.media && Math.abs(p.media.widthMm - ctx.size.heightMm) >= 0.6))
    return `Load ${ctx.size.name} or change the size.`;
  if (ctx.settings.sizeId !== ctx.size.id) return "Select an available size.";
  return null;
}
