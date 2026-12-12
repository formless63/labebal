/** Operations behind the public /api/v1 API (token-protected routes). */
import { asc, eq, inArray } from "drizzle-orm";
import { defaultIdPrefix, keyedLabelId, slugify, type Label } from "@labebal/core";
import { getDb, type DB } from "../db";
import { labels, templates } from "../db/schema";
import { labelRow } from "./library";
import { labelCandidates, labelDigest, sameOrigin, type SavedLabel } from "./label-origin";
import type { V1Label } from "./validate-data";

export async function listTemplatesPublic() {
  const db = await getDb();
  const rs = await db.select().from(templates).orderBy(asc(templates.name));
  return rs.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.doc.description ?? "",
    design: r.doc.design,
    fields: r.doc.fields,
    tags: r.doc.tags ?? [],
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export interface UpsertResult {
  created: string[];
  updated: string[];
  errors: { index: number; error: string }[];
}

const legacyId = (templateId: string, key: string) => defaultIdPrefix(templateId) + slugify(key);

function resolveId(templateId: string, key: string, existing: Map<string, SavedLabel>) {
  const id = keyedLabelId(templateId, key);
  const origin = { namespace: `api:${templateId}`, key };
  const current = existing.get(id);
  if (current) {
    if (!sameOrigin(current.origin, origin)) throw new Error("Label ID collision. Supply an explicit ID.");
    return id;
  }
  const old = existing.get(legacyId(templateId, key));
  if (old && sameOrigin(old.origin, origin)) return old.id;
  if (old && !old.origin && old.templateId === templateId && !old.tags.some((t) => t.startsWith("dataset:"))) {
    // Legacy records did not retain the key separately. Only adopt a match
    // when the exact key is still the label name, never by slug alone.
    if (old.name === key) return old.id;
    throw new Error("Ambiguous legacy key. Use the saved label ID explicitly.");
  }
  return id;
}

export async function publicLabelId(templateId: string, key: string, tx?: DB) {
  const db = tx ?? await getDb();
  return resolveId(templateId, key, await labelCandidates(db, [keyedLabelId(templateId, key), legacyId(templateId, key)], !!tx));
}

/** Check all identities before writing. Concurrent inserts fail closed on the primary key. */
export async function upsertLabelsPublic(input: V1Label[], merge: boolean, tx?: DB): Promise<UpsertResult> {
  if (!tx) return (await getDb()).transaction((t) => upsertLabelsPublic(input, merge, t as unknown as DB));
  const tplIds = [...new Set(input.map((l) => l.templateId))];
  const known = new Set((await tx.select({ id: templates.id }).from(templates).where(inArray(templates.id, tplIds))).map((r) => r.id));
  const existing = await labelCandidates(tx, input.flatMap((l) => l.id ? [l.id] : [keyedLabelId(l.templateId, l.key!), legacyId(l.templateId, l.key!)]), true);
  const out: UpsertResult = { created: [], updated: [], errors: [] };
  const seen = new Set<string>();
  const writes: { id: string; l: V1Label; prev?: SavedLabel }[] = [];
  for (const [index, l] of input.entries()) {
    try {
      if (!known.has(l.templateId)) throw new Error(`Unknown templateId "${l.templateId}"`);
      const id = l.id ?? resolveId(l.templateId, l.key!, existing);
      if (seen.has(id)) throw new Error("Duplicate label identity in request");
      seen.add(id);
      const prev = existing.get(id);
      if (!l.id && prev?.origin && prev.origin.digest !== labelDigest(prev)) throw new Error("Label edited independently. Review and supply an explicit ID.");
      writes.push({ id, l, prev });
    } catch (e) {
      out.errors.push({ index, error: (e as Error).message });
    }
  }
  if (out.errors.length) return out;
  for (const { id, l, prev } of writes) {
    const keep = merge && prev;
    const label: Label = {
      id,
      templateId: l.templateId,
      name: l.name ?? prev?.name ?? l.key ?? (Object.values(l.values)[0] || id),
      values: keep ? { ...prev.values, ...l.values } : l.values,
      overrides: (l.overrides ?? (keep ? prev.overrides ?? undefined : undefined)) as Label["overrides"],
      invert: l.invert ?? (keep ? prev.invert ?? undefined : undefined),
      tags: [...new Set([...(l.tags ?? prev?.tags ?? []), ...(prev?.tags.filter((t) => t.startsWith("dataset:")) ?? [])])],
    };
    const origin = l.id ? prev?.origin : { namespace: `api:${l.templateId}`, key: l.key!, digest: labelDigest(label) };
    const row = { ...labelRow(label), origin };
    if (prev) await tx.update(labels).set({ ...row, updatedAt: new Date() }).where(eq(labels.id, id));
    else await tx.insert(labels).values(row);
    (prev ? out.updated : out.created).push(id);
  }
  return out;
}
