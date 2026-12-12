"use client";
import { create } from "zustand";
import type { Prepared } from "./print-jobs";
import type { PrintOptions, PrintContext, PrintOutcome } from "./print";

/** A run that was cancelled or failed; persisted before printer handoff. */
export interface StoppedRun {
  id: string;
  /** Connection id it ran on. */
  printerId: string;
  /** Physical printer (serial), to find it again after reconnecting. */
  printerKey?: string | null;
  printerName: string;
  plan: Prepared;
  ctx: PrintContext;
  opts: Pick<PrintOptions, "collation" | "range" | "seqStart" | "source" | "printValues">;
  outcome: PrintOutcome;
  /** Queue entries the run came from (removed from the queue once it completes). */
  queueIds?: string[];
}

interface RunState {
  stopped: StoppedRun[];
  add: (r: StoppedRun) => void;
  dismiss: (id: string) => void;
}

export const useRunStore = create<RunState>()((set, get) => ({
  stopped: [],
  add: (r) => set({ stopped: [r, ...get().stopped.filter((x) => x.id !== r.id)] }),
  dismiss: (id) => set({ stopped: get().stopped.filter((x) => x.id !== id) }),
}));
