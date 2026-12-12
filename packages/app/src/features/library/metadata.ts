import type { Label } from "@labebal/core";

export const FOLDER_TAG = "folder:";

export const folderOf = (l: Pick<Label, "tags">): string => {
  const t = l.tags?.find((x) => x.startsWith(FOLDER_TAG));
  return t ? normalizeFolder(t.slice(FOLDER_TAG.length)) : "";
};

export const normalizeFolder = (path: string) =>
  path
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .join("/");

/** The label with its folder tag replaced ("" = no folder). */
export function withFolder(l: Label, path: string): Label {
  const p = normalizeFolder(path);
  const tags = (l.tags ?? []).filter((t) => !t.startsWith(FOLDER_TAG));
  if (p) tags.push(FOLDER_TAG + p);
  const { tags: _old, ...rest } = l;
  void _old;
  return tags.length ? { ...rest, tags } : rest;
}

/** Tags shown as tags (without the folder tag). */
export const plainTags = (l: Pick<Label, "tags">) => (l.tags ?? []).filter((t) => !t.startsWith(FOLDER_TAG));

/** Tags that are bookkeeping, not words a person typed. */
const INTERNAL = /^(folder|dataset|pack|reprint|source|run|seed):/;

export const userTags = (tags: readonly string[] | undefined) => (tags ?? []).filter((t) => !INTERNAL.test(t));

/** "Freezer, outdoor ,, garage" -> ["freezer", "outdoor", "garage"] (lower case, unique, max 20). */
export function parseTags(input: string): string[] {
  const out: string[] = [];
  for (const raw of input.split(/[,\n]/)) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40);
    if (t && !INTERNAL.test(t) && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 20);
}
