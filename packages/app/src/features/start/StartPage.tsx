"use client";
/**
 * Route: / (the app's root, as opened by a bookmark, the installed app or a
 * host's menu). Replaces itself with the start page, so Back doesn't bounce.
 * An address with a query or hash is a link to the Print screen, not the root.
 */
import { useEffect, type ReactNode } from "react";
import { appPathOf } from "../../lib/base";
import { useHash, useRouter, useSearchParams } from "../../lib/router";
import { useBoards } from "../boards/api";
import { useLabelStore } from "../labels/store";
import { useSettingsSettled } from "../settings/sync";
import { onPhone, readLocal } from "../station/local";
import { startBoard, startPath } from "./start-page";

export function StartPage({ children }: { children: ReactNode }) {
  const search = useSearchParams().toString();
  const hash = useHash();
  return search || hash ? children : <OpenStart />;
}

function OpenStart() {
  const router = useRouter();
  const settled = useSettingsSettled();
  const startPage = useLabelStore((s) => s.settings.startPage);
  const wanted = settled && startBoard(startPage) !== null;
  const { data, failureCount } = useBoards(wanted);
  const ready = settled && (!wanted || !!data || failureCount > 0);
  useEffect(() => {
    // The host may have moved on while this was loading.
    if (!ready || appPathOf(window.location.pathname) !== "/") return;
    router.replace(startPath({ startPage, boards: data?.map((b) => b.id), phone: onPhone(), last: readLocal("phone") }));
  }, [ready, startPage, data, router]);
  return <p role="status" className="m-auto text-muted-foreground">Loading…</p>;
}
