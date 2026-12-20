/** The tabs of Settings with their own address, and where each section lives (anchors are older than the tabs). */
const SECTIONS = {
  printers: ["getting-started", "printer", "calibration", "network", "profile", "start-page", "you"],
  library: ["packs", "github", "icons", "fonts", "stock", "team-values", "counters"],
  integrations: ["api", "webhooks"],
  backup: ["backup"],
} as const;

export type SettingsTab = keyof typeof SECTIONS;

/** ?setup= links from before the tabs. */
const SETUP: Record<string, string> = { packs: "packs", network: "network", guide: "getting-started", printer: "getting-started" };

export interface SettingsPlace {
  tab: SettingsTab;
  /** Section to scroll to. */
  anchor?: string;
  /** The address belongs to another tab: go there instead. */
  moveTo?: string;
}

export function settingsPlace(tab: string | undefined, setup: string | null, hash: string): SettingsPlace {
  const anchor = hash || (setup && SETUP[setup]) || undefined;
  const home = (Object.keys(SECTIONS) as SettingsTab[]).find((t) => (SECTIONS[t] as readonly string[]).includes(anchor ?? ""));
  if (tab === undefined) return home && home !== "printers" ? { tab: home, moveTo: `/settings/${home}#${anchor}` } : { tab: "printers", anchor: home && anchor };
  if (tab === "library" || tab === "integrations" || tab === "backup") return { tab, anchor: home === tab ? anchor : undefined };
  return { tab: "printers", moveTo: "/settings" };
}
