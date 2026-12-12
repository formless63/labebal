/**
 * Dataset repository. Dataset metadata (name, columns, link + rules) is one
 * row in `label_datasets`; rows live in `label_dataset_rows` (one row each,
 * cells as JSONB) so datasets scale to thousands of rows: the browser pages
 * and filters them, edits patch single rows / cells, imports upsert in
 * batches. Label building is the shared core code (`datasetToLabels`), so the
 * browser preview and what gets saved are identical.
 */
import { and, asc, count, desc, eq, inArray, max, notInArray, sql, type SQL } from "drizzle-orm";
import { datasetToLabels, findColumn, legacyLabelIdForRow, planRowMerge, rowIdentity, type DataColumn, type DataRow, type Dataset, type DatasetLink, type Label } from "@labebal/core";
import { getDb, type DB } from "../db";
import { datasetRows, datasets, labels, templates } from "../db/schema";
import { toLabel } from "./library";
import { designStamp } from "../features/labels/print-stamp";
import { digest, labelCandidates, labelDigest, sameOrigin } from "./label-origin";
import { hiddenIds, packMembership } from "./pack-overlay";

/** Rows written per statement (keeps parameter counts well under Postgres' limit). */
const BATCH = 500;

export interface DatasetSummary {
  id: string;
  name: string;
  columns: number;
  rows: number;
  templateId?: string;
  updatedAt: string;
}

/** A dataset without its rows. */
export interface DatasetMeta {
  canUndo: boolean;
  id: string;
  name: string;
  columns: DataColumn[];
  link?: DatasetLink;
  rowCount: number;
  updatedAt: string;
}

/** Which rows an operation applies to: explicit ids, or everything matching a filter (minus some). */
export interface RowFilter {
  /** Text contained in any cell (or in `column` when given), case-insensitive. */
  q?: string;
  column?: string;
  /** Rows to leave out ("all matching except these"). */
  excludeIds?: string[];
}

export type RowSelection = { rowIds: string[] } | { filter: RowFilter } | Record<string, never>;

export interface RowQuery extends RowFilter {
  /** Column id to sort by (default: row order). */
  sort?: string;
  dir?: "asc" | "desc";
  offset?: number;
  limit?: number;
  /** Only these rows (in row order). */
  ids?: string[];
}

export interface RowPage {
  total: number;
  offset: number;
  rows: DataRow[];
}

const metaFields = {
  id: datasets.id, name: datasets.name, columns: datasets.columns, link: datasets.link,
  updatedAt: datasets.updatedAt, canUndo: sql<boolean>`${datasets.undo} is not null`,
};
type MetaRow = Omit<typeof datasets.$inferSelect, "undo" | "createdAt"> & { canUndo: boolean };

const toMeta = (r: MetaRow, rowCount: number): DatasetMeta => ({
  id: r.id,
  canUndo: r.canUndo,
  name: r.name,
  columns: r.columns,
  ...(r.link ? { link: r.link } : {}),
  rowCount,
  updatedAt: r.updatedAt.toISOString(),
});

const toRow = (r: { id: string; cells: Record<string, string> }): DataRow => ({ id: r.id, values: r.cells });

const chunks = <T>(xs: T[], n = BATCH) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

const escapeLike = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** SQL conditions for a filter (dataset id included). */
function filterWhere(id: string, f: RowFilter = {}): SQL {
  const where: SQL[] = [eq(datasetRows.datasetId, id)];
  const q = f.q?.trim();
  if (q) {
    const like = escapeLike(q);
    where.push(
      f.column
        ? sql`coalesce(${datasetRows.cells}->>${f.column}, '') ilike ${like}`
        : sql`exists (select 1 from jsonb_each_text(${datasetRows.cells}) as c where c.value ilike ${like})`,
    );
  }
  if (f.excludeIds?.length) where.push(notInArray(datasetRows.id, f.excludeIds));
  return and(...where)!;
}

