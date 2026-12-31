"use client";
import { useEffect, useRef, useState } from "react";
import { IconCheck, IconPrinter, IconRefresh } from "@tabler/icons-react";
import {
  allMaterials, findPrinter, labelInvert, matchRoll, sizeById, tapeWidthMm, thermalFor, usableSizes,
  type LabelPrinter, type PrinterProfile, type PrinterSnapshot,
} from "@labebal/core";
import { PRINT } from "../../components/nav";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Link, useSearchParams } from "../../lib/router";
import { useLibrary } from "../labels/api";
import { ConnectMenu } from "../labels/ConnectMenu";
import { LabelPreview } from "../labels/LabelPreview";
import { CustomSizeDialog } from "../labels/SizePicker";
import { offsetFor, presetDensity } from "../labels/calibration";
import { printLabels, type PrintContext } from "../labels/print";
import { usePrinters } from "../labels/printer";
import { useLabelStore } from "../labels/store";
import { hardwareIssue } from "../station/hardware";
import { modelHint, saveSharedCalibration, useOwnOffset } from "./calibrations";
import { canLearn, selectRoll } from "./rolls";
import { printerKey } from "./setup";
import { usePrinterStore } from "./store";
import { printAlignment } from "./test-pattern";

const selectStyle = "h-10 max-w-full rounded-md border bg-background px-3 text-sm";
type Device = PrinterSnapshot & { connection: LabelPrinter };

export function GuidedSetup() {
  const requested = useSearchParams().get("setup") === "printer";
  const [open, setOpen] = useState(requested);
  const list = usePrinters();
  const [id, setId] = useState("");
  const connected = list.filter((p) => p.connected);
  const p = connected.find((c) => c.id === id) ?? connected[0];
  const printer = findPrinter(p?.model);
  useEffect(() => { if (requested) setOpen(true); }, [requested]);
  if (!open) return <Button variant="outline" onClick={() => setOpen(true)}><IconPrinter /> Start guided setup</Button>;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">Guided printer setup</h2>
        <Button variant="ghost" size="sm" disabled={!!p?.busy} onClick={() => setOpen(false)}>Close</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium">1. Connect</span>
        {connected.length > 0 && <select className={selectStyle} value={p.id} onChange={(e) => setId(e.target.value)} disabled={p.busy} aria-label="Printer to set up">
          {connected.map((c) => <option key={c.id} value={c.id}>{c.device?.name || c.model || "Unknown printer"} · {c.id}</option>)}
        </select>}
        <ConnectMenu guide={false} />
      </div>
      {!p ? <p className="text-muted-foreground">Turn on the printer and close other printer apps. Choose Phomemo for D30 or Q30, Bluetooth or USB for Niimbot, or a saved network printer. For Brother, pair in your device settings first.</p>
        : !printer ? <p role="alert">Unsupported model. Choose a supported printer.</p>
        : <SetupSteps key={JSON.stringify([p.id, printerKey(p), p.model, p.roll?.serial, p.roll?.barcode, p.media])}
            p={p} primary={p.id === list[0].id} printer={printer} />}
    </section>
  );
}

