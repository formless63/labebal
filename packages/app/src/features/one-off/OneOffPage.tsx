"use client";
/**
 * Route: /one-off. A label made to be printed once. It lives only in the
 * editor store: nothing about it is sent to the server until Save (a print is
 * recorded in History like any other), and leaving forgets it.
 *
 * The same document is edited as rows or on the canvas. It is loaded under an
 * id of its own ("one-off-…"), so it can never be taken for a library template
 * that is open in the template editor. The ids it is printed and saved with
 * stay on this page.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { IconAdjustments, IconArrowLeft, IconContrast, IconDeviceFloppy, IconFilePlus, IconListDetails, IconPrinter, IconVector } from "@tabler/icons-react";
import { toast } from "sonner";
import { newId, type Label, type Library, type Template } from "@labebal/core";
import { PRINT } from "../../components/nav";
import { confirmDialog, promptDialog } from "../../components/dialogs";
import { Button } from "../../components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { useLeaveGuard, useRouter } from "../../lib/router";
import { cn } from "../../lib/utils";
import { useCan } from "../auth/me-client";
import { IconBtn, Tip } from "../editor/controls";
import { UndoRedo } from "../editor/EditorToolbar";
import { useEditor } from "../editor/store";
import { useLibrary } from "../labels/api";
import { isInverted, usePrintContext } from "../labels/context";
import { LIBRARY_KEY } from "../labels/documents";
import { LabelPreview } from "../labels/LabelPreview";
import { printLabels } from "../labels/print";
import { usePrinter } from "../labels/printer";
import { useLabelStore } from "../labels/store";
import { Toolbar } from "../labels/Toolbar";
import { EditorPreflight } from "../preflight";
import { RunProgress, StoppedRuns } from "../printers/RunControls";
import { useOnline } from "../pwa/PwaSetup";
import { onPhone } from "../station/local";
import { CopiesStepper } from "./CopiesStepper";
import { SystemOutput } from "./SystemOutput";
import { useReadiness } from "../station/readiness";
import { CanvasEditor } from "./CanvasEditor";
import { areaOf, contentKey, emptyOneOff, isBlank, linksToItself, ONE_OFF_TAG, shouldAsk, suggestedName, withOneOff } from "./doc";
import { LeaveDialog, type LeaveChoice } from "./LeaveDialog";
import { RowsEditor } from "./RowsEditor";
import { createPair, SaveConflict, updateTemplate } from "./save";

type Mode = "rows" | "canvas";

/** Starting over mounts a fresh document. */
export function OneOffPage() {
  const [n, setN] = useState(0);
  const { data: lib, error } = useLibrary();
  if (error && !lib) return <p className="m-auto text-destructive">Could not load the library: {String(error)}</p>;
  if (!lib) return <p className="m-auto text-muted-foreground">Loading…</p>;
  return <OneOff key={n} lib={lib} onNew={() => setN(n + 1)} />;
}

const newIds = () => ({ docId: newId("one-off"), templateId: newId("t"), labelId: newId("l") });

/** Puts an empty label in the editor store, and takes it out again when the page closes. */
function useOneOffDocument(docId: string, design: Template["design"]): Template | null {
  const first = useRef(design);
  useLayoutEffect(() => {
    useEditor.getState().load(emptyOneOff(docId, first.current), { kind: "one-off" });
    return () => {
      // Another page may have opened its own document already.
      if (useEditor.getState().template?.id === docId) useEditor.getState().unload();
    };
  }, [docId]);
  const t = useEditor((s) => (s.mode.kind === "one-off" && s.template?.id === docId ? s.template : null));
  // Nothing on it yet: it takes the size of the label in use. With content, a new size reflows it instead.
  const { w, h } = design;
  const empty = !!t && !t.root.children.length && (t.design.w !== w || t.design.h !== h);
  useEffect(() => {
    if (empty) useEditor.setState((s) => (s.template ? { template: { ...s.template, design: { w, h } } } : s));
  }, [empty, w, h]);
  return t;
}

