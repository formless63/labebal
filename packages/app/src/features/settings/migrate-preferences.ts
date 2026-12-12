import { apiRoot } from "../../lib/base";
import { getOperator, getScope } from "../auth/session";
import { userScope } from "./model";

export const STORAGE = { outbox: "labebal:settings-outbox", meta: "labebal:settings-sync" } as const;
// The old working copy is safe to adopt only when its owner matches.
// Keep one migration flag for shared settings so roll counts are never added twice.
export const migrated = () => "labebal:shared-migrated:" + apiRoot();
export function migratePreferences() {
  const scope = getScope();
  if (!scope) return;
  try {
    const owner = getOperator();
    const meta = JSON.parse(localStorage.getItem(STORAGE.meta) ?? "null");
    if (meta?.sharedMigrated) localStorage.setItem(migrated(), "1");
    if ((meta?.userOwner ?? null) !== (owner ? userScope(owner) : null)) return;
    for (const old of [STORAGE.outbox, "labebal:library-prefs", "labebal.icons.v1", STORAGE.meta]) {
      const value = localStorage.getItem(old);
      if (value === null) continue;
      if (localStorage.getItem(old + ":" + scope) === null) localStorage.setItem(old + ":" + scope, value);
      localStorage.removeItem(old);
    }
  } catch { /* Leave unreadable legacy state intact. */ }
}
