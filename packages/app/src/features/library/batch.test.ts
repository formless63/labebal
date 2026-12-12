import { expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { sha256Hex, stableJson, type Label, type Library } from "@labebal/core";
import { createLabebalServer, schema, type DB, type HostUser } from "../../server";
import type { LabelChange } from "./batch";

// This endpoint has one authority check for a whole selection. Prove that a
// role downgrade, operator switch or stale record cannot partially write it.
it("guards atomic grid edits and keeps copies detached from their data source", async () => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema }) as unknown as DB;
  const user: HostUser = { id: "editor", role: "editor" };
  const app = createLabebalServer({ db, user: () => user, jobs: "host" });
  const call = (init?: RequestInit) => app.handler(new Request("https://example.invalid/api/library", init));
  const save = (rows: LabelChange[]) => call({
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ operator: "editor", rows }),
  });
  try {
    const lib: Library = await (await call()).json();
    const t = lib.templates.find((t) => t.fields.some((f) => !f.askAtPrint))!;
    const key = t.fields.find((f) => !f.askAtPrint)!.key;
    const source: Label = { id: "original", templateId: t.id, name: "Before", tags: ["dataset:items", "folder:One", "blue"], values: { [key]: "A" } };
    const origin = { namespace: "items", key: "row", digest: "original" };
    await db.insert(schema.labels).values({ ...source, origin });
    const lookup = async (id: string) => (await db.select().from(schema.labels).where(eq(schema.labels.id, id)))[0];
    const edit = {
      source: source.id, templateId: t.id, labelRevision: await sha256Hex(stableJson(source)), templateRevision: await sha256Hex(stableJson(t)),
      name: "After", tags: "green", values: { [key]: "B" },
    };
    const copy = { ...edit, copyId: "l-" + crypto.randomUUID(), name: "Copy" };
    user.role = "printer";
    expect((await save([edit])).status).toBe(403);
    user.role = "editor";
    user.id = "other";
    expect((await save([edit])).status).toBe(409);
    user.id = "editor";
    expect((await save([edit, edit])).status).toBe(400);
    expect((await save([edit, { ...copy, templateRevision: "0".repeat(64) }])).status).toBe(409);
    expect((await lookup(source.id)).name).toBe("Before");
    expect(await lookup(copy.copyId)).toBeUndefined();
    expect((await save([copy, edit])).status).toBe(200);
    expect(await lookup(source.id)).toMatchObject({ name: "After", values: { [key]: "B" }, origin, tags: ["dataset:items", "folder:One", "green"] });
    const duplicate = await lookup(copy.copyId);
    expect(duplicate).toMatchObject({ name: "Copy", origin: null, tags: ["folder:One", "green"] });
    expect((await save([edit])).status).toBe(409);
    const updated = { ...source, name: "After", values: edit.values, tags: ["dataset:items", "folder:One", "green"] };
    const next = { ...edit, labelRevision: await sha256Hex(stableJson(updated)), name: "Another" };
    expect((await save([next, { ...next, copyId: copy.copyId }])).status).toBe(409);
    expect((await lookup(source.id)).name).toBe("After");
  } finally {
    await pg.close();
  }
}, 60_000);
