import { consumableKey, feedOf, mediaKindById, thermalFor, type LabelPrinter, type RollInfo, type RunResult } from "@labebal/core";
import { apiRoot } from "../../lib/base";
import { historyEvents, prepareHistory } from "../labels/history-events";
import type { PrintOutcome } from "../labels/print";
import type { Prepared } from "../labels/print-jobs";
import { decodeDots, type FrozenCopy } from "../labels/print-page";
import { NetworkZplPrinter } from "../netprinters/driver";
import type { StationView } from "./model";
import { tileIssue, type Tile } from "./print-plan";

async function post(path: string, data: unknown, extra?: Record<string, string>) {
  const raw = typeof data === "string";
  const response = await fetch(apiRoot() + path, {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "content-type": raw ? "text/plain" : "application/json", ...extra },
    body: raw ? data : JSON.stringify(data),
  });
  const reply = await response.json();
  if (!response.ok) throw new Error(reply.error || "Server refused the request.");
  return reply;
}

async function saveHistory(view: StationView, tile: Tile, page: FrozenCopy, eventId: string, result: RunResult, operator: string | null) {
  const { ctx, mediaKind, printTask, profile } = tile.setup;
  const { printed, uncertain = 0 } = result;
  const plan: Prepared = {
    jobId: eventId, preparedAt: new Date().toISOString(), variable: false, issues: [],
    pages: Array.from({ length: printed + uncertain }, (_, i) => ({ ...page, position: i + 1, copy: i + 1, copies: tile.qty })),
  };
  const outcome: PrintOutcome = {
    ...result, attemptId: eventId, startAt: 1, uncertain, unsent: tile.qty - printed - uncertain,
    printerId: view.station.printerId, printerName: profile?.name || ctx.printer.name, mediaKind, printTask,
  };
  outcome.handoff = prepareHistory(plan, outcome);
  for (const record of historyEvents(plan, ctx, "station:" + view.station.id, outcome)) {
    const ack = await post("/history", { ...record, operator, who: view.station.name.slice(0, 100) });
    if (ack.id !== "h-event-" + record.eventId) throw new Error("History was not acknowledged.");
  }
}

/** Count only confirmed labels, once, against the original tag. No local outbox. */
async function recordUsage(roll: RollInfo | null, n: number, operator: string | null) {
  if (!roll || !n) return;
  const { serial, barcode, total, used } = roll;
  const ops = [{ scope: "shared", op: "usage", key: "usage:" + consumableKey("roll", serial, barcode),
    info: { kind: "roll", barcode, total, used }, n }];
  const response = await fetch(apiRoot() + "/settings", {
    method: "PATCH", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { "content-type": "application/json" }, body: JSON.stringify({ operator, ops }),
  });
  if (!response.ok || (await response.json()).denied.length) throw new Error("Roll count unavailable.");
}

/** No dispatch retry. The server holds the claim through any lost response. */
export async function sendTap(view: StationView, index: number, tile: Tile, cached: FrozenCopy | undefined, printer: LabelPrinter, job?: StationView["offer"]) {
  const path = "/stations/" + encodeURIComponent(view.station.id);
  const eventId = crypto.randomUUID();
  const { ctx, mediaKind, printTask } = tile.setup;
  const { qty } = tile;
  const page = cached ?? await tile.render();
  const canvas = await decodeDots(page.dots);
  const problem = tileIssue(tile, printer.getSnapshot());
  if (problem) throw new Error(problem);
  if (job && (document.hidden || job.id !== view.offer?.id || job.index !== index || (job.automatic && !view.np)))
    throw new Error("Station job is no longer available.");
  const claim = await post(path + "/tap", {
    eventId, index, version: view.version, job: job && { id: job.id, automatic: job.automatic },
  });
  if (claim?.ok !== true || (claim.operator !== null && typeof claim.operator !== "string")) throw new Error("Station unavailable. Nothing sent.");
  const current = printer.getSnapshot();
  const issue = tileIssue(tile, current);
  let result: RunResult;
  if (issue) {
    result = { status: "failed", total: qty, printed: 0, error: issue };
  } else {
    const opts = {
      density: ctx.settings.density, direction: feedOf(ctx.size), labelType: mediaKindById(mediaKind).labelType,
      printTask, mediaKind, thermal: thermalFor(ctx.printer, ctx.settings.material, current.live?.thermal).kind,
      label: { widthMm: ctx.size.widthMm, heightMm: ctx.size.heightMm, gapMm: ctx.size.gapMm },
      beforeChunk: async () => {
        const issue = tileIssue(tile, { ...printer.getSnapshot(), busy: false });
        if (issue) throw new Error(issue);
      },
    };
    const job = { name: page.name, qty, canvas };
    try {
      result = printer instanceof NetworkZplPrinter
        ? await printer.printStation(job, opts, async (zpl) => {
          const ack = await post(path + "/send", zpl, { "x-station-version": view.version, "x-station-event": eventId });
          if (ack.sent !== zpl.length) throw new Error("Missing printer acknowledgement.");
        })
        : await printer.print([job], opts);
    } catch (error) {
      result = { status: "failed", total: qty, printed: 0, uncertain: qty, error: String(error) };
    }
  }
  const { printed } = result;
  const status = printed === qty && result.status === "done" && !result.uncertain ? "sent"
    : result.uncertain || printed ? "uncertain" : "failed";
  const receipt = post(path + "/finish", { eventId, status, printed });
  const history = saveHistory(view, tile, page, eventId, result, claim.operator);
  const usage = recordUsage(current.roll, printed, claim.operator);
  const [finish, saved, counted] = await Promise.allSettled([receipt, history, usage]);
  if (finish.status === "rejected" || finish.value?.ok !== true)
    throw new Error("Receipt missing. Check the output and open Stations before printing again.");
  if (status === "uncertain") throw new Error("Check output before clearing the station. " + printed + " of " + qty + " confirmed.");
  if (status === "failed") throw new Error(result.error || "Printer stopped before printing.");
  if (saved.status === "rejected") throw new Error("Printed. History could not be confirmed. Do not reprint.");
  if (counted.status === "rejected") throw new Error("Printed. Roll count could not be confirmed. Do not reprint.");
}
