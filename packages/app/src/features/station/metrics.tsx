"use client";
import { useEffect } from "react";
import { readLocal, useLocal, writeLocal } from "./local";

const metricsKey = "metrics";
const empty = { uncertain: 0, reprint: 0, "proof-conflict": 0, scans: 0, elapsed: 0, seen: [] as string[] };
type Kind = "uncertain" | "reprint" | "proof-conflict";
interface Signal { kind: Kind | "confirmed"; jobId: string; queueIds?: string[] }

function metrics(raw: string | null): typeof empty {
  try {
    const value = JSON.parse(raw ?? "null");
    return Array.isArray(value?.seen) ? value : empty;
  } catch { return empty; }
}

// Never keep scan payloads. A scan belongs to its queue line until that line prints.
const scans = new Map<string, number>();
export function trackScan(lineId: string, started: number) {
  if (scans.size >= 5000) scans.delete(scans.keys().next().value!);
  scans.set(lineId, started);
}

function record(event: Event) {
  const { kind, jobId, queueIds } = (event as CustomEvent<Signal>).detail;
  const data = metrics(readLocal(metricsKey));
  if (kind === "confirmed") {
    const times = (queueIds ?? []).flatMap((lineId) => {
      const start = scans.get(lineId);
      scans.delete(lineId);
      return start === undefined ? [] : [performance.now() - start];
    });
    if (!times.length) return;
    writeLocal(metricsKey, JSON.stringify({ ...data, scans: data.scans + times.length, elapsed: data.elapsed + times.reduce((a, b) => a + b, 0) }));
    return;
  }
  const id = kind + ":" + jobId;
  if (data.seen.includes(id)) return;
  writeLocal(metricsKey, JSON.stringify({ ...data, [kind]: data[kind] + 1, seen: [...data.seen.slice(-499), id] }));
}

export function useStationMetrics() {
  useEffect(() => {
    window.addEventListener("labebal:print", record);
    return () => window.removeEventListener("labebal:print", record);
  }, []);
}

export function StationMetrics() {
  const m = metrics(useLocal(metricsKey));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Your prints on this browser</h3>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {[
          ["Reprint jobs", m.reprint],
          ["Uncertain jobs", m.uncertain],
          ["Proof conflicts", m["proof-conflict"]],
          [`Scan to confirmation · ${m.scans} scans`, m.scans ? (m.elapsed / m.scans / 1000).toFixed(1) + " s avg" : "—"],
        ].map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="tabular-nums">{value}</dd></div>)}
      </dl>
    </section>
  );
}
