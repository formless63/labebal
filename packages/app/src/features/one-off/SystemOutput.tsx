"use client";
import { useEffect, useRef, useState } from "react";
import {
  canvasBitmap, encodePng1, fileSafe, preflight, preloadAssets, renderLabel, systemPixels, systemSizes, toBase64,
  type Label, type LabelSize, type Template,
} from "@labebal/core";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../../components/ui/dialog";
import { useFontsReady } from "../labels/printer";
import { missingAsset } from "../station/assets";

interface Props {
  template: Template;
  label: Label;
  size: LabelSize;
  marginMm: number;
  copies: number;
  invert: boolean;
  disabled: boolean;
}

/** A single static design. System print dialogs cannot confirm a job for History. */
export function SystemOutput(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" disabled={props.disabled}>System print / PNG</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>System print / PNG</DialogTitle>
          <DialogDescription>Match the paper size and print at 100% with no margins. For app-only printers, import the PNG. These exports stay out of History.</DialogDescription>
        </DialogHeader>
        {open && <OutputPreview {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function OutputPreview({ template, label, size, marginMm, invert, copies }: Props) {
  const [width, setWidth] = useState(size.widthMm);
  const [height, setHeight] = useState(size.heightMm);
  const [preset, setPreset] = useState(systemSizes.find(s => s.widthMm === width && s.heightMm === height)?.id ?? "custom");
  const [image, setImage] = useState("");
  const [message, setMessage] = useState("");
  const [ready, setReady] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const fonts = useFontsReady();
  useEffect(() => {
    setReady(false);
    setImage("");
    setMessage("");
    if (![width, height].every(n => n >= 5 && n <= 200)) {
      setMessage("Choose dimensions between 5 and 200 mm.");
      return;
    }
    if (!fonts) return;
    let stale = false;
    async function prepare() {
      await preloadAssets(template, [label]);
      if (stale) return;
      const options = { ...systemPixels(width, height), marginMm, invert, labelMm: { w: width, h: height } };
      const rendered = renderLabel(template, label, options);
      const missing = missingAsset(rendered.layout.items);
      if (missing) throw new Error(missing);
      const warnings = preflight(template, label, options, rendered).filter(i => i.severity !== "info");
      const png = await encodePng1(canvasBitmap(rendered.canvas), options.dpmm);
      if (!stale) {
        setMessage(warnings.map(i => i.message).join(" "));
        setImage("data:image/png;base64," + toBase64(png));
      }
    }
    prepare().catch(e => { if (!stale) setMessage(String(e)); });
    return () => { stale = true; };
  }, [template, label, width, height, fonts, marginMm, invert]);

  // Isolate print styles from the host app, including when embedded. Only numeric
  // dimensions and a locally encoded PNG enter this document.
  const sheet = image && `<!doctype html><style>
    @page { size: ${width}mm ${height}mm; margin: 0 }
    body { margin: 0 } div { break-inside: avoid; width: ${width}mm; height: ${height}mm }
    div + div { break-before: page } img { display: block; width: 100%; height: 100% }
  </style><div><img src="${image}"></div>`;
  return <>
    <label className="grid gap-1 text-sm">Paper size
      <select className="rounded-md border bg-background p-2" value={preset} onChange={e => {
        setPreset(e.target.value);
        const next = systemSizes.find(s => s.id === e.target.value);
        if (next) { setWidth(next.widthMm); setHeight(next.heightMm); }
      }}>
        {systemSizes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        <option value="custom">Custom size</option>
      </select>
    </label>
    {preset === "custom" && <div className="flex gap-3">
      <label>Width (mm)<input className="w-full rounded border p-2" type="number" min={5} max={200} value={width || ""} onChange={e => setWidth(Number(e.target.value))} /></label>
      <label>Height (mm)<input className="w-full rounded border p-2" type="number" min={5} max={200} value={height || ""} onChange={e => setHeight(Number(e.target.value))} /></label>
    </div>}
    {image && <div className="flex justify-center rounded bg-muted p-4">
      <img className="max-h-40 max-w-full object-contain" src={image} alt="System print preview" />
      <iframe tabIndex={-1} ref={frame} title="Label print sheet" className="fixed size-px opacity-0 pointer-events-none" srcDoc={sheet}
        onLoad={() => {
          const doc = frame.current?.contentDocument;
          const page = doc?.body.firstElementChild;
          if (!page || !doc) return;
          for (let i = 1; i < copies; i++) doc.body.append(page.cloneNode(true));
          setReady(true);
        }} />
    </div>}
    {message && <p role="status" className="text-sm">{message}</p>}
    <DialogFooter>
      {image && <Button asChild variant="outline"><a href={image} download={fileSafe(label.name) + ".png"}>Save PNG</a></Button>}
      <Button disabled={!ready} onClick={() => frame.current?.contentWindow?.print()}>System print ×{copies}</Button>
    </DialogFooter>
  </>;
}
