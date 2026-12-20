"use client";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PRINT } from "../../components/nav";
import { Link } from "../../lib/router";
import { useRouter } from "../../lib/router";
import { IconDownload, IconListCheck, IconPrinter, IconTrash } from "@tabler/icons-react";
import { toast } from "sonner";
import { toCsv, type DataColumn, type DatasetLink, type Library } from "@labebal/core";
import { confirmDialog } from "../../components/dialogs";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { useLabelStore } from "../labels/store";
import { datasetWriter, invalidateRows, json, rowsKey, emptySelection, fetchFullDataset, selectionBody, selectionSize, send, useDatasetActions, type DatasetMeta, type RowQuery, type Selection } from "./api";
import { DataGrid } from "./DataGrid";
import { ImportRowsDialog } from "./ImportRowsDialog";
import { LinkPanel } from "./LinkPanel";
import { PreviewPanel } from "./PreviewPanel";
import { RulesPanel } from "./RulesPanel";
import { SourcePanel } from "./SourcePanel";
import { apiRoot } from "../../lib/base";

type MetaPatch = { name?: string; columns?: DataColumn[]; link?: DatasetLink | null };

/**
 * Edits one dataset. Name / columns / link save automatically (PATCH, only
 * what changed); rows are edited in the grid, which patches them itself.
 * Mount with `key={id}`.
 */
