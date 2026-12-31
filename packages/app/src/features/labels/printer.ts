"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BUILTIN_FONTS, PhomemoPrinter, PrinterConnection, PrinterRegistry, disconnectedSnapshot, loadFonts, transportsSupported, type LabelPrinter, type PrinterSnapshot } from "@labebal/core";
import { uploadedFontsReady } from "../fonts/fonts-client";

/** All printers of this browser tab. The first one always exists (single-printer screens use it). */
export const printers = typeof window !== "undefined" ? new PrinterRegistry() : (null as unknown as PrinterRegistry);

const noop = () => () => {};
// Assume support on the server so the first render doesn't flash a warning.
const serverSupport = { bluetooth: true, serial: false };
const clientSupport = typeof window !== "undefined" ? transportsSupported() : serverSupport;

const serverSnapshot: PrinterSnapshot = disconnectedSnapshot("p1");
const serverList: PrinterSnapshot[] = [serverSnapshot];

/** The first printer's state (the first slot can change: a Brother or network printer takes it when free). */
export function usePrinter() {
  const list = useSyncExternalStore(printers?.subscribe ?? noop, printers?.getSnapshot ?? (() => serverList), () => serverList);
  const state = list[0] ?? serverSnapshot;
  const supported = useSyncExternalStore(noop, () => clientSupport, () => serverSupport);
  return { ...state, supported, connection: (printers?.primary ?? null) as LabelPrinter };
}

/** Every printer slot (connected or not), with its connection. */
export function usePrinters() {
  const list = useSyncExternalStore(printers?.subscribe ?? noop, printers?.getSnapshot ?? (() => serverList), () => serverList);
  return useMemo(() => list.map((s) => ({ ...s, connection: printers?.get(s.id) as LabelPrinter })), [list]);
}

/** Register the new printer only after pairing succeeds. */
export async function connectAnotherPrinter(link: "bluetooth" | "serial" | "phomemo") {
  // A dropped Phomemo or Brother link can leave its driver in the first slot.
  // Always use the driver the user picked, even when replacing a free slot.
  const device = link === "phomemo" ? new PhomemoPrinter(printers.nextId()) : new PrinterConnection(printers.nextId());
  try {
    await device.connect(link === "phomemo" ? "bluetooth" : link);
    const snapshot = device.getSnapshot();
    if (snapshot.connected) return printers.use(device);
    if (snapshot.error && !/cancel|no device selected/i.test(snapshot.error)) throw new Error(snapshot.error);
  } catch (error) {
    await device.disconnect();
    if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
  }
  return null;
}

/** Load label fonts once; re-renders when ready. */
let fontsPromise: Promise<void> | null = null;
export function useFontsReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    fontsPromise ??= Promise.all([loadFonts(BUILTIN_FONTS.map((f) => f.family)), uploadedFontsReady()]).then(() => undefined);
    void fontsPromise.then(() => setReady(true));
  }, []);
  return ready;
}
