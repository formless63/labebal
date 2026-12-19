"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useRouter } from "../../lib/router";
import { getSession } from "../auth/session";
import { pickedOwnSwatch, useLabelStore, type PrintSettings } from "../labels/store";
import { readLocal, writeLocal } from "./local";

const savedSetup = ({ printer, sizeId, material, ribbon, density }: PrintSettings) => ({ printer, sizeId, material, ribbon, density });
const stored = (s: PrintSettings) => JSON.stringify({ ...savedSetup(s), ownSwatch: !!s.ownSwatch });

export function useStationPreferences() {
  const router = useRouter();
  const path = usePathname();
  const first = useRef(true);
  useEffect(() => {
    if (!first.current || !path) return;
    first.current = false;
    if (path === "/" && !location.search && !location.hash && window.matchMedia("(max-width: 767px)").matches && readLocal("phone") !== "workspace") {
      router.replace("/quick");
    }
  }, [path, router]);

  useLayoutEffect(() => {
    const state = useLabelStore.getState();
    const initial = getSession()?.enabled ? useLabelStore.getInitialState().settings : state.settings;
    let setup = savedSetup(initial);
    let ownSwatch = !!initial.ownSwatch;
    try {
      const parsed = JSON.parse(readLocal("setup") ?? "null");
      if (parsed && Object.entries(setup).every(([k, v]) => typeof parsed[k] === typeof v)) {
        setup = savedSetup(parsed);
        // Saved before team defaults: only a changed stock / ribbon counts as picked here.
        ownSwatch = typeof parsed.ownSwatch === "boolean" ? parsed.ownSwatch : pickedOwnSwatch(setup);
      }
    } catch { /* Invalid local preference. */ }
    state.setSettings({ ...setup, ownSwatch });
    // Not picked here: use the team's default stock and ribbon (as last synced).
    if (!ownSwatch) state.setTeamSwatch({});
    writeLocal("setup", stored(useLabelStore.getState().settings));
    return useLabelStore.subscribe(({ settings }, prev) => {
      if (settings === prev.settings) return;
      const next = stored(settings);
      if (next !== stored(prev.settings)) writeLocal("setup", next);
    });
  }, []);
}
