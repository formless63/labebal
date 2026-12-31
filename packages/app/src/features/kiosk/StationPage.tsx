"use client";
import { useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { IconAlertTriangle, IconLoader2, IconMaximize, IconMinimize, IconPrinter, IconReload } from "@tabler/icons-react";
import { toast } from "sonner";
import { DialogHost } from "../../components/dialogs";
import { Logo } from "../../components/logo";
import { Button } from "../../components/ui/button";
import { Toaster } from "../../components/ui/sonner";
import { cn } from "../../lib/utils";
import { FontsProvider } from "../fonts/FontsProvider";
import { useStationPrinter } from "./engine";
import type { StationView } from "./model";
import { StationGrid } from "./StationGrid";
import { useStationView } from "./useStationView";

function ScreenControls() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    let active = true;
    let lock: WakeLockSentinel | undefined;
    let acquiring = false;
    const wake = async () => {
      setFull(!!document.fullscreenElement);
      if (!navigator.wakeLock || document.hidden || acquiring || (lock && !lock.released)) return;
      acquiring = true;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (!active) await lock.release();
      } catch {
        // Low power mode may refuse a lock. Try again on the next interaction or wake.
      } finally {
        acquiring = false;
      }
    };
    void wake();
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("fullscreenchange", wake);
    document.addEventListener("pointerdown", wake);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", wake);
      document.removeEventListener("fullscreenchange", wake);
      document.removeEventListener("pointerdown", wake);
      void lock?.release();
    };
  }, []);
  if (typeof document === "undefined" || !document.fullscreenEnabled) return null;
  const label = full ? "Exit full screen" : "Full screen";
  return (
    <Button variant="outline" className="size-12" title={label} aria-label={label} onClick={() => {
      const change = full ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      void change.catch(() => toast.error("Full screen unavailable"));
    }}>
      {full ? <IconMinimize className="size-5" /> : <IconMaximize className="size-5" />}
    </Button>
  );
}

interface Operation {
  view: StationView;
  index?: number;
}

