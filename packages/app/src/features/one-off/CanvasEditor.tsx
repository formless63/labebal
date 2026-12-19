"use client";
/** Canvas mode: the template editor's canvas, layers and properties on the same document. */
import { useMemo } from "react";
import { IconArrowsMove, IconKeyboard } from "@tabler/icons-react";
import type { LabelSize, PrinterProfile } from "@labebal/core";
import { Button } from "../../components/ui/button";
import { Canvas } from "../editor/Canvas";
import { IconBtn } from "../editor/controls";
import { AlignButtons, ViewToggles } from "../editor/EditorToolbar";
import { ElementPanel } from "../editor/ElementPanel";
import { sizeView } from "../editor/geometry";
import { useEditorShortcuts } from "../editor/hooks";
import { Layers } from "../editor/Layers";
import { makeFree } from "../editor/ops";
import { ShortcutsDialog, openShortcuts } from "../editor/Shortcuts";
import { useEditor } from "../editor/store";

export function CanvasEditor({ size, printer, marginMm, invert }: { size: LabelSize; printer: PrinterProfile; marginMm: number; invert: boolean }) {
  const t = useEditor((s) => s.template)!;
  const view = useMemo(() => sizeView(size, printer, marginMm), [size, printer, marginMm]);
  useEditorShortcuts();
  return (
    <div className="flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto">
      <ShortcutsDialog />
      <div className="flex flex-wrap items-center gap-1.5 border-b bg-card px-2 py-1">
        <AlignButtons />
        {t.root.layout !== "free" && (
          <Button size="sm" variant="outline" title="Drag anything anywhere instead of lining it up in rows. Nothing moves until you drag it." onClick={() => makeFree(t.root.id)}>
            <IconArrowsMove aria-hidden /> Place freely
          </Button>
        )}
        <span className="flex-1" />
        <ViewToggles />
        <IconBtn tip="Keyboard and mouse help (?)" onClick={openShortcuts}>
          <IconKeyboard />
        </IconBtn>
      </div>
      <div className="flex flex-col lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[230px_minmax(0,1fr)_310px]">
        <div className="flex h-[45dvh] min-w-0 shrink-0 flex-col lg:order-2 lg:h-auto lg:min-h-0">
          <Canvas key={view.size.id} template={t} label={undefined} invert={invert} view={view} />
        </div>
        <aside className="border-t bg-card lg:order-3 lg:min-h-0 lg:overflow-y-auto lg:border-t-0 lg:border-l" aria-label="Element">
          <ElementPanel />
        </aside>
        <aside className="flex h-72 flex-col border-t bg-card lg:order-1 lg:h-auto lg:min-h-0 lg:border-t-0 lg:border-r" aria-label="Layers">
          <Layers />
        </aside>
      </div>
    </div>
  );
}
