"use client";
import { useEffect, useRef, useState } from "react";
import { IconCheck, IconLoader2, IconTagOff } from "@tabler/icons-react";
import { labelInvert, printerForSize, sizeById, type Label, type LabelSize, type Template } from "@labebal/core";
import { cn } from "../../lib/utils";
import { LabelPreview } from "../labels/LabelPreview";
import type { PrintContext } from "../labels/print";
import type { useStationPrinter } from "./engine";
import type { StationView } from "./model";

/** Only rasterize previews near the viewport. A board can hold hundreds of labels. */
function Preview({ label, template, size, ctx }: { label: Label; template: Template; size: LabelSize; ctx: PrintContext | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const box = ref.current!;
    const resize = new ResizeObserver(([entry]) => {
      setScale(Math.min(entry.contentRect.width / size.widthMm, entry.contentRect.height / size.heightMm));
    });
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) resize.observe(box);
      else {
        resize.disconnect();
        setScale(0);
      }
    }, { rootMargin: "180px" });
    visibility.observe(box);
    return () => {
      visibility.disconnect();
      resize.disconnect();
    };
  }, [size.widthMm, size.heightMm]);
  return (
    <div ref={ref} className="flex min-h-20 w-full flex-1 items-center justify-center overflow-hidden rounded-lg bg-muted p-2">
      {scale > 0 && (
        <LabelPreview template={template} label={label} size={size} scale={scale} snap={0.8}
          printer={ctx?.printer ?? printerForSize(size)} invert={labelInvert(template, label) !== (ctx?.settings.invertAll ?? false)}
          material={ctx?.settings.material ?? "white"} ribbon={ctx?.settings.ribbon ?? "black"} marginMm={ctx?.settings.marginMm ?? 0.5} />
      )}
    </div>
  );
}

interface GridProps {
  view: StationView;
  printer: ReturnType<typeof useStationPrinter>;
  ready: boolean;
  printing?: number;
  sent?: number;
  print: (index: number, timeStamp: number) => void;
}

export function StationGrid({ view, printer, ready, printing, sent, print }: GridProps) {
  const { board, station, library } = view;
  if (!board.tiles.length) return <p className="m-auto p-4 text-muted-foreground">Add labels to this board in Boards.</p>;
  const columns = Math.min(station.columns, board.tiles.length);
  const minimum = `max(9rem, calc((100% - ${columns - 1} * 0.75rem) / ${columns}))`;
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
      <div className="grid min-h-full auto-rows-[minmax(11rem,1fr)] gap-3 p-3"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minimum}), 1fr))` }}>
        {board.tiles.map((tile, i) => {
          const label = library.labels.find((l) => l.id === tile.labelId);
          const template = library.templates.find((t) => t.id === label?.templateId);
          const ctx = printer.preview(i);
          const size = ctx?.size ?? sizeById(tile.sizeId);
          const issue = !label || !template ? "Missing design" : !size ? "Size unavailable" : printer.issue(i);
          return (
            <button key={`${tile.labelId}-${tile.sizeId}-${i}`} type="button" disabled={!ready || !!issue}
              aria-label={`Print ${label?.name ?? "label"} ×${tile.qty}, ${size?.name ?? "unknown size"}`}
              onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }}
              onClick={(event) => print(i, event.timeStamp)}
              className={cn("relative flex min-w-0 touch-manipulation flex-col gap-2 rounded-xl border bg-card p-2 text-left shadow-sm transition focus-visible:ring-4 focus-visible:ring-ring enabled:hover:border-foreground/50 enabled:active:scale-[0.97]",
                issue && "border-dashed opacity-70", printing === i && "ring-2 ring-amber-500", sent === i && "ring-2 ring-emerald-500")}>
              {label && template && size ? <Preview label={label} template={template} size={size} ctx={ctx} />
                : <IconTagOff className="m-auto size-10 text-muted-foreground" />}
              <span className="flex w-full items-center gap-2 px-1 pb-1">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 leading-tight font-semibold wrap-anywhere">{label?.name ?? "Label deleted"}</span>
                  <span className={cn("block text-xs", issue ? "text-destructive" : "truncate text-muted-foreground")}>{issue ?? size?.name}</span>
                </span>
                {printing === i ? <IconLoader2 className="size-6 shrink-0 animate-spin" />
                  : sent === i ? <IconCheck className="size-6 shrink-0 text-emerald-600" />
                  : <span className="rounded-md bg-muted px-2 py-1 text-sm font-medium tabular-nums">×{tile.qty}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
