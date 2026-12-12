import { eq, sql } from "drizzle-orm";
import { sha256Hex, stableJson, type Label, type LabelComponent, type Template, type TextStyle } from "@labebal/core";
import { attachedRevision } from "../features/labels/document-revision";
import { getDb } from "../db";
import { components, labels, templates, textStyles } from "../db/schema";
import { labelRow, toLabel } from "./library";
import { snapshotOnSave, whoFrom } from "./versions";

type Documents = { labels: Label; templates: Template; styles: TextStyle; components: LabelComponent };
const tables = { labels, templates, styles: textStyles, components };
export const revision = (doc: unknown) => sha256Hex(stableJson(doc));
export const conflict = (error = "This document changed or was deleted. Reload before replacing it.") =>
  Response.json({ error }, { status: 409 });

/** Legacy hosts can still send unconditional requests. The editor always
 * supplies the revision it edited, or If-None-Match for a new document. */
export async function writeDocument<K extends keyof Documents>(req: Request, kind: K, id: string, doc?: Documents[K]) {
  const db = await getDb();
  const table = tables[kind];
  const expected = req.headers.get("if-match");
  const create = req.headers.get("if-none-match") === "*";
  return db.transaction(async (tx) => {
    // Serialize two first writers even before there is a row to lock.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${kind}), hashtext(${id}))`);
    const target = table as typeof templates;
    const [row] = kind === "labels"
      ? await tx.select().from(labels).where(eq(labels.id, id)).for("update")
      : await tx.select().from(target).where(eq(target.id, id)).for("update");
    const previous = row && ("doc" in row ? row.doc : toLabel(row));
    const next = doc && kind === "labels" ? toLabel(labelRow(doc as Label)) : doc;
    if ((create && previous) || (expected && (!previous || expected !== `"${await revision(previous)}"`))) {
      // A retry of a successful write whose response was lost is harmless.
      if (next && previous && stableJson(previous) === stableJson(next)) return Response.json(previous);
      return conflict();
    }
    if (!doc) {
      if (kind === "templates") {
        // The FK cascades. Reject any set not explicitly confirmed, including
        // hidden labels and edits made after the dialog opened.
        const attached = await tx.select().from(labels).where(eq(labels.templateId, id)).for("update");
        const confirmed = req.headers.get("x-labebal-delete-labels");
        if ((attached.length || confirmed) && confirmed !== await attachedRevision(attached.map(toLabel)))
          return conflict("Attached labels changed or were not confirmed. Review the template and its labels again.");
      }
      await tx.delete(table).where(eq(table.id, id));
      return new Response(null, { status: 204 });
    }
    const now = new Date();
    if (kind === "labels") {
      const data = labelRow(doc as Label);
      if (row) await tx.update(labels).set({ ...data, updatedAt: now }).where(eq(labels.id, id));
      else if (!(await tx.insert(labels).values(data).onConflictDoNothing().returning()).length) return conflict();
    } else {
      const data = { id, name: doc.name, doc: doc as Template };
      if (row) await tx.update(target).set({ ...data, updatedAt: now }).where(eq(target.id, id));
      else if (!(await tx.insert(target).values(data).onConflictDoNothing().returning()).length) return conflict();
      if (kind === "templates") await snapshotOnSave(data.doc, whoFrom(req), tx, previous as Template | undefined);
    }
    return Response.json(next);
  });
}