async function countRows(db: DB, id: string) {
  const [r] = await db.select({ n: count() }).from(datasetRows).where(eq(datasetRows.datasetId, id));
  return r?.n ?? 0;
}

const touch = (db: DB, id: string) => db.update(datasets).set({ updatedAt: new Date(), undo: null }).where(eq(datasets.id, id));

/** Insert rows after the current last row, in batches. */
async function insertRows(db: DB, id: string, rows: DataRow[]) {
  if (!rows.length) return;
  const [m] = await db.select({ p: max(datasetRows.position) }).from(datasetRows).where(eq(datasetRows.datasetId, id));
  let pos = (m?.p ?? -1) + 1;
  for (const part of chunks(rows)) await db.insert(datasetRows).values(part.map((r) => ({ datasetId: id, id: r.id, position: pos++, cells: r.values })));
}

/** Merge cells into existing rows (one statement per batch). */
async function mergeCells(db: DB, id: string, updates: { id: string; values: Record<string, string> }[]) {
  for (const part of chunks(updates))
    await db.execute(sql`
      update ${datasetRows} as r set cells = r.cells || u.v, updated_at = now()
      from jsonb_to_recordset(${JSON.stringify(part.map((u) => ({ id: u.id, v: u.values })))}::jsonb) as u(id text, v jsonb)
      where r.dataset_id = ${id} and r.id = u.id`);
}

/** Dataset seeds, inserted when their template is first seeded (so deleting the sample sticks). */
export async function listDatasets(): Promise<DatasetSummary[]> {
  const db = await getDb();
  const counts = db.select({ datasetId: datasetRows.datasetId, n: count().as("n") }).from(datasetRows).groupBy(datasetRows.datasetId).as("counts");
  const rs = await db
    .select({ d: metaFields, n: counts.n })
    .from(datasets)
    .leftJoin(counts, eq(counts.datasetId, datasets.id))
    .orderBy(asc(datasets.name));
  // Datasets of disabled packs are hidden like their templates.
  const hidden = hiddenIds(await packMembership(db)).dataset;
  return rs.filter(({ d }) => !hidden.has(d.id)).map(({ d, n }) => ({
    id: d.id,
    name: d.name,
    columns: d.columns.length,
    rows: n ?? 0,
    ...(d.link ? { templateId: d.link.templateId } : {}),
    updatedAt: d.updatedAt.toISOString(),
  }));
}

export async function getDatasetMeta(id: string): Promise<DatasetMeta | undefined> {
  const db = await getDb();
  const [r] = await db.select(metaFields).from(datasets).where(eq(datasets.id, id));
  return r && toMeta(r, await countRows(db, id));
}

/** Rows in order (all, or the given ids / filter). */
async function loadRows(db: DB, id: string, sel: RowSelection = {}): Promise<DataRow[]> {
  const where = "rowIds" in sel ? and(eq(datasetRows.datasetId, id), inArray(datasetRows.id, sel.rowIds)) : filterWhere(id, "filter" in sel ? sel.filter : {});
  if ("rowIds" in sel && !sel.rowIds.length) return [];
  const rs = await db.select({ id: datasetRows.id, cells: datasetRows.cells }).from(datasetRows).where(where).orderBy(asc(datasetRows.position));
  return rs.map(toRow);
}

/** The whole dataset, rows included (exports, full replace). */
export async function getDataset(id: string): Promise<Dataset | undefined> {
  const db = await getDb();
  const [r] = await db.select(metaFields).from(datasets).where(eq(datasets.id, id));
  if (!r) return undefined;
  const rows = await loadRows(db, id);
  return { id: r.id, name: r.name, columns: r.columns, ...(r.link ? { link: r.link } : {}), rows, updatedAt: r.updatedAt.toISOString() };
}

/** Create or replace a dataset, rows included. */
export async function saveDataset(d: Dataset): Promise<DatasetMeta> {
  const db = await getDb();
  await writeDataset(db, d);
  return (await getDatasetMeta(d.id))!;
}

