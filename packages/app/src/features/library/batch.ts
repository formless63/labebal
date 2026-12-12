import { z } from "zod";
import type { Label } from "@labebal/core";
import { FOLDER_TAG, parseTags, userTags, withFolder } from "./metadata";

const id = z.string().min(1).max(200);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const rowChange = z.strictObject({
  source: id,
  templateId: id,
  labelRevision: revision,
  templateRevision: revision,
  copyId: z.string().regex(/^l-[a-f0-9-]{36}$/).optional(),
  name: z.string().trim().min(1).max(500).optional(),
  folder: z.string().max(300).optional(),
  tags: z.string().max(1000).optional(),
  values: z.record(id, z.string().max(50_000)).optional(),
});

export const labelBatch = z.strictObject({
  operator: z.string().nullable(),
  rows: z.array(rowChange).min(1).max(1000),
});

export type LabelChange = z.infer<typeof rowChange>;
export type Edits = Pick<LabelChange, "name" | "folder" | "tags" | "values" | "copyId">;

/** Copies retain their folder, artwork and visible tags. Only the source
 * stays linked to its pack, dataset, or API origin. */
export function applyEdits(source: Label, edits: Edits): Label {
  let out = { ...source, id: edits.copyId ?? source.id, name: edits.name?.trim() ?? source.name };
  if (edits.values) out.values = { ...out.values, ...edits.values };
  if (edits.tags !== undefined || edits.copyId) {
    const own = userTags(source.tags);
    const internal = (source.tags ?? []).filter((t) => !own.includes(t) && (!edits.copyId || t.startsWith(FOLDER_TAG)));
    out.tags = [...internal, ...(edits.tags === undefined ? own : parseTags(edits.tags))];
    if (!out.tags.length) delete out.tags;
  }
  if (edits.folder !== undefined) out = withFolder(out, edits.folder);
  return out;
}
