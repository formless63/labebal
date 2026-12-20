"use client";
/**
 * Settings stay in localStorage. Queue lines and stopped jobs are scoped to
 * the verified operator in IndexedDB.
 *
 * Exception: `customSizes`, `customMaterials`, `customRibbons`, `learnedRolls` and `densityPresets` are team
 * settings. They are kept here as the working copy and synced with the server
 * by features/settings/sync.tsx.
 */
import { toast } from "sonner";
import { canPrint, getScope, getSession, subscribeScope } from "../auth/session";
import { useRunStore } from "./print-recovery";
import { designStamp } from "./print-stamp";
import { readStation, saveQueue } from "./print-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { PRINTERS, allMaterials, allRibbons, findPrinter, setCustomSizes, setCustomSwatches, sizesFor, usableSizes, type Label, type Library, type Collation, type LabelSize, type Swatch } from "@labebal/core";
import { presetDensity, type CalibrationSettings } from "./calibration";

export interface QueueItem {
  id: string;
  labelId: string;
  requestId?: string;
  snapshot?: Label;
  design?: string;
  labelStamp?: string;
  source?: string;
  qty: number;
  /** Unticked: left out of "Print" (kept in the queue). */
  off?: boolean;
  /** Printer chosen by hand (saved printer key, see features/printers/targets.ts); unset = automatic. */
  printerKey?: string;
}

export interface PrintSettings extends CalibrationSettings {
  printer: string;
  sizeId: string;
  material: string;
  ribbon: string;
  density: number;
  marginMm: number;
  /** Global flip on top of each label's own invert setting. */
  invertAll: boolean;
  /** Order of multiple copies (queue print): "grouped" 1,1,2,2 (default) or "collated" 1,2,1,2. */
  collation?: Collation;
  /** Label sizes added by the user (other suppliers' rolls). */
  customSizes?: LabelSize[];
  /** Stock and ribbons added by the user (Settings > Stock and ribbons). */
  customMaterials?: Swatch[];
  customRibbons?: Swatch[];
  /** Team values for {{team:name}} (Settings > Team values; shared with the team). */
  teamValues?: Record<string, string>;
  /** Team default stock and ribbon (Settings > Stock and ribbons; shared with the team). */
  defaultMaterial?: string;
  defaultRibbon?: string;
  /** What opens first for everyone (Settings > Printers > Start page; shared with the team). Unset = Print. */
  startPage?: string;
  /** This browser picked its stock / ribbon in the toolbar, so the team default no longer replaces them. */
  ownSwatch?: boolean;
}

/** The built-in stock and ribbon before team defaults existed. */
const BUILT_IN_SWATCH = { material: "white", ribbon: "black" };

/** For settings saved before team defaults: only a changed stock / ribbon counts as this browser's own pick. */
export const pickedOwnSwatch = (s: Pick<PrintSettings, "material" | "ribbon">) => s.material !== BUILT_IN_SWATCH.material || s.ribbon !== BUILT_IN_SWATCH.ribbon;

type QueueLibrary = Pick<Library, "labels" | "templates">;
type QueueSnapshot = { snapshot: Label; design: string };

function queueLines(entries: string[] | QueueSnapshot[], source: string, lib?: QueueLibrary): QueueItem[] {
  const labels = new Map(lib?.labels.map((l) => [l.id, l]));
  const templates = new Map(lib?.templates.map((t) => [t.id, t]));
  const designs = new Map<string, string>();
  return entries.map((entry) => {
    const line = { id: crypto.randomUUID(), source, qty: 1 };
    if (typeof entry !== "string") return { ...line, labelId: entry.snapshot.id, ...entry };
    const label = labels.get(entry);
    const template = label && templates.get(label.templateId);
    if (!label || !template) return { ...line, labelId: entry };
    if (!designs.has(template.id)) designs.set(template.id, designStamp(template));
    return { ...line, labelId: entry, labelStamp: designStamp(label), design: designs.get(template.id) };
  });
}

