/**
 * Where every screen sits: five areas in the top bar, two of them with tabs.
 * Tabs are ordinary addresses (several are older than the tabs), so they can
 * be linked, reloaded and reached with Back.
 */
export type Area = "print" | "boards" | "templates" | "stations" | "settings";

/** The Print screen. "/" opens the start page (features/start). */
export const PRINT = "/print";

const AREA_OF: Record<string, Area> = {
  print: "print",
  mockups: "print",
  "one-off": "print",
  boards: "boards",
  templates: "templates",
  components: "templates",
  stations: "stations",
  automation: "stations",
  runs: "stations",
  settings: "settings",
  data: "settings",
  history: "settings",
  inbox: "settings",
};

export const areaOf = (path: string): Area | null => AREA_OF[path.split("/")[1] ?? ""] ?? null;

export interface Tab {
  href: string;
  label: string;
}

/** What decides which tabs a person gets. */
export interface TabAccess {
  admin: boolean;
  /** labebal's own backups are on (a host can turn them off). */
  backups: boolean;
}

export function tabsOf(area: Area | null, { admin, backups }: TabAccess): Tab[] {
  if (area === "stations")
    return [
      ...(admin ? [{ href: "/stations", label: "Stations" }, { href: "/automation", label: "Automation" }] : []),
      { href: "/runs", label: "Stock runs" },
    ];
  if (area === "settings")
    return [
      { href: "/settings", label: "Printers" },
      { href: "/settings/library", label: "Library" },
      { href: "/data", label: "Data" },
      { href: "/history", label: "History" },
      { href: "/inbox", label: "Inbox" },
      { href: "/settings/integrations", label: "Integrations" },
      ...(admin && backups ? [{ href: "/settings/backup", label: "Backup" }] : []),
    ];
  return [];
}
