"use client";
import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import {
  contentSize, countersUsed, labelPixels,
  layout, measurer, preloadAssets, resolveTemplate, usesSequence,
  type Label, type Library, type Template,
} from "@labebal/core";
import { hardwareIssue } from "./hardware";
export { hardwareIssue } from "./hardware";
import { missingAsset } from "./assets";
import { useCan } from "../auth/me-client";
import { usePrintContext } from "../labels/context";
import type { PrintContext } from "../labels/print";
import { useFontsReady, usePrinter } from "../labels/printer";
import { useLabelStore } from "../labels/store";
import { useOnline } from "../pwa/PwaSetup";

function advice(ctx: PrintContext, supported: ReturnType<typeof usePrinter>["supported"]) {
  const { printer } = ctx;
  if (printer.family === "zpl") return `Connect ${printer.name} through the network relay.`;
  if (printer.family === "brother-pt") return supported.serial
    ? "Pair the P-touch, then choose its Bluetooth serial port."
    : "P-touch needs Web Serial in desktop Chrome or Edge.";
  if (printer.family === "phomemo") return supported.bluetooth
    ? "Choose Phomemo D30 / Q30 in Connect printer."
    : "Phomemo needs Web Bluetooth. Try Chrome on Android or a computer.";
  const links = [supported.bluetooth && "Bluetooth", supported.serial && "USB"].filter(Boolean);
  return links.length ? `Connect ${printer.name} over ${links.join(" or ")}.`
    : "Use Chrome on Android for Bluetooth or desktop Chrome or Edge for USB.";
}

// Check the actual decoded artwork and encoder for this label, including components and overrides.
async function offlineIssue(template: Template, label: Label, ctx: PrintContext, manual: boolean) {
  const t = resolveTemplate(template);
  if (countersUsed(t, label).size || (!manual && t.seqCounter && usesSequence(t, label))) return "Go online to reserve numbers.";
  await preloadAssets(t, [label]);
  const px = labelPixels(ctx.size, ctx.printer);
  const { width, height } = contentSize({ ...px, marginMm: ctx.settings.marginMm });
  const { items } = layout({ template: t, label, width, height, measurer: measurer(px.dpmm) });
  const problem = missingAsset(items);
  return problem ? problem + " offline." : null;
}

export function useOfflineIssue(lib: Library, labels: Label[], ctx: PrintContext, manual = false) {
  const online = useOnline();
  const ready = useFontsReady();
  const templates = useMemo(() => new Map(lib.templates.map((t) => [t.id, t])), [lib.templates]);
  const entries = [...new Map(labels.map((l) => [l.id, l])).values()].map((label) => ({ label, template: templates.get(label.templateId) }));
  const checks = useQueries({ queries: online || !ready ? [] : entries.map(({ template, label }) => ({
    queryKey: ["offline-label", template, label, ctx.size, ctx.printer.model, ctx.settings.marginMm, manual],
    queryFn: () => template ? offlineIssue(template, label, ctx, manual) : "Design missing.",
    networkMode: "always" as const,
    retry: false,
    gcTime: 60_000,
  })) });
  if (entries.some((e) => !e.template)) return "Design missing.";
  if (online || !labels.length) return null;
  if (!ready || checks.some((c) => c.isPending)) return "Checking offline assets…";
  if (checks.some((c) => c.isError)) return "Assets unavailable offline.";
  return checks.find((c) => c.data)?.data ?? null;
}

export function useReadiness(lib: Library, labels: Label[], manual = false) {
  const ctx = usePrintContext();
  const p = usePrinter();
  const online = useOnline();
  const offline = useOfflineIssue(lib, labels, ctx, manual);
  const canPrint = useCan("printer");
  const queueReady = useLabelStore((s) => s.queueReady);
  const issue = !canPrint ? "Print access required." : !queueReady ? "Print queue unavailable." : offline
    || (!online && ctx.printer.family === "zpl" ? "Network printing requires a connection." : null)
    || (!p.connected ? advice(ctx, p.supported) : hardwareIssue(p, ctx, online));
  return { ready: !issue, message: issue ?? `Ready${online ? "" : " offline"} · ${ctx.printer.name} · ${ctx.size.name}` };
}
