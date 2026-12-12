"use client";
import { fileSafe, sha256Hex, stableJson, type Label, type LabelComponent, type Library, type Template, type TextStyle } from "@labebal/core";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRoot } from "../../lib/base";
import { confirmDialog } from "../../components/dialogs";
import { getScope } from "../auth/session";
import { attachedRevision } from "./document-revision";
import { whoHeader } from "./history-client";

export const LIBRARY_KEY = ["library"] as const;
type Docs = { templates: Template; labels: Label; components: LabelComponent; styles: TextStyle };
type Kind = keyof Docs;
type Doc = Docs[Kind];
type Draft = { kind: Kind; id: string; base?: Doc; doc: Doc };
type Entry = Draft & {
  scope: string | null;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<boolean>;
  failed?: boolean;
  deleting?: boolean;
  client?: QueryClient;
};
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());
export function subscribeWrites(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const prefix = (scope: string | null) => `labebal.draft:${scope}:`;
const keyOf = (kind: Kind, id: string, scope = getScope()) => prefix(scope) + kind + ":" + id;
const url = (kind: Kind, id: string) => apiRoot() + "/" + kind + "/" + encodeURIComponent(id);
const current = (qc: QueryClient, kind: Kind, id: string) => qc.getQueryData<Library>(LIBRARY_KEY)?.[kind]?.find((d) => d.id === id);
export const writeStatus = (kind: Kind, id: string) => {
  const e = entries.get(keyOf(kind, id));
  return !e ? "saved" : e.failed ? "error" : e.running ? "saving" : "pending";
};

function persist(e: Entry) {
  const { scope, base, doc, kind, id } = e;
  if (!scope) return;
  try {
    const key = keyOf(kind, id, scope);
    if (entries.has(key)) sessionStorage.setItem(key, JSON.stringify({ kind, id, base, doc }));
    else sessionStorage.removeItem(key);
  } catch {
    toast.warning("Browser draft storage unavailable. Keep this tab open until saved.", { id: "draft-storage" });
  }
}

async function exportDraft(e: Entry) {
  const key = keyOf(e.kind, e.id, e.scope);
  const doc = e.doc;
  const { download } = await import("../library/export");
  if (e.scope !== getScope() || entries.get(key) !== e) return;
  download(JSON.stringify({ version: 2, [e.kind]: [doc] }, null, 2), fileSafe(doc.name) + "-draft.json", "application/json");
  const confirmed = await confirmDialog({
    title: "Open the saved library?",
    description: "Check that your draft downloaded before continuing. Reopening removes this draft from the tab. You can keep editing by choosing Cancel.",
    confirmLabel: "Reopen saved",
  });
  if (!confirmed || e.scope !== getScope() || entries.get(key) !== e || e.doc !== doc || !e.failed) return;
  entries.delete(key);
  persist(e);
  notify();
  location.reload();
}

function showRetry(e: Entry, message: string) {
  toast.error(`Couldn't save “${e.doc.name}”. ${message}`, {
    id: keyOf(e.kind, e.id, e.scope), duration: Infinity,
    cancel: { label: "Export draft", onClick: () => void exportDraft(e) },
    action: { label: "Retry", onClick: () => { if (e.scope === getScope()) void flushDocument(e.kind, e.id); } },
  });
}

/** Reapply unsaved edits when the library is refetched. Restored drafts
 * require an explicit retry and retain their original compare-and-set base. */
export function restoreDrafts<L extends Library>(lib: L): L {
  const scope = getScope();
  if (scope) {
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i)!;
        if (!key.startsWith(prefix(scope)) || entries.has(key)) continue;
        const draft: Draft = JSON.parse(sessionStorage.getItem(key)!);
        if (key !== keyOf(draft.kind, draft.id) || draft.id !== draft.doc.id) continue;
        const e = { ...draft, scope, failed: true };
        entries.set(key, e);
        showRetry(e, "Recovered unsaved work in this tab.");
      }
    } catch { toast.warning("Could not read browser drafts.", { id: "draft-storage" }); }
  }
  for (const e of entries.values()) {
    if (e.scope !== scope) continue;
    const list = lib[e.kind] ?? [];
    const i = list.findIndex((x) => x.id === e.id);
    if (e.deleting) {
      if (i >= 0) list.splice(i, 1);
    } else if (i >= 0) list[i] = e.doc;
    else lib = { ...lib, [e.kind]: [...list, e.doc] };
  }
  return lib;
}

export async function matchHeaders(base?: Doc): Promise<Record<string, string>> {
  // The library omits empty label tags when reading back a saved label.
  if (base && "templateId" in base && !base.tags?.length) base = { ...base, tags: undefined };
  return base ? { "if-match": `"${await sha256Hex(stableJson(base))}"` } : { "if-none-match": "*" };
}