interface State {
  settings: PrintSettings;
  queue: QueueItem[];
  queueReady: boolean;
  legacyCount: number;
  selectedLabelId: string | null;
  setSettings: (p: Partial<PrintSettings>) => void;
  setPrinter: (model: string) => void;
  /**
   * Set the team default stock / ribbon (a missing key is left as is,
   * undefined clears it). A browser
   * that hasn't picked its own switches to it; `follow` makes this browser
   * follow the team default again.
   */
  setTeamSwatch: (d: { material?: string; ribbon?: string }, follow?: boolean) => void;
  select: (id: string | null) => void;
  enqueue: (labelId: string, qty?: number, lib?: QueueLibrary) => void;
  enqueueMany: (entries: string[] | QueueSnapshot[], source?: string, lib?: QueueLibrary) => Promise<void>;
  enqueueLine: (line: QueueItem) => Promise<void>;
  setQty: (id: string, qty: number) => void;
  updateItem: (id: string, patch: Partial<Pick<QueueItem, "off" | "printerKey">>) => void;
  setAllTicked: (on: boolean) => void;
  removeFromQueue: (id: string) => void;
  removeItems: (ids: string[]) => void;
  clearQueue: () => void;
}

const defaultSize = (model: string) => (model === "N1" ? "n1-14x30" : sizesFor(model)[0]?.id ?? "");

export const useLabelStore = create<State>()(
  persist(
    (set, get) => ({
      settings: {
        printer: "N1",
        sizeId: "n1-14x30",
        ...BUILT_IN_SWATCH,
        density: PRINTERS[0].densityDefault,
        marginMm: 0.5,
        invertAll: false,
        ownSwatch: false,
      },
      queue: [],
      queueReady: false,
      legacyCount: 0,
      selectedLabelId: null,
      setSettings: (p) => {
        const s = { ...get().settings, ...p };
        // Picking a stock applies its darkness preset unless darkness is set in the same call.
        if (p.material && p.material !== get().settings.material && p.density === undefined) s.density = presetDensity(s, s.printer, s.material);
        set({ settings: s });
      },
      setPrinter: (model) => {
        const s = get().settings;
        if (s.printer === model) return;
        const p = findPrinter(model);
        if (!p) return;
        const keepSize = usableSizes(model).some((z) => z.id === s.sizeId);
        set({ settings: { ...s, printer: model, density: presetDensity(s, model, s.material), sizeId: keepSize ? s.sizeId : defaultSize(model) } });
      },
      setTeamSwatch: (d, follow) => {
        const s = get().settings;
        const defaults = { defaultMaterial: "material" in d ? d.material : s.defaultMaterial, defaultRibbon: "ribbon" in d ? d.ribbon : s.defaultRibbon };
        const own = follow ? false : s.ownSwatch;
        const apply = own ? {} : {
          ...(defaults.defaultMaterial && allMaterials().some((m) => m.id === defaults.defaultMaterial) && { material: defaults.defaultMaterial }),
          ...(defaults.defaultRibbon && allRibbons().some((r) => r.id === defaults.defaultRibbon) && { ribbon: defaults.defaultRibbon }),
        };
        get().setSettings({ ...defaults, ...apply, ownSwatch: own });
      },
      select: (id) => set({ selectedLabelId: id }),
      // New lines always get new identities. Completing an older run may
      // remove only the lines captured when that run started.
      enqueue: (labelId, qty = 1, lib) => {
        const [line] = queueLines([labelId], "Library", lib);
        set({ queue: [...get().queue, { ...line, qty }] });
      },
      enqueueMany: async (entries, source = "Dataset", lib) => {
        const scope = owner;
        const lines = queueLines(entries, source, lib);
        await stationReady;
        if (!scope || scope !== owner || !get().queueReady) throw new Error("Sign in to use the print queue.");
        set({ queue: [...get().queue, ...lines] });
        await pending;
      },
      enqueueLine: async (line) => {
        await stationReady;
        if (!get().queueReady) throw new Error("Sign in to use the print queue.");
        if (!get().queue.some((q) => q.id === line.id)) set({ queue: [...get().queue, line] });
        await pending;
      },
      setQty: (id, qty) => set({ queue: get().queue.map((i) => (i.id === id ? { ...i, qty: Math.max(0, qty) } : i)) }),
      updateItem: (id, patch) => set({ queue: get().queue.map((i) => (i.id === id ? { ...i, ...patch } : i)) }),
      setAllTicked: (on) => set({ queue: get().queue.map((i) => ({ ...i, off: !on })) }),
      removeFromQueue: (id) => set({ queue: get().queue.filter((i) => i.id !== id) }),
      removeItems: (ids) => {
        const done = new Set(ids);
        set({ queue: get().queue.filter((i) => !done.has(i.id)) });
      },
      clearQueue: () => set({ queue: [] }),
    }),
    {
      name: "labebal:labels",
      partialize: (s) => ({ settings: s.settings }),
      merge: (saved, current) => {
        const old = saved as Partial<State> | undefined;
        // Unscoped legacy lines have no operator identity. Keep a separate copy
        // without exposing another operator's values in the active queue.
        if (old?.queue?.length) localStorage.setItem("labebal:legacy-queue", JSON.stringify(old.queue));
        const settings = old?.settings ?? current.settings;
        if (settings.ownSwatch === undefined) settings.ownSwatch = pickedOwnSwatch(settings);
        return { ...current, settings };
      },
    },
  ),
);

