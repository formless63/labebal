"use client";
import { useEffect, useRef } from "react";
import { Redirect, useHash, useParams, useSearchParams } from "../../lib/router";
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
import { StartPageSection } from "../start/StartPageSection";
import { YouSection } from "./YouSection";
import { useFeature } from "./config";
import { settingsPlace, type SettingsTab } from "./tabs";

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <section id={id} tabIndex={-1} className="scroll-mt-4 space-y-3 rounded-xl border bg-card p-5 outline-none">
      <div>
        <h2 className="font-medium">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

function PrintersTab() {
  return (
    <>
      {/* Two buttons side by side; whichever is opened takes the full width. */}
      <div id="getting-started" tabIndex={-1} className="flex flex-wrap gap-2 outline-none [&>section]:basis-full">
        <GettingStarted />
        <RoleGate need="printer"><GuidedSetup /></RoleGate>
      </div>
      <Section id="printer" title="Connected printer" description="What the printer reports: serial, firmware, battery, lid/paper status, roll and ribbon.">
        <PrinterInfoSection />
      </Section>
      <Section id="calibration" title="Calibration" description="Print offsets, darkness per material, test pattern.">
        <CalibrationSection />
      </Section>
      <Section id="network" title="Network printers" description="Zebra and other ZPL label printers on the network. The server prints to them, so any browser can use them, phones included.">
        <NetPrintersSection />
      </Section>
      <Section id="profile" title="Portable printer profile" description="Transfer the active printer’s size, colors, alignment and print settings without device or operator details.">
        <ProfileTransfer />
      </Section>
      <RoleGate need="admin">
        <Section id="start-page" title="Start page" description="What opens first, for everyone.">
          <StartPageSection />
        </Section>
      </RoleGate>
      <Section id="you" title="You" description="Your name on this browser, recorded with each print.">
        <YouSection />
      </Section>
    </>
  );
}

function LibraryTab() {
  return (
    <>
      <Section id="packs" title="Packs" description="Review icons, templates and labels before adding them to the shared library.">
        <IconPacks />
        <PacksSection />
      </Section>
      <Section id="icons" title="Icons" description="Upload your own SVG icons (connector drawings, logos) to use next to the built-in libraries.">
        <IconsSection />
      </Section>
      <Section id="fonts" title="Fonts" description="Upload label fonts; pixel fonts are detected automatically.">
        <FontsSection />
      </Section>
      <Section id="stock" title="Stock and ribbons" description="Your own label stock and ribbons, marked direct thermal or thermal transfer. Shared with the team.">
        <StockSection />
      </Section>
      <Section id="team-values" title="Team values" description="Company name, address, website and other text many labels share. Templates show them as {{team:name}}.">
        <TeamValuesSection />
      </Section>
      <Section id="counters" title="Counters" description="Persistent numbers for labels (box, batch, serial), with daily / monthly / per-lot resets.">
        <CountersSection />
      </Section>
    </>
  );
}

function IntegrationsTab() {
  const tokens = useFeature("apiTokens");
  return (
    <>
      {tokens && (
        <Section id="api" title="API access" description="Tokens for other systems to push labels and data.">
          <ApiTokensSection />
        </Section>
      )}
      <Section id="webhooks" title="Webhooks" description="Tell other systems when labels are printed or voided and when print requests change.">
        <WebhooksSection />
      </Section>
    </>
  );
}

function BackupTab() {
  if (!useFeature("backups")) return <p className="text-sm text-muted-foreground">Backups are off here: the app labebal runs in makes its own.</p>;
  return (
    <Section id="backup" title="Backup" description="Everything in one file: download, restore, and automatic backups on the server.">
      <BackupSection />
    </Section>
  );
}

const TABS: Record<SettingsTab, { title: string; Tab: () => React.ReactNode }> = {
  printers: { title: "Printers", Tab: PrintersTab },
  library: { title: "Library", Tab: LibraryTab },
  integrations: { title: "Integrations", Tab: IntegrationsTab },
  backup: { title: "Backup", Tab: BackupTab },
};

/** Scroll to a section and stay there while the ones above it load, until the person takes over. */
function useAnchor(anchor: string | undefined) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!anchor || !page.current) return;
    let found = false;
    const go = () => {
      const el = page.current?.querySelector<HTMLElement>("#" + anchor);
      if (!el) return;
      if (!found) el.focus({ preventScroll: true });
      found = true;
      el.scrollIntoView?.({ block: "start" });
    };
    const watch = new ResizeObserver(go);
    watch.observe(page.current);
    go();
    const stop = () => watch.disconnect();
    const timer = setTimeout(stop, 3000);
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, stop, { passive: true, once: true });
    return () => {
      stop();
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, stop);
    };
  }, [anchor]);
  return page;
}

/** Routes: /settings (Printers) and /settings/<tab>. Each section is owned by its feature (see the section files). */
export function SettingsPage() {
  const place = settingsPlace(useParams<{ tab?: string }>().tab, useSearchParams().get("setup"), useHash());
  const page = useAnchor(place.moveTo ? undefined : place.anchor);
  if (place.moveTo) return <Redirect to={place.moveTo} />;
  const { title, Tab } = TABS[place.tab];
  return (
    <Page title={title}>
      <div ref={page} className="space-y-6"><Tab /></div>
    </Page>
  );
}
