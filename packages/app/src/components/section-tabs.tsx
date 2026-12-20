"use client";
import { IconArrowLeft } from "@tabler/icons-react";
import { useCan } from "../features/auth/me-client";
import { InboxBadge } from "../features/inbox/InboxBadge";
import { useFeature } from "../features/settings/config";
import { Link, usePathname } from "../lib/router";
import { cn } from "../lib/utils";
import { areaOf, PRINT, tabsOf } from "./nav";

const bar = "flex shrink-0 flex-wrap gap-0.5 border-b bg-card px-2 py-1 sm:px-4";
const item = "flex min-h-9 items-center gap-1 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground md:min-h-8";

/** Under the top bar: the tabs of Stations and Settings, and the way back from Mockups. */
export function SectionTabs() {
  const path = usePathname().replace(/(.)[/]+$/, "$1");
  const admin = useCan("admin");
  const backups = useFeature("backups");
  if (path === "/mockups")
    return (
      <nav aria-label="Back" className={bar}>
        <Link href={PRINT} className={item}>
          <IconArrowLeft className="size-4" aria-hidden /> Print
        </Link>
      </nav>
    );
  const area = areaOf(path);
  const tabs = tabsOf(area, { admin, backups });
  // A single tab that is already open says nothing.
  if (!tabs.length || (tabs.length === 1 && tabs[0].href === path)) return null;
  return (
    <nav aria-label={area === "stations" ? "Stations" : "Settings"} className={bar}>
      {tabs.map(({ href, label }) => (
        <Link key={href} href={href} aria-current={href === path ? "page" : undefined} className={cn(item, href === path && "bg-accent font-medium text-foreground")}>
          {label}
          {href === "/inbox" && <InboxBadge />}
        </Link>
      ))}
    </nav>
  );
}
