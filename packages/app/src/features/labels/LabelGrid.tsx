"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { IconCopy, IconRestore } from "@tabler/icons-react";
import { toast } from "sonner";
import type { Library } from "@labebal/core";
import { confirmDialog } from "../../components/dialogs";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { cn } from "../../lib/utils";
import { getScope } from "../auth/session";
import { canFill, cell, columnFor, fieldKey, fill, invalidEdit, rowId, saveGrid, type GridRow } from "./BulkLabels";

const PAGE = 40;

/** On touch screens, focus the dialog itself rather than the search box, so the keyboard doesn't cover the grid. */
function focusWithoutKeyboard(e: Event) {
  if (!window.matchMedia?.("(pointer: coarse)").matches) return;
  e.preventDefault();
  (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
}
const selectClass = "h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm";
interface Props {
  lib: Library;
  checked: Set<string>;
  onClose: () => void;
}

export function LabelGrid({ lib, checked, onClose }: Props) {
  const qc = useQueryClient();
  const [snapshot] = useState(lib);
  const [scope] = useState(getScope);
  const [selected, setSelected] = useState(() => new Set(checked));
  const anchor = useRef<string | null>(null);
  const [drafts, setDrafts] = useState(new Map<string, GridRow>());
  const [query, setQuery] = useState("");
  const [template, setTemplate] = useState("");
  const [review, setReview] = useState(false);
  const [page, setPage] = useState(0);
  const [action, setAction] = useState("add");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const templates = useMemo(() => new Map(snapshot.templates.map((t) => [t.id, t])), [snapshot]);
  const original = useMemo(() => snapshot.labels.filter((l) => templates.has(l.templateId)).map((source): GridRow => ({ source, edits: {} })), [snapshot, templates]);
  // Keep rows in place while typing, even if the edited value no longer matches.
  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return original.filter((row) => {
      const { source } = row;
      if (template && source.templateId !== template) return false;
      if (!words.length) return true;
      const t = templates.get(source.templateId);
      const text = [source.name, source.id, t?.name, ...(t?.tags ?? []), cell(row, "tags"), cell(row, "folder"), ...Object.values(source.values)].join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [original, query, template, templates]);
  const shown = review ? [...drafts.values()] : filtered.map((r) => drafts.get(rowId(r)) ?? r);
  const chosen = shown.filter((r) => selected.has(rowId(r)));
  const last = Math.max(0, Math.ceil(shown.length / PAGE) - 1);
  const start = Math.min(page, last) * PAGE;
  const visible = shown.slice(start, start + PAGE);
  const selectedTemplates = new Set(chosen.map((r) => r.source.templateId));
  const fields = (ids: Set<string>) => {
    const cols = new Map<string, string>();
    for (const id of ids) for (const f of templates.get(id)?.fields ?? []) {
      if (!f.askAtPrint) cols.set(columnFor(f.key), f.label);
    }
    return [...cols];
  };
  const columns = [["name", "Label"], ["folder", "Folder"], ["tags", "Tags"], ...fields(new Set(visible.map((r) => r.source.templateId)))];
  const shared = fields(selectedTemplates).filter(([key]) => [...selectedTemplates].every((id) => canFill(templates.get(id)!, key)));
  const allowed = !action.startsWith("field:") || shared.some(([key]) => key === action);
  const issues = [...drafts.values()].filter(invalidEdit);
  const dirty = drafts.size > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function resetSelection() {
    setSelected(new Set());
    anchor.current = null;
    setPage(0);
    setAction("add");
    setValue("");
  }
  function check(index: number, extend: boolean) {
    const id = rowId(shown[index]);
    const from = extend ? shown.findIndex((r) => rowId(r) === anchor.current) : -1;
    const next = new Set(selected);
    if (from < 0) anchor.current = id;
    for (let i = from < 0 ? index : Math.min(from, index); i <= Math.max(from, index); i++) {
      const key = rowId(shown[i]);
      if (selected.has(id)) next.delete(key);
      else next.add(key);
    }
    setSelected(next);
  }
  function stage(rows: GridRow[]) {
    const next = new Map(drafts);
    for (const r of rows) {
      if (Object.keys(r.edits).length) next.set(rowId(r), r);
      else next.delete(rowId(r));
    }
    if (next.size > 1000) return toast.error("Save up to 1,000 labels at once.");
    setDrafts(next);
    setError("");
  }
  function duplicate() {
    if (drafts.size + chosen.length > 1000) return toast.error("Save up to 1,000 labels at once.");
    const copies = chosen.map((r) => ({ source: r.source, edits: { ...r.edits, copyId: "l-" + crypto.randomUUID(), name: cell(r, "name") + " copy" } }));
    stage(copies);
    setReview(true);
    setPage(Math.floor(drafts.size / PAGE));
    setSelected(new Set(copies.map(rowId)));
    anchor.current = null;
  }
  function paste(e: React.ClipboardEvent, y: number, x: number) {
    const data = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    if (!data.includes("\t") && (!data.includes("\n") || e.target instanceof HTMLTextAreaElement)) return;
    e.preventDefault();
    const pending: GridRow[] = [];
    for (const line of data.split("\n")) {
      let r = shown[y++];
      if (!r) return toast.error("Paste extends past the last label.");
      let offset = x;
      for (const v of line.split("\t")) {
        const col = columns[offset++]?.[0];
        if (!col || !canFill(templates.get(r.source.templateId)!, col)) return toast.error("Paste crosses unavailable fields. Filter by template first.");
        r = fill(r, col, v);
      }
      pending.push(r);
    }
    stage(pending);
  }
  async function close() {
    if (!busy && (!dirty || await confirmDialog({ title: "Discard grid edits?", description: `${drafts.size} rows have unsaved changes.`, confirmLabel: "Discard", destructive: true }))) onClose();
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      await saveGrid(qc, scope, [...drafts.values()], templates);
      toast.success(`Saved ${drafts.size} labels`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not confirm the save. Review the library.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) void close(); }}>
      <DialogContent className="flex h-[94dvh] min-w-0 flex-col gap-2 overflow-y-auto p-3 sm:max-w-[96vw]" showCloseButton={false} onOpenAutoFocus={focusWithoutKeyboard}>
        <DialogHeader className="gap-0 text-left">
          <DialogTitle>Label grid</DialogTitle>
          <DialogDescription className="max-sm:hidden">Shift-click to select a range. Paste spreadsheet cells or edit individual values. Copies are independent of linked data.</DialogDescription>
        </DialogHeader>
        <fieldset className="flex min-w-0 flex-wrap items-center gap-1.5" disabled={busy}>
          <Input className="min-w-32 flex-1" type="search" placeholder="Search labels, tags and values" aria-label="Search grid" disabled={review}
            value={query} onChange={(e) => { setQuery(e.target.value); resetSelection(); }} />
          <select className={selectClass} aria-label="Filter by template" value={template} disabled={review} onChange={(e) => { setTemplate(e.target.value); resetSelection(); }}>
            <option value="">All templates</option>
            {snapshot.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <Button size="sm" variant={review ? "secondary" : "outline"} aria-pressed={review} onClick={() => { setReview(!review); resetSelection(); }}>
            {review ? "All labels" : `Review edits (${drafts.size})`}
          </Button>
        </fieldset>
        <fieldset className="flex min-w-0 flex-wrap items-center gap-1.5" disabled={busy || !chosen.length}>
          <span className="text-xs tabular-nums">{chosen.length} of {shown.length} selected</span>
          <Button variant="outline" size="sm" onClick={duplicate}><IconCopy /> Duplicate</Button>
          <select className={selectClass} aria-label="Bulk action" value={allowed ? action : ""} onChange={(e) => { setAction(e.target.value); setValue(""); }}>
            {!allowed && <option value="" disabled>Choose an action</option>}
            <option value="add">Add tags</option><option value="remove">Remove tags</option>
            <option value="folder">Move to folder</option>
            {shared.map(([key, label]) => <option key={key} value={key}>Set {label} ({fieldKey(key)})</option>)}
          </select>
          <Input className="min-w-28 flex-1" placeholder={action === "folder" ? "Blank moves to root" : action.startsWith("field:") ? "Blank clears field" : "Comma-separated tags"}
            aria-label="Bulk value" value={value} onChange={(e) => setValue(e.target.value)} />
          <Button variant="outline" size="sm" disabled={!allowed || (!value.trim() && ["add", "remove"].includes(action))}
            onClick={() => stage(chosen.map((r) => fill(r, action, value)))}>Apply</Button>
        </fieldset>
        <div className="min-h-40 flex-1 overflow-auto rounded-md border">
          <table className="w-full border-separate border-spacing-0 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr>
                <th className="sticky left-0 bg-muted p-2">
                  <Checkbox disabled={busy || !shown.length} aria-label="Select all matching labels" checked={chosen.length ? chosen.length === shown.length || "indeterminate" : false}
                    onClick={() => { anchor.current = null; setSelected(new Set(chosen.length === shown.length ? [] : shown.map(rowId))); }} />
                </th>
                {columns.map(([key, label]) => <th key={key} title={key} className="min-w-44 border-l px-2 py-2 font-medium whitespace-nowrap">{label}</th>)}
              </tr>
            </thead>
            <tbody>{visible.map((r, i) => {
              const id = rowId(r);
              const t = templates.get(r.source.templateId)!;
              const issue = invalidEdit(r);
              return (
                <tr key={id} className={cn("group", selected.has(id) && "bg-accent/50", issue && "bg-destructive/10")}>
                  <td className="sticky left-0 border-t bg-popover p-2">
                    <Checkbox disabled={busy} checked={selected.has(id)} aria-label={`Select ${cell(r, "name")}`} onClick={(e) => check(start + i, e.shiftKey)} />
                  </td>
                  {columns.map(([key, label], j) => {
                    const props = {
                      disabled: busy, value: cell(r, key), "aria-label": `${label}, row ${start + i + 1}`,
                      className: "block w-full min-w-44 rounded-sm border-0 bg-transparent px-2 py-1.5 outline-none focus:bg-background focus:ring-2 focus:ring-inset focus:ring-ring",
                      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => stage([fill(r, key, e.target.value)]),
                      onPaste: (e: React.ClipboardEvent) => paste(e, start + i, j),
                      onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                        if (e.key !== "Enter" || e.currentTarget instanceof HTMLTextAreaElement || e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        const tr = e.currentTarget.closest("tr");
                        const sibling = e.shiftKey ? tr?.previousElementSibling : tr?.nextElementSibling;
                        sibling?.children[j + 1]?.querySelector<HTMLElement>("input,textarea")?.focus();
                      },
                    };
                    return (
                      <td key={key} className={cn("border-t border-l", !canFill(t, key) && "bg-muted/60")}>
                        {canFill(t, key) ? key.startsWith("field:") && t.fields.find((f) => f.key === fieldKey(key))?.type === "multiline"
                          ? <textarea rows={2} {...props} /> : <input {...props} /> : <span className="px-2 text-muted-foreground">—</span>}
                        {j === 0 && <div className="flex items-center gap-1 px-2 pb-1 text-xs text-muted-foreground">
                          <span className="max-w-44 truncate" title={id}>{t.name}</span>
                          {!r.edits.copyId && r.source.tags?.some((tag) => tag.startsWith("dataset:")) && <span title="Linked dataset">Linked</span>}
                          {r.edits.copyId && <span>Copy</span>}
                          {drafts.has(id) && <button type="button" className="ml-auto text-primary" disabled={busy} title="Undo row" aria-label={`Undo row ${start + i + 1}`}
                            onClick={() => { const next = new Map(drafts); next.delete(id); setDrafts(next); setError(""); }}><IconRestore className="size-4" /></button>}
                        </div>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}</tbody>
          </table>
          {!shown.length && <p className="p-4 text-muted-foreground">{review ? "No staged edits." : "No matching labels."}</p>}
        </div>
        {(error || issues.length > 0) && <p role="alert" className="text-destructive">{error || `${issues[0].source.name} — ${invalidEdit(issues[0])}`}</p>}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="sm" disabled={start === 0} onClick={() => setPage(start / PAGE - 1)}>Previous</Button>
          <span className="text-xs tabular-nums">{shown.length ? start + 1 : 0}–{start + visible.length} of {shown.length}</span>
          <Button variant="outline" size="sm" disabled={start / PAGE >= last} onClick={() => setPage(start / PAGE + 1)}>Next</Button>
          <span className="ml-auto" />
          <Button variant="outline" disabled={busy} onClick={() => void close()}>Cancel</Button>
          <Button disabled={busy || !dirty || !!issues.length} onClick={() => void save()}>{busy ? "Saving…" : `Save all (${drafts.size})`}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
