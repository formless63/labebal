import {
  askedFields, findPrinter, matchRoll, needsPerCopyRender, resolveTemplate, setCustomSizes,
  setCustomSwatches, setExtraPrinters, setLibraryParts, setTeamValues, sha256Hex, sizeFits,
  stableJson, thermalFor, tokensUsed, usableSizes, type PrinterSnapshot,
} from "@labebal/core";
import { presetDensity } from "../labels/calibration";
import { freezePage, type FrozenCopy } from "../labels/print-page";
import { netProfile } from "../netprinters/transport";
import { configuredPrinter, printerKey, type PrinterState } from "../printers/setup";
import { mapToShared } from "../settings/model";
import { hardwareIssue } from "../station/hardware";
import type { StationView } from "./model";

/** Replace all rendering inputs together when the server changes the board. */
export function applyView(view: StationView) {
  const shared = mapToShared(Object.fromEntries(view.shared.map((e) => [e.key, e.value])));
  setCustomSizes(shared.customSizes);
  setCustomSwatches({ materials: shared.customMaterials, ribbons: shared.customRibbons });
  setTeamValues(shared.teamValues);
  setExtraPrinters(view.np ? [netProfile(view.np)] : []);
  setLibraryParts({ styles: view.library.styles ?? [], components: view.library.components ?? [] });
  const printers: PrinterState = {
    models: shared.models as PrinterState["models"],
    profiles: shared.profiles as PrinterState["profiles"],
    shared: Object.fromEntries(view.calibrations.map((c) => ["sn:" + c.serial, c])),
  };
  return { view, shared, printers };
}

/** Ignore heartbeat timestamps and usage counters. Neither changes the dots. */
export function deviceKey(s: PrinterSnapshot) {
  return stableJson({
    model: s.model, key: printerKey(s), media: s.media, thermal: s.live?.thermal,
    roll: s.roll && [s.roll.serial, s.roll.barcode, s.roll.type, s.roll.totalDots, s.roll.gapDots, s.roll.ribbon?.serial, s.roll.ribbon?.barcode],
  });
}

export interface Tile {
  setup: ReturnType<typeof configuredPrinter>;
  qty: number;
  device: string;
  dynamic: boolean;
  render: () => Promise<FrozenCopy>;
}

export function planTile(config: ReturnType<typeof applyView>, snapshot: PrinterSnapshot, index: number): Tile {
  const { view, shared, printers } = config;
  const { labelId, sizeId, qty } = view.board.tiles[index];
  const label = view.library.labels.find((l) => l.id === labelId);
  const template = label && view.library.templates.find((t) => t.id === label.templateId);
  if (!label || !template) throw new Error("Update the missing label or template on this board.");
  const t = resolveTemplate(template);
  if (askedFields(t).length) throw new Error("Open this label in the workspace to answer its print questions.");
  if (needsPerCopyRender(t, label)) throw new Error("Use the workspace to proof numbered copies.");
  const printer = findPrinter(snapshot.model);
  if (!printer) throw new Error("Connect a supported printer.");
  const size = usableSizes(printer.model).find((s) => s.id === sizeId);
  if (!size || !sizeFits(size, printer)) throw new Error("Choose a size that fits this printer.");
  const key = printerKey(snapshot);
  const profile = key && printers.profiles[key];
  const roll = snapshot.roll && matchRoll(snapshot.roll, printer, shared.learnedRolls);
  if (!roll && !snapshot.media && profile && profile.sizeId && profile.sizeId !== sizeId)
    throw new Error("Load " + size.name + " and update this printer’s saved size.");
  const material = snapshot.media?.materialId || roll?.materialId || (profile && profile.material) || "white";
  const setup = configuredPrinter(snapshot, {
    printer, size,
    settings: {
      printer: printer.model, sizeId, material, ribbon: snapshot.media?.ribbonId ?? "black",
      density: presetDensity(shared, printer.model, material), marginMm: 0.5, invertAll: false,
      learnedRolls: shared.learnedRolls,
    },
  }, printers);
  const dynamic = [...tokensUsed(t, label)].some((token) => /^(date|time)([+-]|$)/i.test(token));
  return {
    setup, qty, dynamic, device: deviceKey(snapshot),
    async render() {
      const revision = await sha256Hex(stableJson(t));
      const { snapshot: page, issues } = await freezePage(t, { label, qty }, setup.ctx,
        { now: new Date(), labelId, copy: 1, copies: qty, seq: 1 }, revision);
      if (issues.length) throw new Error(issues[0] + " Review the proof in the workspace.");
      return page;
    },
  };
}

export function tileIssue(tile: Tile, current: PrinterSnapshot) {
  if (!current.connected || deviceKey(current) !== tile.device) return "Printer or roll changed. Wait for the new preview.";
  if (globalThis.navigator?.onLine === false) return "Reconnect to the server.";
  const { ctx } = tile.setup;
  return hardwareIssue(current, ctx, true) ?? thermalFor(ctx.printer, ctx.settings.material, current.live?.thermal).problem ?? null;
}
