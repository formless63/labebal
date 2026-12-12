"use client";
import { useRef, useState } from "react";
import { IconDownload, IconUpload } from "@tabler/icons-react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button";
import { useCan } from "../auth/me-client";
import { usePrintContext } from "../labels/context";
import { usePrinter } from "../labels/printer";
import { useLabelStore } from "../labels/store";
import { download } from "../library/export";
import { saveSharedCalibration } from "./calibrations";
import { exportProfile, readProfile } from "./portable";
import { usePrinterStore } from "./store";
import { printerKey, printerSetup } from "./targets";

export function ProfileTransfer() {
  const ctx = usePrintContext();
  const p = usePrinter();
  const canEdit = useCan("editor");
  const file = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ text: string; key: string | null; model: string; data: ReturnType<typeof readProfile> }>();
  const { printer, settings } = ctx;
  const model = printer.model;
  const connected = p.connected && p.model === model;
  const key = connected ? printerKey(p) : null;
  const busy = p.busy || (p.connected && !connected) || settings.printer !== model;
  function save() {
    try {
      const setup = connected ? printerSetup(p, ctx) : undefined;
      const defaults = usePrinterStore.getState().models[model];
      const text = exportProfile(setup?.ctx ?? ctx, {
        mediaKind: setup?.profile?.mediaKind ?? defaults?.mediaKind,
        printTask: setup?.profile?.printTask ?? defaults?.printTask,
      });
      download(text, "printer-profile.json", "application/json");
    } catch (e) { toast.error((e as Error).message); }
  }
  async function select(input: HTMLInputElement) {
    const chosen = input.files?.[0];
    input.value = "";
    if (!chosen) return;
    setPending(undefined);
    try {
      if (chosen.size > 16384) throw new Error("Profile is too large.");
      const text = await chosen.text();
      setPending({ text, key, model, data: readProfile(text, printer, settings) });
    } catch (e) { toast.error((e as Error).message); }
  }
  function apply() {
    if (!pending || busy || !canEdit || pending.key !== key || pending.model !== model) return;
    try {
      const { patch, defaults, offset } = readProfile(pending.text, printer, settings);
      const store = usePrinterStore.getState();
      if (key) {
        store.saveProfile(key, { model, ...defaults, sizeId: patch.sizeId, material: patch.material });
        saveSharedCalibration(key, { model, offset, name: store.profiles[key]?.name });
      } else {
        store.setModel(model, defaults);
        patch.offsets = { ...settings.offsets, [model]: offset };
      }
      useLabelStore.getState().setSettings(patch);
      setPending(undefined);
      toast.success("Profile applied. Check alignment with a test pattern.");
    } catch (e) { toast.error((e as Error).message); }
  }
  const preview = pending?.data;
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {p.connected ? <b>{printer.name}</b> :
          <select className="h-9 max-w-full rounded-md border bg-background px-3" aria-label="Profile printer"
            value={model} onChange={(e) => { setPending(undefined); useLabelStore.getState().setPrinter(e.target.value); }}>
            {ctx.printers.map((item) => <option key={item.model} value={item.model}>{item.name}</option>)}
          </select>}
        <span className="mr-2 text-muted-foreground">{ctx.size.name}</span>
        <Button variant="outline" size="sm" onClick={save} disabled={busy}><IconDownload /> Export profile</Button>
        {canEdit && <Button variant="outline" size="sm" onClick={() => file.current?.click()} disabled={busy}><IconUpload /> Import profile</Button>}
        <input type="file" ref={file} accept=".json,application/json" hidden onChange={(e) => void select(e.currentTarget)} />
      </div>
      {busy && <p>Finish printing or select the connected printer in the toolbar.</p>}
      {pending && preview && <div className="space-y-2 rounded-lg border p-3">
        <p>{preview.size.name} · {preview.stock.name} · {preview.ribbon.name} ink · darkness {preview.patch.density}</p>
        <p>Margin {preview.patch.marginMm} mm · offset {preview.offset.x}, {preview.offset.y} dots · {preview.defaults.mediaKind ?? "automatic media"} · {preview.defaults.printTask ?? "automatic protocol"}</p>
        <p className="text-xs text-muted-foreground">Updates {key ? "the connected printer’s settings" : "model defaults and this browser’s offset"}, the team’s stock and darkness preset, and your toolbar. Nothing prints.</p>
        <div className="flex gap-2">
          <Button size="sm" onClick={apply} disabled={busy || !canEdit || pending.key !== key || pending.model !== model}>Apply profile</Button>
          <Button size="sm" variant="ghost" onClick={() => setPending(undefined)}>Cancel</Button>
        </div>
      </div>}
    </div>
  );
}
