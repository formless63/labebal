"use client";
/** Inspector for the selection: the element's properties, or how to pick one. */
import { IconKeyboard, IconPointer } from "@tabler/icons-react";
import { Button } from "../../components/ui/button";
import { NodeProps } from "./NodeProps";
import { openShortcuts } from "./Shortcuts";
import { useEditor } from "./store";

export function ElementPanel() {
  const selection = useEditor((s) => s.selection);
  return selection.length === 1 ? (
    <NodeProps key={selection[0]} id={selection[0]} />
  ) : selection.length > 1 ? (
    <p className="p-4 text-sm text-muted-foreground">
      {selection.length} elements selected. Drag any of them to move them together, use the align buttons at the top, or group them from the
      Layers panel. In a row or column, the arrow keys move them through the order as a block.
    </p>
  ) : (
    <div className="space-y-2 p-4 text-sm text-muted-foreground">
      <p className="flex items-center gap-1.5 font-medium text-foreground">
        <IconPointer className="size-4" /> Click something on the label to change it.
      </p>
      <ul className="list-disc space-y-1 pl-5 text-xs">
        <li>Drag to move, drag the corners to resize. Arrow keys nudge by one dot (Shift: 1 mm).</li>
        <li>Drag on an empty spot to select several elements; Shift + click adds one.</li>
        <li>Esc selects the group around it, Enter goes inside a group.</li>
        <li>Hold Space and drag, or scroll, to pan. Ctrl + scroll to zoom, Ctrl + 0 to fit.</li>
        <li>Ctrl+C / V / D copy, paste, duplicate. Ctrl+G groups.</li>
      </ul>
      <Button size="xs" variant="outline" onClick={openShortcuts}>
        <IconKeyboard /> All shortcuts
      </Button>
    </div>
  );
}
