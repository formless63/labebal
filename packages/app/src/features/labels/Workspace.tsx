"use client";
import { useEffect } from "react";
import { cn } from "../../lib/utils";
import { WelcomeHint } from "../onboarding/GettingStarted";
import { useLibrary } from "./api";
import { LabelEditor } from "./LabelEditor";
import { LabelList } from "./LabelList";
import { usePrinter } from "./printer";
import { PrintQueue } from "./PrintQueue";
import { useListView } from "./list-view";
import { useLabelStore } from "./store";
import { Toolbar } from "./Toolbar";

/** The label printing workspace: library, editor/preview, print queue. */
export function Workspace() {
  const { data: lib, error, isLoading } = useLibrary();
  const p = usePrinter();
  const selected = useLabelStore((s) => s.selectedLabelId);
  const select = useLabelStore((s) => s.select);
  const label = lib?.labels.find((l) => l.id === selected);
  // Previews get a wider library column on desktop, next to the editor.
  const previews = useListView((s) => s.view === "previews");

  useEffect(() => {
    const first = lib && (lib.labels.find((l) => l.tags?.includes("welcome")) ?? lib.labels[0]);
    if (!label && first) select(first.id);
  }, [lib, label, select]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {p.error && <p className="bg-destructive/10 px-4 py-2 text-sm">{p.error}</p>}
      <WelcomeHint />
      <Toolbar />
      {isLoading && <p className="m-auto text-muted-foreground">Loading library…</p>}
      {error && <p className="m-auto text-destructive">Could not load the library: {String(error)}</p>}
      {lib && (
        <main className={cn("grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_auto_auto] overflow-auto max-lg:[&>*]:h-[72dvh] lg:grid-rows-1", previews ? "lg:grid-cols-[minmax(320px,38%)_minmax(0,1fr)_280px] 2xl:grid-cols-[minmax(320px,46%)_minmax(0,1fr)_280px]" : "lg:grid-cols-[320px_minmax(0,1fr)_280px]")}>
          <LabelList lib={lib} />
          {label ? <LabelEditor key={label.id} lib={lib} label={label} /> : <p className="m-auto text-muted-foreground">Pick a label, or import P-touch files.</p>}
          <PrintQueue lib={lib} />
        </main>
      )}
    </div>
  );
}
