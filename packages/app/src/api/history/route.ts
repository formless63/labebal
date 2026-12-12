import { z } from "zod";
import { listHistory, recordPrint } from "../../server/history";
import { parseBody } from "../../server/validate";
import { historySchema } from "../../server/validate-data";
import { emitWebhook } from "../../server/webhooks";
import { getIdentity, requireRole } from "../../server/identity";

/** Print history, newest first. ?q= &source= &printer= &who= &from= &to= &before= &voided=exclude|only &labelId= &limit= */
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const get = (k: string) => p.get(k) || undefined;
  const bad = ["from", "to", "before"].find((k) => get(k) && Number.isNaN(Date.parse(get(k)!)));
  if (bad) return Response.json({ error: `${bad} must be a date` }, { status: 400 });
  const voided = get("voided");
  return Response.json(
    await listHistory({
      q: get("q"),
      source: get("source"),
      printer: get("printer"),
      who: get("who"),
      from: get("from"),
      to: get("to"),
      before: get("before"),
      beforeId: get("beforeId"),
      voided: voided === "exclude" || voided === "only" ? voided : undefined,
      labelId: get("labelId"),
      limit: Number(get("limit")) || undefined,
    }),
  );
}

/** History items with the snapshot fields (values, overrides, thumbnail). */
const snapshotItem = z.object({
  labelId: z.string().max(200),
  name: z.string().max(500),
  templateId: z.string().max(200),
  templateName: z.string().max(500).optional(),
  qty: z.number().int().min(0).max(100_000),
  invert: z.boolean(),
  values: z.record(z.string(), z.string().max(10_000)).optional(),
  overrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  dots: z.string().max(4_000_000).regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/).optional(),
  requestId: z.string().max(200).optional(),
  lineId: z.string().max(200).optional(),
  revision: z.string().length(64).optional(),
  position: z.number().int().positive().optional(),
  copy: z.number().int().positive().optional(),
  copies: z.number().int().positive().optional(),
  seq: z.number().int().optional(),
  numbers: z.record(z.string(), z.object({ n: z.number().int(), format: z.string().max(100).optional() })).optional(),
  codes: z.array(z.string()).optional(),
  uncertain: z.boolean().optional(),
  thumb: z.string().max(200_000).optional(),
});
const recordSchema = historySchema.extend({
  items: z.array(snapshotItem).min(1).max(5000),
  eventId: z.uuid().optional(),
  printedAt: z.iso.datetime({ offset: true }).optional(),
  operator: z.string().nullable().optional(),
});

/** Record a print (called by the browser after each print job). */
export async function POST(req: Request) {
  const denied = requireRole(req, "printer");
  if (denied) return denied;
  const body = await parseBody(req, recordSchema);
  if (!body.ok) return body.res;
  // Signed in through the proxy: that is who printed (the per-browser name is the fallback).
  const me = getIdentity(req);
  const { eventId, printedAt, operator, ...data } = body.data;
  if (operator !== undefined && operator !== (me.signedIn ? me.user : null)) {
    return Response.json({ error: "Return to the original operator to send this print." }, { status: 409 });
  }
  const id = eventId ? `h-event-${eventId}` : `h-${crypto.randomUUID()}`;
  const entry = await recordPrint(me.signedIn ? { ...data, who: me.display } : data, id, printedAt ? new Date(printedAt) : undefined);
  // Concurrent attempts and lost responses acknowledge the winning insert only.
  if (!entry) return Response.json({ id });
  void emitWebhook("print", entry);
  return Response.json(entry, { status: 201 });
}
