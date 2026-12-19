"use client";
/** Rows mode of a one-off: one card per row, in printing order. Works with a thumb on a phone. */
import { useEffect, useRef, useState } from "react";
import {
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  IconArrowDown,
  IconArrowUp,
  IconBold,
  IconEye,
  IconLine,
  IconMinus,
  IconPhoto,
  IconPlus,
  IconQrcode,
  IconStar,
  IconTrash,
  IconTypography,
} from "@tabler/icons-react";
import { CODE_FORMATS, adjustSpans, is2d, patchNode, pixelFont, type CodeNode, type LabelNode, type LineNode, type Template, type TextNode } from "@labebal/core";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { Toggle } from "../../components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { cn } from "../../lib/utils";
import { CodeFormatField, CodeValueCheck } from "../editor/CodeProps";
import { IconBtn, NumInput, Tip } from "../editor/controls";
import { FontPicker, useStyledText } from "../editor/NodeProps";
import { NodeIcon, TYPE_NAMES, nodeLabel } from "../editor/nodes";
import { IconPicker, ImagePicker } from "../editor/pickers";
import { useEditor } from "../editor/store";
import {
  addRow,
  besideOf,
  canMove,
  canPlaceBeside,
  canSitBeside,
  editRows,
  isBold,
  mediaSize,
  moveRow,
  newRow,
  placeMedia,
  removeRow,
  resizeMedia,
  setCodeFormat,
  stackAsRows,
  unfloat,
  weightFor,
  type Beside,
  type Media,
  type MediaSize,
  type Place,
  type RowKind,
} from "./rows";

const commit = (fn: (t: Template) => Template, key?: string) => useEditor.getState().commit((t) => editRows(t, fn), key);
const patch = (id: string, p: Record<string, unknown>, key?: string) => commit((t) => ({ ...t, root: patchNode(t.root, id, p as Partial<LabelNode>) }), key ?? `row:${id}:${Object.keys(p).join(",")}`);

/** Finger-sized on phones, compact next to the preview. */
const BTN = "size-10 md:size-8";
const CTL = "h-10 text-sm data-[size=sm]:h-10 md:h-8 md:text-xs md:data-[size=sm]:h-8";

const ADD: { kind: RowKind; label: string; name?: string; icon: typeof IconStar }[] = [
  { kind: "text", label: "Text", icon: IconTypography },
  { kind: "icon", label: "Icon", icon: IconStar },
  { kind: "image", label: "Picture", icon: IconPhoto },
  { kind: "code", label: "Code", name: "QR code or barcode", icon: IconQrcode },
  { kind: "line", label: "Line", icon: IconLine },
];

