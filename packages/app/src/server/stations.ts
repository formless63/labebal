import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DB } from "../db";
import { automationJobs, boards, netPrinters, stationReceipts as receipts, stations } from "../db/schema";
import type { Station } from "../features/kiosk/model";
import { getIdentity } from "./identity";
import { digest } from "./label-origin";
import { zplSend } from "./netprinters";
import { allowDispatch, checkOffer, nextOffer } from "./automation-guard";
import { stationSnapshot, stationView } from "./stations-view";

const text = z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f]+$/);
export const stationInput = z.object({ name: text, boardId: text, printerId: text, enabled: z.boolean(), columns: z.number().int().min(1).max(6) });
export const stationEdit = stationInput.extend({ revision: text, refresh: z.boolean().optional(), resolve: z.boolean().optional() });
const eventId = z.uuidv4().transform((s) => s.toLowerCase());
export const stationTap = z.object({ eventId, version: text, index: z.number().int().min(0).max(499),
  job: z.object({ id: z.uuidv4(), automatic: z.boolean() }).optional(),
});
export const stationFinish = z.object({ eventId, status: z.enum(["sent", "failed", "uncertain"]), printed: z.number().int().min(0).max(999) });

type Row = typeof stations.$inferSelect;
type Receipt = typeof receipts.$inferSelect;
type Input = z.infer<typeof stationInput>;
const outstanding = sql`${receipts.status} in ('pending', 'uncertain')`;
const problem = (error: string, status = 409) => Response.json({ error }, { status });
const gone = () => problem("Station removed.", 404);
const changed = () => problem("Station or print data changed. Refresh before printing.");
const paused = () => problem("Station paused.", 423);
const blocked = () => problem("Check the previous print in Stations before continuing.");
const operatorOf = (req: Request) => {
  const { user, role, signedIn } = getIdentity(req);
  return digest([user, role, signedIn]);
};

function asStation(row: Row, active?: Receipt | null): Station {
  // A lost tab / connection never silently releases a physical print. Allow
  // time for longer runs. Only an admin may clear an abandoned reservation.
  const uncertain = !!active && (active.status === "uncertain" || Date.now() - active.claimedAt.getTime() >= 120_000 + (active.qty - 1) * 8_000);
  return {
    ...row, lastSeen: row.lastSeen?.toISOString() ?? null,
    // Bind a resolution to this incident, even across two rapid print attempts.
    revision: active ? digest([row.revision, active.eventId, uncertain]) : row.revision,
    pending: active ? { labelId: active.labelId, qty: active.qty, claimedAt: active.claimedAt.toISOString(), printerId: active.printerId, printed: active.printed } : undefined,
    busy: !!active && !uncertain, uncertain,
  };
}

const joined = (db: DB) => db.select({ row: stations, active: receipts }).from(stations)
  .leftJoin(receipts, and(eq(stations.id, receipts.stationId), outstanding));

export async function listStations() {
  const rows = await joined(await getDb()).orderBy(asc(stations.name), asc(stations.id));
  return Response.json(rows.map(({ row, active }) => asStation(row, active)));
}

/** All mutations serialize by station. Read outstanding work after acquiring the lock. */
async function locked(id: string, fn: (tx: DB, row: Row, active?: Receipt) => Promise<Response>) {
  return (await getDb()).transaction(async (tx) => {
    const [row] = await tx.select().from(stations).where(eq(stations.id, id)).for("update");
    if (!row) return gone();
    const [active] = await tx.select().from(receipts).where(and(eq(receipts.stationId, id), outstanding));
    return fn(tx, row, active);
  });
}

async function checkTargets(db: DB, input: Input) {
  const [board] = await db.select({ id: boards.id }).from(boards).where(eq(boards.id, input.boardId));
  if (!board) return problem("Select an existing board.", 400);
  if (input.printerId !== "local") {
    const [printer] = await db.select({ id: netPrinters.id }).from(netPrinters).where(eq(netPrinters.id, input.printerId));
    if (!printer) return problem("Select an existing printer.", 400);
  }
}

export async function createStation(input: Input) {
  const db = await getDb();
  const error = await checkTargets(db, input);
  if (error) return error;
  const [row] = await db.insert(stations).values({ ...input, id: crypto.randomUUID(), revision: crypto.randomUUID() }).returning();
  return Response.json(asStation(row), { status: 201 });
}

export function editStation(id: string, { revision, refresh, resolve, ...input }: z.infer<typeof stationEdit>) {
  return locked(id, async (tx, row, active) => {
    const current = asStation(row, active);
    if (revision !== current.revision) return problem("Station changed. Reload before editing.");
    if (resolve && !current.uncertain) return problem("There is no uncertain print to resolve.");
    if (active && !resolve) return blocked();
    if (!resolve || input.boardId !== row.boardId || input.printerId !== row.printerId) {
      const error = await checkTargets(tx, input);
      if (error) return error;
    }
    if (active) await tx.update(receipts).set({ status: "resolved", finishedAt: new Date() }).where(eq(receipts.eventId, active.eventId));
    const [saved] = await tx.update(stations).set({
      ...input, revision: crypto.randomUUID(), refresh: row.refresh + (refresh ? 1 : 0),
    }).where(eq(stations.id, id)).returning();
    return Response.json(asStation(saved));
  });
}

export function removeStation(id: string, expected: string | null) {
  return locked(id, async (tx, row, active) => {
    if (active) return blocked();
    if (expected && expected !== row.revision && expected !== `"${row.revision}"`) return problem("Station changed. Reload before deleting.");
    await tx.delete(stations).where(eq(stations.id, id));
    return new Response(null, { status: 204 });
  });
}

