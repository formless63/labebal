"use client";
/**
 * The label list's "Previews" view: each label as a large rendered card, in as
 * many columns as fit (one on a phone). Cards render their canvas only once
 * they scroll near the view.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconPin, IconPlus, IconStar, IconStarFilled } from "@tabler/icons-react";
import type { Label, Library } from "@labebal/core";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { folderOf, type TreeFolder } from "../library/folders";
import { isInverted, usePrintContext } from "./context";
import { LabelPreview } from "./LabelPreview";

export interface PreviewSection {
  key: string;
  /** Folder header (rendered by the list, so it keeps its menu and drop target). */
  folder?: TreeFolder;
  title?: string;
  labels: Label[];
  /** Show each label's folder under its name. */
  showFolder?: boolean;
  empty?: string;
}

interface Props {
  lib: Library;
  sections: PreviewSection[];
  selected: string | null;
  favourites: string[];
  pinned: string[];
  canQueue: boolean;
  renderFolder: (f: TreeFolder) => React.ReactNode;
  onOpen: (l: Label) => void;
  onFavourite: (id: string) => void;
  onQueue: (l: Label) => void;
}

const MIN_CARD = 190;
const GAP = 8;
/** Cards never get taller than this (px), so tall labels still leave room for others. */
const MAX_PREVIEW_H = 260;

type Watch = (el: Element, onSeen: () => void) => () => void;
const LazyContext = createContext<Watch | null>(null);

export function PreviewGrid({ lib, sections, renderFolder, ...card }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [watch, setWatch] = useState<Watch | null>(null);

  // One observer for every card; a card renders once it comes within a screen of the view.
  useLayoutEffect(() => {
    const root = scroll.current;
    if (!root) return;
    const seen = new Map<Element, () => void>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          seen.get(e.target)?.();
          seen.delete(e.target);
          io.unobserve(e.target);
        }
      },
      { root, rootMargin: "100% 0px" },
    );
    setWatch(() => (el: Element, onSeen: () => void) => {
      seen.set(el, onSeen);
      io.observe(el);
      return () => {
        seen.delete(el);
        io.unobserve(el);
      };
    });
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(root.firstElementChild ?? root);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  const cols = Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP)));
  const colWidth = width ? (width - GAP * (cols - 1)) / cols : 0;
  const templates = new Map(lib.templates.map((t) => [t.id, t]));

  return (
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      <div className="space-y-1">
        <LazyContext.Provider value={watch}>
          {sections.map((s) => (
            <section key={s.key}>
              {s.folder ? renderFolder(s.folder) : s.title && <h3 className="px-2 py-1 text-xs text-muted-foreground">{s.title}</h3>}
              {s.labels.length > 0 && colWidth > 0 && (
                <ul className="grid pt-1 pb-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: GAP }}>
                  {s.labels.map((l) => {
                    const t = templates.get(l.templateId);
                    return (
                      <li key={l.id} className="min-w-0">
                        {t && <PreviewCard label={l} template={t} width={colWidth} showFolder={!!s.showFolder} {...card} />}
                      </li>
                    );
                  })}
                </ul>
              )}
              {s.empty && !s.labels.length && <p className="px-2 py-1 text-xs text-muted-foreground">{s.empty}</p>}
            </section>
          ))}
        </LazyContext.Provider>
      </div>
    </div>
  );
}

function PreviewCard({ label: l, template, width, showFolder, selected, favourites, pinned, canQueue, onOpen, onFavourite, onQueue }: Omit<Props, "lib" | "sections" | "renderFolder"> & { label: Label; template: Library["templates"][number]; width: number; showFolder: boolean }) {
  const { settings, printer, size } = usePrintContext();
  const watch = useContext(LazyContext);
  const box = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !watch || !box.current) return;
    return watch(box.current, () => setSeen(true));
  }, [seen, watch]);

  // Card padding (p-1.5) and the preview's ring.
  const scale = Math.min((width - 14) / size.widthMm, MAX_PREVIEW_H / size.heightMm);
  const fav = favourites.includes(l.id);
  const folder = folderOf(l);
  return (
    <div className={cn("group flex h-full flex-col rounded-lg border bg-background p-1.5", l.id === selected && "border-primary ring-1 ring-primary")}>
      <button ref={box} type="button" className="flex flex-1 items-center justify-center rounded-md py-1" title={l.name} aria-label={`Open ${l.name}`} onClick={() => onOpen(l)}>
        {seen ? (
          <LabelPreview
            template={template}
            label={l}
            invert={isInverted(l, template, settings.invertAll)}
            size={size}
            printer={printer}
            material={settings.material}
            ribbon={settings.ribbon}
            marginMm={settings.marginMm}
            scale={scale}
            snap={0.8}
          />
        ) : (
          <span className="block rounded-[3px] bg-muted" style={{ width: size.widthMm * scale, height: size.heightMm * scale }} />
        )}
      </button>
      <div className="flex items-start gap-0.5 pt-1">
        <button type="button" className="min-w-0 flex-1 px-1 py-0.5 text-left" onClick={() => onOpen(l)}>
          <span className="line-clamp-2 text-sm leading-tight [overflow-wrap:anywhere]">
            {pinned.includes(l.id) && <IconPin className="mr-1 inline size-3.5 text-muted-foreground" aria-label="Pinned" />}
            {l.name}
          </span>
          {showFolder && folder && <span title={folder} className="block truncate text-xs text-muted-foreground">{folder}</span>}
        </button>
        <Button
          size="icon-sm"
          variant="ghost"
          className={cn(!fav && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100")}
          title={fav ? "Remove from favorites" : "Add to favorites"}
          aria-pressed={fav}
          onClick={() => onFavourite(l.id)}
        >
          {fav ? <IconStarFilled className="text-amber-500" /> : <IconStar />}
        </Button>
        <Button size="icon-sm" variant="ghost" title="Add one to print queue" disabled={!canQueue} onClick={() => onQueue(l)}>
          <IconPlus />
        </Button>
      </div>
    </div>
  );
}
