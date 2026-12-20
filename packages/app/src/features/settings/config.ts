"use client";
/** Install-level settings the browser needs (/api/config), read once. */
import { useQuery } from "@tanstack/react-query";
import { apiRoot } from "../../lib/base";

interface AppConfig {
  publicUrl?: string | null;
  features?: { backups?: boolean; apiTokens?: boolean };
}

export function useAppConfig() {
  return useQuery({
    queryKey: ["labebal-config"],
    queryFn: async (): Promise<AppConfig> => {
      const r = await fetch(`${apiRoot()}/config`);
      if (!r.ok) throw new Error(`config: ${r.status}`);
      return r.json();
    },
    staleTime: Infinity,
  });
}

/** A part the host can turn off. Off until known, so nothing shows up only to disappear. */
export function useFeature(name: "backups" | "apiTokens"): boolean {
  const q = useAppConfig();
  return !q.isPending && q.data?.features?.[name] !== false;
}