/** saveDataset on a given connection (pack installs). */
export async function writeDataset(db: DB, d: Dataset) {
  const meta = { id: d.id, name: d.name, columns: d.columns, link: d.link ?? null };
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    await t
      .insert(datasets)
      .values(meta)
      .onConflictDoUpdate({ target: datasets.id, set: { ...meta, updatedAt: new Date(), undo: null } });
    await t.delete(datasetRows).where(eq(datasetRows.datasetId, d.id));
    const seen = new Set<string>();
    for (const row of d.rows) {
      if (seen.has(row.id)) throw new Error("Duplicate row ID");
      seen.add(row.id);
    }
    await insertRows(t, d.id, d.rows);
  });
}

export interface DatasetPatch {
  name?: string;
  columns?: DataColumn[];
  /** null unlinks. */
  link?: DatasetLink | null;
}

/** Change name / columns / link without touching rows. Cells of removed columns are dropped. */
export async function patchDataset(id: string, p: DatasetPatch): Promise<DatasetMeta | undefined> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const db = tx as unknown as DB;
    const [cur] = await db.select(metaFields).from(datasets).where(eq(datasets.id, id)).for("update");
    if (!cur) return undefined;
    const set: Partial<typeof datasets.$inferInsert> = { updatedAt: new Date(), undo: null };
    if (p.name !== undefined) set.name = p.name;
    if (p.columns) set.columns = p.columns;
    if (p.link !== undefined) set.link = p.link;
    await db.update(datasets).set(set).where(eq(datasets.id, id));
    if (p.columns) {
      const keep = new Set(p.columns.map((c) => c.id));
      const gone = cur.columns.filter((c) => !keep.has(c.id)).map((c) => c.id);
      if (gone.length)
        await db.execute(
          sql`update ${datasetRows} set cells = cells - array[${sql.join(
            gone.map((g) => sql`${g}`),
            sql`, `,
          )}]::text[], updated_at = now() where dataset_id = ${id}`,
        );
    }
    const [next] = await db.select(metaFields).from(datasets).where(eq(datasets.id, id));
    return toMeta(next, await countRows(db, id));
  });
}

export async function deleteDataset(id: string) {
  const db = await getDb();
  await db.delete(datasets).where(eq(datasets.id, id));
}

/** A page of rows: filtered, sorted, offset/limit. */
export async function queryRows(id: string, q: RowQuery = {}): Promise<RowPage> {
  const db = await getDb();
  let where = filterWhere(id, q);
  if (q.ids) where = and(where, q.ids.length ? inArray(datasetRows.id, q.ids) : sql`false`)!;
  const offset = Math.max(0, q.offset ?? 0);
  const limit = Math.min(Math.max(q.limit ?? 200, 1), 50_000);
  const dir = q.dir === "desc" ? desc : asc;
  // Natural, case-insensitive order ("A2" before "A10", "M3 × 8" before "M3 × 12"):
  // text before the first number, that number, text up to the second number,
  // that number, then the whole value; row order breaks ties.
  const v = sql`lower(coalesce(${datasetRows.cells}->>${q.sort ?? ""}, ''))`;
  const num = (re: string) => sql`nullif(substring(${v} from ${re}), '')::numeric`;
  const order = q.sort
    ? [
        dir(sql`substring(${v} from '^[^0-9]*')`),
        dir(num("^[^0-9]*([0-9]{1,15})")),
        dir(sql`substring(${v} from '^[^0-9]*[0-9]+([^0-9]*)')`),
        dir(num("^[^0-9]*[0-9]+[^0-9]*([0-9]{1,15})")),
        dir(v),
        dir(datasetRows.position),
      ]
    : [dir(datasetRows.position)];
  const [rs, [tot]] = await Promise.all([
    db
      .select({ id: datasetRows.id, cells: datasetRows.cells })
      .from(datasetRows)
      .where(where)
      .orderBy(...order)
      .offset(offset)
      .limit(limit),
    db.select({ n: count() }).from(datasetRows).where(where),
  ]);
  return { total: tot?.n ?? 0, offset, rows: rs.map(toRow) };
}

