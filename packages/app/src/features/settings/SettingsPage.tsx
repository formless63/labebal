"use client";
import { useEffect } from "react";
import { useSearchParams } from "../../lib/router";
import { GettingStarted } from "../onboarding/GettingStarted";
import { IconPacks } from "../icons/IconPacks";
import { RoleGate } from "../auth/me-client";
import { GuidedSetup } from "../printers/GuidedSetup";
import { ProfileTransfer } from "../printers/ProfileTransfer";
import { Page } from "../../components/app-shell";
import { WebhooksSection } from "../inbox/WebhooksSection";
import { BackupSection } from "../library/BackupSection";
import { PacksSection } from "../packs/PacksSection";
import { ApiTokensSection } from "./ApiTokensSection";
import { CalibrationSection } from "./CalibrationSection";
import { CountersSection } from "../counters/CountersSection";
import { FontsSection } from "./FontsSection";
import { PrinterInfoSection } from "./PrinterInfoSection";
import { IconsSection } from "./IconsSection";
import { StockSection } from "./StockSection";
import { TeamValuesSection } from "./TeamValuesSection";
import { NetPrintersSection } from "../netprinters/NetPrintersSection";
import { YouSection } from "./YouSection";

function Section({ id, title, description, children }: { id?: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="space-y-3 rounded-xl border bg-card p-5">
      <div>
        <h2 className="font-medium">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

/** Settings: each section is owned by its feature (see the section files). */
export function SettingsPage() {
  const target = useSearchParams().get("setup");
  useEffect(() => {
    if (target === "packs" || target === "network") {
      const section = document.getElementById(target);
      section?.focus({ preventScroll: true });
      section?.scrollIntoView?.({ block: "start" });
    } else if (target === "guide" || target === "printer") {
      document.getElementById("getting-started")?.scrollIntoView?.({ block: "start" });
    }
  }, [target]);
  return (
    <Page title="Settings">
      <div id="getting-started"><GettingStarted /></div>
      <RoleGate need="printer"><GuidedSetup /></RoleGate>
      <Section title="Portable printer profile" description="Transfer the active printer’s size, colors, alignment and print settings without device or operator details.">
        <ProfileTransfer />
      </Section>
      <Section title="Connected printer" description="What the printer reports: serial, firmware, battery, lid/paper status, roll and ribbon.">
        <PrinterInfoSection />
      </Section>
      <Section title="You" description="Your name on this browser, recorded with each print.">
        <YouSection />
      </Section>
      <Section title="Printers" description="Calibration offsets, darkness per material, test pattern.">
        <CalibrationSection />
      </Section>
      <Section id="network" title="Network printers" description="Zebra and other ZPL label printers on the network. The server prints to them, so any browser can use them, phones included.">
        <NetPrintersSection />
      </Section>
      <Section title="Team values" description="Company name, address, website and other text many labels share. Templates show them as {{team:name}}.">
        <TeamValuesSection />
      </Section>
      <Section title="Stock and ribbons" description="Your own label stock and ribbons, marked direct thermal or thermal transfer. Shared with the team.">
        <StockSection />
      </Section>
      <Section id="packs" title="Packs" description="Review icons, templates and labels before adding them to the shared library.">
        <IconPacks />
        <PacksSection />
      </Section>
      <Section title="Fonts" description="Upload label fonts; pixel fonts are detected automatically.">
        <FontsSection />
      </Section>
      <Section title="Icons" description="Upload your own SVG icons (connector drawings, logos) to use next to the built-in libraries.">
        <IconsSection />
      </Section>
      <Section title="Counters" description="Persistent numbers for labels (box, batch, serial), with daily / monthly / per-lot resets.">
        <CountersSection />
      </Section>
      <Section title="API access" description="Tokens for other systems to push labels and data.">
        <ApiTokensSection />
      </Section>
      <Section title="Webhooks" description="Tell other systems when labels are printed or voided and when print requests change."><WebhooksSection /></Section>
      <Section title="Backup" description="Everything in one file: download, restore, and automatic backups on the server.">
        <BackupSection />
      </Section>
    </Page>
  );
}