function Station({ id }: { id: string }) {
  const feed = useStationView(id);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [sent, setSent] = useState<{ version: string; index: number } | null>(null);
  const busy = useRef(false);
  const nextTap = useRef(0);
  const attempted = useRef("");
  // Keep the engine on the exact design and printer it started with until handoff completes.
  const printer = useStationPrinter(operation?.view ?? feed.view);
  const view = operation && feed.view ? operation.view : feed.view;
  const station = view?.station;
  const blocked = station?.uncertain ? "Check the last print and resolve it in Stations."
    : station?.busy ? "Waiting for the last print to finish…" : "";
  const ready = !!view && !operation && !feed.message && !blocked && !feed.reload && printer.ready;
  const status = operation ? (operation.index === undefined ? "Pairing…" : "Printing…")
    : feed.message || (feed.reload ? "Refreshing…" : blocked || (ready ? "Ready" : printer.reason));

  useEffect(() => {
    if (feed.reload && !operation && !busy.current && !feed.message) window.location.reload();
  }, [feed.reload, feed.message, operation]);
  useEffect(() => {
    if (!sent) return;
    const timeout = window.setTimeout(() => setSent(null), 1500);
    return () => window.clearTimeout(timeout);
  }, [sent]);

  const run = async (timeStamp: number, action: () => Promise<void>, index?: number) => {
    if (!view || busy.current || feed.reload || blocked || feed.message || (index !== undefined && !ready)) return;
    if (!feed.valid(view)) {
      feed.refresh();
      return;
    }
    if (timeStamp < nextTap.current) return;
    busy.current = true;
    nextTap.current = timeStamp + 650;
    setOperation({ view, index });
    setSent(null);
    try {
      await action();
      if (index !== undefined) setSent({ index, version: view.version });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Check the printer before trying again.", { duration: 7000 });
    } finally {
      busy.current = false;
      setOperation(null);
      feed.refresh();
    }
  };

  const offer = view?.offer;
  const tile = offer && view?.board.tiles[offer.index];
  const jobReady = !!offer && !!tile && ready && !printer.issue(offer.index);
  // Keep the latest printer closure without restarting the countdown on
  // unrelated printer updates or unchanged polls.
  const dispatch = useRef(() => {});
  useEffect(() => {
    dispatch.current = () => {
      if (!offer?.automatic || !view?.np || !jobReady || attempted.current === offer.id ||
          busy.current || document.hidden || !feed.valid(view) || performance.now() < nextTap.current) return;
      attempted.current = offer.id;
      void run(performance.now(), () => printer.print(offer.index, offer), offer.index);
    };
  });
  useEffect(() => {
    if (!offer?.automatic || !jobReady) return;
    const timer = window.setTimeout(() => dispatch.current(), 900);
    return () => window.clearTimeout(timer);
  }, [offer?.id, offer?.automatic, view?.version, jobReady]);

  return (
    <main className="flex h-full min-h-0 flex-col bg-muted/60 select-none">
      <header className="flex shrink-0 items-center gap-3 border-b bg-card px-3 py-2 sm:gap-4 sm:px-5">
        <Logo className="hidden size-10 shrink-0 sm:block" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{station?.name ?? "Print station"}</h1>
          {view && <p className="truncate text-sm text-muted-foreground">{view.board.name}{printer.name && " · " + printer.name}</p>}
        </div>
        {view && (
          <div role="status" className={cn("flex max-w-[45%] items-center gap-2 text-sm font-medium",
            ready ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-300")}>
            {operation ? <IconLoader2 className="size-5 shrink-0 animate-spin" /> :
              ready ? <span className="size-2.5 shrink-0 rounded-full bg-emerald-500" /> : <IconAlertTriangle className="size-5 shrink-0" />}
            {status}
          </div>
        )}
        <ScreenControls />
      </header>
      {!view ? (
        <div className="m-auto flex max-w-sm flex-col items-center gap-5 p-5 text-center">
          <IconPrinter className="size-12 text-muted-foreground" aria-hidden />
          <p role="status" className="text-lg font-medium">{status}</p>
          <Button variant="outline" className="h-12 px-5" disabled={!!operation} onClick={feed.refresh}><IconReload /> Check now</Button>
          <button className="min-h-12 px-4 text-sm underline" disabled={!!operation} onClick={() => window.location.reload()}>Reload page</button>
        </div>
      ) : (
        <>
          {printer.connect && !blocked && !ready && (
            <div className="flex flex-wrap items-center justify-center gap-2 border-b bg-card p-2">
              {printer.transports.map((transport) => (
                <Button key={transport} className="h-12 px-4" disabled={!!operation || !!feed.message || feed.reload}
                  onClick={(event) => void run(event.timeStamp, () => printer.connect!(transport))}>
                  <IconPrinter /> Pair {transport === "bluetooth" ? "Niimbot Bluetooth" : transport === "phomemo" ? "Phomemo" : transport === "serial" ? "USB / Serial" : "Brother"}
                </Button>
              ))}
            </div>
          )}
          {offer && tile && <div className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-2">
            <span className="mr-auto text-sm">
              {offer.automatic ? "Automatic" : "Requested"} · {offer.name} · {view.library.labels.find((l) => l.id === tile.labelId)?.name} ×{tile.qty}
              {!operation && printer.issue(offer.index) && <span> · {printer.issue(offer.index)}</span>}
            </span>
            {!offer.automatic && <Button className="h-12" disabled={!jobReady}
              onClick={(e) => void run(e.timeStamp, () => printer.print(offer.index, offer), offer.index)}>Print request</Button>}
          </div>}
          {printer.artworkReady && <StationGrid key={view.board.id} view={view} printer={printer} ready={ready} printing={operation?.index}
            sent={sent?.version === view.version ? sent.index : undefined} print={(i, timeStamp) => void run(timeStamp, () => printer.print(i, offer?.index === i ? offer : undefined), i)} />}
          <span role="status" className="sr-only">{sent && "Sent to printer"}</span>
        </>
      )}
    </main>
  );
}

export default function StationPage({ id }: { id: string }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } }));
  return (
    <QueryClientProvider client={client}>
      <FontsProvider><Station id={id} /></FontsProvider>
      <Toaster />
      <DialogHost />
    </QueryClientProvider>
  );
}
