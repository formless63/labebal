/**
 * Full backup / restore of the tables declared in our schema, plus scheduled backups to the data volume.
 * File format and checks: `@labebal/core` backup.ts.
 */
import path from "node:path";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { getTableName, sql } from "drizzle-orm";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  backupFileName,
  backupsToPrune,
  bytesToHex,
  hexToBytes,
  planRestore,
  readBackupZip,
  writeBackupZip,
  type BackupManifest,
  type BackupRow,
  type BackupTable,
  type RestorePlan,
} from "@labebal/core";
import * as schema from "../db/schema";
import { getDb, HOST_MIGRATIONS_TABLE, type DB } from "../db";
import { env, featureOn, host } from "./host";
import { repairAssetHashes } from "./packs";

type Exec = Pick<DB, "execute">;
const rowsOf = <T>(r: unknown): T[] => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];
const q = (db: Exec, query: ReturnType<typeof sql>) => db.execute(query).then(rowsOf<Record<string, unknown>>);
const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`bad identifier ${name}`);
  return sql.raw(`"${name}"`);
};

type TableInfo = Omit<BackupTable, "rows">;

// Ownership follows the exported Drizzle tables, never names supplied by an archive or host.
const owned = Object.values(schema).map(getTableName).sort();
const ownedList = sql.join(owned.map((name) => sql`${name}`), sql`, `);
async function introspect(db: Exec): Promise<TableInfo[]> {
  const cols = await q(
    db,
    sql`select c.table_name as t, c.column_name as c, c.udt_name as type
        from information_schema.columns c
        join information_schema.tables tb on tb.table_name = c.table_name and tb.table_schema = c.table_schema
        where c.table_schema = current_schema() and tb.table_type = 'BASE TABLE' and c.table_name in (${ownedList})
        order by c.table_name, c.ordinal_position`,
  );
  const pks = await q(
    db,
    sql`select tc.table_name as t, kcu.column_name as c
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema and kcu.table_name = tc.table_name
        where tc.constraint_type = 'PRIMARY KEY' and tc.table_schema = current_schema()
        order by kcu.ordinal_position`,
  );
  const fks = await q(
    db,
    sql`select distinct tc.table_name as t, ccu.table_name as ref
        from information_schema.table_constraints tc
        join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
        where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = current_schema()`,
  );
  const tables = new Map<string, TableInfo>();
  for (const r of cols) {
    const t = String(r.t);
    if (!tables.has(t)) tables.set(t, { name: t, columns: [], primaryKey: [], dependsOn: [] });
    tables.get(t)!.columns.push({ name: String(r.c), type: String(r.type) });
  }
  for (const r of pks) tables.get(String(r.t))?.primaryKey.push(String(r.c));
  for (const r of fks) tables.get(String(r.t))?.dependsOn.push(String(r.ref));
  if (tables.size !== owned.length) throw new Error("Incomplete database. Run migrations before using backups.");
  return [...tables.values()];
}

/** Applied Drizzle migrations (schema version). */
async function migrations(db: Exec): Promise<BackupManifest["schema"]> {
  const table = host().db ? HOST_MIGRATIONS_TABLE : "__drizzle_migrations";
  const [exists] = await q(db, sql`select to_regclass(${"drizzle." + table}) as migration_table`);
  if (!exists.migration_table) return { migrations: 0 }; // host-managed schema
  const [r] = await q(db, sql`select count(*)::int as n, max(created_at)::text as last from drizzle.${ident(table)}`);
  return { migrations: Number(r.n), ...(r.last ? { lastMigrationAt: Number(r.last) } : {}) };
}

/** Snapshot only owned tables, including no rows from inherited host tables. */
export async function createBackup(reason = "manual"): Promise<{ zip: Uint8Array; manifest: BackupManifest }> {
  const db = await getDb();
  const { rows, manifest } = await db.transaction(async (tx) => {
    const infos = await introspect(tx);
    const rows: Record<string, BackupRow[]> = {};
    for (const t of infos) {
      const blobs = t.columns.filter((c) => c.type === "bytea").map((c) => c.name);
      const order = t.primaryKey.length ? sql.join(t.primaryKey.map(ident), sql`, `) : sql`1`;
      const [r] = await q(tx, sql`select coalesce(json_agg(x), '[]'::json)::text as data from (select * from only ${ident(t.name)} order by ${order}) x`);
      const list = JSON.parse(String(r.data)) as BackupRow[];
      for (const row of list) for (const b of blobs) if (typeof row[b] === "string") row[b] = hexToBytes(row[b] as string);
      rows[t.name] = list;
    }
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      app: "labebal",
      createdAt: new Date().toISOString(),
      schema: await migrations(tx),
      tables: infos.map((t) => ({ ...t, rows: rows[t.name].length })),
      reason,
    };
    return { rows, manifest };
  }, { isolationLevel: "repeatable read" });
  return { zip: await writeBackupZip({ manifest, rows }), manifest };
}

