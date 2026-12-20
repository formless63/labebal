import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { partsUsedBy, type Library } from "@labebal/core";
import type { DB } from "../db";
import { boards, components, labels, netPrinters, printerCalibrations, settings, templates, textStyles } from "../db/schema";
import type { Station, StationView } from "../features/kiosk/model";
import { publicUrlFromEnv } from "./label-page";
import { digest } from "./label-origin";
import { toLabel } from "./library";

const printSettings = and(eq(settings.scope, "shared"), sql`split_part(${settings.key}, ':', 1) in
  ('customSize','learnedRoll','customStock','customRibbon','densityPreset','model','profile','team')`);

/**
 * One snapshot for both conditional reads and the last check before handoff.
 * PostgreSQL row versions cover changes even in the same millisecond. Only
 * fetch document JSON on a cache miss. No asset bytes or unrelated labels.
 */
export async function stationSnapshot(db: DB, station: Station, operator: string) {
  const [row] = await db.select({
    board: boards,
    printer: netPrinters,
    visible: sql<string>`(
      select coalesce(jsonb_agg(jsonb_build_array(l.id, l.xmin::text, t.id, t.xmin::text) order by l.id), '[]')::text
      from label_labels l join label_templates t on t.id = l.template_id
      where l.id in (select tile->>'labelId' from jsonb_array_elements(${boards.tiles}) tile)
      and not exists (
        select 1 from label_pack_items i join label_packs p on p.id = i.pack_id
        where not p.enabled and ((i.kind = 'label' and i.item_id = l.id) or (i.kind = 'template' and i.item_id = t.id))
      )
    )`,
    fontRows: sql<string>`(select coalesce(jsonb_object_agg(id, xmin::text), '{}')::text from label_assets where kind = 'font')`,
    artwork: sql<string>`(select coalesce(jsonb_object_agg(id, xmin::text), '{}')::text from label_assets where kind not in ('font', 'mockup'))`,
    dependencies: sql<string>`jsonb_build_array(
      (select jsonb_object_agg(id, xmin::text) from label_text_styles),
      (select jsonb_object_agg(id, xmin::text) from label_components),
      (select jsonb_object_agg(serial, xmin::text) from label_printer_calibrations),
      (select jsonb_object_agg(key, xmin::text) from label_settings where ${printSettings})
    )::text`,
  }).from(boards).leftJoin(netPrinters, eq(netPrinters.id, station.printerId)).where(eq(boards.id, station.boardId));
  if (!row || (station.printerId !== "local" && !row.printer)) return null;
  const { board, printer, visible, dependencies } = row;
  const publicUrl = publicUrlFromEnv() ?? null;
  const artwork = digest(row.artwork);
  const session = digest([operator, station.id, row.fontRows]);
  const pin = digest([publicUrl, artwork, row.fontRows, { ...station, lastSeen: undefined }, board.updatedAt.toISOString(), board.tiles, board.name, board.notes,
    printer && { ...printer, updatedAt: printer.updatedAt.toISOString() }, visible, dependencies]);
  const ids = (JSON.parse(visible) as string[][]).map(([id]) => id);
  return { board, printer, pin, session, artwork, version: digest([operator, pin]), ids, publicUrl };
}

/** Read in the same repeatable-read transaction as stationSnapshot. */
export async function stationView(db: DB, station: Station, snapshot: NonNullable<Awaited<ReturnType<typeof stationSnapshot>>>): Promise<StationView> {
  const { board, printer, version, ids, publicUrl } = snapshot;
  const docs = await db.select().from(labels).where(inArray(labels.id, ids)).orderBy(asc(labels.id));
  const templateIds = [...new Set(docs.map((r) => r.templateId))];
  const ts = await db.select().from(templates).where(inArray(templates.id, templateIds)).orderBy(asc(templates.id));
  const parts = {
    styles: (await db.select().from(textStyles).orderBy(textStyles.id)).map((r) => r.doc),
    components: (await db.select().from(components).orderBy(components.id)).map((r) => r.doc),
  };
  const used = ts.map((t) => partsUsedBy(t.doc, parts));
  const library: Library = {
    version: 2,
    labels: docs.map(toLabel),
    templates: ts.map((r) => r.doc),
    styles: [...new Set(used.flatMap((u) => u.styles))],
    components: [...new Set(used.flatMap((u) => u.components))],
  };
  const shared = await db.select().from(settings).where(printSettings).orderBy(settings.key);
  const calibrations = await db.select().from(printerCalibrations).orderBy(printerCalibrations.serial);
  return {
    version, station, library, publicUrl, session: snapshot.session, artwork: snapshot.artwork,
    board: { id: board.id, name: board.name, notes: board.notes, tiles: board.tiles, updatedAt: board.updatedAt.toISOString() },
    np: printer && {
      id: printer.id, name: printer.name, host: printer.host, port: printer.port, language: "zpl", model: printer.model,
      dpi: printer.dpi, headDots: printer.headDots, thermal: printer.thermal === "transfer" || printer.thermal === "direct" ? printer.thermal : "both",
      updatedAt: printer.updatedAt.toISOString(), updatedBy: printer.updatedBy,
    },
    shared: shared.map(({ key, value, updatedAt, updatedBy }) => ({ key, value, updatedAt: updatedAt.toISOString(), updatedBy })),
    calibrations: calibrations.map(({ serial, model, name, offsetX, offsetY, source, updatedAt, updatedBy }) => ({
      serial, model, name, offset: { x: offsetX, y: offsetY }, source: source === "suggested" ? "suggested" : "calibrated",
      updatedAt: updatedAt.toISOString(), updatedBy,
    })),
  };
}
