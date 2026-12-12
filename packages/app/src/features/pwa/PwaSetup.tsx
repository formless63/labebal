"use client";
import { useState, useEffect, useSyncExternalStore } from "react";
import { activeKey, clearSession, getScope, getSession, verifySession } from "../auth/session";
import { useWho } from "../history/who";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { flushHistoryQueue } from "./history-queue";

/** Service worker in production builds; in `next dev` only when localStorage "labebal.sw" = "1". */
const swWanted = () => {
  if (!("serviceWorker" in navigator)) return false;
  if (process.env.NODE_ENV === "production") return true;
  try {
    return localStorage.getItem("labebal.sw") === "1";
  } catch {
    return false;
  }
};

async function bindWorker(worker: ServiceWorker) {
  const channel = new MessageChannel();
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Worker unavailable")), 3000);
    channel.port1.onmessage = () => {
      clearTimeout(timer);
      channel.port1.close();
      resolve();
    };
  });
  worker.postMessage({ type: "scope", scope: getScope() }, [channel.port2]);
  await ready;
}

/** No private data queries or print actions until the operator is known. */
export function SessionGate({ children, serviceWorker }: { children: React.ReactNode; serviceWorker?: string }) {
  const [state, setState] = useState<"checking" | "ready" | "blocked">("checking");
  const who = useWho();
  useEffect(() => {
    let cancelled = false;
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      const me = await verifySession();
      if (cancelled) return;
      if (me && serviceWorker && swWanted()) {
        const worker = navigator.serviceWorker.controller;
        if (worker) await bindWorker(worker).catch(() => undefined);
      }
      if (!cancelled) setState(me ? "ready" : "blocked");
      busy = false;
    };
    void check();
    const interval = setInterval(check, 60000);
    const changed = (event: StorageEvent) => {
      if (event.key === activeKey() && getScope() && event.newValue !== getScope()) {
        clearSession();
        location.reload();
      }
    };
    window.addEventListener("storage", changed);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("storage", changed);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, [who, serviceWorker]);
  if (state === "checking") return <p role="status" className="m-auto">Checking operator…</p>;
  if (state === "blocked" || !getSession()) return (
    <div role="alert" className="m-auto max-w-sm p-4">
      Connect and sign in to verify this station before using cached labels.
      <button type="button" className="ml-2 underline" onClick={() => location.reload()}>Retry</button>
    </div>
  );
  return children;
}

export function PwaSetup({ serviceWorker }: { serviceWorker?: string }) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!serviceWorker || !swWanted()) return;
    let cancelled = false;
    const warm = async () => {
      const worker = navigator.serviceWorker.controller;
      if (!worker || cancelled) return;
      await bindWorker(worker);
      const urls = performance.getEntriesByType("resource").map((r) => r.name);
      worker.postMessage({ type: "cache-urls", urls });
    };
    const activate = () => void warm().catch(() => undefined);
    navigator.serviceWorker.addEventListener("controllerchange", activate);
    void navigator.serviceWorker.register(serviceWorker, { updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready).then(activate)
      .catch((e) => console.warn("service worker not registered", e));
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("controllerchange", activate);
    };
  }, [serviceWorker]);

  useEffect(() => {
    const flush = () =>
      void flushHistoryQueue().then((n) => {
        if (n) {
          toast.success(`Sent ${n} print record${n > 1 ? "s" : ""} made while offline`);
          void qc.invalidateQueries({ queryKey: ["history"] });
        }
      });
    flush();
    window.addEventListener("online", flush);
    const timer = setInterval(flush, 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", flush);
    };
  }, [qc]);

  return null;
}

const subscribeOnline = (l: () => void) => {
  window.addEventListener("online", l);
  window.addEventListener("offline", l);
  return () => {
    window.removeEventListener("online", l);
    window.removeEventListener("offline", l);
  };
};

/** Browser connectivity (true on the server). */
export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
