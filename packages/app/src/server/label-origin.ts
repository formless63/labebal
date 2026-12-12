import { createHash } from "node:crypto";
import { stableJson, type Label } from "@labebal/core";
import { inArray } from "drizzle-orm";
import type { DB } from "../db";
import { labels } from "../db/schema";

export type SavedLabel = typeof labels.$inferSelect;
export type Identity = { namespace: string; key: string };
export const sameOrigin = (a: Identity | null, b: Identity) => a?.namespace === b.namespace && a.key === b.key;
export const digest = (value: unknown) => createHash("sha256").update(stableJson(value)).digest("hex");

// Tags (folders and provenance) are never reset by a dataset refresh.
export function labelDigest(l: Label | SavedLabel) {
  return digest([l.templateId, l.name, l.values, l.overrides ?? null, l.invert ?? null]);
}

export async function labelCandidates(db: DB, ids: string[], lock: boolean) {
  const byId = new Map<string, SavedLabel>();
  const unique = [...new Set(ids)].sort();
  for (let i = 0; i < unique.length; i += 500) {
    const q = db.select().from(labels).where(inArray(labels.id, unique.slice(i, i + 500))).orderBy(labels.id);
    for (const row of await (lock ? q.for("update") : q)) byId.set(row.id, row);
  }
  return byId;
}
