"use client";
import { useCan } from "../auth/me-client";
import { useState } from "react";
import { IconDeviceFloppy } from "@tabler/icons-react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { useLabelStore, type QueueItem } from "../labels/store";
import { newRunId, useRunActions } from "./api";

export function runBlock(queue: QueueItem[]) {
  return queue.some((q) => q.snapshot || q.requestId) ? "Stock runs use current library values. Finish approved requests before saving a run." : null;
}

/** "Save as run" button for the print queue: stores the queue's labels and quantities as a stock run. */
export function SaveQueueAsRun() {
  const queue = useLabelStore((s) => s.queue);
  const canPrint = useCan("printer");
  const blocked = runBlock(queue);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const { create } = useRunActions();
  const items = queue.filter((q) => q.qty > 0).map((q) => ({ labelId: q.labelId, qty: q.qty }));

  async function save() {
    if (!canPrint || blocked || !items.length || create.isPending) return;
    try {
      await create.mutateAsync({ id: newRunId(), name: name.trim() || "Untitled run", notes: "", items });
      toast.success(`Saved "${name.trim() || "Untitled run"}" (${items.length} labels). Find it under Stations, Stock runs.`);
      setOpen(false);
      setName("");
    } catch (e) {
      toast.error(`Could not save: ${(e as Error).message}`);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={!canPrint || !items.length || !!blocked} title={blocked ?? "Save labels and quantities for use with current library values"}>
          <IconDeviceFloppy /> Save as run
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save queue as a stock run</DialogTitle>
          <DialogDescription>{blocked ?? "A run remembers label IDs and quantities. It uses the latest library values each time."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="run-name">Name</Label>
          <Input id="run-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cable restock: 5 of each length" onKeyDown={(e) => e.key === "Enter" && void save()} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={create.isPending || !!blocked} onClick={save}>
            Save run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