export function scheduleDocument<K extends Kind>(qc: QueryClient, kind: K, doc: Docs[K], delay: number, base = current(qc, kind, doc.id)) {
  const key = keyOf(kind, doc.id);
  const e: Entry = entries.get(key) ?? { kind, id: doc.id, doc, base, scope: getScope() };
  if (e.deleting) return Promise.resolve(false);
  // Cancel a stale library read before the optimistic cache write.
  void qc.cancelQueries({ queryKey: LIBRARY_KEY, exact: true });
  e.client = qc;
  entries.set(key, e);
  clearTimeout(e.timer);
  e.doc = doc;
  e.failed = false;
  persist(e);
  if (!delay) return flushDocument(kind, doc.id);
  e.timer = setTimeout(() => void flushDocument(kind, doc.id), delay);
  notify();
}

export async function flushDocument(kind: Kind, id: string): Promise<boolean> {
  const key = keyOf(kind, id);
  const e = entries.get(key);
  if (!e) return true;
  if (e.deleting) return false;
  clearTimeout(e.timer);
  if (e.running) {
    const ok = await e.running;
    if (e.deleting || e.scope !== getScope()) return false;
    return entries.get(key) === e && !e.failed ? flushDocument(kind, id) : ok;
  }
  const doc = e.doc;
  e.failed = false;
  e.running = (async () => {
    try {
      const match = await matchHeaders(e.base);
      if (e.scope !== getScope()) return false;
      const res = await fetch(url(kind, id), {
        method: "PUT", headers: { "content-type": "application/json", ...whoHeader(), ...match }, body: JSON.stringify(doc),
      });
      if (!res.ok) throw new Error(res.status === 409 ? "The saved copy changed. Your draft is kept in this tab." : `Server returned ${res.status}.`);
      e.base = await res.json();
      if (doc === e.doc && !e.deleting) {
        // A read started during the PUT could still contain its old value.
        void e.client?.cancelQueries({ queryKey: LIBRARY_KEY, exact: true });
        entries.delete(key);
      }
      toast.dismiss(key);
      return true;
    } catch (err) {
      if (doc === e.doc && !e.deleting && e.scope === getScope()) {
        e.failed = true;
        showRetry(e, err instanceof Error ? err.message : "Save failed.");
      }
      return false;
    } finally {
      e.running = undefined;
      persist(e);
      notify();
    }
  })();
  notify();
  return e.running;
}

export async function deleteDocument(qc: QueryClient, kind: Kind, id: string, cascade?: { template: Template; labels: Label[] }) {
  const key = keyOf(kind, id);
  const doc = cascade?.template ?? current(qc, kind, id);
  if (!doc) return;
  const pending = entries.get(key);
  const e: Entry = pending ?? { kind, id, doc, base: doc, scope: getScope() };
  if (e.deleting) return;
  clearTimeout(e.timer);
  e.deleting = true;
  entries.set(key, e);
  try {
    if (e.running && !await e.running) throw new Error("The previous save was not acknowledged.");
    if (e.base) {
      const headers = await matchHeaders(e.base);
      if (cascade?.labels.length) headers["x-labebal-delete-labels"] = await attachedRevision(cascade.labels);
      if (e.scope !== getScope()) throw new Error("Operator changed.");
      const res = await fetch(url(kind, id), { method: "DELETE", headers });
      if (!res.ok) throw new Error(res.status === 409 ? "This document or its attached labels changed. Reopen and review before deleting." : `Delete failed (${res.status}).`);
    }
    entries.delete(key);
    persist(e);
    toast.dismiss(key);
    await qc.cancelQueries({ queryKey: LIBRARY_KEY });
    qc.setQueryData<Library>(LIBRARY_KEY, (lib) => lib && ({
      ...lib, [kind]: lib[kind]?.filter((x) => x.id !== id),
      ...(cascade ? { labels: lib.labels.filter((l) => l.templateId !== id) } : {}),
    }));
  } catch (err) {
    if (!pending) entries.delete(key);
    else { e.deleting = false; e.failed = true; showRetry(e, "Delete failed. Your edits are retained."); }
    toast.error(String(err));
    throw err;
  } finally {
    notify();
    void qc.invalidateQueries({ queryKey: LIBRARY_KEY });
  }
}

export async function flushDependents(id: string, labelsOnly = false) {
  for (const e of entries.values()) {
    if (e.scope !== getScope()) continue;
    if ((!labelsOnly && e.kind === "templates" && e.id === id) || (e.kind === "labels" && (e.doc as Label).templateId === id)) {
      if (!await flushDocument(e.kind, e.id)) return false;
    }
  }
  return true;
}
