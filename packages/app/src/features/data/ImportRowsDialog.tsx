"use client";
import { useState } from "react";
import { IconTableImport } from "@tabler/icons-react";
import { toast } from "sonner";
import { parseTable, type DataColumn, type ParsedTable } from "@labebal/core";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../../components/ui/dialog";
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { useQueryClient } from "@tanstack/react-query";
import type { ChangeReview, ImportResult } from "../../server/datasets";
import { apiRoot } from "../../lib/base";
import { invalidateRows, json, send } from "./api";
import { ReviewChanges } from "./ChangeReview";
import { TableFileInput } from "./spreadsheet";
import { Hint, Pick } from "./ui";

/** Re-import: add new rows and update rows whose key matches. Runs on the server in batches. */
export function ImportRowsDialog({
  dataset,
  flush,
  onColumnsAdded,
}: {
  flush: () => Promise<void>;
  dataset: { id: string; name: string; columns: DataColumn[]; link?: { keyColumn?: string } };
  onColumnsAdded: (columns: DataColumn[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [paste, setPaste] = useState("");
  const [file, setFile] = useState<ParsedTable | null>(null);
  const [key, setKey] = useState<string | undefined>(dataset.link?.keyColumn);
  const [progress, setProgress] = useState<string | null>(null);
  const qc = useQueryClient();
  const [review, setReview] = useState<ChangeReview>();
  const table = file ?? (paste.trim() ? parseTable(paste) : null);

  async function run() {
    if (!table) return;
    const records = table.rows.map((r) => Object.fromEntries(table.columns.map((c) => [c.name, r.values[c.id]])));
    try {
      if (table.warnings.length) throw new Error(table.warnings[0]);
      setProgress(review ? "Importing…" : "Reviewing…");
      await flush();
      const body = { rows: records, mode: key ? "upsert" : "append", key, review: !review, token: review?.token };
      const r = await send(`${apiRoot()}/datasets/${encodeURIComponent(dataset.id)}/rows`, "POST", body).then((res) => json<ImportResult>(res));
      if (!review) return setReview(r.review);
      if (r.newColumns.length) onColumnsAdded(r.newColumns);
      invalidateRows(qc, dataset.id);
      toast.success(`${r.added} added, ${r.updated} changed`);
      setOpen(false);
      setPaste("");
      setFile(null);
    } catch (e) {
      setReview(undefined);
      toast.error(`Import stopped: ${(e as Error).message}`);
    } finally {
      setProgress(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (progress) return;
        setReview(undefined);
        setOpen(o);
        if (o) setKey(dataset.link?.keyColumn);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <IconTableImport /> Import rows
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import rows into “{dataset.name}”</DialogTitle>
          <DialogDescription>Columns are matched by name; new columns are added.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={!!progress} className="space-y-3">
          <TableFileInput key={open ? "open" : "closed"} onTable={(v) => { setReview(undefined); setFile(v); }} />
          <Textarea
            rows={6}
            value={paste}
            onChange={(e) => {
              setReview(undefined);
              setPaste(e.target.value);
              setFile(null);
            }}
            placeholder="…or paste cells from a spreadsheet (with the header row)"
            className="font-mono text-xs"
          />
          <div className="space-y-1.5">
            <Label>Match existing rows by</Label>
            <Pick value={key} onChange={(v) => { setReview(undefined); setKey(v); }} none="Don't match: add everything as new rows" options={dataset.columns.map((c) => ({ value: c.id, label: c.name }))} className="w-full" />
          </div>
          <Hint>
            {progress ?? (table ? `${table.rows.length} rows ready.` : "Choose a file or paste rows.")} Rows with the same {key ? "key" : "values"} are{" "}
            {key ? "updated in place" : "added again"}.
          </Hint>
        </fieldset>
        {review && <ReviewChanges review={review} />}
        <DialogFooter>
          <Button variant="outline" disabled={!!progress} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={!table?.rows.length || !!progress || !!review?.conflicts} onClick={run}>
            {review ? "Apply import" : "Review import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
