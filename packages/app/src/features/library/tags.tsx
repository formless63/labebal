"use client";
/**
 * User tags: free words people attach to labels, templates, stock and sizes
 * to find them again ("freezer", "outdoor", "garage"). Internal tags
 * (folder:, dataset:, pack...) are hidden from people; see `userTags`.
 */
import { cn } from "../../lib/utils";

import { userTags } from "./metadata";
export { parseTags, userTags } from "./metadata";

export function TagChips({ tags, className, onPick }: { tags: readonly string[] | undefined; className?: string; onPick?: (tag: string) => void }) {
  const list = userTags(tags);
  if (!list.length) return null;
  return (
    <span className={cn("flex flex-wrap gap-1", className)}>
      {list.map((t) =>
        onPick ? (
          <button key={t} type="button" className="rounded bg-muted px-1.5 py-px text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => onPick(t)} title={`Show only "${t}"`}>
            {t}
          </button>
        ) : (
          <span key={t} className="rounded bg-muted px-1.5 py-px text-[11px] text-muted-foreground">
            {t}
          </span>
        ),
      )}
    </span>
  );
}