export interface AddRowsResult {
  added: number;
  updated: number;
  /** Rows in the dataset afterwards. */
  rows: number;
  /** Ids of the added rows (input order). */
  ids: string[];
  /** Columns added because records had unknown keys. */
  newColumns: DataColumn[];
}

export interface ChangeReview {
  added: number;
  updated: number;
  unchanged: number;
  missing: number;
  conflicts: number;
  removed: number;
  token: string;
  sample: { key: string; column: string; before: string; after: string }[];
}

interface ImportOptions {
  mode?: "append" | "upsert" | "replace";
  keyColumn?: string;
  review?: boolean;
  token?: string;
  applyLabels?: boolean;
  sourceRevision?: string;
}

export type ImportResult = AddRowsResult & { review: ChangeReview; labels?: ApplyResult };

/** Review and commit use the same planner under the dataset lock. The token
 * binds the exact source, options and previous rows, including row order. */
export async function addRows(id: string, records: Record<string, unknown>[], opts: ImportOptions = {}, tx?: DB): Promise<ImportResult | undefined> {
  if (!tx) return (await getDb()).transaction((t) => addRows(id, records, opts, t as unknown as DB));
  const [d] = await tx.select(metaFields).from(datasets).where(eq(datasets.id, id)).for("update");
  if (!d) return undefined;
  if (!records.length || records.length > 50_000) throw new Error("Expected 1–50,000 complete rows.");
  const replace = opts.mode === "replace";
  if (replace && !opts.review && !opts.token) throw new Error("Review a replacement before applying it.");
  const before = await loadRows(tx, id);
  const keyName = replace || opts.mode === "append" ? undefined : opts.keyColumn ?? d.link?.keyColumn;
  const plan = planRowMerge(d.columns, records, { mode: "append" });
  const key = findColumn(plan.columns, keyName)?.id;
  if ((opts.mode === "upsert" || keyName) && !key) throw new Error("Choose a key column present in the input.");
  if (plan.columns.length > 200 || plan.columns.some((c) => c.name.length > 200 || c.id.length > 200)) throw new Error("Column limit exceeded.");
  const existing = new Map<string, DataRow>();
  let conflicts = 0;
  if (key) for (const row of before) {
    const value = row.values[key];
    if (!value?.trim()) continue;
    if (existing.has(value)) conflicts++;
    existing.set(value, row);
  }
  const seen = new Set<string>();
  const inserts: DataRow[] = [];
  const updates: DataRow[] = [];
  const sample: ChangeReview["sample"] = [];
  let unchanged = 0;
  for (const [index, row] of plan.inserts.entries()) {
    const cells = Object.entries(row.values);
    if (cells.length !== Object.keys(records[index]).length) throw new Error("Multiple input columns match the same column. Rename them and review again.");
    if (cells.some(([, value]) => value.length > 10_000)) throw new Error("A cell exceeds 10,000 characters.");
    const k = key ? row.values[key] : "";
    if (key && (!k?.trim() || seen.has(k))) {
      conflicts++;
      continue;
    }
    if (key) seen.add(k);
    const prev = key ? existing.get(k) : undefined;
    const changes = cells.filter(([col, value]) => (prev?.values[col] ?? "") !== value);
    if (!prev) inserts.push(row);
    else if (changes.length) updates.push({ id: prev.id, values: row.values });
    else unchanged++;
    for (const [column, value] of changes) {
      if (sample.length >= 8) break;
      sample.push({ key: k || String(index + 1), column, before: prev?.values[column] ?? "", after: value });
    }
  }
  const missing = replace ? before.length : key ? before.filter((r) => !seen.has(r.values[key])).length : 0;
  const total = (replace ? 0 : before.length) + inserts.length;
  if (total > 50_000) throw new Error("This would exceed 50,000 rows. No rows changed.");
  const token = digest([d, before, records, opts.mode, key, opts.applyLabels, opts.sourceRevision]);
  const review = { added: inserts.length, updated: updates.length, unchanged, missing, conflicts, removed: replace ? before.length : 0, token, sample };
  const result: ImportResult = { added: inserts.length, updated: updates.length, rows: total, ids: inserts.map((r) => r.id), newColumns: plan.newColumns, review };
  if (opts.review) return result;
  if (opts.token && opts.token !== token) throw new Error("Rows or source changed. Review again.");
  if (conflicts) throw new Error(`${conflicts} duplicate or empty keys. Resolve them before importing.`);
  if (replace || inserts.length || updates.length || plan.newColumns.length) {
    const now = new Date(Math.max(Date.now(), d.updatedAt.getTime() + 1));
    const undo = opts.token || opts.sourceRevision ? { columns: d.columns, rows: before, revision: now.toISOString() } : null;
    await tx.update(datasets).set({ columns: plan.columns, undo, updatedAt: now }).where(eq(datasets.id, id));
    if (replace) await tx.delete(datasetRows).where(eq(datasetRows.datasetId, id));
    await insertRows(tx, id, inserts);
    await mergeCells(tx, id, updates);
  }
  if (opts.applyLabels) {
    result.labels = await applyDatasetLabels(id, {}, {}, tx);
    if (result.labels?.skipped.length) throw new Error(result.labels.skipped[0].reason);
  }
  return result;
}