export function RowsEditor({ onCanvas }: { onCanvas: () => void }) {
  const t = useEditor((s) => s.template)!;
  /** The row just added: its text box gets the cursor. */
  const [fresh, setFresh] = useState<string | null>(null);
  const inLine = t.root.layout === "column";

  const add = (kind: RowKind) => {
    const node = newRow(t, kind);
    commit((x) => addRow(x, node));
    setFresh(node.id);
  };

  return (
    <div className="space-y-2">
      {!inLine && (
        <div role="note" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <p>{t.root.layout === "free" ? "This label is placed freely on the canvas, so it has no rows to reorder." : "This label is laid out side by side, so it has no rows to reorder."}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className={CTL} title="Stacks everything from top to bottom. Undo brings the layout back." onClick={() => useEditor.getState().commit(stackAsRows)}>
              Stack as rows
            </Button>
            <Button variant="ghost" className={CTL} onClick={onCanvas}>
              Edit on the canvas
            </Button>
          </div>
        </div>
      )}
      {t.root.children.length > 0 && (
        <ul className="space-y-2" aria-label="Rows">
          {t.root.children.map((n) => {
            const b = besideOf(n);
            return (
              <li key={n.id} className="rounded-lg border bg-card">
                {b ? <BesideRows t={t} group={b} fresh={fresh} inLine={inLine} /> : <Row t={t} node={n} fresh={fresh} inLine={inLine} />}
              </li>
            );
          })}
        </ul>
      )}
      {inLine && (
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Add a row">
          {ADD.map(({ kind, label, name = label, icon: Icon }) => (
            <Button key={kind} variant="outline" className="h-14 flex-col gap-0.5 px-0.5 text-xs md:h-12" aria-label={`Add ${name}`} title={`Add ${name.startsWith("QR") ? name : name.toLowerCase()}`} onClick={() => add(kind)}>
              <Icon className="size-5" aria-hidden />
              <span className="max-w-full truncate">{label}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Media on one side, its texts on the other: one card, shown as the row it prints as. */
function BesideRows({ t, group, fresh, inLine }: { t: Template; group: Beside; fresh: string | null; inLine: boolean }) {
  return (
    <>
      <Row t={t} node={group.media} fresh={fresh} inLine={inLine} place={group.place} />
      <ul className="mb-1 ml-3 divide-y border-l-2 border-primary/40" aria-label="Texts beside it">
        {group.lines.children.map((n) => (
          <li key={n.id}>
            <Row t={t} node={n} fresh={fresh} inLine={inLine} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Row({ t, node, fresh, inLine, place = "row" }: { t: Template; node: LabelNode; fresh: string | null; inLine: boolean; place?: Place }) {
  const picked = useEditor((s) => s.selection.includes(node.id));
  const ref = useRef<HTMLDivElement>(null);
  // Just added, or a print check about it was clicked.
  const show = picked || fresh === node.id;
  useEffect(() => {
    if (show) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [show]);
  const name = node.type === "code" ? (CODE_FORMATS[node.format]?.label ?? "Code") : node.type === "frame" || node.type === "component" ? nodeLabel(node) : TYPE_NAMES[node.type];
  const icon = "size-4 shrink-0 text-muted-foreground";
  return (
    <div ref={ref} className={cn("space-y-1.5 rounded-lg p-2", picked && "ring-2 ring-primary")} role="group" aria-label={name}>
      <div className="flex items-center gap-1">
        {node.type === "code" && is2d(node.format) ? <IconQrcode className={icon} aria-hidden /> : <NodeIcon node={node} className={icon} />}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{name}</span>
        {node.hidden && (
          <IconBtn tip="Hidden: click to show" className={BTN} onClick={() => patch(node.id, { hidden: undefined })}>
            <IconEye />
          </IconBtn>
        )}
        {inLine && node.float && (
          <Button variant="outline" className={CTL} title="It floats where it was dropped on the canvas. Puts it back between the other rows." onClick={() => commit((x) => unfloat(x, node.id))}>
            Put in line
          </Button>
        )}
        {inLine && !node.float && (
          <>
            <IconBtn tip="Move up" className={BTN} disabled={!canMove(t, node.id, -1)} onClick={() => commit((x) => moveRow(x, node.id, -1))}>
              <IconArrowUp />
            </IconBtn>
            <IconBtn tip="Move down" className={BTN} disabled={!canMove(t, node.id, 1)} onClick={() => commit((x) => moveRow(x, node.id, 1))}>
              <IconArrowDown />
            </IconBtn>
          </>
        )}
        <IconBtn tip="Remove" className={BTN} onClick={() => commit((x) => removeRow(x, node.id))}>
          <IconTrash />
        </IconBtn>
      </div>
      {node.type === "text" && <TextControls node={node} focus={fresh === node.id} />}
      {node.type === "icon" && (
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <IconPicker value={node.icon} filled={node.filled} onChange={(icon) => patch(node.id, { icon })} className={CTL} />
          </div>
          <Toggle variant="outline" className={CTL} pressed={!!node.filled} title="The solid version, when the icon has one" onPressedChange={(v) => patch(node.id, { filled: v || undefined })}>
            Filled
          </Toggle>
        </div>
      )}
      {node.type === "image" && <ImagePicker value={node.src} onChange={(src) => patch(node.id, { src })} className={CTL} />}
      {node.type === "code" && <CodeControls node={node} focus={fresh === node.id} />}
      {node.type === "line" && <LineControls node={node} />}
      {inLine && !node.float && (node.type === "icon" || node.type === "image" || node.type === "code") && <MediaLayout t={t} node={node} place={place} />}
    </div>
  );
}

/** Number with minus / plus buttons. */
function Stepper({ value, step, min, max, unit, label, onChange }: { value: number; step: number; min: number; max: number; unit: string; label: string; onChange: (v: number) => void }) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v * 100) / 100)));
  return (
    <div className="flex items-center rounded-lg border" role="group" aria-label={label}>
      <Button variant="ghost" className={cn(BTN, "max-md:w-9")} aria-label={`Smaller ${label.toLowerCase()}`} disabled={value <= min} onClick={() => set(value - step)}>
        <IconMinus />
      </Button>
      <NumInput value={value} unit={unit} step={step} min={min} max={max} ariaLabel={label} onChange={(v) => v && set(v)} className="w-15 [&_input]:h-10 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-sm [&_input]:shadow-none md:[&_input]:h-8 md:[&_input]:text-xs" />
      <Button variant="ghost" className={cn(BTN, "max-md:w-9")} aria-label={`Larger ${label.toLowerCase()}`} disabled={value >= max} onClick={() => set(value + step)}>
        <IconPlus />
      </Button>
    </div>
  );
}

/** Puts the cursor in a row that was just added. */
function useFreshFocus(focus: boolean) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return ref;
}

function TextControls({ node, focus }: { node: TextNode; focus: boolean }) {
  const [shown, set] = useStyledText(node, (p, key) => patch(node.id, p, key));
  const ref = useFreshFocus(focus);
  const pixel = !!pixelFont(shown.font);
  const bold = isBold(shown);
  return (
    <>
      <Textarea
        ref={ref}
        rows={1}
        className="min-h-10 resize-none py-1.5 md:min-h-8"
        placeholder="Text"
        aria-label="Text"
        value={node.text}
        onChange={(e) => set({ text: e.target.value, spans: adjustSpans(node.spans, node.text, e.target.value) }, `text:${node.id}`)}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="min-w-28 flex-1">
          <FontPicker bare className={CTL} value={shown.font} onChange={(font) => set({ font, weight: weightFor(font, bold) })} />
        </div>
        <Stepper label="Size" unit="pt" step={1} min={3} max={200} value={shown.sizePt} onChange={(sizePt) => set({ sizePt }, `size:${node.id}`)} />
        <Tip tip={pixel ? "Pixel fonts have one weight" : "Bold"}>
          <span>
            <Toggle variant="outline" className={cn(BTN, "min-w-0 p-0")} aria-label="Bold" disabled={pixel} pressed={bold && !pixel} onPressedChange={(v) => set({ weight: weightFor(shown.font, v) })}>
              <IconBold />
            </Toggle>
          </span>
        </Tip>
        <ToggleGroup type="single" variant="outline" spacing={0} value={shown.align ?? "left"} onValueChange={(v) => v && set({ align: v })} aria-label="Alignment">
          {(
            [
              ["left", "Left", IconAlignLeft],
              ["center", "Center", IconAlignCenter],
              ["right", "Right", IconAlignRight],
            ] as const
          ).map(([value, name, Icon]) => (
            <ToggleGroupItem key={value} value={value} className={cn(BTN, "min-w-0 p-0!")} aria-label={`Align ${name.toLowerCase()}`} title={name}>
              <Icon />
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </>
  );
}

function CodeControls({ node, focus }: { node: CodeNode; focus: boolean }) {
  const ref = useFreshFocus(focus);
  return (
    <>
      <Textarea
        ref={ref}
        rows={1}
        className="min-h-10 resize-none py-1.5 md:min-h-8"
        placeholder={CODE_FORMATS[node.format]?.example ?? "Contents"}
        aria-label="Code contents"
        title={`Holds ${CODE_FORMATS[node.format]?.holds ?? "text"}`}
        value={node.value}
        onChange={(e) => patch(node.id, { value: e.target.value })}
      />
      {node.value.trim() !== "" && <CodeValueCheck node={node} />}
      <div className="flex flex-wrap items-end gap-1.5">
        <div className="min-w-40 flex-1">
          <CodeFormatField value={node.format} onChange={(format) => commit((t) => setCodeFormat(t, node.id, format))} className={CTL} />
        </div>
        {!is2d(node.format) && (
          <Toggle variant="outline" className={CTL} pressed={!!node.showText} title="Print the contents under the bars" onPressedChange={(v) => patch(node.id, { showText: v || undefined })}>
            Show text
          </Toggle>
        )}
      </div>
    </>
  );
}

function LineControls({ node }: { node: LineNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Stepper
        label="Thickness"
        unit="mm"
        step={0.1}
        min={0.1}
        max={5}
        value={node.strokeMm}
        onChange={(strokeMm) => patch(node.id, { strokeMm, ...(node.direction === "horizontal" && node.h.kind === "fixed" ? { h: { kind: "fixed", mm: Math.max(0.8, strokeMm) } } : {}) }, `sw:${node.id}`)}
      />
      <Toggle variant="outline" className={CTL} pressed={!!node.dashMm} onPressedChange={(v) => patch(node.id, { dashMm: v ? 1 : undefined })}>
        Dashed
      </Toggle>
    </div>
  );
}

const PLACES: { value: Place; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "row", label: "Own row" },
  { value: "right", label: "Right" },
];
const MEDIA_SIZES: { value: MediaSize; label: string; name: string }[] = [
  { value: "s", label: "S", name: "Small" },
  { value: "m", label: "M", name: "Medium" },
  { value: "l", label: "L", name: "Large" },
];

/** Where an icon, picture or QR code goes, and how big it is. */
function MediaLayout({ t, node, place }: { t: Template; node: Media; place: Place }) {
  const beside = canSitBeside(node);
  const possible = canPlaceBeside(t, node.id);
  return (
    <div className="flex flex-wrap items-center justify-between gap-1.5">
      {beside && (
        <ToggleGroup type="single" variant="outline" spacing={0} value={place} onValueChange={(v) => v && commit((x) => placeMedia(x, node.id, v as Place))} aria-label="Position">
          {PLACES.map((p) => (
            <ToggleGroupItem
              key={p.value}
              value={p.value}
              className={cn(CTL, "px-2.5")}
              disabled={p.value !== "row" && !possible}
              title={p.value === "row" ? "In a row of its own" : possible ? "Beside the text rows next to it" : "Add a text row above or below it first"}
            >
              {p.label}
              {p.value !== "row" && <span className="-ml-0.5 max-md:sr-only">of text</span>}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      <ToggleGroup type="single" variant="outline" spacing={0} className="ml-auto" value={mediaSize(node) ?? ""} onValueChange={(v) => v && commit((x) => resizeMedia(x, node.id, v as MediaSize))} aria-label="Size">
        {MEDIA_SIZES.map((s) => (
          <ToggleGroupItem key={s.value} value={s.value} className={cn(BTN, "min-w-0 p-0!")} aria-label={s.name} title={s.name}>
            {s.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