function OneOff({ lib, onNew }: { lib: Library; onNew: () => void }) {
  const ctx = usePrintContext();
  const { settings, size, printer } = ctx;
  const [{ docId, ...firstIds }] = useState(newIds);
  const design = useMemo(() => areaOf({ size, printer, settings: { marginMm: settings.marginMm } }), [size, printer, settings.marginMm]);
  const t = useOneOffDocument(docId, design);
  if (!t) return null;
  return <Editor lib={lib} t={t} firstIds={firstIds} onNew={onNew} />;
}

function Editor({ lib, t, firstIds, onNew }: { lib: Library; t: Template; firstIds: { templateId: string; labelId: string }; onNew: () => void }) {
  const ctx = usePrintContext();
  const { settings, size, printer } = ctx;
  const p = usePrinter();
  const online = useOnline();
  const router = useRouter();
  const qc = useQueryClient();
  const canEdit = useCan("editor");
  const canPrint = useCan("printer");
  const [mode, setMode] = useState<Mode>("rows");
  const [copies, setCopies] = useState(1);
  const [setup, setSetup] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [saving, setSaving] = useState(false);

  const [ids, setIds] = useState(firstIds);
  /** The design as the server has it, once saved. */
  const [saved, setSaved] = useState<{ key: string; base: Template } | null>(null);

  const key = useMemo(() => contentKey(t), [t]);
  const blank = useMemo(() => isBlank(t), [t]);
  const name = saved?.base.name ?? suggestedName(t);
  // As printing and the library see it: real ids and a name.
  const template = useMemo<Template>(() => ({ ...t, id: ids.templateId, name, tags: saved?.base.tags ?? [ONE_OFF_TAG] }), [t, ids.templateId, name, saved]);
  const label = useMemo<Label>(() => ({ id: ids.labelId, templateId: ids.templateId, name, values: {} }), [ids, name]);
  const full = useMemo(() => withOneOff(lib, template, label), [lib, template, label]);
  const labels = useMemo(() => [label], [label]);
  const status = useReadiness(full, labels);
  const invert = isInverted(label, template, settings.invertAll);

  /* What was printed. A print confirms itself through an event, also when it was
     stopped and finished later; its source says which version of the label it was. */
  const [printed, setPrinted] = useState<ReadonlySet<string>>(() => new Set());
  const runs = useRef(new Map<string, string>());
  useEffect(() => {
    const onPrint = (e: Event) => {
      const { kind, source } = (e as CustomEvent<{ kind: string; source: string }>).detail;
      const content = kind === "confirmed" ? runs.current.get(source) : undefined;
      if (content) setPrinted((s) => new Set(s).add(content));
    };
    window.addEventListener("labebal:print", onPrint);
    return () => window.removeEventListener("labebal:print", onPrint);
  }, []);

  async function print() {
    if (!saved && linksToItself(t) && !(await confirmDialog({ title: "Print a link that won't open?", description: "This label links to its own page, and only a saved label has one. Save it first to make the link work.", confirmLabel: "Print anyway" }))) return;
    const source = `one-off:${crypto.randomUUID()}`;
    runs.current.set(source, key);
    setPrinting(true);
    try {
      const out = await printLabels(full, [{ label, qty: copies }], ctx, { source });
      toast.success(`${printer.family === "phomemo" ? "Sent" : "Printed"} ${out.total} label${out.total === 1 ? "" : "s"}${online ? "" : " (history is sent when back online)"}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPrinting(false);
    }
  }

  /** True when everything on the label is in the library. */
  async function save(asNew = false): Promise<boolean> {
    if (saving) return false;
    const first = !saved || asNew;
    let title = name;
    if (first) {
      const answer = await promptDialog({ title: "Save label", label: "Name", defaultValue: name, confirmLabel: "Save", validate: (v) => (v.trim() ? undefined : "Give it a name") });
      if (answer === null) return false;
      title = answer.trim();
    }
    const at = asNew ? newIds() : ids;
    const doc: Template = { ...template, id: at.templateId, name: title };
    setSaving(true);
    try {
      let base: Template;
      if (first) {
        await createPair(doc, { id: at.labelId, templateId: at.templateId, name: title, values: {} });
        base = doc;
        setIds({ templateId: at.templateId, labelId: at.labelId });
      } else base = await updateTemplate(saved.base, doc);
      // Recorded before the refresh: the label is saved even if reading the library back fails.
      setSaved({ key, base });
      await qc.invalidateQueries({ queryKey: LIBRARY_KEY });
      const stored = qc.getQueryData<Library>(LIBRARY_KEY)?.templates.find((x) => x.id === doc.id);
      if (stored && first) setSaved({ key, base: stored });
      toast.success(first ? `Saved "${title}"` : "Saved", {
        id: `saved:${t.id}`,
        action: { label: "Open", onClick: () => (useLabelStore.getState().select(at.labelId), router.push(PRINT)) },
      });
      return true;
    } catch (e) {
      if (e instanceof SaveConflict) {
        setSaving(false);
        const again = await confirmDialog({ title: "Save as a new label?", description: `${e.message} Nothing was overwritten.`, confirmLabel: "Save as new" });
        return again ? save(true) : false;
      }
      toast.error(`Not saved. ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      setSaving(false);
    }
  }

  /* Leaving */
  const dirty = shouldAsk({ blank, key, printed, saved: saved?.key });
  const [asking, setAsking] = useState<{ done: (leave: boolean) => void } | null>(null);
  const ask = useCallback(() => new Promise<boolean>((done) => setAsking({ done })), []);
  useLeaveGuard(dirty, ask);
  async function choose(c: LeaveChoice) {
    const done = asking?.done;
    setAsking(null);
    done?.(c === "discard" || (c === "save" && (await save())));
  }

  const switchTo = (m: Mode) => {
    if (m === "rows") useEditor.getState().select([]);
    setMode(m);
  };
  const saveTip = !canEdit ? "Saving needs the editor role" : blank ? "Nothing on the label yet" : saved?.key === key ? "Saved" : saved ? "Save the changes to this label" : "Keep this label in the library";
  const big = "size-10 md:size-8";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-1 border-b bg-card px-2 py-1.5">
        <IconBtn tip="Back" className={big} onClick={() => router.push(onPhone() ? "/boards" : PRINT)}>
          <IconArrowLeft />
        </IconBtn>
        <h1 className="min-w-0 truncate text-sm font-semibold max-md:sr-only" title={saved ? name : "Not in the library unless you save it"}>
          {saved ? name : "One-off label"}
        </h1>
        <ToggleGroup type="single" variant="outline" spacing={0} value={mode} onValueChange={(v) => v && switchTo(v as Mode)} aria-label="Edit as" className="md:ml-2">
          <ToggleGroupItem value="rows" className="h-10 px-2.5 md:h-8" title="One row under the other">
            <IconListDetails className="max-[26rem]:hidden" aria-hidden /> Rows
          </ToggleGroupItem>
          <ToggleGroupItem value="canvas" className="h-10 px-2.5 md:h-8" title="Drag anything anywhere">
            <IconVector className="max-[26rem]:hidden" aria-hidden /> Canvas
          </ToggleGroupItem>
        </ToggleGroup>
        <span className="flex-1" />
        <UndoRedo className={cn(big, "max-[26rem]:w-8")} />
        <IconBtn
          tip={t.invertByDefault ? "Inverted: white on black" : "Invert: white on black"}
          active={!!t.invertByDefault}
          className={cn(big, "max-md:hidden")}
          onClick={() => useEditor.getState().commit((x) => ({ ...x, invertByDefault: !x.invertByDefault || undefined }))}
        >
          <IconContrast />
        </IconBtn>
        <IconBtn tip="Start a new one-off" className={cn(big, "max-md:hidden")} disabled={blank && !saved} onClick={async () => (!dirty || (await ask())) && onNew()}>
          <IconFilePlus />
        </IconBtn>
        <Tip tip={saveTip}>
          <span>
            <Button variant="outline" className="h-10 md:h-8" disabled={!canEdit || blank || saving || saved?.key === key} onClick={() => void save()}>
              <IconDeviceFloppy aria-hidden /> {saving ? "Saving…" : saved?.key === key ? "Saved" : "Save"}
            </Button>
          </span>
        </Tip>
      </header>
      {p.error && <p className="bg-destructive/10 px-4 py-2 text-sm">{p.error}</p>}
      <div className="md:hidden">
        <button type="button" className="flex min-h-10 w-full items-center gap-2 border-b px-3 text-left text-sm" aria-expanded={setup} onClick={() => setSetup(!setup)}>
          <IconAdjustments className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{size.name}</span>
          <span className="text-xs text-muted-foreground">{setup ? "Close" : "Size and stock"}</span>
        </button>
      </div>
      <div className={cn(!setup && "max-md:hidden")}>
        <Toolbar />
        <div className="flex gap-2 border-b px-4 py-2 md:hidden">
          <Button variant={t.invertByDefault ? "secondary" : "outline"} className="h-10 flex-1" aria-pressed={!!t.invertByDefault} onClick={() => useEditor.getState().commit((x) => ({ ...x, invertByDefault: !x.invertByDefault || undefined }))}>
            <IconContrast /> Invert label
          </Button>
          <Button variant="outline" className="h-10 flex-1" disabled={blank && !saved} onClick={async () => (!dirty || (await ask())) && onNew()}>
            <IconFilePlus /> Start over
          </Button>
        </div>
      </div>
      {mode === "rows" ? (
        <div className="min-h-0 flex-1 overflow-y-auto md:grid md:grid-cols-[minmax(22rem,30rem)_minmax(16rem,1fr)] md:overflow-hidden">
          <FittedPreview template={template} label={label} invert={invert} />
          <div className="p-3 md:order-1 md:overflow-y-auto md:border-r">
            <RowsEditor onCanvas={() => switchTo("canvas")} />
          </div>
        </div>
      ) : (
        <CanvasEditor size={size} printer={printer} marginMm={settings.marginMm} invert={invert} />
      )}
      <div className="shrink-0 bg-card pb-[env(safe-area-inset-bottom)]" role="region" aria-label="Print">
        <EditorPreflight template={template} label={label} invert={invert} size={size} printer={printer} marginMm={settings.marginMm} />
        <StoppedRuns lib={full} />
        <RunProgress />
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 border-t px-3 py-2">
          <p role="status" className="min-w-0 flex-1 truncate text-xs text-muted-foreground max-md:basis-full" title={status.message}>
            {status.message}
          </p>
          {canPrint && <SystemOutput template={template} label={label} size={size} copies={copies} marginMm={settings.marginMm} invert={invert} disabled={blank || printing} />}
          <CopiesStepper value={copies} onChange={setCopies} />
          <Button className="h-12 text-base max-md:flex-1 md:w-44" disabled={!status.ready || blank || printing} title={blank ? "Nothing on the label yet" : status.message} onClick={() => void print()}>
            <IconPrinter className="size-5" /> {printing || p.busy ? "Printing…" : `Print ${copies}`}
          </Button>
        </div>
      </div>
      <LeaveDialog open={!!asking} saved={!!saved} canSave={canEdit} printing={printing} onChoose={(c) => void choose(c)} />
    </div>
  );
}

/** The label as big as its space allows; on a phone it stays in view above the rows. */
function FittedPreview({ template, label, invert }: { template: Template; label: Label; invert: boolean }) {
  const { settings, size, printer } = usePrintContext();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const measure = useCallback((el: HTMLDivElement) => {
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = Math.min(box.w / size.widthMm, box.h / size.heightMm, 24);
  return (
    <div ref={measure} className="grid h-[26dvh] place-items-center border-b bg-muted p-3 max-md:sticky max-md:top-0 max-md:z-10 md:order-2 md:h-auto md:min-h-0 md:border-b-0 md:p-6">
      {scale > 0 && (
        <LabelPreview template={template} label={label} invert={invert} size={size} printer={printer} material={settings.material} ribbon={settings.ribbon} marginMm={settings.marginMm} scale={scale} snap={0.7} />
      )}
    </div>
  );
}
