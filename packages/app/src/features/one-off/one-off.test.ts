import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Label, Template } from "@labebal/core";
import type { DB } from "../../db";
import * as schema from "../../db/schema";
import { importLibrary } from "../../server/library";
import { librarySchema, templateSchema } from "../../server/validate";
import { writeDocument } from "../../server/document-write";
import { contentKey, emptyOneOff, isBlank, shouldAsk } from "./doc";
import { addRow, newRow } from "./rows";
import { createPair, SaveConflict, updateTemplate } from "./save";

let db: DB;
let pg: PGlite;
vi.mock("../../db", () => ({ getDb: async () => db }));
vi.mock("../labels/history-client", () => ({ whoHeader: () => ({}) }));

beforeAll(async () => {
  pg = new PGlite();
  db = drizzle(pg, { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "../../../drizzle") });
}, 60_000);
afterAll(async () => pg.close());
afterEach(() => vi.unstubAllGlobals());

const blank = emptyOneOff("one-off-1", { w: 48, h: 28 });
const withText = (text: string) => addRow(blank, { ...newRow(blank, "text"), text } as ReturnType<typeof newRow>);
const doc = (id: string, text = "Hello"): Template => ({ ...withText(text), id, name: text, tags: ["one-off"] });
const labelFor = (t: Template): Label => ({ id: `l-${t.id}`, templateId: t.id, name: t.name, values: {} });

/** The API routes behind fetch, on a real database. */
const api = () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url.replace(/^.*\/api/, "")}`);
    const body = JSON.parse(String(init.body));
    try {
      if (init.method === "POST") return Response.json(await importLibrary(librarySchema.parse(body), ""));
      return await writeDocument(new Request("https://example.invalid/", init), "templates", body.id, templateSchema.parse(body));
    } catch {
      return new Response(null, { status: 500 });
    }
  });
  return calls;
};
const stored = async (id: string) => ({
  templates: (await db.select().from(schema.templates)).filter((r) => r.id === id).map((r) => r.doc),
  labels: (await db.select().from(schema.labels)).filter((r) => r.templateId === id).map((r) => r.id),
});

it("saves the design and its label together, and neither when the label can't be written", async () => {
  const calls = api();
  const t = doc("t-a");
  await db.execute(sql.raw(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$`));
  await db.execute(sql.raw("create trigger refuse before insert on label_labels for each row execute function refuse()"));
  await expect(createPair(t, labelFor(t))).rejects.toThrow("500");
  expect(await stored("t-a")).toEqual({ templates: [], labels: [] });

  // Trying again with the same ids makes one of each.
  await db.execute(sql.raw("drop trigger refuse on label_labels"));
  await createPair(t, labelFor(t));
  await createPair(t, labelFor(t));
  expect((await stored("t-a")).labels).toEqual(["l-t-a"]);
  expect(calls).toEqual(["POST /import", "POST /import", "POST /import"]);
});

it("updates the saved design in place, and refuses when it changed or went away", async () => {
  api();
  const t = doc("t-b");
  await createPair(t, labelFor(t));
  const [base] = (await stored("t-b")).templates;
  const next = { ...doc("t-b", "Changed"), name: t.name };
  const saved = await updateTemplate(base, next);
  expect(contentKey(saved)).toBe(contentKey(next));
  expect((await stored("t-b")).labels).toEqual(["l-t-b"]);
  await expect(updateTemplate(base, doc("t-b", "Stale"))).rejects.toBeInstanceOf(SaveConflict);
  await expect(updateTemplate(base, doc("t-gone"))).rejects.toBeInstanceOf(SaveConflict);
  expect((await stored("t-b")).templates[0]).toEqual(saved);
});

it("asks before leaving only when the label as it is now was neither printed nor saved", () => {
  const state = (t: Template, printed: Template[] = [], saved?: Template) =>
    shouldAsk({ blank: isBlank(t), key: contentKey(t), printed: new Set(printed.map(contentKey)), saved: saved && contentKey(saved) });
  const a = withText("A");
  const b = withText("B");
  expect(state(blank)).toBe(false);
  expect(state(withText(" "))).toBe(false);
  expect(state(a)).toBe(true);
  expect(state(a, [a])).toBe(false);
  expect(state(b, [a])).toBe(true);
  expect(state(a, [], a)).toBe(false);
  expect(state(b, [], a)).toBe(true);
  // Named and tagged by the save: still the same label.
  expect(state(a, [], { ...a, id: "t", name: "Saved", tags: ["one-off"] })).toBe(false);
});
