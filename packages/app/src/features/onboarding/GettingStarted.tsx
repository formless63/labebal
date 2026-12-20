"use client";
import { useState } from "react";
import { IconArrowRight, IconCompass, IconX } from "@tabler/icons-react";
import { PRINT } from "../../components/nav";
import { Button } from "../../components/ui/button";
import { Link, useSearchParams } from "../../lib/router";
import { useMe } from "../auth/me-client";
import { roleAtLeast, type Role } from "../auth/identity";
import { useBoards } from "../boards/api";
import { useLibrary } from "../labels/api";
import { usePrinters } from "../labels/printer";
import { readLocal, useLocal, writeLocal } from "../station/local";

const key = "getting-started";
const guide = "/settings?setup=guide";

interface Step {
  id: string;
  title: string;
  need: Role;
  hint: string;
  href: string;
  action: string;
}

const steps: Step[] = [
  { id: "labels", title: "Pick a design", need: "viewer", hint: "Search by purpose in Templates and filter by printer and stock. On Print, choose a label and check its preview. A new library includes Label Muncher.", href: "/templates", action: "Browse templates" },
  { id: "print", title: "Print one label", need: "printer", hint: "Turn on your printer. In guided setup, connect it, confirm the loaded size and stock, then print a test pattern. Save the alignment and print one label. Inspect the output and check History. A successful network handoff alone cannot verify the physical label.", href: "/settings?setup=printer", action: "Set up printer" },
  { id: "packs", title: "Try a community pack", need: "editor", hint: "Preview the Handling marks icon pack and choose which icons to share with the team. An admin can also review and install Handling labels in Packs.", href: "/settings/library#packs", action: "Review packs" },
  { id: "board", title: "Build a board", need: "editor", hint: "Create a board and add your most-used labels. Set each tile to the size in your printer and one copy. Save the board. Tapping a tile sends a real print.", href: "/boards?all", action: "Open boards" },
  { id: "station", title: "Set up a touchscreen", need: "admin", hint: "Create a station with that board and a network printer, or pair on the touchscreen after each restart. Copy its link to the dedicated screen. Use a printer-role account. Wait for Ready and check the stock before tapping a tile.", href: "/stations", action: "Manage stations" },
  { id: "rules", title: "Route a job", need: "admin", hint: "Choose a trigger and order the routes to station tiles. Preview the matching route and keep review enabled for your first job. Only network printers support unattended dispatch.", href: "/automation", action: "Open automation" },
];

/** Only the normal workspace mounts this invitation. No interruption or automatic navigation. */
export function WelcomeHint() {
  const hidden = useLocal(key + "-hidden");
  const completed = useLocal(key);
  const [dismissed, setDismissed] = useState(false);
  if (hidden || dismissed) return null;
  return (
    <aside aria-label="Getting started" className="flex shrink-0 items-center justify-between gap-1 border-b bg-muted/40 px-3">
      <Button asChild size="sm" variant="ghost">
        <Link href={guide}><IconCompass /> {completed ? "Continue setup" : "Get started"} <IconArrowRight /></Link>
      </Button>
      <span className="mr-auto hidden text-xs text-muted-foreground sm:inline">Templates, first print and touchscreen setup</span>
      <Button size="icon-sm" variant="ghost" aria-label="Dismiss setup hint" title="Reopen from Settings" onClick={() => {
        writeLocal(key + "-hidden", "1");
        setDismissed(true);
      }}><IconX /></Button>
    </aside>
  );
}

export function GettingStarted() {
  const open = useSearchParams().get("setup") === "guide";
  return open ? <Checklist /> : <Button asChild variant="outline"><Link href={guide}><IconCompass /> Getting started</Link></Button>;
}

function Checklist() {
  const { role } = useMe();
  const visible = steps.filter((s) => roleAtLeast(role, s.need));
  const { data: library } = useLibrary();
  const { data: boards } = useBoards();
  const connected = usePrinters().filter((p) => p.connected).length;
  const [done, setDone] = useState(() => new Set((readLocal(key) ?? "").split(",").filter(Boolean)));
  const [current, setCurrent] = useState(() => readLocal(key + "-step") || visible.find((s) => !done.has(s.id))?.id);
  function choose(id?: string) {
    writeLocal(key + "-step", id ?? "");
    setCurrent(id);
  }
  const selected = visible.find((s) => s.id === current) ?? visible[0];
  const count = visible.filter((s) => done.has(s.id)).length;
  function save(next: Set<string>) {
    setDone(next);
    writeLocal(key, [...next].join(","));
    if (visible.every((s) => next.has(s.id))) writeLocal(key + "-hidden", "1");
    choose(visible.find((s) => !next.has(s.id))?.id);
  }
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-sm" aria-label="Getting started">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-medium">Getting started</h2>
        <span role="status" className="mr-auto text-xs text-muted-foreground">{count} of {visible.length} checked</span>
        <Button size="sm" variant="ghost" onClick={() => save(new Set())}>Start over</Button>
        <Button size="sm" variant="outline" asChild><Link href="/settings">Close</Link></Button>
      </div>
      <div className="grid gap-4 md:grid-cols-[15rem_1fr]">
        <ol className="space-y-1">
          {visible.map((step, index) => <li key={step.id}>
            <button className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted aria-pressed:bg-accent aria-pressed:font-medium"
              aria-pressed={selected.id === step.id} onClick={() => choose(step.id)}>
              <span className="w-4 text-center">{done.has(step.id) ? <span aria-label="Checked">✓</span> : index + 1}</span>
              {step.title}
            </button>
          </li>)}
        </ol>
        <div className="space-y-3 border-t pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
          <p className="text-xs text-muted-foreground">
            {library && <>{library.labels.length} labels · </>}{connected} printers connected
            {boards && <> · {boards.filter((b) => b.tiles.length).length} boards with tiles</>}
          </p>
          <h3 className="font-medium">{selected.title}</h3>
          <p>{selected.hint}</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild><Link href={selected.href}>{selected.action} <IconArrowRight /></Link></Button>
            {selected.id === "print" && <Button asChild variant="outline"><Link href="/history">History</Link></Button>}
            {selected.id === "labels" && <Button asChild variant="outline"><Link href={PRINT}>Open Print</Link></Button>}
            {selected.id === "station" && <Button asChild variant="outline"><Link href="/settings#network">Network printers</Link></Button>}
            <Button variant="outline" onClick={() => {
              const next = new Set(done);
              if (next.has(selected.id)) next.delete(selected.id);
              else next.add(selected.id);
              save(next);
            }}>{done.has(selected.id) ? "Uncheck" : "Mark done"}</Button>
          </div>
          <p className="text-xs text-muted-foreground">Return with Back or Settings → Getting started. Check off steps here as you finish. Progress stays in this browser.</p>
        </div>
      </div>
    </section>
  );
}