export type RestoreMode = "merge" | "replace";

export interface RestoreResult {
  plan: RestorePlan;
  manifest: BackupManifest;
  /** Rows written per table (merge: only new rows). */
  restored: Record<string, number>;
  dryRun: boolean;
  replaceBlocked: string[];
}

const BATCH = 500;

/**
 * Restore a backup zip.
 * - replace: empties owned tables only, retaining serial floors for reconciliation.
 * - merge: adds rows whose primary key (or other unique key) is not there yet; existing rows are kept.
 * `dryRun` only checks the file and returns the plan (row counts per table).
 */
export async function restoreBackup(bytes: Uint8Array, mode: RestoreMode, dryRun = false): Promise<RestoreResult> {
  const data = await readBackupZip(bytes);
  const db = await getDb();
  const infos = await introspect(db);
  const current = Object.fromEntries(infos.map((t) => [t.name, t.columns.map((c) => c.name)]));
  const plan = planRestore(data.manifest, { tables: current, migrations: (await migrations(db)).migrations });
  if (!plan.tables.length) throw new Error("No application tables found in this backup.");
  // Give admins an actionable preview. RESTRICT also enforces this if a new FK appears later.
  const external = await q(db, sql`
    select distinct fk.conrelid::regclass::text as dependent
    from pg_constraint fk
    join pg_class target on target.oid = fk.confrelid
    join pg_class source on source.oid = fk.conrelid
    where fk.contype = 'f' and target.relnamespace = current_schema()::regnamespace
      and target.relname in (${ownedList})
      and (source.relnamespace <> target.relnamespace or source.relname not in (${ownedList}))`);
  const replaceBlocked = external.map((r) => String(r.dependent));
  if (mode === "replace" && replaceBlocked.length)
    throw new Error(`Replace blocked by dependent tables: ${replaceBlocked.join(", ")}. Use merge instead.`);
  const restored: Record<string, number> = {};
  if (dryRun) {
    for (const t of plan.tables) restored[t] = data.rows[t]?.length ?? 0;
    return { plan, manifest: data.manifest, restored, dryRun, replaceBlocked };
  }
  await db.transaction(async (tx) => {
    // Serialize allocation with both restore modes. Even an old archive cannot rewind
    // a range reserved after the snapshot or forget a newer scope.
    const tables = sql.join(owned.map((name) => sql`only ${ident(name)}`), sql`, `);
    await tx.execute(sql`lock table ${tables} in access exclusive mode`);
    // A database restore must never forget a claimed physical print or
    // overwrite a station while a browser could still be sending one.
    if ((await q(tx, sql`select 1 from label_station_receipts where status in ('pending', 'uncertain') limit 1`)).length)
      throw new Error("Finish or resolve outstanding station prints before restoring.");
    const priorDefs = mode === "replace" ? await tx.select().from(schema.counters) : [];
    const floors = new Map<string, { counterId: string; scopeKey: string; next: number }>();
    function remember(row: BackupRow, next: number, existing = false) {
      const counterId = String(row.counter_id);
      const scopeKey = String(row.scope_key);
      const key = JSON.stringify([counterId, scopeKey]);
      const old = floors.get(key);
      if (existing && mode === "merge" && !old) return;
      floors.set(key, { counterId, scopeKey, next: Math.max(next, old?.next ?? next) });
    }
    for (const row of data.rows.label_counter_values ?? []) remember(row, Number(row.next));
    for (const row of data.rows.label_counter_log ?? []) remember(row, Number(row.last) + 1);
    for (const row of await q(tx, sql`
      select counter_id, scope_key, next from label_counter_values
      union all
      select counter_id, scope_key, max(last) + 1 as next from label_counter_log group by counter_id, scope_key`))
      remember(row, Number(row.next), true);
    if (mode === "replace") {
      const replaceable = owned.filter((name) => name !== getTableName(schema.stationReceipts));
      await tx.execute(sql`truncate ${sql.join(replaceable.map((name) => sql`only ${ident(name)}`), sql`, `)} restrict`);
    }
    for (const name of plan.tables) {
      const info = infos.find((t) => t.name === name)!;
      const backupCols = new Set(data.manifest.tables.find((t) => t.name === name)!.columns.map((c) => c.name));
      const cols = info.columns.filter((c) => backupCols.has(c.name));
      if (!cols.length) continue;
      const colList = sql.join(cols.map((c) => ident(c.name)), sql`, `);
      const list = data.rows[name] ?? [];
      let n = 0;
      for (let i = 0; i < list.length; i += BATCH) {
        const batch = list.slice(i, i + BATCH).map((r) => {
          const o: BackupRow = {};
          for (const c of cols) o[c.name] = r[c.name] instanceof Uint8Array ? bytesToHex(r[c.name] as Uint8Array) : r[c.name];
          if (name === getTableName(schema.stations)) {
            o.revision = crypto.randomUUID();
            o.last_seen = null;
          }
          if (name === getTableName(schema.stationReceipts) && o.status === "pending") o.status = "uncertain";
          return o;
        });
        const res = await tx.execute(
          sql`insert into ${ident(name)} (${colList}) select ${colList} from json_populate_recordset(null::${ident(name)}, ${JSON.stringify(batch)}::json) on conflict do nothing returning 1`,
        );
        n += rowsOf(res).length;
      }
      restored[name] = n;
    }
    // Imported data must never trigger a physical job, including merge restores.
    await tx.update(schema.automationRules).set({ enabled: false, revision: sql`gen_random_uuid()::text`, state: null, issue: "Paused after restore. Preview before enabling." });
    await tx.update(schema.automationJobs).set({ status: "cancelled" }).where(sql`status = 'queued'`);
    for (let i = 0; i < priorDefs.length; i += BATCH)
      await tx.insert(schema.counters).values(priorDefs.slice(i, i + BATCH)).onConflictDoNothing();
    const paused = [...floors.values()].map((v) => ({ ...v, recovery: "paused" as const }));
    for (let i = 0; i < paused.length; i += BATCH)
      await tx.insert(schema.counterValues).values(paused.slice(i, i + BATCH)).onConflictDoUpdate({
        target: [schema.counterValues.counterId, schema.counterValues.scopeKey],
        set: { next: sql`excluded.next`, recovery: "paused", updatedAt: new Date() },
      });
  });
  await repairAssetHashes(db); // the backup may come from an older version
  return { plan, manifest: data.manifest, restored, dryRun, replaceBlocked };
}

