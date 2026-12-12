"use client";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { IconArrowUp, IconPencil, IconPlayerPause, IconPlayerPlay, IconPlus, IconTrash, IconX } from "@tabler/icons-react";
import { toast } from "sonner";
import { Page } from "../../components/app-shell";
import { confirmDialog } from "../../components/dialogs";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { apiRoot } from "../../lib/base";
import { Link } from "../../lib/router";
import { useCan } from "../auth/me-client";
import { useBoards } from "../boards/api";
import { json, send, useDataset, useDatasets } from "../data/api";
import type { Station } from "../kiosk/model";
import { useLibrary } from "../labels/api";
import { numeric, operators, specification, triggers, usesRows, type Command, type Condition, type Dashboard, type Preview, type Rule, type RuleSpec } from "./model";

const options = () => ({ cache: "no-store", signal: AbortSignal.timeout(15_000), redirect: "error" }) as const;
const endpoint = () => apiRoot() + "/automation";
const execute = async <T,>(cmd: Command) => json<T>(await send(endpoint(), "POST", cmd, options()));
const select = "h-9 min-w-0 w-full rounded-md border bg-background px-2 text-sm";
const group = "grid min-w-0 gap-1.5 text-sm";
const blankRoute = (): RuleSpec["routes"][number] => ({ stationId: "", index: 0, conditions: [] });
const blank = (): RuleSpec => ({
  name: "", trigger: "manual", automatic: false, datasetId: "", key: "", stock: "", threshold: 0,
  every: 60, firstAt: new Date(Date.now() + 3600_000).toISOString(), routes: [blankRoute()],
});
const time = (iso: string) => {
  const d = new Date(iso);
  return isNaN(+d) ? "" : new Date(+d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const previewText = (p: Preview, rows: boolean) => (
  <span className="grid gap-1 text-left text-sm">
    {rows && <span>{p.examined} rows checked. Only future changes can create jobs.</span>}
    {p.destinations.map((target, i) => <span key={i} className="wrap-anywhere">
      {rows && <strong>{p.matches[i]} matching · </strong>}{target}
    </span>)}
  </span>
);

function Editor({ rule, close }: { rule?: Rule; close: (saved?: boolean) => void }) {
  const [draft, setDraft] = useState(rule?.spec ?? blank);
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = usesRows(draft.trigger);
  const sources = useDatasets();
  const source = useDataset(rows && draft.datasetId || null);
  const cols = source.data?.columns ?? [];
  const labels = useLibrary();
  const boards = useBoards();
  const stations = useQuery({ queryKey: ["stations"], queryFn: () => fetch(apiRoot() + "/stations", options()).then((r) => json<Station[]>(r)) });
  const error = stations.error ?? boards.error ?? labels.error ?? (rows && (sources.error ?? source.error));
  function patch(update: Partial<RuleSpec>) {
    setDraft({ ...draft, ...update });
    setPreview(undefined);
    setProblem("");
  }
  function route(i: number, change: Partial<RuleSpec["routes"][number]>) {
    patch({ routes: draft.routes.map((r, j) => i === j ? { ...r, ...change } : r) });
  }
  function condition(i: number, j: number, update: Partial<Condition>) {
    route(i, { conditions: draft.routes[i].conditions.map((c, k) => k === j ? { ...c, ...update } : c) });
  }
  const picker = (label: string, value: string, set: (s: string) => void) => (
    <select aria-label={label} className={select} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">Choose column</option>
      {cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
  async function submit(save: boolean) {
    const result = specification.safeParse(draft);
    if (!result.success) return setProblem("Check name, trigger, station, fields and comparison values. Only the last route can be unconditional.");
    const spec = result.data;
    setBusy(true);
    setProblem("");
    try {
      if (!save) return setPreview(await execute<Preview>({ action: "preview", spec }));
      await execute(rule ? { action: "edit", id: rule.id, revision: rule.revision, spec } : { action: "create", spec });
      toast.success("Saved paused. Preview and enable when ready.");
      close(true);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
      <DialogContent className="max-h-[94dvh] grid-cols-[minmax(0,1fr)] overflow-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{rule ? "Edit rule" : "New rule"}</DialogTitle>
          <DialogDescription>Saving pauses this rule and cancels its waiting jobs. A station prints the selected board tile exactly as configured.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className={group}>Rule name<Input value={draft.name} maxLength={200} onChange={(e) => patch({ name: e.target.value })} /></label>
            <label className={group}>Trigger
              <select className={select} value={draft.trigger} onChange={(e) => {
                const trigger = e.target.value as RuleSpec["trigger"];
                patch({ trigger, routes: usesRows(trigger) ? draft.routes : [{ ...draft.routes[0], conditions: [] }] });
              }}>{Object.entries(triggers).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
            </label>
            {draft.trigger === "interval" && <>
              <label className={group}>First run (local time)<Input type="datetime-local" value={time(draft.firstAt)} onChange={(e) => patch({
                firstAt: e.target.value ? new Date(e.target.value).toISOString() : "",
              })} /></label>
              <label className={group}>Repeat every (minutes, 5 or more)<Input type="number" min={5} value={draft.every} onChange={(e) => patch({ every: Number(e.target.value) })} /></label>
            </>}
            {rows && <>
              <label className={group}>Dataset
                <select className={select} value={draft.datasetId} onChange={(e) => patch({
                  datasetId: e.target.value, key: "", stock: "", routes: draft.routes.map((r) => ({ ...r, conditions: [] })),
                })}>
                  <option value="">Choose dataset</option>
                  {sources.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <label className={group}>Unique key{picker("Unique key", draft.key, (key) => patch({ key }))}</label>
            </>}
            {draft.trigger === "restock" && <>
              <label className={group}>Quantity column{picker("Quantity", draft.stock, (stock) => patch({ stock }))}</label>
              <label className={group}>Reorder at or below<Input type="number" value={draft.threshold} onChange={(e) => patch({ threshold: Number(e.target.value) })} /></label>
            </>}
          </div>
          {rows && <p className="text-xs text-muted-foreground">The first matching route wins. All conditions on that route must match. Incoming values select a tile and do not replace its text.</p>}
          {draft.routes.map((r, i) => {
            const station = stations.data?.find((s) => s.id === r.stationId);
            const tiles = boards.data?.find((b) => b.id === station?.boardId)?.tiles ?? [];
            return <section key={i} className="grid min-w-0 gap-2 rounded-lg border p-3">
              <div className="flex items-center gap-1">
                <strong className="mr-auto">{rows ? "Route " + (i + 1) + (r.conditions.length ? "" : " · Match all") : "Destination"}</strong>
                {i > 0 && <Button variant="ghost" size="icon-sm" aria-label="Move route up" onClick={() => {
                  const routes = [...draft.routes];
                  [routes[i - 1], routes[i]] = [routes[i], routes[i - 1]];
                  patch({ routes });
                }}><IconArrowUp /></Button>}
                {draft.routes.length > 1 && <Button size="icon-sm" variant="ghost" aria-label="Remove route" onClick={() => patch({ routes: draft.routes.filter((_, n) => i !== n) })}><IconTrash /></Button>}
              </div>
              {r.conditions.map((c, j) => <div key={j} className="flex min-w-0 flex-wrap items-center gap-1.5">
                <div className="min-w-28 flex-1">{picker("Compare column", c.column, (column) => condition(i, j, { column }))}</div>
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={c.not} onChange={(e) => condition(i, j, { not: e.target.checked })} /> Not</label>
                <select className={select + " max-w-36"} aria-label="Comparison" value={c.op} onChange={(e) => condition(i, j, { op: e.target.value as Condition["op"], value: "" })}>
                  {Object.entries(operators).map(([op, label]) => <option key={op} value={op}>{label}</option>)}
                </select>
                {c.op !== "isEmpty" && <Input className="min-w-24 flex-1" aria-label="Comparison value" type={numeric(c.op) ? "number" : "text"} value={c.value}
                  onChange={(e) => condition(i, j, { value: e.target.value })} />}
                <Button size="icon-sm" variant="ghost" aria-label="Remove condition" onClick={() => route(i, { conditions: r.conditions.filter((_, n) => n !== j) })}><IconX /></Button>
              </div>)}
              {rows && r.conditions.length < 8 && <Button className="justify-self-start" size="sm" variant="outline" onClick={() => route(i, {
                conditions: [...r.conditions, { column: cols[0]?.id ?? "", op: "equals", value: "", not: false }],
              })}><IconPlus /> Condition</Button>}
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                <label className={group}>Station
                  <select className={select} value={r.stationId} onChange={(e) => route(i, { stationId: e.target.value, index: 0 })}>
                    <option value="">Choose station</option>
                    {stations.data?.map((s) => <option key={s.id} value={s.id} disabled={!s.enabled || (draft.automatic && s.printerId === "local")}>
                      {s.name}{!s.enabled ? " · paused" : s.printerId === "local" ? " · paired" : ""}
                    </option>)}
                  </select>
                </label>
                <label className={group}>Board tile
                  <select className={select} value={r.index} onChange={(e) => route(i, { index: Number(e.target.value) })}>
                    {!tiles.length && <option>No board tiles</option>}
                    {tiles.map((t, n) => <option key={n} value={n}>{labels.data?.labels.find((l) => l.id === t.labelId)?.name ?? t.labelId} · {t.sizeId} ×{t.qty}</option>)}
                  </select>
                </label>
              </div>
            </section>;
          })}
          {rows && draft.routes.length < 8 && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => patch({ routes: [...draft.routes, blankRoute()] })}><IconPlus /> Route</Button>}
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4" checked={draft.automatic} onChange={(e) => patch({ automatic: e.target.checked })} />
            Print without confirmation at an open network station
          </label>
        </fieldset>
        {preview && <div className="rounded-md bg-muted p-3">{previewText(preview, rows)}</div>}
        {(problem || error) && <p role="alert" className="text-destructive">{problem || (error && error.message)}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => close()}>Cancel</Button>
          <Button variant="outline" disabled={busy || !!error} onClick={() => void submit(false)}>Preview</Button>
          <Button disabled={busy || !!error} onClick={() => void submit(true)}>Save paused</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Rules() {
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const list = useQuery({
    queryKey: ["automation"], refetchInterval: 5000, retry: false, networkMode: "always",
    queryFn: () => fetch(endpoint(), options()).then((r) => json<Dashboard>(r)),
  });
  const action = useMutation({
    networkMode: "always", retry: false,
    mutationFn: async (cmd: Command) => execute(cmd),
    onSuccess: () => toast.success("Automation updated"),
    onError: (e) => toast.error(e.message),
    onSettled: async () => { await list.refetch(); },
  });
  const [checking, setChecking] = useState(false);
  const locked = action.isPending || checking || !!list.error;
  async function preview(rule: Rule) {
    setChecking(true);
    try {
      const result = await execute<Preview>({ action: "preview", spec: rule.spec });
      const { id, revision, spec } = rule;
      const yes = await confirmDialog({
        title: rule.enabled ? "Current matches" : `Enable “${spec.name}”?`,
        description: <span className="grid gap-3">
          {previewText(result, usesRows(spec.trigger))}
          {spec.automatic ? "An open station will print without another confirmation." : "An operator must confirm each job at the station."}
          {spec.trigger === "interval" && ` Repeats every ${spec.every} minutes from ${new Date(spec.firstAt).toLocaleString()}. Past times are skipped.`}
        </span>,
        confirmLabel: rule.enabled ? "Done" : spec.automatic ? "Enable unattended printing" : "Enable with confirmation",
        destructive: !rule.enabled && spec.automatic,
      });
      if (yes && !rule.enabled) action.mutate({ action: "enable", id, revision, automatic: spec.automatic, preview: result.token });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview unavailable.");
    } finally { setChecking(false); }
  }
  async function run(rule: Rule) {
    const { id, revision, spec } = rule;
    if (await confirmDialog({ title: `Run “${spec.name}” once?`,
      description: spec.automatic ? "This sends a real print to the assigned station." : "The operator will see one request for confirmation.",
      confirmLabel: spec.automatic ? "Send print" : "Queue request" }))
      action.mutate({ action: "run", id, revision, requestId: crypto.randomUUID() });
  }
  async function remove(rule: Rule) {
    if (await confirmDialog({ title: `Delete “${rule.spec.name}”?`, description: "Waiting jobs will be cancelled. Existing print receipts are retained.",
      destructive: true, confirmLabel: "Delete" })) action.mutate({ action: "remove", id: rule.id, revision: rule.revision });
  }

  return <Page title="Automation" actions={<Button disabled={locked} onClick={() => setEditing("new")}><IconPlus /> New rule</Button>}>
    {list.error && <p role="alert" className="text-destructive">Cannot refresh rules. {list.error.message}</p>}
    {list.isPending && <p>Loading rules…</p>}
    {list.data && !list.data.rules.length && <p className="text-sm text-muted-foreground">Create a <Link className="underline" href="/stations">station</Link> with a board, then add a rule to request a label.</p>}
    <div className="grid gap-3">
      {list.data?.rules.map((rule) => {
        const { id, revision, enabled, spec } = rule;
        return <section key={id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border bg-card p-3">
          <div className="mr-auto min-w-0">
            <h2 className="font-medium wrap-anywhere">{spec.name} · {enabled ? "Enabled" : "Paused"}</h2>
            <p className="text-sm text-muted-foreground">{triggers[spec.trigger]} · {spec.automatic ? "Unattended" : "Confirm at station"} · {spec.routes.length} route{spec.routes.length === 1 ? "" : "s"}</p>
            {rule.next && <p className="text-xs">Next run {new Date(rule.next).toLocaleString()}</p>}
            {rule.checked && usesRows(spec.trigger) && <p className="text-xs">Checked {new Date(rule.checked).toLocaleString()}</p>}
            {rule.issue && <p className="text-sm text-destructive">{rule.issue}</p>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {enabled && spec.trigger === "manual" && <Button size="sm" disabled={locked} onClick={() => void run(rule)}><IconPlayerPlay /> Run once</Button>}
            <Button variant="outline" size="sm" disabled={locked} onClick={() => void preview(rule)}>{enabled ? "Preview" : "Preview and enable"}</Button>
            {enabled && <Button variant="outline" size="sm" disabled={locked} onClick={() => action.mutate({ action: "pause", id, revision })}><IconPlayerPause /> Pause</Button>}
            <Button variant="ghost" size="icon-sm" aria-label={"Edit " + spec.name} disabled={locked} onClick={() => setEditing(rule)}><IconPencil /></Button>
            <Button variant="ghost" size="icon-sm" aria-label={"Delete " + spec.name} disabled={locked} onClick={() => void remove(rule)}><IconTrash /></Button>
          </div>
        </section>;
      })}
    </div>
    <section className="space-y-2">
      <h2 className="font-semibold">Recent jobs</h2>
      {!list.data?.jobs.length && <p className="text-sm text-muted-foreground">No jobs yet.</p>}
      {list.data?.jobs.map((job) => (
        <div key={job.id} className="flex flex-wrap items-center gap-2 border-t py-2 text-sm">
          <div className="mr-auto min-w-0 wrap-anywhere">{job.name} · {job.destination}
            <p className="text-xs text-muted-foreground">{new Date(job.createdAt).toLocaleString()}</p>
          </div>
          <span>{job.status} · {job.printed} confirmed</span>
          {job.status === "queued" && <Button variant="outline" size="sm" disabled={locked} onClick={() => action.mutate({ action: "cancel", id: job.id })}>Cancel job</Button>}
          {job.status === "uncertain" && <Link className="underline" href="/stations">Check output and resolve</Link>}
        </div>
      ))}
    </section>
    {editing && <Editor rule={editing === "new" ? undefined : editing} close={(saved) => { setEditing(null); if (saved) void list.refetch(); }} />}
  </Page>;
}

export default function AutomationPage() {
  return useCan("admin") ? <Rules /> : <Page title="Automation"><p>Administrator access required.</p></Page>;
}
