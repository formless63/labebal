"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  BrotherPtPrinter, PhomemoPrinter, PrinterConnection, clearArtwork, disconnectedSnapshot, findPrinter, setTransientAssets,
  setLabelUrlBase, transportsSupported, type LabelPrinter, type Transport,
} from "@labebal/core";
import { appBase } from "../../lib/base";
import { useFontsReady } from "../labels/printer";
import type { FrozenCopy } from "../labels/print-page";
import { NetworkZplPrinter } from "../netprinters/driver";
import type { StationView } from "./model";
import { applyView, deviceKey, planTile, tileIssue, type Tile } from "./print-plan";
import { sendTap } from "./print-tap";

type LocalLink = Transport | "brother" | "phomemo";
type Entry = { tile?: Tile; page?: FrozenCopy; issue?: string };
const disconnected = disconnectedSnapshot("station");
const empty = () => disconnected;
const noop = () => () => {};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function localLinks() {
  const { bluetooth, serial } = transportsSupported();
  const links: LocalLink[] = [];
  if (bluetooth) links.push("bluetooth", "phomemo");
  if (serial) links.push("serial", "brother");
  return links;
}

/** One live connection for this screen. Never populate the workspace registry or stores. */
export function useStationPrinter(view: StationView | null) {
  const [config, setConfig] = useState<ReturnType<typeof applyView> | null>(null);
  useLayoutEffect(() => {
    setTransientAssets(true);
    return () => {
      clearArtwork();
      setTransientAssets(false);
    };
  }, []);
  useLayoutEffect(() => clearArtwork(), [view?.artwork]);
  useLayoutEffect(() => {
    if (view) setLabelUrlBase(view.publicUrl || location.origin + appBase());
    setConfig(view ? applyView(view) : null);
  }, [view]);

  const [local, setLocal] = useState<LabelPrinter | null>(null);
  const [pairing, setPairing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const active = useRef(false);
  const localMode = view?.station.printerId === "local";
  const np = view?.np;
  const network = useMemo(() => np && new NetworkZplPrinter("station", np), [np?.id, np?.updatedAt]);
  const printer = localMode ? local : network;
  const snapshot = useSyncExternalStore(printer?.subscribe ?? noop, printer?.getSnapshot ?? empty, empty);
  const transports = localLinks();

  useEffect(() => () => { void local?.disconnect(); }, [local]);
  useEffect(() => {
    if (view && !localMode) setLocal(null);
  }, [view, localMode]);

  async function pair(transport = transports[0]) {
    if (active.current || !transports.includes(transport)) throw new Error("Choose an available printer connection.");
    active.current = true;
    setPairing(true);
    const next = transport === "brother" ? new BrotherPtPrinter("station") : transport === "phomemo" ? new PhomemoPrinter("station") : new PrinterConnection("station");
    try {
      await next.connect(transport === "brother" ? "serial" : transport === "phomemo" ? "bluetooth" : transport);
      const s = next.getSnapshot();
      if (!s.connected || !findPrinter(s.model)) throw new Error(s.error || "Choose a supported printer.");
      setLocal(next);
    } catch (error) {
      await next.disconnect();
      throw error;
    } finally {
      active.current = false;
      setPairing(false);
    }
  }

  // Niimbot emits heartbeats and roll changes. Poll the other devices while idle,
  // and wait for any in-flight status query before handing over a job.
  const poll = useRef<Promise<boolean> | null>(null);
  const [statusError, setStatusError] = useState("");
  useEffect(() => {
    let stopped = false;
    poll.current = null;
    setStatusError("");
    if (!printer || printer.family === "niimbot" || printer.family === "phomemo") return;
    function refresh() {
      if (!printer || active.current || poll.current || document.hidden) return;
      const connected = printer.getSnapshot().connected;
      if (!connected && printer.family !== "zpl") return;
      const query = connected ? printer.refresh() : printer.connect();
      poll.current = query.then(() => {
        if (!stopped) setStatusError("");
        return !stopped;
      }, (error) => {
        if (!stopped) setStatusError(message(error));
        return false;
      }).finally(() => { if (!stopped) poll.current = null; });
    }
    refresh();
    const timer = setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [printer]);

  const fonts = useFontsReady();
  const key = deviceKey(snapshot);
  const slots = useMemo(() => {
    if (!config || !snapshot.connected || !fonts) return [];
    return config.view.board.tiles.map((_, index): Entry => {
      try { return { tile: planTile(config, snapshot, index) }; }
      catch (error) { return { issue: message(error) }; }
    });
  }, [config, fonts, key, snapshot.connected]);
  const [prepared, setPrepared] = useState<{ slots: Entry[]; entries: Entry[] }>();
  useEffect(() => {
    let stopped = false;
    setPrepared(undefined);
    async function warm() {
      const entries: Entry[] = [];
      let budget = 16_000_000;
      let last = 0;
      for (const entry of slots) {
        if (stopped) return;
        try {
          const page = await entry.tile?.render();
          if (stopped) return;
          // Large boards keep their checks but re-render overflow tiles on demand.
          if (page && !entry.tile?.dynamic && page.dots.length <= budget) {
            budget -= page.dots.length;
            entries.push({ ...entry, page });
          } else entries.push(entry);
        } catch (error) {
          entries.push({ ...entry, issue: message(error) });
        }
        if (stopped) return;
        if (entries.length === slots.length || performance.now() - last > 100) {
          setPrepared({ slots, entries: entries.slice() });
          last = performance.now();
        }
      }
    }
    void warm();
    return () => { stopped = true; };
  }, [slots]);
  const entries = prepared?.slots === slots ? prepared.entries : [];
  const station = view?.station;
  const available = entries.some((entry) => !entry.issue && entry.tile && !tileIssue(entry.tile, snapshot));
  const reason = !view || config?.view !== view ? "Loading station…"
    : !station?.enabled ? "Station paused."
    : station.uncertain ? "Check the last print in Stations."
    : printing || station.busy || snapshot.busy ? "Printing…"
    : pairing ? "Connecting…"
    : localMode && !transports.length ? "Use Chrome or Edge with Bluetooth or Serial over HTTPS."
    : statusError || (!snapshot.connected ? snapshot.error || (localMode ? "Connect a printer." : "Connecting…")
      : !fonts ? "Loading fonts…" : snapshot.live?.problem || (available ? ""
        : entries.length < slots.length ? "Preparing labels…" : "No labels ready."));
  function issue(index: number) {
    const entry = entries[index];
    if (!entry) return slots[index]?.issue ?? (slots[index] ? "Preparing…" : null);
    if (!entry.tile || entry.issue) return entry.issue ?? "Label unavailable.";
    return printing ? null : tileIssue(entry.tile, snapshot);
  }
  async function print(index: number, job?: StationView["offer"]) {
    const entry = entries[index];
    if (active.current) throw new Error("Printer busy.");
    if (!view || !printer || reason || !entry?.tile || entry.issue)
      throw new Error(reason || issue(index) || "Label unavailable.");
    active.current = true;
    setPrinting(true);
    try {
      if (poll.current && !await poll.current) throw new Error("Printer status unavailable. Nothing sent.");
      await sendTap(view, index, entry.tile, entry.page, printer, job);
    } finally {
      active.current = false;
      setPrinting(false);
    }
  }
  return {
    ready: !reason, reason, print, issue, transports, artworkReady: config?.view.artwork === view?.artwork,
    connect: localMode && (!snapshot.connected || statusError) && transports.length && !pairing ? pair : undefined,
    name: np?.name || snapshot.device?.name || findPrinter(snapshot.model)?.name || "Local printer",
    preview: (index: number) => config?.view === view ? slots[index]?.tile?.setup.ctx ?? null : null,
  };
}