export function DatasetEditor({ initial, lib, onDeleted, initialQuery }: { initial: DatasetMeta; lib: Library; onDeleted: () => void; initialQuery?: RowQuery }) {
  const qc = useQueryClient();
  const writer = useMemo(() => datasetWriter(qc, initial.id), [qc, initial.id]);
  const { saver, flush } = writer;
  const [, redraw] = useReducer((n) => n + 1, 0);
  const restored = writer.patch;
  const [draftMeta, setDraft] = useState<DatasetMeta>(() => ({ ...initial, ...restored, link: restored.link === null ? undefined : restored.link ?? initial.link }));
  // Row count follows the server (it changes with adds / deletes / imports).
  const draft = useMemo(() => ({ ...draftMeta, rowCount: initial.rowCount }), [draftMeta, initial.rowCount]);
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const [query, setQuery] = useState<RowQuery>(initialQuery ?? {});
  const [matching, setMatching] = useState(initial.rowCount);
  const [tab, setTab] = useState(initial.link && !initialQuery?.q && !writer.dirty() ? "preview" : "rows");
  const { remove, applyLabels } = useDatasetActions();
  const enqueueMany = useLabelStore((s) => s.enqueueMany);
  const router = useRouter();
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);

  const change = (p: MetaPatch, save = true) => {
    setDraft((d) => ({ ...d, ...(p.name !== undefined ? { name: p.name } : {}), ...(p.columns ? { columns: p.columns } : {}), ...(p.link !== undefined ? { link: p.link ?? undefined } : {}) }));
    if (save) writer.change(p);
  };

  useEffect(() => {
    const unsubscribe = writer.subscribe(redraw);
    function warn(e: BeforeUnloadEvent) {
      if (writer.dirty()) e.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      unsubscribe();
      window.removeEventListener("beforeunload", warn);
      if (!writer.error) void writer.flush().catch((e: Error) => toast.error(`Could not save: ${e.message}`));
    };
  }, [writer]);

  async function switchTab(value: string) {
    try {
      await flush();
      if (value === "preview") {
        await qc.cancelQueries({ queryKey: rowsKey(draft.id) });
        qc.removeQueries({ queryKey: [...rowsKey(draft.id), "preview"] });
        qc.removeQueries({ queryKey: [...rowsKey(draft.id), "status"] });
      }
      setTab(value);
    } catch { /* The failed save stays visible with Retry. */ }
  }

  const onQueryChange = useCallback((q: RowQuery) => {
    setQuery(q);
    // "All matching" selections follow the search they were made with.
    setSelection((s) => (s.mode === "filter" ? emptySelection() : s));
  }, []);

  const count = selectionSize(selection, selection.mode === "filter" && !selection.filter.q ? draft.rowCount : matching);
  const scope =
    selection.mode === "ids" && !selection.ids.size
      ? `all ${draft.rowCount}`
      : selection.mode === "filter" && selection.filter.q
        ? `${count} matching "${selection.filter.q}"`
        : `${count} selected`;

  async function createLabels(changedOnly = false, queue = false) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await flush();
      const body = { id: draft.id, ...selectionBody(selection), queue, changedOnly };
      let r = await applyLabels.mutateAsync(body);
      if (r.overwrite && await confirmDialog({
        title: `Replace ${r.skipped.length} edited or legacy labels?`,
        description: `Check Preview first. Source values will replace independent edits. ${r.skipped.slice(0, 3).map((v) => v.reason).join(" ")}`,
        confirmLabel: "Replace from data", destructive: true,
      })) {
        await flush();
        r = await applyLabels.mutateAsync({ ...body, overwrite: r.overwrite });
      }
      if (r.skipped.length) {
        toast.error(`No labels changed. ${r.skipped[0].reason}`);
        return;
      }
      if (queue && r.labelIds.length) {
        if (!r.queued || r.queued.length !== r.labelIds.length) throw new Error("Queue snapshots unavailable. Refresh before retrying.");
        await enqueueMany(r.queued);
        toast.success(`Added ${r.labelIds.length} label${r.labelIds.length === 1 ? "" : "s"} to the print queue`, {
          action: { label: "Go to Print", onClick: () => router.push(PRINT) },
        });
      } else toast.success(`${r.created} created, ${r.updated} updated`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function exportCsv() {
    try {
      await flush();
      const full = await fetchFullDataset(draft.id);
      const url = URL.createObjectURL(new Blob([toCsv(full)], { type: "text/csv" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `${draft.name}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(`Could not export: ${(e as Error).message}`);
    }
  }

  async function del() {
    const ok = await confirmDialog({
      title: `Delete the data "${draft.name}"?`,
      description: `All ${draft.rowCount} rows are deleted. Labels already created from it are kept.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try { await flush(); } catch { return; }
    await remove.mutateAsync(draft.id);
    onDeleted();
  }

  async function undo() {
    if (!await confirmDialog({ title: "Undo the last import or sync?", description: "Restore the previous columns and rows. Saved labels stay in the library. Check Preview before updating them.", confirmLabel: "Undo" })) return;
    try {
      await flush();
      const restored = await send(`${apiRoot()}/datasets/${encodeURIComponent(draft.id)}/rows`, "POST", { undo: initial.updatedAt }).then((r) => json<DatasetMeta>(r));
      setDraft(restored);
      setSelection(emptySelection());
      invalidateRows(qc, draft.id);
      toast.success("Previous rows restored");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const onTotal = useCallback((n: number) => setMatching(n), []);
  const addColumns = (cols: DataColumn[]) => change({ columns: [...draft.columns, ...cols.filter((c) => !draft.columns.some((x) => x.id === c.id))] }, false);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 max-w-sm text-base font-medium" value={draft.name} onChange={(e) => change({ name: e.target.value })} aria-label="Data name" />
        <span className="text-xs text-muted-foreground">{writer.saving ? "Saving…" : writer.error ? `Save failed · ${writer.error.message}` : writer.dirty() ? "Unsaved changes" : "All changes saved"}</span>
        {writer.error && <Button size="sm" onClick={() => void flush().catch(() => {})}>Retry save</Button>}
        {initial.canUndo && <Button variant="outline" onClick={undo}>Undo import / sync</Button>}
        <div className="ml-auto flex flex-wrap gap-2">
          <ImportRowsDialog
            flush={flush}
            dataset={draft}
            onColumnsAdded={addColumns}
          />
          <Button variant="outline" onClick={exportCsv} title="Download as CSV">
            <IconDownload /> CSV
          </Button>
          <Button variant="ghost" onClick={del} title="Delete this data">
            <IconTrash />
          </Button>
        </div>
      </div>

      {draft.link && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3">
          <span className="text-sm">
            Rows: <strong>{scope}</strong> · limit 50,000
          </span>
          <Button size="sm" disabled={busy || !draft.rowCount || (selection.mode === "filter" && !count)} onClick={() => void createLabels()}>
            <IconListCheck /> Create / update labels
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !draft.rowCount || (selection.mode === "filter" && !count)} onClick={() => void createLabels(false, true)}>
            <IconPrinter /> Add {selection.mode === "ids" && !selection.ids.size ? "all" : "selected"} to print queue
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !draft.rowCount} onClick={() => void createLabels(true, true)}>
            Queue new &amp; changed
          </Button>
          {(selection.mode === "filter" || selection.ids.size > 0) && (
            <Button size="sm" variant="ghost" onClick={() => setSelection(emptySelection())}>
              Clear selection
            </Button>
          )}
          <Link href={PRINT} className="ml-auto text-sm text-muted-foreground underline-offset-4 hover:underline">
            Open Print page
          </Link>
        </div>
      )}

      {!draft.link && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-3 text-sm">
          <span>Next step: choose which label design these rows print with.</span>
          <Button size="sm" onClick={() => void switchTab("link")}>
            Choose label design
          </Button>
        </div>
      )}

      <Tabs value={tab} onValueChange={(v) => void switchTab(v)}>
        <TabsList>
          <TabsTrigger value="rows">Table</TabsTrigger>
          <TabsTrigger value="link">Label design</TabsTrigger>
          <TabsTrigger value="rules">Rules{draft.link?.rules.rules.length ? ` (${draft.link.rules.rules.length})` : ""}</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
          <TabsTrigger value="source">Live source</TabsTrigger>
        </TabsList>
        <TabsContent value="rows" className="space-y-2 pt-3" forceMount hidden={tab !== "rows"}>
          <DataGrid
            saver={saver}
            flush={flush}
            datasetId={draft.id}
            columns={draft.columns}
            keyColumn={draft.link?.keyColumn}
            onColumnsChange={(columns) => change({ columns })}
            query={query}
            onQueryChange={onQueryChange}
            selection={selection}
            onSelect={setSelection}
            onTotal={onTotal}
          />
          <p className="text-xs text-muted-foreground">
            ID for the API: <code className="select-all">{draft.id}</code>
          </p>
        </TabsContent>
        <TabsContent value="link" className="pt-3">
          <LinkPanel dataset={draft} lib={lib} onChange={(link) => change({ link })} />
        </TabsContent>
        <TabsContent value="rules" className="pt-3">
          <RulesPanel dataset={draft} lib={lib} onChange={(link) => change({ link })} />
        </TabsContent>
        <TabsContent value="source" className="pt-3">
          <SourcePanel flush={flush} dataset={draft} onColumnsAdded={addColumns} />
        </TabsContent>
        <TabsContent value="preview" className="pt-3">
          <PreviewPanel key={JSON.stringify(query)} dataset={draft} lib={lib} query={query} selection={selection} onSelect={setSelection} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
