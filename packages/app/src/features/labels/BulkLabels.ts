import { sha256Hex, stableJson, type Label, type Library, type Template } from "@labebal/core";
import type { QueryClient } from "@tanstack/react-query";
import { apiRoot } from "../../lib/base";
import { getOperator, getScope } from "../auth/session";
import { labelBatch, type Edits } from "../library/batch";
import { folderOf, parseTags, userTags } from "../library/metadata";
import { LIBRARY_KEY, writeStatus } from "./documents";

export interface GridRow {
  source: Label;
  edits: Edits;
}
export const rowId = (r: GridRow) => r.edits.copyId ?? r.source.id;
export const columnFor = (key: string) => "field:" + key;
export const fieldKey = (col: string) => col.slice("field:".length);
export const canFill = (t: Template, col: string) => !col.startsWith("field:") || t.fields.some((f) => !f.askAtPrint && f.key === fieldKey(col));

export function cell({ source, edits }: GridRow, col: string): string {
  if (col === "name") return edits.name ?? source.name;
  if (col === "tags") return edits.tags ?? userTags(source.tags).join(", ");
  if (col === "folder") return edits.folder ?? folderOf(source);
  const key = fieldKey(col);
  return edits.values?.[key] ?? source.values[key] ?? "";
}

export function fill(row: GridRow, col: string, value: string): GridRow {
  const { source, edits } = row;
  if (col === "add" || col === "remove") {
    const words = (v: string) => v.split(/[,\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const tags = words(cell(row, "tags")), change = words(value);
    value = (col === "add" ? [...new Set([...tags, ...change])] : tags.filter((t) => !change.includes(t))).join(", ");
    col = "tags";
  }
  const next = { ...edits };
  const unchanged = value === cell({ source, edits: {} }, col);
  if (col === "name" || col === "tags" || col === "folder") {
    if (unchanged) delete next[col];
    else next[col] = value;
  } else {
    const key = fieldKey(col);
    const values = { ...edits.values, [key]: value };
    if (unchanged) delete values[key];
    if (Object.keys(values).length) next.values = values;
    else delete next.values;
  }
  return { source, edits: next };
}

export function invalidEdit({ source, edits }: GridRow) {
  if (edits.name !== undefined && (!edits.name.trim() || edits.name.trim().length > 500)) return "Use a name of 1–500 characters.";
  if (edits.tags !== undefined) {
    const tags = edits.tags.split(/[,\n]/).map((s) => s.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean);
    if (new Set(tags).size !== parseTags(edits.tags).length || tags.some((t) => t.length > 40))
      return "Use up to 20 tags, 40 characters each. Internal tags are reserved.";
  }
  if (edits.folder && edits.folder.length > 300) return "Use a folder path of at most 300 characters.";
  if (Object.values(edits.values ?? {}).some((v) => v.length > 50_000)) return "A field exceeds 50,000 characters.";
  if (!source.id) return "Missing source ID.";
}

/** Snapshot hashes are taken from the rows the operator actually edited.
 * A refetch behind the grid must never silently advance the base revision. */
export async function saveGrid(qc: QueryClient, scope: string | null, rows: GridRow[], templates: Map<string, Template>) {
  const revisions = new Map<string, Promise<string>>();
  const changes = await Promise.all(rows.map(async ({ source, edits }) => {
    const id = source.templateId;
    if (!revisions.has(id)) revisions.set(id, sha256Hex(stableJson(templates.get(id))));
    return {
      ...edits, source: source.id, templateId: id, templateRevision: await revisions.get(id),
      labelRevision: await sha256Hex(stableJson(source.tags?.length ? source : { ...source, tags: undefined })),
    };
  }));
  if (scope !== getScope()) throw new Error("Operator changed. Reopen the grid.");
  if (rows.some(({ source }) => writeStatus("labels", source.id) !== "saved" || writeStatus("templates", source.templateId) !== "saved"))
    throw new Error("Resolve pending label or template saves first.");
  const payload = labelBatch.safeParse({ operator: getOperator(), rows: changes });
  if (!payload.success) throw new Error("Review highlighted values and save up to 1,000 labels at a time.");
  const response = await fetch(apiRoot() + "/library", {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(payload.data), redirect: "error",
  });
  const result = await response.json() as { saved?: Label[]; error?: string };
  if (!response.ok) {
    if (response.status === 409 && scope === getScope()) void qc.invalidateQueries({ queryKey: LIBRARY_KEY });
    throw new Error(result.error ?? "Couldn't save changes.");
  }
  if (!result.saved || result.saved.length !== rows.length) throw new Error("Missing save receipt. Review the library.");
  if (getScope() !== scope) return;
  await qc.cancelQueries({ queryKey: LIBRARY_KEY });
  if (getScope() !== scope) return;
  const saved = new Map(result.saved.map((r) => [r.id, r]));
  qc.setQueryData<Library>(LIBRARY_KEY, (lib) => lib && ({
    ...lib, labels: [...lib.labels.filter((l) => !saved.has(l.id)), ...saved.values()],
  }));
  void qc.invalidateQueries({ queryKey: LIBRARY_KEY });
}
