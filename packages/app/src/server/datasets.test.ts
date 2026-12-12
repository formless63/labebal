/** Disposable database only. Protect exact ownership and all-or-nothing
 * changes across the browser saver, merge planner and library writes. */
import path from "node:path";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { parseTable, type Template } from "@labebal/core";
import * as schema from "../db/schema";
import type { DB } from "../db";
import { addRows, applyDatasetLabels, getDataset, getDatasetMeta, listDatasets, patchRows, saveDataset, undoImport } from "./datasets";
import { publicLabelId, upsertLabelsPublic } from "./public-api";
import { previewSource, saveSource, syncSource } from "./sources";
import { QueryClient } from "@tanstack/react-query";
import { datasetWriter } from "../features/data/api";

let db: DB;
let pg: PGlite;
let feed = "";
vi.mock("../db", () => ({ getDb: async () => db }));
vi.mock("./safe-fetch", () => ({ safeFetch: async () => ({ status: 200, text: feed }) }));
vi.mock("./webhooks", () => ({ emitWebhook: vi.fn() }));
vi.mock("../features/labels/api", () => ({ LIBRARY_KEY: ["library"] }));

beforeAll(async () => {
  pg = new PGlite();
  db = drizzle(pg, { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
  await db.insert(schema.templates).values({ id: "t-part", name: "Part", doc: {} as Template });
}, 60_000);
afterAll(async () => pg.close());

async function setup(id: string, csv = "SKU,Lot\nA/1,OLD\nA-1,B") {
  const rows = parseTable(csv);
  await saveDataset({
    id, name: id, ...rows,
    link: { keyColumn: "sku", templateId: "t-part", idPrefix: "l-part-", fields: { lot: "lot" }, rules: { mode: "first", rules: [] } },
  });
  return rows.rows[0].id;
}

it("retains a failed edit and flushes the latest value before applying selected labels", async () => {
  const row = await setup("edits");
  expect(await listDatasets()).toHaveLength(1);
  const client = new QueryClient();
  const writer = datasetWriter(client, "edits");
  const { saver } = writer;
  try {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "offline" }, { status: 503 }))
      .mockImplementation(async (_, init) => Response.json({ updated: await patchRows("edits", JSON.parse(init.body).updates) })));
    saver.set(row, "lot", "new");
    await expect(writer.flush()).rejects.toThrow("offline");
    expect(saver.dirty).toBe(true);
    saver.set(row, "lot", "NEW");
    await datasetWriter(client, "edits").flush();
    const applied = await applyDatasetLabels("edits", { rowIds: [row] }, { queue: true });
    const [saved] = await db.select().from(schema.labels).where(eq(schema.labels.id, applied!.labelIds[0]));
    expect(saved.values.lot).toBe("NEW");
    const changed = await applyDatasetLabels("edits", {}, { changedOnly: true });
    expect(changed!.labelIds).toHaveLength(1);
    expect(changed!.labelIds[0]).not.toBe(saved.id);
    expect((await applyDatasetLabels("edits", {}, { changedOnly: true, queue: true }))!.queued).toEqual([]);
    await patchRows("edits", [{ id: row, values: { lot: "NEXT" } }]);
    const later = await applyDatasetLabels("edits", {}, { changedOnly: true, queue: true });
    expect(applied!.queued).toMatchObject([{ snapshot: { id: saved.id, values: { lot: "NEW" } }, design: expect.any(String) }]);
    expect(later!.queued).toMatchObject([{ snapshot: { id: saved.id, values: { lot: "NEXT" } }, design: applied!.queued![0].design }]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("retries failed metadata after navigation and drains changes made while saving", async () => {
  const client = new QueryClient();
  const writer = datasetWriter(client, "abc");
  let resolve!: (r: Response) => void;
  const pending = new Promise<Response>((done) => { resolve = done; });
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ error: "offline" }, { status: 503 }))
    .mockReturnValueOnce(pending).mockResolvedValueOnce(Response.json({ name: "last" }));
  try {
    vi.stubGlobal("fetch", fetcher);
    writer.change({ name: "first" });
    await expect(writer.flush()).rejects.toThrow("offline");
    const resumed = datasetWriter(client, "abc");
    expect(resumed.patch.name).toBe("first");
    const retry = resumed.flush();
    await Promise.resolve();
    resumed.change({ name: "last" });
    resolve(Response.json({ name: "first" }));
    await retry;
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(resumed.dirty()).toBe(false);
    expect(client.getQueryData(["datasets", "abc"])).toEqual({ name: "last" });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("binds review and undo to the exact table state, rejects duplicates and preserves old QR IDs", async () => {
  const id = "review";
  const row = await setup(id, "SKU,Lot\nOLD,1");
  await db.insert(schema.labels).values({ id: "l-part-old", name: "OLD", templateId: "t-part", tags: ["dataset:review"], values: { lot: "1" } });
  expect((await applyDatasetLabels(id))?.labelIds).toEqual(["l-part-old"]);
  const records = [{ SKU: "OLD", Lot: "2" }, { SKU: "B", Lot: "3" }];
  const preview = (await addRows(id, records, { review: true }))!.review;
  expect(preview).toMatchObject({ added: 1, updated: 1 });
  await expect(addRows(id, [records[0], records[0]])).rejects.toThrow(/duplicate/);
  await expect(addRows(id, records.slice(1), { token: preview.token })).rejects.toThrow(/Review again/);
  await addRows(id, records, { token: preview.token });
  const meta = (await getDatasetMeta(id))!;
  expect(meta.canUndo).toBe(true);
  await undoImport(id, meta.updatedAt);
  expect((await getDataset(id))!.rows).toEqual([{ id: row, values: { sku: "OLD", lot: "1" } }]);
  await patchRows(id, [{ id: row, values: { lot: "3" } }]);
  await expect(undoImport(id, meta.updatedAt)).rejects.toThrow(/changed/);
  await db.update(schema.labels).set({ values: { lot: "hand" } }).where(eq(schema.labels.id, "l-part-old"));
  await expect(addRows(id, records, { applyLabels: true })).rejects.toThrow(/Review/);
  expect((await getDataset(id))!.rows[0].values.lot).toBe("3");
  expect((await applyDatasetLabels(id))?.overwrite).toBeTruthy();
});

it("uses the selected key even with a legacy replace mode and rejects invalid feeds", async () => {
  const id = "feed";
  await setup(id);
  const cfg = { url: "https://example.invalid/table", kind: "csv", keyColumn: "SKU", mode: "replace" } as const;
  await saveSource(id, cfg);
  feed = "SKU,Lot\nA/1,C";
  const review = (await previewSource(cfg, id, true)).review!;
  expect(review).toMatchObject({ missing: 1, removed: 0, updated: 1 });
  expect((await syncSource(id, review.token))?.ok).toBe(true);
  await saveSource(id, { ...cfg, keyColumn: null });
  expect((await syncSource(id))?.ok).toBe(false);
  for (feed of ["SKU,Lot", "SKU,Lot\nA", "SKU,Lot\n" + "a,b\n".repeat(50_001)]) {
    expect((await syncSource(id, "stale"))?.ok).toBe(false);
  }
  expect((await getDataset(id))!.rows.map((r) => r.values.lot)).toEqual(["C", "B"]);
  feed = '[{"sku":"ok"},null]';
  await expect(previewSource({ ...cfg, kind: "json" }, id, true)).rejects.toThrow(/missing/);
  feed = "SKU,Lot\nX,1";
  const replacement = (await previewSource({ ...cfg, keyColumn: null }, id, true)).review!;
  expect(replacement.removed).toBe(2);
  expect((await syncSource(id, replacement.token))?.ok).toBe(true);
  expect((await getDataset(id))!.rows.map((r) => r.values.sku)).toEqual(["X"]);
});

it("keeps distinct public keys isolated and refuses ambiguous batches", async () => {
  const labels = ["A/1", "A-1", "東京", "京都"].map((key) => ({ templateId: "t-part", key, values: {} }));
  const out = await upsertLabelsPublic(labels, false);
  expect(new Set(out.created).size).toBe(4);
  expect(await publicLabelId("t-part", "東京")).toBe(out.created[2]);
  expect((await upsertLabelsPublic([labels[0], labels[0]], false)).errors).toHaveLength(1);
  expect((await upsertLabelsPublic(labels, true)).updated).toEqual(out.created);
});
