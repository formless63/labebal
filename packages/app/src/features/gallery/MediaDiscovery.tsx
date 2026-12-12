"use client";
import { useCallback, useMemo, useState } from "react";
import { allSizes, contentSize, GOOD_FIT, labelPixels, printerForSize, sizeFit, sizeFits, sizePrinterName, usableSizes, type Template } from "@labebal/core";
import { Button } from "../../components/ui/button";
import { usePrintContext } from "../labels/context";

const select = "h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm";
export function matchesSearch(t: Template, query: string, purpose = "") {
  const text = [t.name, t.description, purpose, ...(t.tags ?? []), ...t.fields.flatMap((f) => [f.label, f.key])].join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/** The same physical roll compatibility and shape ranking used by the editor.
 * Use the chosen head, including cross-mounted stock and custom sizes. */
export function useMediaDiscovery() {
  const { settings, printers, printer: current, size: loaded } = usePrintContext();
  const [model, setModel] = useState("");
  const [media, setMedia] = useState("");
  const [closeOnly, setCloseOnly] = useState(true);
  const printer = printers.find((p) => p.model === model);
  const { marginMm, customSizes } = settings;
  const choices = useMemo(() => {
    const sizes = printer ? usableSizes(printer.model).filter((s) => sizeFits(s, printer)) : allSizes();
    return sizes.map((size) => {
      const device = printer ?? printerForSize(size);
      const px = labelPixels(size, device);
      const c = contentSize({ ...px, marginMm });
      const design = { w: Math.round(c.width * 100) / 100, h: Math.round(c.height * 100) / 100 };
      const caption = `${sizePrinterName(size)} · ${size.name}`;
      return { size, device, design, caption };
    });
  }, [printer, printers, marginMm, customSizes]);
  const active = !!(model || media);
  const match = useCallback((t: Template) => {
    if (!active || (model && !printer)) return;
    let best, score = Infinity;
    for (const choice of choices) {
      if (media && choice.size.id !== media) continue;
      const fit = sizeFit(t.design, choice.design);
      if (fit < score) {
        score = fit;
        best = { ...choice, close: fit < GOOD_FIT };
      }
    }
    return closeOnly && !best?.close ? undefined : best;
  }, [choices, active, model, printer, media, closeOnly]);
  const controls = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <select className={select} aria-label="Printer" value={model} onChange={(e) => { setModel(e.target.value); setMedia(""); }}>
        <option value="">All printers</option>
        {printers.map((p) => <option key={p.model} value={p.model}>{p.name}</option>)}
      </select>
      <select className={select} aria-label="Compatible media" value={media} onChange={(e) => setMedia(e.target.value)}>
        <option value="">{printer ? "Best matching media" : "All media"}</option>
        {choices.map(({ size, caption }) => <option key={size.id} value={size.id}>{caption}{size.custom ? " · custom" : ""}</option>)}
      </select>
      {loaded && <Button size="sm" variant="outline" title={`${current.name} · ${loaded.name}`} onClick={() => {
        setModel(current.model); setMedia(loaded.id);
      }}>Current size</Button>}
      {active && <>
        <label className="flex items-center gap-1.5 text-sm" title="Compare printable area and proportions with each design">
          <input type="checkbox" className="size-4 accent-primary" checked={closeOnly} onChange={(e) => setCloseOnly(e.target.checked)} />
          Close fits only
        </label>
        <Button size="sm" variant="ghost" onClick={() => { setMedia(""); setModel(""); setCloseOnly(true); }}>Clear media</Button>
      </>}
    </div>
  );
  return { active, controls, marginMm, match };
}
