import { sha256Hex, stableJson, type Label } from "@labebal/core";

/** Empty tags are omitted on read. Ignore list ordering when confirming a cascade. */
export const attachedRevision = (labels: Label[]) => sha256Hex(stableJson(
  labels.map((label) => ({ ...label, tags: label.tags?.length ? label.tags : undefined }))
    .sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1),
));
