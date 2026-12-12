import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  nodesUsingField, parseCounterArg, PLACEHOLDER, placeholdersIn, renameField, renameLabelField, renamePlaceholder, resolveTemplate, stableJson, type DatasetLink,
} from "@labebal/core";
import { visitBindings, visitOverrides } from "@labebal/core/bindings";
import { getDb } from "../db";
import { components, counters, datasets, labels, printRequests, templates } from "../db/schema";
import { conflict, revision } from "./document-write";
import { digest, labelDigest } from "./label-origin";
import { labelRow, toLabel } from "./library";
import { snapshotOnSave, whoFrom } from "./versions";
import { parseBody } from "./validate";

const request = z.object({
  from: z.string().regex(/^[\w-]+$/),
  to: z.string().regex(/^[\w-]+$/),
  confirm: z.string().length(64).optional(),
});

function move(values: Record<string, string>, from: string, to: string) {
  if (Object.hasOwn(values, from)) {
    values[to] = values[from];
    delete values[from];
  }
}

/** Dataset conditions and value expressions name source columns. Only the
 * output keys and node bindings belong to this template. */
function relink(link: DatasetLink, id: string, from: string, to: string, conflicts: string[], scanCounters: (raw: string) => void) {
  const targets = new Set([link.templateId, ...link.rules.rules.map((r) => r.then.templateId ?? link.templateId)]);
  if (!targets.has(id)) return;
  const next = structuredClone(link);
  const check = (values: Record<string, string>) => {
    if (Object.hasOwn(values, to)) conflicts.push("A dataset already supplies the destination field.");
    move(values, from, to);
  };
  check(next.fields);
  for (const rule of next.rules.rules) {
    if (rule.then.values) check(rule.then.values);
    visitOverrides(rule.then.overrides, (raw) => {
      scanCounters(raw);
      if (placeholdersIn(raw).includes(to)) conflicts.push("A dataset override already uses the destination field.");
      return renamePlaceholder(raw, from, to);
    });
  }
  if (stableJson(next) === stableJson(link)) return;
  if (targets.size > 1) conflicts.push("A dataset shares this mapping across several templates. Separate those mappings first.");
  return next;
}

/** Preview and commit run the same planner. Every participating row is
 * checked again inside the write transaction before any document changes. */
export async function renameTemplateField(req: Request, id: string) {
  const body = await parseBody(req, request);
  if (!body.ok) return body.res;
  const { from, to, confirm } = body.data;
  if (to in Object.prototype || from in Object.prototype || from === to) return conflict("Invalid destination key.");
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [template] = await tx.select().from(templates).where(eq(templates.id, id)).for("update");
    if (!template || req.headers.get("if-match") !== `"${await revision(template.doc)}"`) return conflict();
    const t = template.doc;
    if (t.fields.filter((f) => f.key === from).length !== 1 || t.fields.some((f) => f.key === to))
      return conflict("The field is missing or the destination is already defined.");
    const conflicts: string[] = [];
    const check = (values?: Record<string, string>) => values && Object.hasOwn(values, to);
    const counterIds = new Set<string>();
    if (t.seqCounter) counterIds.add(t.seqCounter.toLowerCase());
    const scanCounters = (raw: string) => {
      for (const [, name, arg] of raw.matchAll(PLACEHOLDER)) {
        if (name !== "counter") continue;
        const { id } = parseCounterArg(arg);
        if (id) counterIds.add(id);
      }
    };
    const usesTarget = (raw: string) => {
      scanCounters(raw);
      if (placeholdersIn(raw).includes(to)) conflicts.push("A binding already uses the destination field.");
    };
    visitBindings(t, usesTarget, true);
    if (t.rules?.rules.some((r) => check(r.then.values) || r.when.column === to)) conflicts.push("A template rule already uses the destination field.");
    const parts = await tx.select().from(components).orderBy(asc(components.id)).for("share");
    const resolved = resolveTemplate(t, { components: parts.map((c) => c.doc) });
    visitBindings(resolved, usesTarget, true);
    const next = conflicts.length ? t : renameField(t, from, to);
    if (nodesUsingField(resolveTemplate(next, { components: parts.map((c) => c.doc) }), from).length && !conflicts.length)
      conflicts.push("A shared component still uses this key. Override or detach it before renaming.");
    const rows = await tx.select().from(labels).where(eq(labels.templateId, id)).orderBy(asc(labels.id)).for("update");
    const affected = [];
    for (const row of rows) {
      visitOverrides(row.overrides ?? undefined, usesTarget);
      if (check(row.values)) {
        conflicts.push(`Label “${row.name}” already has a value for ${to}.`);
        continue;
      }
      const old = toLabel(row);
      const changed = renameLabelField(old, from, to);
      if (stableJson(old) === stableJson(changed)) continue;
      const origin = row.origin?.digest === labelDigest(row) ? { ...row.origin, digest: labelDigest(changed) } : row.origin;
      affected.push({ ...labelRow(changed), origin });
    }
    const linked = [];
    const tables = await tx.select({ id: datasets.id, link: datasets.link, name: datasets.name }).from(datasets)
      .where(sql`${datasets.link} is not null`).orderBy(asc(datasets.id)).for("update");
    for (const d of tables) {
      const link = d.link && relink(d.link, id, from, to, conflicts, scanCounters);
      if (link) linked.push({ id: d.id, name: d.name, link });
    }
    const pending = await tx.select().from(printRequests)
      .where(and(eq(printRequests.templateId, id), eq(printRequests.status, "pending"))).for("update");
    if (pending.some((p) => p.values && (Object.hasOwn(p.values, from) || check(p.values))))
      conflicts.push("Resolve pending print requests that use these fields first.");
    // Counter definitions may serve other templates. Either removing a key or
    // populating a previously empty one can select a fresh serial range.
    const definitions = counterIds.size ? await tx.select().from(counters)
      .where(inArray(counters.id, [...counterIds])).orderBy(asc(counters.id)).for("share") : [];
    for (const counter of definitions) {
      if (counter.scope === "value" && (counter.keyField === from || counter.keyField === to))
        conflicts.push(`Counter “${counter.id}” uses “${counter.keyField}” to select its serial range. Keep this field key.`);
      if (counter.reset === "change" && (counter.watchField === from || counter.watchField === to))
        conflicts.push(`Counter “${counter.id}” restarts when “${counter.watchField}” changes. Keep this field key.`);
    }
    const token = digest({ from, to, t, rows, linked, definitions });
    if (!confirm) return Response.json({
      token, labels: affected.length, links: linked.map((d) => d.name),
      nodes: nodesUsingField(t, from).length, recordUrl: placeholdersIn(t.recordUrl ?? "").includes(from),
      rules: t.rules?.rules.filter((r, i) => stableJson(r) !== stableJson(next.rules?.rules[i])).length ?? 0,
      conflicts: [...new Set(conflicts)],
    });
    if (conflicts.length || token !== confirm) return conflict(conflicts[0] ?? "Dependencies changed. Review them again.");
    const updatedAt = new Date();
    for (const data of affected) await tx.update(labels).set({ ...data, updatedAt }).where(eq(labels.id, data.id));
    for (const d of linked) await tx.update(datasets).set({ link: d.link, updatedAt }).where(eq(datasets.id, d.id));
    await tx.update(templates).set({ doc: next, updatedAt }).where(eq(templates.id, id));
    await snapshotOnSave(next, whoFrom(req), tx, t);
    return Response.json({ template: next });
  });
}