/* ------------------------------------------------------------ scheduled backups */

export interface BackupSchedule {
  dir: string;
  /** Hours between backups; 0 = off. */
  intervalHours: number;
  keep: number;
}

export function backupSchedule(): BackupSchedule {
  const dataDir = env().LABEBAL_DATA_DIR ?? path.join(process.cwd(), ".data", "pglite");
  const dir = env().LABEBAL_BACKUP_DIR || path.join(path.dirname(dataDir), "backups");
  const every = env().LABEBAL_BACKUP_INTERVAL_HOURS;
  const intervalHours = every !== undefined && every !== "" ? Math.max(0, Number(every) || 0) : process.env.NODE_ENV === "production" ? 24 : 0;
  const keep = Math.max(1, Number(env().LABEBAL_BACKUP_KEEP) || 14);
  return { dir, intervalHours, keep };
}

export interface StoredBackup {
  name: string;
  size: number;
  createdAt: string;
}

export async function listStoredBackups(): Promise<StoredBackup[]> {
  const { dir } = backupSchedule();
  let names: string[] = [];
  try {
    names = await readdir(/* turbopackIgnore: true */ dir);
  } catch {
    return [];
  }
  const out: StoredBackup[] = [];
  for (const name of names.filter((n) => /^labebal-backup-.*\.zip$/.test(n)).sort().reverse()) {
    const s = await stat(path.join(dir, name));
    out.push({ name, size: s.size, createdAt: s.mtime.toISOString() });
  }
  return out;
}

const safeName = (name: string) => (/^labebal-backup-[\w.-]+\.zip$/.test(name) ? name : null);

export async function readStoredBackup(name: string): Promise<Uint8Array | null> {
  const n = safeName(name);
  if (!n) return null;
  try {
    return new Uint8Array(await readFile(path.join(backupSchedule().dir, n)));
  } catch {
    return null;
  }
}

/** Write a backup into the backup directory and prune old ones. */
export async function saveBackupToDisk(reason = "scheduled"): Promise<StoredBackup> {
  const { dir, keep } = backupSchedule();
  await mkdir(dir, { recursive: true });
  const { zip } = await createBackup(reason);
  const name = backupFileName();
  await writeFile(path.join(dir, name), zip);
  for (const old of backupsToPrune(await readdir(/* turbopackIgnore: true */ dir), keep)) await unlink(path.join(dir, old)).catch(() => undefined);
  return { name, size: zip.length, createdAt: new Date().toISOString() };
}

const g = globalThis as unknown as { __labebalBackupLast?: { at: string; ok: boolean; message: string } };

export const lastScheduledBackup = () => g.__labebalBackupLast ?? null;

/** One due check, shared by the host job runner and the in-process timer. */
export async function runDueBackup() {
  if (!featureOn("backups")) return;
  const { intervalHours } = backupSchedule();
  if (!intervalHours) return;
  try {
    const newest = (await listStoredBackups()).reduce((last, file) => Math.max(last, Date.parse(file.createdAt)), 0);
    if (Date.now() - newest < intervalHours * 3_600_000) return;
    const b = await saveBackupToDisk("scheduled");
    g.__labebalBackupLast = { at: new Date().toISOString(), ok: true, message: b.name };
  } catch (e) {
    g.__labebalBackupLast = { at: new Date().toISOString(), ok: false, message: String((e as Error).message ?? e) };
    console.error("scheduled backup failed", e);
  }
}
