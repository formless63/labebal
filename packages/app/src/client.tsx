"use client";
/**
 * labebal's screens as one React component, for any React 18/19 app.
 *
 *   import { LabebalApp } from "@labebal/app";
 *   <LabebalApp basePath="/labels" />   // render it for every path under /labels
 *
 * The server side (`@labebal/app/server`) must answer `${basePath}/api/*`.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import { QueryClient } from "@tanstack/react-query";
import { setAssetBase, setFontBase, setLabelUrlBase } from "@labebal/core";
import { registerIconSource } from "./features/labels/icons-client";
import { apiRoot, appBase, setBasePath } from "./lib/base";
import { matchScreen, ParamsProvider, Redirect, RouterProvider, usePathname, useSearchParams, type RouterAdapter, type ScreenRoute } from "./lib/router";
import { PortalContainerProvider } from "./lib/portal";
import { cn } from "./lib/utils";

registerIconSource();

export type { RouterAdapter };

/* Each screen is its own chunk, like the pages of the standalone app. */
const WorkspaceFrame = lazy(() => import("./features/pwa/WorkspaceFrame"));
const StationPage = lazy(() => import("./features/kiosk/StationPage"));
const StationsPage = lazy(() => import("./features/kiosk/StationsPage"));
const AutomationPage = lazy(() => import("./features/automation/AutomationPage"));
const Workspace = lazy(() => import("./features/labels/Workspace").then((m) => ({ default: m.Workspace })));
const StartPage = lazy(() => import("./features/start/StartPage").then((m) => ({ default: m.StartPage })));
const OneOffPage = lazy(() => import("./features/one-off/OneOffPage").then((m) => ({ default: m.OneOffPage })));
const TemplatesPage = lazy(() => import("./features/templates/TemplatesPage").then((m) => ({ default: m.TemplatesPage })));
const EditorPage = lazy(() => import("./features/editor/EditorPage").then((m) => ({ default: m.EditorPage })));
const DataPage = lazy(() => import("./features/data/DataPage").then((m) => ({ default: m.DataPage })));
const BoardsPage = lazy(() => import("./features/boards/BoardsPage").then((m) => ({ default: m.BoardsPage })));
const RunsPage = lazy(() => import("./features/runs/RunsPage").then((m) => ({ default: m.RunsPage })));
const HistoryPage = lazy(() => import("./features/history/HistoryPage").then((m) => ({ default: m.HistoryPage })));
const InboxPage = lazy(() => import("./features/inbox/InboxPage").then((m) => ({ default: m.InboxPage })));
const MockupsPage = lazy(() => import("./features/mockups/MockupsPage").then((m) => ({ default: m.MockupsPage })));
const SettingsPage = lazy(() => import("./features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const LabelPage = lazy(() => import("./features/label-page/LabelPage").then((m) => ({ default: m.LabelPage })));

/** Quick print is gone; Boards took over, and its older ?board=<id> links open that board. */
function OldQuickPrint() {
  const board = useSearchParams().get("board");
  return <Redirect to={board ? `/boards/${encodeURIComponent(board)}` : "/boards"} />;
}

const SCREENS: ScreenRoute[] = [
  { pattern: "/", render: () => <StartPage><Workspace /></StartPage> },
  { pattern: "/print", render: () => <Workspace /> },
  { pattern: "/quick", render: () => <OldQuickPrint /> },
  { pattern: "/one-off", render: () => <OneOffPage /> },
  { pattern: "/templates", render: () => <TemplatesPage /> },
  { pattern: "/templates/[id]", render: () => <EditorPage /> },
  { pattern: "/components/[id]", render: () => <EditorPage kind="component" /> },
  { pattern: "/data", render: () => <DataPage /> },
  { pattern: "/boards", render: () => <BoardsPage /> },
  { pattern: "/boards/[id]", render: () => <BoardsPage /> },
  { pattern: "/stations", render: () => <StationsPage /> },
  { pattern: "/automation", render: () => <AutomationPage /> },
  { pattern: "/runs", render: () => <RunsPage /> },
  { pattern: "/history", render: () => <HistoryPage /> },
  { pattern: "/inbox", render: () => <InboxPage /> },
  { pattern: "/mockups", render: () => <MockupsPage /> },
  { pattern: "/settings", render: () => <SettingsPage /> },
  { pattern: "/settings/[tab]", render: () => <SettingsPage /> },
  { pattern: "/l/[id]", render: () => <LabelPage /> },
];

function Screen() {
  const path = usePathname();
  if (!path) return <p className="m-auto text-muted-foreground">Loading…</p>;
  const hit = matchScreen(SCREENS, path);
  if (!hit) return <p className="m-auto text-muted-foreground">Nothing here. Check the address.</p>;
  return (
    <ParamsProvider value={hit.params}>
      {/* key: a fresh screen per route (and per id), like separate pages. */}
      <Suspense key={path} fallback={<p className="m-auto text-muted-foreground">Loading…</p>}>
        {hit.route.render()}
      </Suspense>
    </ParamsProvider>
  );
}

export interface LabebalAppProps {
  /** Where the module is mounted, e.g. "/labels" (default: site root). Render <LabebalApp> for every path below it. */
  basePath?: string;
  /** Send navigation through the host's router instead of the History API. */
  router?: RouterAdapter;
  /**
   * "full" (default): labebal's header with its name and the signed-in user.
   * "embedded": the same navigation without labebal's name and user badge
   * (the host shows its own).
   */
  chrome?: "full" | "embedded";
  /** Classes for the outer box, e.g. its height. Without it the box is 100dvh tall (full) or fills its parent (embedded). */
  className?: string;
  /** URL of a service worker to register for offline use (the standalone app serves "/sw.js"). */
  serviceWorker?: string;
  /** Share the host's TanStack Query client (default: labebal's own). */
  queryClient?: QueryClient;
  /** The app path to render on the server (SSR); in the browser the URL decides. */
  initialPath?: string;
  /**
   * Light or dark. Default: follow the host (a "dark" class on <html> or any
   * ancestor, which is what most theme switchers set). "system" follows the
   * device setting.
   */
  colorScheme?: "light" | "dark" | "system";
}

/** "dark" class for the labebal box from the colorScheme prop (undefined = follow the host). */
function useDarkClass(scheme: LabebalAppProps["colorScheme"]): boolean {
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    if (scheme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const read = () => setSystemDark(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, [scheme]);
  return scheme === "dark" || (scheme === "system" && systemDark);
}

export function LabebalApp({ basePath, router, chrome = "full", className, serviceWorker, queryClient, initialPath, colorScheme }: LabebalAppProps) {
  // Set before the first child renders: every link and API URL reads it.
  setBasePath(basePath);
  setFontBase(`${apiRoot()}/static`);
  setAssetBase(apiRoot());
  const [own] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, networkMode: "offlineFirst" } } }));
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const dark = useDarkClass(colorScheme);
  useEffect(() => {
    // Label QR codes point at this mount unless the server has a public URL (LabelUrlSync).
    if (appBase()) setLabelUrlBase(`${window.location.origin}${appBase()}`);
  }, [basePath]);
  return (
    // Sizing default is an inline style: the prebuilt stylesheet only styles what is inside .labebal.
    <div className={cn("labebal bg-background text-foreground", dark && "dark", className)} style={className ? undefined : { height: chrome === "full" ? "100dvh" : "100%" }}>
      <PortalContainerProvider value={portal}>
        <RouterProvider adapter={router} initialPath={initialPath}>
          <Suspense fallback={<p role="status" className="m-auto">Loading…</p>}>
            <AppRoute queryClient={queryClient ?? own} chrome={chrome} serviceWorker={serviceWorker} />
          </Suspense>
        </RouterProvider>
      </PortalContainerProvider>
      {/* Dialogs, menus and tooltips render here (see lib/portal.tsx). */}
      <div ref={setPortal} data-labebal-portals="" />
    </div>
  );
}

function AppRoute({ queryClient, chrome, serviceWorker }: {
  queryClient: QueryClient;
  chrome: "full" | "embedded";
  serviceWorker?: string;
}) {
  // Wait for the real browser path before importing anything with a persistent store.
  const path = usePathname();
  if (!path) return <p role="status" className="m-auto">Loading…</p>;
  const kiosk = /^\/station\/([^/]+)\/?$/.exec(path);
  if (kiosk) return <StationPage key={path} id={kiosk[1]} />;
  return (
    <WorkspaceFrame queryClient={queryClient} chrome={chrome} serviceWorker={serviceWorker}>
      <Screen />
    </WorkspaceFrame>
  );
}
