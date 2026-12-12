"use client";
import { confirmDialog, promptDialog } from "../../components/dialogs";
import type { Prepared } from "./print-jobs";

export function reviewProof(plan: Prepared, target: string) {
  const { pages, issues, answers } = plan;
  const fields = Object.values(answers ?? {}).flatMap((a) => Object.entries(a).map(([k, v]) => `${k} = ${v}`));
  return confirmDialog({
    title: `Review ${pages.length} ${pages.length === 1 ? "label" : "labels"}`,
    description: (
      <span className="block max-h-[65dvh] space-y-2 overflow-auto">
        <span className="block">{target}</span>
        {pages.length > 5000 && <span className="block">History splits this run into batches of up to 5,000 copies. Each batch can be replayed separately.</span>}
        {fields.length > 0 && <span className="block">{fields.join(" · ")}</span>}
        {(pages.length > 1 ? [0, pages.length - 1] : [0]).map((n) => (
          <span key={n} className="block">
            #{n + 1} · {pages[n].name}
            <img src={pages[n].dots} alt={`Copy ${n + 1}`} className="mt-1 max-h-32 max-w-full bg-white" style={{ imageRendering: "pixelated" }} />
          </span>
        ))}
        {issues.length > 0 && <span className="block max-h-28 overflow-auto text-amber-700 dark:text-amber-400">
          {issues.length} affected copies
          {issues.slice(0, 50).map((issue, i) => <span className="block" key={i}>{issue}</span>)}
        </span>}
        {!!plan.counters?.length && <span className="block">Numbers are reserved. Canceling leaves them unused.</span>}
      </span>
    ),
    confirmLabel: pages.length === 1 ? "Print" : "Print copy 1",
  });
}

export async function verifyProof(plan: Prepared, mismatch: () => void) {
  const codes = plan.pages[0].codes ?? [];
  let failed = false;
  for (;;) {
    const scan = await promptDialog({
      title: failed ? "Scan did not match copy 1" : "Check copy 1",
      description: failed ? "Check the label and scan again, or cancel to pause."
        : `Check the first label before printing copies 2–${plan.pages.length}. Cancel to pause.`,
      label: failed ? "Scan the expected code" : codes.length ? "Scan to verify, or leave blank after a visual check" : "Leave blank after a visual check",
      confirmLabel: "Continue from 2",
    });
    if (scan === null) return false;
    if ((!scan && !failed) || codes.includes(scan)) return true;
    if (!failed) mismatch();
    failed = true;
  }
}
