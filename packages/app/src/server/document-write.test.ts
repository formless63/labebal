import path from "node:path";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { Label, Template } from "@labebal/core";
import * as schema from "../db/schema";
import type { DB } from "../db";
import { revision, writeDocument } from "./document-write";
import { attachedRevision } from "../features/labels/document-revision";
import { renameTemplateField } from "./rename-field";

let db: DB;
let pg: PGlite;
vi.mock("../db", () => ({ getDb: async () => db }));

const t: Template = {
  id: "part", name: "Part", schema: 2, design: { w: 40, h: 20 },
  fields: [{ key: "lot", type: "text", label: "Lot" }],
  recordUrl: "/part/{{lot|url}}",
  root: { id: "r", type: "frame", layout: "row", w: { kind: "fill" }, h: { kind: "fill" }, children: [
    { id: "cells", type: "table", rows: [{ kind: "fill" }], cols: [{ kind: "fill" }], font: "x", sizePt: 8, color: "black", w: { kind: "fill" }, h: { kind: "fill" }, cells: [["{{lot}}"]] },
  ] },
  rules: { mode: "all", rules: [{ id: "a", when: { column: "lot", op: "isEmpty" }, then: { values: { lot: "empty" } } }] },
};
const label: Label = { id: "l", name: "Part A", templateId: t.id, values: { lot: "42" }, overrides: { cells: { cells: [["{{lot|upper}}"]] } } };

beforeAll(async () => {
  pg = new PGlite();
  db = drizzle(pg, { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
  await db.insert(schema.templates).values({ id: t.id, name: t.name, doc: t });
  await db.insert(schema.datasets).values({
    id: "src", name: "Rows", link: { templateId: t.id, fields: { lot: "lot" }, idPrefix: "x", rules: { mode: "all", rules: [] } },
  });
}, 60_000);
afterAll(async () => pg.close());

async function request(method: string, base?: Template | Label, body?: unknown) {
  return new Request("https://example.invalid/", {
    method, body: JSON.stringify(body), headers: base ? { "if-match": `"${await revision(base)}"` } : { "if-none-match": "*" },
  });
}

it("rejects a stale update after another edit and after deletion", async () => {
  const row = { ...label, id: "stale" };
  expect((await writeDocument(await request("PUT"), "labels", row.id, row)).status).toBe(200);
  const newer = { ...row, name: "New" };
  expect((await writeDocument(await request("PUT", row), "labels", row.id, newer)).status).toBe(200);
  expect((await writeDocument(await request("PUT", row), "labels", row.id, row)).status).toBe(409);
  expect((await writeDocument(await request("DELETE", newer), "labels", row.id)).status).toBe(204);
  expect((await writeDocument(await request("PUT", newer), "labels", row.id, row)).status).toBe(409);
  expect(await db.select().from(schema.labels).where(eq(schema.labels.id, row.id))).toHaveLength(0);
});

it("rechecks dependencies, rejects value collisions and reverses the entire rename", async () => {
  await db.insert(schema.labels).values(label);
  const change = async (base: Template, from: string, to: string, confirm?: string) =>
    renameTemplateField(await request("PATCH", base, { from, to, confirm }), base.id);
  const preview = await (await change(t, "lot", "batch")).json();
  expect(preview).toMatchObject({ labels: 1, recordUrl: true, links: ["Rows"], rules: 1, conflicts: [] });
  await db.update(schema.labels).set({ values: { lot: "42", batch: "other" } });
  expect((await change(t, "lot", "batch", preview.token)).status).toBe(409);
  expect((await db.select().from(schema.templates))[0].doc).toEqual(t);
  await db.update(schema.labels).set({ values: label.values });
  const next = (await (await change(t, "lot", "batch", preview.token)).json()).template;
  expect(next.recordUrl).toBe("/part/{{batch|url}}");
  expect(next.root.children[0].cells).toEqual([["{{batch}}"]]);
  expect((await db.select().from(schema.labels))[0]).toMatchObject({ values: { batch: "42" }, overrides: { cells: { cells: [["{{batch|upper}}"]] } } });
  expect((await db.select().from(schema.datasets))[0].link?.fields).toEqual({ batch: "lot" });
  const undo = await (await change(next, "batch", "lot")).json();
  expect((await (await change(next, "batch", "lot", undo.token)).json()).template).toEqual(t);
  expect((await db.select().from(schema.labels))[0]).toMatchObject(label);
  expect((await db.select().from(schema.datasets))[0].link?.fields).toEqual({ lot: "lot" });
});

it("requires explicit confirmation of the exact labels deleted with a template", async () => {
  const template = { ...t, id: "cascade" };
  const attached = { ...label, id: "child", templateId: template.id };
  await db.insert(schema.templates).values({ id: template.id, name: template.name, doc: template });
  await db.insert(schema.labels).values(attached);
  const req = await request("DELETE", template);
  const remove = () => writeDocument(req, "templates", template.id);
  expect((await remove()).status).toBe(409);
  req.headers.set("x-labebal-delete-labels", await attachedRevision([{ ...attached, name: "Outdated" }]));
  expect((await remove()).status).toBe(409);
  expect(await db.select().from(schema.labels).where(eq(schema.labels.id, attached.id))).toHaveLength(1);
  req.headers.set("x-labebal-delete-labels", await attachedRevision([attached]));
  expect((await remove()).status).toBe(204);
  expect(await db.select().from(schema.labels).where(eq(schema.labels.id, attached.id))).toHaveLength(0);
});

it("blocks changes to counter scope and reset keys, including dependencies added after preview", async () => {
  const template: Template = {
    ...structuredClone(t), id: "numbered", seqCounter: "Series",
  };
  template.rules!.rules[0].then.overrides = { cells: { cells: [["{{counter:Rule:000}}"]] } };
  await db.insert(schema.templates).values({ id: template.id, name: template.name, doc: template });
  await db.insert(schema.labels).values({
    ...label, id: "numbered-label", templateId: template.id,
    overrides: { cells: { cells: [["{{counter:local}}"]] } },
  });
  const change = async (confirm?: string) =>
    renameTemplateField(await request("PATCH", template, { from: "lot", to: "batch", confirm }), template.id);
  await db.insert(schema.counters).values({ id: "unrelated", name: "Other", scope: "value", keyField: "lot" });
  const initial = await (await change()).json();
  expect(initial.conflicts).toEqual([]);
  await db.insert(schema.counters).values([
    { id: "series", name: "Series", scope: "value", keyField: "lot" },
    { id: "local", name: "Local", reset: "change", watchField: "batch" },
    { id: "rule", name: "Rule", reset: "change", watchField: "lot", scope: "value", keyField: "batch" },
  ]);
  const definitions = await db.select().from(schema.counters);
  expect((await change(initial.token)).status).toBe(409);
  const blocked = await (await change()).json();
  expect(blocked.conflicts).toHaveLength(4);
  for (const id of ["series", "local", "rule"]) expect(blocked.conflicts.join(" ")).toContain(id);
  expect((await change(blocked.token)).status).toBe(409);
  expect(await db.select().from(schema.counters)).toEqual(definitions);
  expect((await db.select().from(schema.templates).where(eq(schema.templates.id, template.id)))[0].doc).toEqual(template);
});
