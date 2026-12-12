import type { Library } from "@labebal/core";
import type { Board } from "../boards/api";
import type { NetPrinter } from "../netprinters/api";
import type { SettingEntry } from "../settings/model";
import type { PrinterCalibration } from "../../server/printers";

export interface Station {
  id: string;
  name: string;
  boardId: string;
  /** Network printer ID, or "local" for the paired browser device. */
  printerId: string;
  enabled: boolean;
  columns: number;
  revision: string;
  refresh: number;
  lastSeen?: string | null;
  busy?: boolean;
  uncertain?: boolean;
  pending?: { labelId: string; qty: number; claimedAt: string; printerId: string; printed: number };
}

export interface StationView {
  offer?: import("../automation/model").Offer;
  station: Station;
  board: Board;
  library: Library;
  publicUrl: string | null;
  np: NetPrinter | null;
  shared: SettingEntry[];
  calibrations: PrinterCalibration[];
  /** Opaque user, role and font registry generation. */
  session: string;
  /** Uploaded image and icon generation, independent of printer pairing. */
  artwork: string;
  version: string;
}