function SetupSteps({ p, primary, printer }: { p: Device; primary: boolean; printer: PrinterProfile }) {
  const settings = useLabelStore((s) => s.settings);
  const key = printerKey(p);
  const model = printer.model;
  const profile = usePrinterStore((s) => key ? s.profiles[key] : undefined);
  const own = useOwnOffset(key);
  const roll = p.roll;
  const match = roll && matchRoll(roll, printer, settings.learnedRolls);
  const width = p.media?.widthMm ?? roll?.widthMm;
  const sizes = usableSizes(model).filter((s) => !width || Math.abs(tapeWidthMm(s) - width) < 0.6);
  const [chosen, setChosen] = useState("");
  const size = [chosen, match?.sizeId, profile?.sizeId, settings.sizeId].map((id) => sizes.find((s) => s.id === id)).find(Boolean) ?? sizes[0];
  const [stock, setStock] = useState("");
  const material = stock || p.media?.materialId || match?.materialId || profile?.material || (printer.thermal === "direct" ? "white-dt" : settings.material);
  const [shift, setShift] = useState<{ x: number; y: number }>();
  const off = shift ?? own?.offset ?? settings.offsets?.[model] ?? modelHint(model)?.offset ?? offsetFor(settings, model);
  const [level, setLevel] = useState<number>();
  const density = level ?? presetDensity(settings, model, material);
  const [step, setStep] = useState(2);
  const [tested, setTested] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const active = useRef(false);
  const busy = p.busy || running;
  const run = async (fn: () => Promise<void>) => {
    if (active.current || p.busy) return;
    active.current = true;
    setRunning(true);
    setError("");
    try { await fn(); }
    catch (e) { setError((e as Error).message); }
    finally { active.current = false; setRunning(false); }
  };
  const ctx = size && {
    printer, size, settings: { ...settings, printer: model, sizeId: size.id, material, density,
      ribbon: p.media?.ribbonId ?? (printer.thermal === "direct" ? "black" : settings.ribbon) },
  };
  const issue = !ctx ? "No compatible size. Check the roll." : hardwareIssue(p, ctx, navigator.onLine) || thermalFor(printer, material, p.live?.thermal).problem;
  const defaults = usePrinterStore((s) => s.models[model]);
  const stamp = JSON.stringify([off.x, off.y, size, material, density, profile?.mediaKind, profile?.printTask, defaults]);
  const align = async () => {
    if (!ctx) return;
    setTested("");
    await printAlignment(p.connection, ctx, off);
    setTested(stamp);
  };
  const confirm = () => {
    if (!ctx || tested !== stamp) return;
    const store = useLabelStore.getState();
    const offsets = key ? settings.offsets : { ...settings.offsets, [model]: off };
    if (key) saveSharedCalibration(key, { model, name: profile?.name, offset: off });
    store.setSettings({ offsets, ...(primary && { density }),
      densityPresets: { ...settings.densityPresets, [model + ":" + material]: density } });
    setStep(4);
  };
  return (
    <div className="space-y-3 border-t pt-3">
      <p className="text-muted-foreground">{printer.name} · {printer.dpi} dpi · {printer.headDots} dots
        {printer.unverified && <span className="ml-2 text-amber-700 dark:text-amber-400">Driver available · hardware unverified</span>}
      </p>
      {step === 2 ? <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <b>2. Check stock</b>
          <span>{p.media ? p.media.widthMm + " mm cassette" : match ? (match.sure ? "Recognized " : "Suggested ") + sizeById(match.sizeId)?.name
            : roll ? "Unknown roll · choose its printed size" : "Choose the loaded size"}</span>
          {printer.family === "phomemo" ? <span>12 mm printable band. Check the output after sending.</span>
            : <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => p.connection.refresh())}><IconRefresh /> Read again</Button>}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1">Size
            <select className={selectStyle} value={size?.id ?? ""} onChange={(e) => setChosen(e.target.value)}>
              {sizes.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.group ?? s.printer}</option>)}
            </select>
          </label>
          {primary && settings.printer === model && <Button size="sm" variant="outline" onClick={() => setAdding(true)}>Custom size</Button>}
          <label className="grid gap-1">Stock
            <select className={selectStyle} value={material} onChange={(e) => { setStock(e.target.value); setLevel(undefined); }}>
              {allMaterials().map((m) => <option key={m.id} value={m.id} disabled={!!thermalFor(printer, m.id).problem}>{m.name}</option>)}
            </select>
          </label>
          <Button disabled={!ctx || busy} onClick={() => void run(async () => {
            if (!ctx) return;
            selectRoll(p, primary, ctx.size.id, material, true);
            setChosen(ctx.size.id);
            setStock(material);
            setStep(3);
          })}>{roll && canLearn(roll) ? "Remember roll and continue" : "Use stock and continue"}</Button>
        </div>
        {adding && <CustomSizeDialog open onOpenChange={(open) => {
          setAdding(open);
          if (!open) setChosen(useLabelStore.getState().settings.sizeId);
        }} />}
      </div> : <p>{size?.name} · {allMaterials().find((m) => m.id === material)?.name}
        <Button variant="link" size="sm" disabled={busy} onClick={() => { setStep(2); setTested(""); setError(""); }}>Change stock</Button>
      </p>}
      {step === 3 && <div className="space-y-3">
        <b>3. Center the print</b>
        <p>Print a pattern. If the cross sits left or high, increase right or down. Each tick is 1 mm, about {Math.round(printer.dpi / 25.4)} dots.</p>
        <div className="flex flex-wrap items-end gap-3">
          {(["x", "y"] as const).map((axis) => <label key={axis} className="grid gap-1">{axis === "x" ? "Right" : "Down"} (dots)
            <Input type="number" className="w-24" min={-200} max={200} value={off[axis]} disabled={busy}
              onChange={(e) => setShift({ ...off, [axis]: Math.max(-200, Math.min(200, Math.round(e.target.valueAsNumber || 0))) })} />
          </label>)}
          <label className="grid gap-1">Darkness
            <select className={selectStyle} disabled={busy} value={density} onChange={(e) => setLevel(Number(e.target.value))}>
              {Array.from({ length: printer.densityMax - printer.densityMin + 1 }, (_, i) => printer.densityMin + i).map((d) => <option key={d}>{d}</option>)}
            </select>
          </label>
          <Button variant="outline" disabled={busy || !!issue} onClick={() => void run(align)}><IconPrinter /> Print one pattern</Button>
          <Button disabled={busy || !!issue || tested !== stamp} onClick={confirm}>Looks centered · save</Button>
        </div>
      </div>}
      {step === 4 && <Button size="sm" variant="outline" disabled={busy} onClick={() => setStep(3)}>Check alignment again</Button>}
      {step === 4 && ctx && <FirstPrint p={p} ctx={ctx} disabled={busy || !!issue} run={run} done={() => setStep(5)} />}
      {step === 5 && <p role="status" className="flex items-center gap-2"><IconCheck /> First label {printer.family === "phomemo" ? "sent" : "printed"}. <Link className="underline" href="/boards">Boards</Link></p>}
      {(error || (!busy && step !== 2 && issue) || !size) && <p role="alert" className="text-destructive">{error || issue}</p>}
    </div>
  );
}

