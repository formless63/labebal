"use client";
import type { ReactNode } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { AppShell } from "../../components/app-shell";
import { DialogHost } from "../../components/dialogs";
import { Toaster } from "../../components/ui/sonner";
import { TooltipProvider } from "../../components/ui/tooltip";
import { FontsProvider } from "../fonts/FontsProvider";
import { LabelUrlSync } from "../label-page/LabelUrlSync";
import { NetPrintersSync } from "../netprinters/api";
import { PrintFormHost } from "../print-form/PrintFormHost";
import { CalibrationSync } from "../printers/calibrations";
import { SettingsSync } from "../settings/sync";
import { SessionGate } from "./PwaSetup";

/** These imports initialize browser stores, including the persistent queue. Keep them off station screens. */
export default function WorkspaceFrame({ queryClient, chrome, serviceWorker, children }: {
  queryClient: QueryClient;
  chrome: "full" | "embedded";
  serviceWorker?: string;
  children: ReactNode;
}) {
  return (
    <SessionGate serviceWorker={serviceWorker}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <FontsProvider>
            <AppShell chrome={chrome} serviceWorker={serviceWorker}>{children}</AppShell>
          </FontsProvider>
        </TooltipProvider>
        <Toaster />
        <DialogHost />
        <PrintFormHost />
        <CalibrationSync />
        <LabelUrlSync />
        <SettingsSync />
        <NetPrintersSync />
      </QueryClientProvider>
    </SessionGate>
  );
}