export async function readStation(req: Request, id: string) {
  const db = await getDb();
  // Keep heartbeat writes infrequent and outside the stable content snapshot.
  await db.update(stations).set({ lastSeen: new Date() }).where(and(eq(stations.id, id),
    sql`(${stations.lastSeen} is null or ${stations.lastSeen} < now() - interval '15 seconds')`));
  return db.transaction(async (tx) => {
    const [current] = await joined(tx).where(eq(stations.id, id));
    if (!current) return gone();
    if (!current.row.enabled) return paused();
    const station = asStation(current.row, current.active);
    const snap = await stationSnapshot(tx, station, operatorOf(req));
    if (!snap) return problem("Board or printer missing. Reassign this station.");
    const offer = current.active ? undefined : await nextOffer(tx, id, snap.pin);
    const headers = { etag: `"${offer ? digest([snap.version, offer.id]) : snap.version}"` };
    if (req.headers.get("if-none-match")?.split(",").some((s) => [headers.etag, headers.etag.slice(1, -1), "*"].includes(s.trim().replace(/^W\//, ""))))
      return new Response(null, { status: 304, headers });
    return Response.json({ ...await stationView(tx, station, snap), offer }, { headers });
  }, { isolationLevel: "repeatable read" });
}

export function claimTap(req: Request, id: string, tap: z.infer<typeof stationTap>) {
  return locked(id, async (tx, row, active) => {
    if (!row.enabled) return paused();
    if (active) return blocked();
    const operator = operatorOf(req);
    const snap = await stationSnapshot(tx, asStation(row), operator);
    if (!snap || snap.version !== tap.version) return changed();
    const tile = snap.board.tiles[tap.index];
    if (!tile || !snap.ids.includes(tile.labelId)) return problem("This tile is unavailable.");
    if (!tap.job && await nextOffer(tx, id, snap.pin, tap.index))
      return problem("A request for this tile is waiting. Review the station before printing.");
    if (tap.job && !await checkOffer(tx, tap.job.id, id, tap.index, tap.job.automatic, snap.pin))
      return problem("Job already handled, changed or expired.");
    const [claimed] = await tx.insert(receipts).values({
      eventId: tap.eventId, stationId: id, operator, version: tap.version, labelId: tile.labelId,
      printerId: row.printerId, qty: tile.qty, status: "pending",
    }).onConflictDoNothing().returning({ id: receipts.eventId });
    if (claimed && tap.job) await tx.update(automationJobs).set({ status: "claimed", eventId: tap.eventId }).where(eq(automationJobs.id, tap.job.id));
    const me = getIdentity(req);
    return claimed ? Response.json({ ok: true, operator: me.signedIn ? me.user : null }) : problem("Already claimed. Check the printer.");
  });
}

/** Persist dispatch before TCP. Never retry a possibly delivered job, even after a restart. */
export async function sendStationJob(req: Request, id: string) {
  const event = eventId.safeParse(req.headers.get("x-station-event"));
  const version = req.headers.get("x-station-version");
  const zpl = await req.text();
  if (zpl.length > 32 * 1024 * 1024) return problem("Job too large.", 413);
  // Accept precisely one raster format produced by core's bitsToZpl.
  // No extra formats, printer commands, or quantity changes in the payload.
  const format = /^\^XA\^CI28\^PW\d+\^LL\d+\^LH0,0\^LS0\^MN[NYM](?:\^MT[TD])?(?:\^MD-?\d+)?\^FO\d+,\d+\^GFA,\d+,\d+,\d+,[0-9A-Yg-z!,:]+\^FS\^PQ(\d{1,3}),0,1,Y\^XZ$/.exec(zpl);
  if (!event.success || !version || !format) return problem("Invalid print request.", 400);
  const operator = operatorOf(req);
  let destination: { host: string; port: number } | undefined;
  const result = await locked(id, async (tx, row, active) => {
    if (!row.enabled) return paused();
    if (!active || active.eventId !== event.data || active.operator !== operator || active.version !== version ||
        active.dispatchedAt || asStation(row, active).uncertain) return blocked();
    const snap = await stationSnapshot(tx, asStation(row), operator);
    if (active.qty !== Number(format[1])) return problem("Print quantity changed.", 400);
    if (!snap?.printer || snap.version !== version || snap.printer.id !== active.printerId) return changed();
    if (!await allowDispatch(tx, active.eventId, snap.pin)) return changed();
    await tx.update(receipts).set({ dispatchedAt: new Date() }).where(eq(receipts.eventId, active.eventId));
    destination = snap.printer;
    return Response.json({ sent: zpl.length });
  });
  if (!destination) return result;
  try {
    await zplSend(destination, zpl);
    return result;
  } catch {
    return problem("Delivery uncertain. Check the printer before continuing.", 502);
  }
}

export function finishTap(req: Request, id: string, finish: z.infer<typeof stationFinish>) {
  return locked(id, async (tx, row, active) => {
    if (!active || active.eventId !== finish.eventId || active.operator !== operatorOf(req) || asStation(row, active).uncertain)
      return problem("Print no longer pending for this operator. Check the printer.");
    const { status, printed } = finish;
    if (printed > active.qty || (status === "sent" && printed !== active.qty) || (status === "failed" && printed !== 0))
      return problem("Printed count does not match the job.", 400);
    if (status === "sent" && active.printerId !== "local" && !active.dispatchedAt) return problem("Print was not dispatched.");
    if (status === "failed" && active.dispatchedAt) return problem("Already dispatched. Check the printer.");
    await tx.update(receipts).set({ status, printed, finishedAt: new Date() }).where(eq(receipts.eventId, active.eventId));
    return Response.json({ ok: true });
  });
}