export async function undoImport(id: string, revision: string) {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(datasets).where(eq(datasets.id, id)).for("update");
    if (!cur?.undo || cur.undo.revision !== revision || cur.updatedAt.toISOString() !== revision) throw new Error("Undo unavailable. This table has changed.");
    const [d] = await tx.update(datasets).set({ columns: cur.undo.columns, undo: null, updatedAt: new Date() }).where(eq(datasets.id, id)).returning(metaFields);
    await tx.delete(datasetRows).where(eq(datasetRows.datasetId, id));
    await insertRows(tx as unknown as DB, id, cur.undo.rows);
    return toMeta(d, cur.undo.rows.length);
  });
}

/** Merge cells into rows by id (per-row / per-cell edits). Returns how many rows exist of those given. */
export async function patchRows(id: string, updates: { id: string; values: Record<string, string> }[]): Promise<number> {
  const db = await getDb();
  if (!updates.length) return 0;
  return db.transaction(async (tx) => {
    const db = tx as unknown as DB;
    await db.select({ id: datasets.id }).from(datasets).where(eq(datasets.id, id)).for("update");
    const ids = [...new Set(updates.map((u) => u.id))];
    const found = await db
      .select({ id: datasetRows.id })
      .from(datasetRows)
      .where(and(eq(datasetRows.datasetId, id), inArray(datasetRows.id, ids)));
    if (found.length !== updates.length) return found.length;
    await mergeCells(db, id, updates);
    await touch(db, id);
    return found.length;
  });
}

/** Delete rows by id, or everything matching a filter. Returns the number deleted. */
export async function deleteRows(id: string, sel: { rowIds: string[] } | { filter: RowFilter }): Promise<number> {
  const db = await getDb();
  const where = "rowIds" in sel ? and(eq(datasetRows.datasetId, id), inArray(datasetRows.id, sel.rowIds.length ? sel.rowIds : [""]))! : filterWhere(id, sel.filter);
  return db.transaction(async (tx) => {
    const db = tx as unknown as DB;
    await db.select({ id: datasets.id }).from(datasets).where(eq(datasets.id, id)).for("update");
    const gone = await db.delete(datasetRows).where(where).returning({ id: datasetRows.id });
    await touch(db, id);
    return gone.length;
  });
}

