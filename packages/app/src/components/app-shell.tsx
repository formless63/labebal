"use client";
import { useStationPreferences } from "../features/station/preferences";
import { useStationMetrics } from "../features/station/metrics";
import { onPhone, writeLocal } from "../features/station/local";
import { Link, usePathname, useRouter, useSearchParams } from "../lib/router";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import {
  IconCloudOff,
  IconDeviceTablet,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconMenu2,
  IconPrinter,
  IconSettings,
} from "@tabler/icons-react";
import { cn } from "../lib/utils";
import { Logo } from "./logo";
import { areaOf, PRINT, tabsOf, type Area } from "./nav";
import { SectionTabs } from "./section-tabs";
import { PrinterStatus } from "../features/labels/Toolbar";
import { InboxBadge } from "../features/inbox/InboxBadge";
import { ScanButton } from "../features/scan/ScanDialog";
import { UserBadge, useCan } from "../features/auth/me-client";
import { PwaSetup, useOnline } from "../features/pwa/PwaSetup";
import { useHistoryStatus, flushHistoryQueue } from "../features/pwa/history-queue";
import { PackUpdateNotice } from "../features/packs/UpdateNotice";

/** The top bar. Everything else is a tab of Stations or Settings (nav.ts). */
const NAV = [
  { area: "print", href: PRINT, label: "Print", icon: IconPrinter },
  { area: "boards", href: "/boards", label: "Boards", icon: IconLayoutDashboard },
  { area: "templates", href: "/templates", label: "Templates", icon: IconLayoutGrid },
  { area: "stations", href: "/stations", label: "Stations", icon: IconDeviceTablet },
  { area: "settings", href: "/settings", label: "Settings", icon: IconSettings },
] as const;

/** Phones open again where they last were: Print or Boards. */
function rememberOnPhone(area: Area) {
  if ((area === "print" || area === "boards") && onPhone()) writeLocal("phone", area === "print" ? "workspace" : "boards");
}

function NavLinks() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const admin = useCan("admin");
  const router = useRouter();
  // "/" is on its way to the start page, unless it links to the Print screen.
  const current = path === "/" && query ? "print" : areaOf(path);
  // Stations opens on the first tab this person may use.
  const items = NAV.map((n) => ({ ...n, href: n.area === "stations" ? tabsOf("stations", { admin, backups: false })[0].href : n.href, active: n.area === current }));
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="Navigation menu" className="relative flex size-9 items-center justify-center rounded-md hover:bg-accent focus-visible:inset-ring-2 focus-visible:inset-ring-ring @[17rem]:hidden">
          <IconMenu2 className="size-5" aria-hidden />
          <span className="absolute -top-1 -right-1 flex"><InboxBadge /></span>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-48" aria-label="Main navigation">
          {items.map(({ area, href, label, icon: Icon, active }) => (
            <DropdownMenuItem key={area} className="min-h-10 gap-3 px-3 aria-[current=page]:font-semibold"
              aria-current={active ? "page" : undefined}
              onSelect={() => {
                rememberOnPhone(area);
                router.push(href);
              }}>
              <Icon aria-hidden /> {label}
              {area === "settings" && <InboxBadge />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {items.map(({ area, href, label, icon: Icon, active }) => (
        <Link
          key={area}
          onClick={() => rememberOnPhone(area)}
          href={href}
          aria-current={active ? "page" : undefined}
          title={label}
          aria-label={label}
          className={cn(
            "relative hidden shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground",
            active && "bg-accent text-foreground",
            // Phones get the highlighted Boards chip instead (see AppShell).
            area === "boards" ? "md:@[17rem]:flex" : "@[17rem]:flex",
          )}
        >
          <Icon className="size-4" aria-hidden />
          {/* When the names don't fit: icons, with the current page named. */}
          <span className={cn(!active && "hidden @[32rem]:inline")}>{label}</span>
          {area === "settings" && <InboxBadge />}
        </Link>
      ))}
    </>
  );
}

/** Offline and "prints waiting to be recorded" indicator. */
function ConnectivityBadge() {
  const online = useOnline();
  const { count: pending, error } = useHistoryStatus();
  if (online && !pending && !error) return null;
  return (
    <span
      role="status"
      className="flex max-w-60 flex-wrap items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-xs text-amber-800 dark:text-amber-300"
      title={error || "Unsent history retries automatically when online"}
    >
      <IconCloudOff className="size-3.5" aria-hidden />
      {online ? error || "Syncing" : "Offline"}
      {!online && error && <span>{error}</span>}
      {pending > 0 && ` · ${pending} unsent`}
      {online && (pending > 0 || error) && <button type="button" className="underline" onClick={() => void flushHistoryQueue()}>Retry</button>}
    </span>
  );
}

export function AppShell({ children, chrome = "full", serviceWorker }: { children: React.ReactNode; chrome?: "full" | "embedded"; serviceWorker?: string }) {
  useStationPreferences();
  useStationMetrics();
  const full = chrome === "full";
  return (
    <div className="flex h-full flex-col">
      <a href="#main" className="sr-only z-50 rounded-md bg-background px-3 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:ring-2 focus:ring-ring">
        Skip to content
      </a>
      <PwaSetup serviceWorker={serviceWorker} />
      <header className="flex flex-wrap items-center gap-1 border-b bg-card px-2 py-2 sm:gap-4 sm:px-4">
        {full && (
          <div className="flex shrink-0 items-center gap-1.5">
            <Link href="/" className="flex items-center" aria-label="labebal home">
              <Logo className="size-7" />
            </Link>
            <div className="hidden min-w-0 flex-col leading-tight sm:flex">
              <Link href="/" className="font-semibold">
                labebal
              </Link>
              <UserBadge compact className="flex items-center gap-1 text-[11px] text-muted-foreground" />
            </div>
          </div>
        )}
        {/* Phones: one tap to the touch-friendly print view. */}
        <Link href="/boards" onClick={() => rememberOnPhone("boards")} className="flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-sm text-primary-foreground md:hidden">
          <IconLayoutDashboard className="hidden size-4 min-[26rem]:block" aria-hidden /> Boards
        </Link>
        <nav aria-label="Main" className="@container flex min-w-9 flex-1 items-center gap-0.5">
          <NavLinks />
        </nav>
        <ScanButton />
        <ConnectivityBadge />
        <PrinterStatus />
      </header>
      <main id="main" className="flex min-h-0 flex-1 flex-col">
        <SectionTabs />
        {children}
      </main>
      <PackUpdateNotice />
    </div>
  );
}

/** Standard page frame for non-workspace pages. */
export function Page({ title, actions, children, className }: { title: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn("mx-auto max-w-6xl space-y-6 p-6", className)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">{title}</h1>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
        {children}
      </div>
    </div>
  );
}

export function ComingSoon({ what }: { what: string }) {
  return <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{what} is being built.</p>;
}
