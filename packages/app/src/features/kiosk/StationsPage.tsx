"use client";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { IconCopy, IconDeviceTablet, IconExternalLink, IconPencil, IconPlayerPause, IconPlayerPlay, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import { toast } from "sonner";
import { Page } from "../../components/app-shell";
import { confirmDialog } from "../../components/dialogs";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { apiRoot, appHref } from "../../lib/base";
import { Link } from "../../lib/router";
import { useCan } from "../auth/me-client";
import { useBoards, type Board } from "../boards/api";
import { json, send } from "../data/api";
import { useLibrary } from "../labels/api";
import { useNetPrinters, type NetPrinter } from "../netprinters/api";
import type { Station } from "./model";

type Settings = Pick<Station, "name" | "boardId" | "printerId" | "columns" | "enabled">;
type Change = { settings: Settings; station?: Station; refresh?: boolean; resolve?: boolean } | { remove: Station };
const tileCount = ({ tiles }: Board) => `${tiles.length} ${tiles.length === 1 ? "tile" : "tiles"}`;
const endpoint = (s?: Station) => `${apiRoot()}/stations${s ? "/" + encodeURIComponent(s.id) : ""}`;
const request = () => ({ cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000) }) as const;

async function save(change: Change) {
  if ("remove" in change) {
    const res = await fetch(endpoint(change.remove), { ...request(), method: "DELETE", headers: { "If-Match": change.remove.revision } });
    return json<void>(res);
  }
  const { settings, station, refresh, resolve } = change;
  const body = { ...settings, revision: station?.revision, refresh, resolve };
  return json<Station>(await send(endpoint(station), station ? "PUT" : "POST", body, request()));
}

function StationEditor({ station, boards, printers, close, submit, saving }: {
  station?: Station;
  boards: Board[];
  printers: NetPrinter[];
  close: () => void;
  submit: (s: Settings) => void;
  saving: boolean;
}) {
  const [name, setName] = useState(station?.name ?? "");
  const [boardId, setBoard] = useState(station?.boardId ?? boards[0]?.id ?? "");
  const [printerId, setPrinter] = useState(station?.printerId ?? printers[0]?.id ?? "local");
  const [columns, setColumns] = useState(station?.columns ?? 3);
  const board = boards.find((b) => b.id === boardId);
  const missing = printerId !== "local" && !printers.some((p) => p.id === printerId);
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) close(); }}>
      <DialogContent className="max-h-[95dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{station ? "Edit station" : "New station"}</DialogTitle>
          <DialogDescription>Each tap sends the quantity set on the board to one printer.</DialogDescription>
        </DialogHeader>
        <form className="grid min-w-0 gap-4" onSubmit={(event) => {
          event.preventDefault();
          submit({ name: name.trim(), boardId, printerId, columns, enabled: station?.enabled ?? true });
        }}>
          <label className="grid gap-1.5">Station name
            <Input required autoFocus value={name} maxLength={200} placeholder="Packing bench" onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="grid gap-1.5">
            <label htmlFor="station-board">Board</label>
            <Select value={boardId} onValueChange={setBoard}>
              <SelectTrigger id="station-board" className="w-full"><SelectValue placeholder="Choose a board" /></SelectTrigger>
              <SelectContent>
                {boards.map((b) => <SelectItem value={b.id} key={b.id}>{b.name} · {tileCount(b)}</SelectItem>)}
              </SelectContent>
            </Select>
            {!board && <span className="text-destructive">Choose an existing board.</span>}
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="station-printer">Printer</label>
            <Select value={printerId} onValueChange={setPrinter}>
              <SelectTrigger id="station-printer" className="w-full"><SelectValue placeholder="Choose a printer" /></SelectTrigger>
              <SelectContent>
                {printers.map((p) => <SelectItem value={p.id} key={p.id}>{p.name}</SelectItem>)}
                <SelectItem value="local">Pair on the touchscreen</SelectItem>
              </SelectContent>
            </Select>
            {missing && <span className="text-destructive">Choose an existing printer.</span>}
            {printerId === "local" && <p className="text-xs text-muted-foreground">Pair again after a reload. For unattended startup, use a network printer.</p>}
          </div>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5">Maximum columns</legend>
            <div className="grid grid-cols-6 gap-1">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <Button type="button" key={n} variant={columns === n ? "default" : "outline"} aria-pressed={columns === n} onClick={() => setColumns(n)}>{n}</Button>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={close}>Cancel</Button>
            <Button type="submit" disabled={saving || !board || missing || !name.trim()}>{station ? "Save changes" : "Create station"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Heartbeat({ station, now }: { station: Station; now: number }) {
  const age = station.lastSeen ? Math.round((now - Date.parse(station.lastSeen)) / 1000) : null;
  const live = age !== null && age < 45;
  const seen = age === null ? "Never connected" : live ? "Online" : age < 3600 ? `Seen ${Math.ceil(age / 60)}m ago` : `Seen ${Math.floor(age / 3600)}h ago`;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title={station.lastSeen ?? undefined}>
      <span className={live ? "size-2 rounded-full bg-emerald-500" : "size-2 rounded-full bg-muted-foreground"} />
      {seen}{!station.enabled && " · Paused"}{station.busy && " · Printing"}{station.uncertain && " · Check output"}
    </span>
  );
}

function PendingJob({ job }: { job: NonNullable<Station["pending"]> }) {
  const { data } = useLibrary();
  const label = data?.labels.find((l) => l.id === job.labelId);
  return (
    <span className="block text-sm">
      {label?.name ?? job.labelId} ×{job.qty} · {new Date(job.claimedAt).toLocaleString()}
      {job.printed > 0 && ` · ${job.printed} reported printed`}
    </span>
  );
}

