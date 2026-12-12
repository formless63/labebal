"use client";
/**
 * Library data access (TanStack Query). Edits update the cache immediately and
 * are saved to the server debounced, so typing in fields stays smooth.
 */
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { partsUsedBy, setLibraryParts, type Label, type LabelComponent, type Library, type Template, type TextStyle } from "@labebal/core";
import type { LibraryWithPacks } from "../packs/types";
import { deleteDocument, LIBRARY_KEY, restoreDrafts, scheduleDocument } from "./documents";
import { apiRoot } from "../../lib/base";

export { LIBRARY_KEY };

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.status === 204 ? (undefined as T) : res.json();
}

/**
 * The library's text styles and components are registered with core as soon
 * as the library arrives or changes, so every render (thumbnails, previews,
 * printing) resolves them; see core parts.ts.
 */
const register = <L extends Library>(lib: L) => {
  setLibraryParts({ styles: lib.styles ?? [], components: lib.components ?? [] });
  return lib;
};

/** Includes `packs` (which items come from which pack); disabled packs' items are left out. */
export async function fetchLibrary(signal?: AbortSignal) {
  const lib = await json<LibraryWithPacks>(await fetch(`${apiRoot()}/library`, { signal }));
  signal?.throwIfAborted();
  return register(restoreDrafts(lib));
}

export function useLibrary() {
  return useQuery({ queryKey: LIBRARY_KEY, queryFn: ({ signal }) => fetchLibrary(signal), staleTime: 30_000 });
}

const patchCache = (qc: QueryClient, fn: (lib: Library) => Library) =>
  qc.setQueryData<Library>(LIBRARY_KEY, (lib) => (lib ? register(fn(lib)) : lib));

/** New identity for templates using a changed part, so memoised previews redraw. */
function touchUsers(lib: Library, uses: (t: Template, parts: Library) => boolean): Library {
  return { ...lib, templates: lib.templates.map((t) => (uses(t, lib) ? { ...t } : t)) };
}
const usesStyle = (id: string) => (t: Template, lib: Library) => partsUsedBy(t, lib).styles.some((s) => s.id === id);
const usesComponent = (id: string) => (t: Template, lib: Library) => partsUsedBy(t, lib).components.some((c) => c.id === id);

const upsert = <T extends { id: string }>(list: T[] | undefined, item: T) =>
  list?.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...(list ?? []), item];

export function useLibraryActions() {
  const qc = useQueryClient();
  return {
    saveLabel(label: Label, opts: { immediate?: boolean } = {}) {
      const result = scheduleDocument(qc, "labels", label, opts.immediate ? 0 : 400);
      patchCache(qc, (lib) => ({ ...lib, labels: upsert(lib.labels, label) }));
      return result;
    },

    deleteLabel: (id: string) => deleteDocument(qc, "labels", id).catch(() => false),

    saveTemplate(t: Template, opts: { immediate?: boolean; base?: Template } = {}) {
      const result = scheduleDocument(qc, "templates", t, opts.immediate ? 0 : 800, opts.base);
      patchCache(qc, (lib) => ({ ...lib, templates: upsert(lib.templates, t) }));
      return result;
    },

    saveStyle(s: TextStyle, opts: { immediate?: boolean } = {}) {
      const result = scheduleDocument(qc, "styles", s, opts.immediate ? 0 : 500);
      patchCache(qc, (lib) => touchUsers({ ...lib, styles: upsert(lib.styles, s) }, usesStyle(s.id)));
      return result;
    },

    deleteStyle: (id: string) => deleteDocument(qc, "styles", id),

    saveComponent(c: LabelComponent, opts: { immediate?: boolean; base?: LabelComponent } = {}) {
      const result = scheduleDocument(qc, "components", c, opts.immediate ? 0 : 600, opts.base);
      patchCache(qc, (lib) => touchUsers({ ...lib, components: upsert(lib.components, c) }, usesComponent(c.id)));
      return result;
    },

    deleteComponent: (id: string) => deleteDocument(qc, "components", id),

    async importLibrary(lib: Pick<Library, "templates" | "labels" | "styles" | "components">) {
      const res = await fetch(`${apiRoot()}/import`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(lib),
      }).then((r) => json<{ templates: number; labels: number }>(r));
      await qc.invalidateQueries({ queryKey: LIBRARY_KEY });
      return res;
    },
  };
}
