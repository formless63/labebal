/** Device information and status, independent of the workspace settings stores. */
import type { PrinterProfile } from "@labebal/core";
import { apiRoot } from "../../lib/base";

export interface NetPrinter {
  id: string;
  name: string;
  host: string;
  port: number;
  language: "zpl";
  model: string;
  dpi: number;
  headDots: number;
  thermal: "direct" | "transfer" | "both";
  updatedAt: string;
  updatedBy: string;
}

export interface NetPrinterDetection {
  model: string;
  firmware: string;
  dpi: number;
  headDots: number;
  printWidth?: number;
  method?: "direct" | "transfer";
  mediaType?: string;
  darkness?: number;
}

export interface NetPrinterStatus {
  reachable: boolean;
  error?: string;
  paperOut?: boolean;
  paused?: boolean;
  headOpen?: boolean;
  ribbonOut?: boolean;
  overTemp?: boolean;
  underTemp?: boolean;
  thermalTransfer?: boolean;
  remaining?: number;
  queued?: number;
  problem?: string;
}

export const netModel = (id: string) => `zpl:${id}`;
export const netIdOfModel = (model: string | null | undefined) => (model?.startsWith("zpl:") ? model.slice(4) : null);

export const fetchNetStatus = (id: string) =>
  fetch(`${apiRoot()}/netprinters/${encodeURIComponent(id)}/status`, { cache: "no-store", signal: AbortSignal.timeout(10000) }).then(async (r) => (await r.json()) as NetPrinterStatus);

/** A network printer as a printer profile (model "zpl:<id>"), so pickers, sizes and rendering treat it like any printer. */
export function netProfile(p: NetPrinter): PrinterProfile {
  const dpmm = p.dpi / 25.4;
  return {
    model: netModel(p.id),
    name: p.name,
    dpi: p.dpi,
    headDots: p.headDots,
    direction: "top",
    // Darkness relative to the printer's own setting (^MD).
    densityMin: -15,
    densityMax: 15,
    densityDefault: 0,
    densityRelative: true,
    maxTapeMm: Math.floor((p.headDots / dpmm) * 10) / 10 + 2,
    family: "zpl",
    thermal: p.thermal,
    custom: true,
  };
}