function Console() {
  const boards = useBoards();
  const printers = useNetPrinters();
  const [editor, setEditor] = useState<Station | "new" | null>(null);
  const list = useQuery({
    queryKey: ["stations"],
    queryFn: () => fetch(endpoint(), request()).then((r) => json<Station[]>(r)),
    refetchInterval: 5000,
    retry: false,
    networkMode: "always",
  });
  const action = useMutation({
    mutationFn: save,
    networkMode: "always",
    retry: false,
    onSuccess: (_, change) => {
      setEditor(null);
      toast.success("remove" in change ? "Station removed" : change.refresh ? "Reload requested" : change.resolve ? "Print resolved" : "Station saved");
    },
    onError: (error) => toast.error(error.message),
    onSettled: async () => { await list.refetch(); },
  });
  const error = list.error ?? boards.error ?? printers.error;
  const edit = (s: Station, patch: { refresh?: boolean; resolve?: boolean } = {}) =>
    action.mutate({ station: s, settings: { name: s.name, printerId: s.printerId, boardId: s.boardId, columns: s.columns, enabled: s.enabled }, ...patch });
  const resolve = async (s: Station) => {
    if (await confirmDialog({
      title: `Resolve the last print at “${s.name}”?`,
      description: <>
        {s.pending && <PendingJob job={s.pending} />}
        Check the printer and count the labels first. This unlocks the station without reprinting.
      </>,
      confirmLabel: "I checked the output",
    })) edit(s, { resolve: true });
  };
  const remove = async (s: Station) => {
    if (await confirmDialog({
      title: `Delete “${s.name}”?`,
      description: "The touchscreen link will stop working. The board and labels will stay.",
      confirmLabel: "Delete station",
      destructive: true,
    })) action.mutate({ remove: s });
  };
  const copyLink = async (href: string) => {
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      toast.success("Station link copied");
    } catch {
      toast.error("Clipboard unavailable. Copy the Open link directly.");
    }
  };
  return (
    <Page title="Stations" actions={
      <>
        <Button variant="outline" asChild><Link href="/boards?all">Boards</Link></Button>
        <Button onClick={() => setEditor("new")} disabled={!boards.data?.length || !!error || !printers.data}><IconPlus /> New station</Button>
      </>
    }>
      {error && <p role="alert" className="text-destructive">Could not refresh stations. {error.message}</p>}
      {list.isPending && <p role="status">Loading stations…</p>}
      {!error && list.data?.length === 0 && boards.data && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-8 text-center">
          <IconDeviceTablet className="size-10 text-muted-foreground" />
          <h2 className="font-semibold">Set up a one-tap print screen</h2>
          {boards.data.length ? <p className="text-sm text-muted-foreground">Choose a board and printer, then open the station link on the touchscreen.</p>
            : <Button asChild><Link href="/boards?all">Create a board first</Link></Button>}
        </div>
      )}
      <ul className="grid gap-3">
        {!list.error && list.data?.map((s) => {
          const board = boards.data?.find((b) => b.id === s.boardId);
          const printer = s.printerId === "local" ? "Paired on device" : printers.data?.find((p) => p.id === s.printerId)?.name;
          const href = appHref(`/station/${encodeURIComponent(s.id)}`);
          const locked = action.isPending || !!error || !!s.busy || !!s.uncertain;
          return (
            <li key={s.id} className="space-y-3 rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate font-semibold">{s.name}</h2>
                    <Heartbeat station={s} now={list.dataUpdatedAt} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {board ? <Link className="hover:underline" href={`/boards/${encodeURIComponent(board.id)}?edit`}>{board.name} · {tileCount(board)}</Link> : "Board missing"}
                    {" · "}{printer ?? "Printer missing"} · {s.columns} {s.columns === 1 ? "column" : "columns"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => void copyLink(href)}><IconCopy /> Copy link</Button>
                  <Button asChild><a href={href} target="_blank" rel="noopener noreferrer"><IconExternalLink /> Open</a></Button>
                </div>
              </div>
              {s.pending && <PendingJob job={s.pending} />}
              <div className="flex flex-wrap items-center gap-2">
                {s.uncertain && <Button disabled={action.isPending} onClick={() => void resolve(s)}>Resolve print</Button>}
                <Button variant="outline" disabled={locked || !boards.data || !printers.data} onClick={() => setEditor(s)}><IconPencil /> Edit</Button>
                <Button variant="outline" disabled={locked} onClick={() => edit({ ...s, enabled: !s.enabled })}>
                  {s.enabled ? <><IconPlayerPause /> Pause</> : <><IconPlayerPlay /> Resume</>}
                </Button>
                <Button variant="outline" disabled={locked || !s.enabled} title="Reload the page on connected screens" onClick={() => edit(s, { refresh: true })}>
                  <IconRefresh /> Reload screen
                </Button>
                <Button variant="ghost" size="icon" className="ml-auto text-destructive" aria-label={`Delete ${s.name}`} disabled={locked} onClick={() => void remove(s)}><IconTrash /></Button>
              </div>
            </li>
          );
        })}
      </ul>
      {editor && boards.data && printers.data && (
        <StationEditor station={editor === "new" ? undefined : editor} boards={boards.data} printers={printers.data} saving={action.isPending}
          close={() => setEditor(null)} submit={(settings) => action.mutate({ settings, station: editor === "new" ? undefined : editor })} />
      )}
    </Page>
  );
}

export default function StationsPage() {
  return useCan("admin") ? <Console /> : <Page title="Stations"><p>Administrator access required.</p></Page>;
}
