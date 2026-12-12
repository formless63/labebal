import { asc, eq, sql } from "drizzle-orm";
import { testCondition } from "@labebal/core";
import type { DB } from "../db";
import { datasets, datasetRows, labels, stations, type automationRules } from "../db/schema";
import { usesRows, type Condition, type RuleSpec } from "../features/automation/model";
import { digest } from "./label-origin";
import { stationSnapshot } from "./stations-view";

export type RuleRow = typeof automationRules.$inferSelect;
export type Baseline = NonNullable<RuleRow["state"]>;
export class RuleError extends Error {}
export const lifetime = 5 * 60_000;

function matches(condition: Condition, values: Record<string, string>) {
  const { op, column, value, not } = condition;
  if (op === "below" || op === "above" || op === "atMost" || op === "atLeast") {
    const cell = values[column]?.trim();
    if (!cell || !Number.isFinite(Number(cell))) return false;
    const n = Number(cell), v = Number(value);
    return not !== (op === "below" ? n < v : op === "above" ? n > v : op === "atMost" ? n <= v : n >= v);
  }
  return testCondition({ op, column, value, not }, values);
}

export async function destinations(tx: DB, spec: RuleSpec) {
  const targets = [];
  for (const route of spec.routes) {
    const [row] = await tx.select().from(stations).where(eq(stations.id, route.stationId));
    if (!row?.enabled) throw new RuleError("Select an enabled station.");
    if (spec.automatic && row.printerId === "local") throw new RuleError("Unattended printing needs an assigned network printer.");
    const snap = await stationSnapshot(tx, { ...row, lastSeen: null, busy: false, uncertain: false }, "");
    const tile = snap?.board.tiles[route.index];
    if (!snap || !tile || !snap.ids.includes(tile.labelId)) throw new RuleError("Select an available station tile.");
    if (!Number.isInteger(tile.qty) || tile.qty < 1 || tile.qty > 10) throw new RuleError("Choose a tile with 1–10 copies.");
    const [label] = await tx.select({ name: labels.name }).from(labels).where(eq(labels.id, tile.labelId));
    if (!label) throw new RuleError("The selected label has been removed.");
    const destination = [row.name, snap.printer?.name ?? "Paired printer", label.name, tile.sizeId, "×" + tile.qty].join(" · ");
    targets.push({ destination, pin: snap.pin });
  }
  return targets;
}

export interface InputRow { key: string; value: string; route: number; low: boolean }

/** Compare values by stable business key. Replacing a source with identical
 * content, even under different internal row IDs, must never trigger a run. */
export async function inputs(tx: DB, spec: RuleSpec, previous?: string) {
  if (!usesRows(spec.trigger)) return { source: "", rows: [{ key: "", value: "", route: 0, low: false }] };
  const [dataset] = await tx.select({ columns: datasets.columns, version: sql<string>`xmin::text` })
    .from(datasets).where(eq(datasets.id, spec.datasetId)).for("share");
  if (!dataset) throw new RuleError("The source dataset is missing.");
  if (previous === dataset.version) return null;
  const fields = new Set(dataset.columns.map((c) => c.id));
  if (!fields.has(spec.key) || (spec.trigger === "restock" && !fields.has(spec.stock))
    || spec.routes.some((r) => r.conditions.some((c) => !fields.has(c.column)))) throw new RuleError("Review the source columns.");
  const data = await tx.select({ cells: datasetRows.cells }).from(datasetRows)
    .where(eq(datasetRows.datasetId, spec.datasetId)).orderBy(asc(datasetRows.position)).limit(5001);
  if (data.length > 5000) throw new RuleError("Use a source with at most 5,000 rows.");
  const keys = new Set<string>();
  const rows: InputRow[] = [];
  for (const { cells } of data) {
    const key = cells[spec.key]?.trim();
    if (!key || keys.has(key)) throw new RuleError("The key column must be unique and nonblank.");
    keys.add(key);
    const stock = cells[spec.stock]?.trim();
    if (spec.trigger === "restock" && (!stock || !Number.isFinite(Number(stock)))) throw new RuleError("Stock counts must be numeric.");
    const low = spec.trigger === "restock" && Number(stock) <= spec.threshold;
    const route = spec.routes.findIndex((r) => r.conditions.every((c) => matches(c, cells)));
    // A restock job prints a fixed tile. While the same key remains low on
    // that route, a further decrease must neither cancel nor duplicate it.
    // Recovery or a changed destination invalidates the pending request.
    rows.push({ key: digest(key), value: low ? "low:" + route : digest(cells), low, route });
  }
  return { source: dataset.version, rows };
}

export async function inspect(tx: DB, spec: RuleSpec) {
  const targets = await destinations(tx, spec);
  const data = (await inputs(tx, spec))!;
  const matches = targets.map(() => 0);
  for (const row of data.rows) if (row.route >= 0 && (spec.trigger !== "restock" || row.low)) matches[row.route]++;
  const pins = targets.map((d) => d.pin);
  const seen = Object.fromEntries(data.rows.map((r) => [r.key, r.value]));
  return {
    preview: { token: digest([spec, pins, seen]), matches, examined: data.rows.length, destinations: targets.map((d) => d.destination) },
    pins, seen, source: data.source,
  };
}
