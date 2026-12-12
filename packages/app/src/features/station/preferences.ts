"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useRouter } from "../../lib/router";
import { getSession } from "../auth/session";
import { useLabelStore, type PrintSettings } from "../labels/store";
import { readLocal, writeLocal } from "./local";

const savedSetup = ({ printer, sizeId, material, ribbon, density }: PrintSettings) => ({ printer, sizeId, material, ribbon, density });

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
    try {
      const parsed = JSON.parse(readLocal("setup") ?? "null");
      if (parsed && Object.entries(setup).every(([k, v]) => typeof parsed[k] === typeof v)) setup = savedSetup(parsed);
    } catch { /* Invalid local preference. */ }
    state.setSettings(setup);
    writeLocal("setup", JSON.stringify(setup));
    return useLabelStore.subscribe(({ settings }, prev) => {
      if (settings === prev.settings) return;
      const next = JSON.stringify(savedSetup(settings));
      if (next !== JSON.stringify(savedSetup(prev.settings))) writeLocal("setup", next);
    });
  }, []);
}