function FirstPrint({ p, ctx, disabled, run, done }: {
  p: Device; ctx: PrintContext; disabled: boolean; run: (fn: () => Promise<void>) => Promise<void>; done: () => void;
}) {
  const { data: lib, error } = useLibrary();
  const [id, setId] = useState("");
  const label = lib?.labels.find((l) => l.id === id) ?? lib?.labels[0];
  const template = lib?.templates.find((t) => t.id === label?.templateId);
  if (!lib) return <p>{error ? "Could not load labels." : "Loading labels…"}</p>;
  if (!label) return <Link href={PRINT} className="underline">Create your first label</Link>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <b>4. First label</b>
      <select className={selectStyle} aria-label="First label" value={label.id} disabled={disabled} onChange={(e) => setId(e.target.value)}>
        {lib.labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      {template && <LabelPreview label={label} template={template} printer={ctx.printer} size={ctx.size}
        material={ctx.settings.material} ribbon={ctx.settings.ribbon} marginMm={ctx.settings.marginMm}
        scale={Math.min(6, 220 / ctx.size.widthMm, 115 / ctx.size.heightMm)} invert={labelInvert(template, label) !== ctx.settings.invertAll} />}
      <Button disabled={disabled || !template} onClick={() => void run(async () => {
        await printLabels(lib, [{ label, qty: 1 }], ctx, { source: "setup", connection: p.connection });
        done();
      })}><IconPrinter /> Print one label</Button>
    </div>
  );
}
