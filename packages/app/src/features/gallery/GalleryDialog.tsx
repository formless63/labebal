"use client";
/** Templates > New from gallery: curated starters by use case, previewed at several label sizes. */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { sizeById, sizePrinterName } from "@labebal/core";
import { cn } from "../../lib/utils";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label as UiLabel } from "../../components/ui/label";
import { matchesSearch, useMediaDiscovery } from "./MediaDiscovery";
import { stockAreas } from "../editor/controls";
import { useLibraryActions } from "../labels/api";
import { TemplateThumb } from "../templates/TemplateThumb";
import { CATEGORIES, GALLERY, makeFromGallery, type GalleryCategory, type GalleryItem } from "./gallery";

const newTemplateId = () => `t-${crypto.randomUUID().slice(0, 8)}`;

export function GalleryDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (id: string) => void }) {
  const actions = useLibraryActions();
  const { marginMm, match, controls, active } = useMediaDiscovery();
  const areas = useMemo(() => stockAreas(marginMm), [marginMm]);
  const [cat, setCat] = useState<GalleryCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<GalleryItem | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const designFor = (sizeId: string) => {
    const a = areas.find((x) => x.size.id === sizeId) ?? areas[0];
    return { w: Math.round(a.width * 100) / 100, h: Math.round(a.height * 100) / 100 };
  };
  // Built once per size so thumbnails don't re-render on every keystroke.
  const previews = useMemo(
    () => new Map(GALLERY.map((g) => [g.id, makeFromGallery(g, { id: `gallery-${g.id}`, name: g.name, design: designFor(g.sizeId) })])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [areas],
  );
  const cards = useMemo(() => GALLERY.map((item) => {
    const original = previews.get(item.id)!;
    const fit = match(original);
    const t = fit ? makeFromGallery(item, { id: item.id, name: item.name, design: fit.design }) : original;
    return { item, fit, t };
  }), [match, previews]);
  const shown = cards.filter(({ item, fit, t }) => (!active || fit) && (cat === "all" || item.category === cat)
    && matchesSearch(t, query, CATEGORIES.find((c) => c.id === item.category)?.name));
  const selected = shown.find((s) => s.item === picked);

  const create = async (item: GalleryItem | null = picked) => {
    const choice = shown.find((s) => s.item === item);
    if (!item || !choice || busy) return;
    setBusy(true);
    const id = newTemplateId();
    const t = makeFromGallery(item, { id, name: name.trim() || item.name, design: choice.fit?.design ?? designFor(item.sizeId) });
    const ok = await actions.saveTemplate(t, { immediate: true });
    setBusy(false);
    if (!ok) return toast.error("Couldn't create the template.");
    onOpenChange(false);
    setPicked(null);
    setName("");
    onCreated(id);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>New from gallery</DialogTitle>
          <DialogDescription>Choose a purpose and preview a design at the size you plan to print.</DialogDescription>
        </DialogHeader>
        <Input type="search" aria-label="Search starters" placeholder="Search designs, purposes or fields" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Use case" className="flex flex-wrap gap-1">
            {[{ id: "all" as const, name: "All" }, ...CATEGORIES].map((c) => (
              <Button key={c.id} size="sm" variant={cat === c.id ? "default" : "outline"} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
                {c.name}
              </Button>
            ))}
          </div>
        </div>
        {controls}
        {!shown.length && <p className="text-sm text-muted-foreground">No matching designs. Try another size or clear a filter.</p>}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-3" aria-label="Starters">
          {shown.map(({ item: g, fit, t }) => {
            const sizeId = fit?.size.id ?? g.sizeId;
            const size = sizeById(sizeId);
            return (
              <li key={g.id}>
                <button
                  className={cn(
                    "flex h-full w-full flex-col gap-2 rounded-lg border p-3 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                    picked?.id === g.id && "border-primary ring-2 ring-primary",
                  )}
                  aria-pressed={picked?.id === g.id}
                  onClick={() => { setPicked(g); if (picked !== g) setName(""); }}
                  onDoubleClick={() => {
                    setPicked(g);
                    void create(g);
                  }}
                >
                  <div className="flex h-24 items-center justify-center rounded-md bg-muted/60 p-2">
                    <TemplateThumb template={t} sizeId={sizeId} device={fit?.device} printer={size?.printer ?? "M2_H"} marginMm={marginMm} maxW={190} maxH={80} title={size?.name} />
                  </div>
                  <span className="text-sm font-medium">{g.name}</span>
                  <span className="text-xs text-muted-foreground">{g.description}</span>
                  {size && <span className="mt-auto text-xs font-medium">{sizePrinterName(size)} · {size.name}{fit && !fit.close && " · Check layout"}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <DialogFooter className="items-end gap-3 sm:justify-between">
          <div className="w-full max-w-sm space-y-1.5">
            <UiLabel htmlFor="gallery-name">Name</UiLabel>
            <Input id="gallery-name" value={name} placeholder={selected?.item.name ?? "Pick a starter"} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void create()} />
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!selected || busy} onClick={() => void create()}>
              Create and open
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