// Custom sizes, stock and ribbons take part in every lookup (core keeps the lists).
{
  const s = useLabelStore.getState().settings;
  setCustomSizes(s.customSizes ?? []);
  setCustomSwatches({ materials: s.customMaterials ?? [], ribbons: s.customRibbons ?? [] });
}
useLabelStore.subscribe((st, prev) => {
  if (st.settings.customSizes !== prev.settings.customSizes) setCustomSizes(st.settings.customSizes ?? []);
  if (st.settings.customMaterials !== prev.settings.customMaterials || st.settings.customRibbons !== prev.settings.customRibbons)
    setCustomSwatches({ materials: st.settings.customMaterials ?? [], ribbons: st.settings.customRibbons ?? [] });
});

let owner: string | null = null;
let stationReady = Promise.resolve();
let pending = Promise.resolve();

function syncStation() {
  const scope = canPrint() ? getScope() : null;
  if (scope === owner) return;
  owner = scope;
  useRunStore.setState({ stopped: [] });
  useLabelStore.setState({ queue: [], queueReady: false, selectedLabelId: null, legacyCount: 0 });
  if (!scope) return;
  stationReady = readStation(scope).then(({ queue, stopped }) => {
    if (scope !== owner) return;
    useRunStore.setState({ stopped });
    const arrivals = useLabelStore.getState().queue;
    const selectedLabelId = localStorage.getItem("labebal:selected:" + scope);
    useLabelStore.setState({ queue: [...queue, ...arrivals], queueReady: true, selectedLabelId, legacyCount: legacy().length });
    pending = arrivals.length ? saveQueue(scope, [], arrivals) : Promise.resolve();
  }).catch((e) => {
    toast.error("Could not restore the print queue.", { duration: Infinity, description: String(e) });
  });
}

useLabelStore.subscribe((state, prev) => {
  if (owner && state.queueReady && prev.queueReady && state.selectedLabelId !== prev.selectedLabelId) {
    if (state.selectedLabelId) localStorage.setItem("labebal:selected:" + owner, state.selectedLabelId);
    else localStorage.removeItem("labebal:selected:" + owner);
  }
  if (state.queue === prev.queue || !prev.queueReady || !state.queueReady || !owner) return;
  pending = saveQueue(owner, prev.queue, state.queue);
  void pending.catch((e) => toast.error("Queue changes are unsaved. Keep this tab open.", { duration: Infinity, description: String(e) }));
});

if (typeof window !== "undefined") {
  subscribeScope(syncStation);
  syncStation();
}

export async function queueSaved(scope: string) {
  await stationReady;
  await pending;
  if (scope !== owner || !useLabelStore.getState().queueReady) throw new Error("Print queue unavailable. Check sign-in and local storage.");
}

function legacy(): QueueItem[] {
  const session = getSession();
  if (!session || (session.enabled && session.role !== "admin")) return [];
  try {
    const rows = JSON.parse(localStorage.getItem("labebal:legacy-queue") ?? "[]");
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}

export async function restoreLegacy() {
  const scope = getScope();
  if (!scope || !canPrint() || !useLabelStore.getState().queueReady) throw new Error("Sign in to restore this queue.");
  const { queue } = useLabelStore.getState();
  const ids = new Set(queue.map((q) => q.id));
  const recovered = legacy().filter((q) => !ids.has(q.id)).map((q) => ({ ...q, off: true, source: "Recovered" }));
  useLabelStore.setState({ queue: [...queue, ...recovered] });
  await queueSaved(scope);
  localStorage.removeItem("labebal:legacy-queue");
  useLabelStore.setState({ legacyCount: 0 });
}