export interface ApplyResult {
  created: number;
  updated: number;
  labelIds: string[];
  queued?: { snapshot: Label; design: string }[];
  skipped: { rowId: string; reason: string }[];
  overwrite?: string;
  status?: Record<string, { id: string; state: "new" | "changed" | "unchanged" | "conflict"; reason?: string; invert?: boolean }>;
}

interface ApplyOptions {
  preview?: boolean;
  changedOnly?: boolean;
  queue?: boolean;
  overwrite?: string;
}

/** Resolve both exact identities and pre-upgrade QR IDs. One conflicting
 * selected row stops the entire operation, including auto-apply on sync. */
export async function applyDatasetLabels(id: string, sel: RowSelection = {}, opts: ApplyOptions = {}, tx?: DB): Promise<ApplyResult | undefined> {
  if (!tx) return (await getDb()).transaction((t) => applyDatasetLabels(id, sel, opts, t as unknown as DB));
  const [d] = await tx.select(metaFields).from(datasets).where(eq(datasets.id, id)).for("update");
  if (!d) return undefined;
  const link = d.link;
  if (!link) throw new Error("Link this dataset to a template first");
  const queued: ApplyResult["queued"] = opts.queue && !opts.preview ? [] : undefined;
  const designs = new Map<string, string>();
  const tpls = await tx.select({ id: templates.id }).from(templates);
  const rows = await loadRows(tx, id, sel);
  if ("rowIds" in sel && new Set(sel.rowIds).size !== rows.length) throw new Error("Selected rows have changed. Review again.");
  if (rows.length > 50_000) throw new Error("Select at most 50,000 rows at a time.");
  const built = datasetToLabels({ id, name: d.name, columns: d.columns, rows, link }, rows, tpls);
  if (queued) {
    const hidden = hiddenIds(await packMembership(tx)).template;
    const used = [...new Set(built.map(({ label }) => label.templateId))];
    for (const part of chunks(used)) {
      const docs = await tx.select({ id: templates.id, doc: templates.doc }).from(templates)
        .where(inArray(templates.id, part)).for("share");
      for (const t of docs) if (!hidden.has(t.id)) designs.set(t.id, designStamp(t.doc));
    }
  }
  const dupes = new Set<string>();
  if (link.keyColumn && ("rowIds" in sel || "filter" in sel)) {
    const key = sql<string>`${datasetRows.cells}->>${link.keyColumn}`;
    const keys = await tx.select({ key: key.as("value") }).from(datasetRows).where(eq(datasetRows.datasetId, id)).groupBy(sql`1`).having(sql`count(*) > 1`);
    for (const r of keys) dupes.add(r.key);
  }
  const oldId = (row: DataRow) => legacyLabelIdForRow(link, row);
  const have = await labelCandidates(tx, built.flatMap((b) => [b.label.id, oldId(b.row)]), !opts.preview);
  const status: NonNullable<ApplyResult["status"]> = Object.create(null);
  const result: ApplyResult = { created: 0, updated: 0, labelIds: [], skipped: [] };
  const seen = new Set<string>();
  const writes: (typeof labels.$inferInsert)[] = [];
  const conflicts: string[][] = [];
  const now = new Date();
  for (const { label, row, problems } of built) {
    const identity = rowIdentity(link, row, id);
    const legacy = have.get(oldId(row));
    const exact = have.get(label.id);
    const owned = legacy && (sameOrigin(legacy.origin, identity) ||
      (!legacy.origin && legacy.tags.includes(`dataset:${id}`) && !link.shareApiKeys &&
        (!link.keyColumn || legacy.name === identity.key || !!link.nameColumn)));
    const prev = exact ?? (owned ? legacy : undefined);
    const target = prev?.id ?? label.id;
    let reason = problems[0];
    if (queued && !designs.has(label.templateId)) reason = "Restore the missing or disabled design before queueing.";
    if (dupes.has(identity.key)) reason = "Another row has the same key.";
    if (seen.has(target) || (exact && !sameOrigin(exact.origin, identity))) reason = "Label ID collision. Resolve the key before continuing.";
    seen.add(target);
    const value = {
      id: target, name: label.name, values: label.values, templateId: label.templateId,
      overrides: label.overrides ?? null, invert: label.invert ?? prev?.invert ?? null,
      tags: [...new Set([...(prev?.tags ?? []), ...(label.tags ?? [])])], updatedAt: now,
    };
    const next = labelDigest({ ...label, invert: value.invert ?? undefined });
    const current = prev && labelDigest(prev);
    const same = prev && current === next && value.tags.length === prev.tags.length;
    const manual = prev && !same && (!prev.origin || prev.origin.digest !== current);
    if (reason) result.skipped.push({ rowId: row.id, reason });
    else if (manual) conflicts.push([row.id, target, current!, next, identity.namespace, identity.key]);
    const state = reason || manual ? "conflict" : same ? "unchanged" : prev ? "changed" : "new";
    if (opts.preview) status[row.id] = { id: target, state, reason: reason || (manual ? "Edited independently or created before key tracking" : undefined), invert: value.invert ?? undefined };
    if (!same || !prev?.origin) writes.push({ ...value, origin: { ...identity, digest: next } });
    if (!same) prev ? result.updated++ : result.created++;
    if (!opts.changedOnly || !same) {
      result.labelIds.push(target);
      if (queued && !reason) queued.push({ snapshot: toLabel(value), design: designs.get(label.templateId)! });
    }
  }
  if (opts.preview) return { ...result, status };
  const overwrite = digest(conflicts);
  if (conflicts.length && opts.overwrite !== overwrite) {
    if (!result.skipped.length) result.overwrite = overwrite;
    for (const [rowId, target] of conflicts) result.skipped.push({ rowId, reason: `Review independently edited or legacy label ${target}.` });
  }
  if (result.skipped.length) return { ...result, created: 0, updated: 0, labelIds: [] };
  if (queued) result.queued = queued;
  // Existing candidates are locked. Insert new IDs separately so that a
  // concurrent creator cannot be overwritten by ON CONFLICT.
  for (const part of chunks(writes.filter((l) => !have.has(l.id)))) await tx.insert(labels).values(part);
  for (const part of chunks(writes.filter((l) => have.has(l.id)))) {
    await tx.insert(labels).values(part).onConflictDoUpdate({
      target: labels.id,
      set: {
        name: sql`excluded.name`, templateId: sql`excluded.template_id`, values: sql`excluded.values`,
        overrides: sql`excluded.overrides`, invert: sql`excluded.invert`, tags: sql`excluded.tags`,
        origin: sql`excluded.origin`, updatedAt: sql`excluded.updated_at`,
      },
    });
  }
  return result;
}

export interface DuplicateKey {
  value: string;
  count: number;
  rowIds: string[];
}

/**
 * Values of a column shared by more than one row, across the whole dataset.
 * With a key column these rows would map to the same label (application is blocked).
 * Empty values are reported too: rows with no key can't be told apart.
 */
export async function duplicateKeys(id: string, column: string, limit = 50): Promise<DuplicateKey[]> {
  const db = await getDb();
  // Key computed once in a subquery, so GROUP BY sees a single expression.
  const res = await db.execute(sql`
    select k as value, count(*)::int as n, (array_agg(id order by position))[1:20] as ids
    from (select coalesce(${datasetRows.cells}->>${column}, '') as k, ${datasetRows.id} as id, ${datasetRows.position} as position
          from ${datasetRows} where ${datasetRows.datasetId} = ${id}) t
    group by k having count(*) > 1 order by count(*) desc, k limit ${limit}`);
  // PGlite returns { rows }, postgres-js returns the rows array.
  const rows = (Array.isArray(res) ? res : (res as unknown as { rows: unknown[] }).rows) as { value: string; n: number; ids: string[] | null }[];
  return rows.map((r) => ({ value: r.value, count: Number(r.n), rowIds: r.ids ?? [] }));
}
