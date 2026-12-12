import path from "node:path";
import { expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../db/schema";
import type { DB } from "../db";
import { approveRequest, createRequest, getRequest, publicView } from "./inbox";

let db: DB;
vi.mock("../db", () => ({ getDb: async () => db }));
vi.mock("./webhooks", () => ({ emitWebhook: vi.fn() }));

it("commits each approval and recoverable lot together, even if pickup is interrupted", async () => {
  const pg = new PGlite();
  db = drizzle(pg, { schema }) as unknown as DB;
  try {
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
    await db.insert(schema.templates).values({ id: "test", name: "Test", doc: {
      id: "test", name: "Test", schema: 2, design: { w: 30, h: 12 }, fields: [],
      root: { id: "root", type: "frame", layout: "free", w: { kind: "fill" }, h: { kind: "fill" }, children: [] },
    } });
    const request = async (lot: string) => {
      const r = await createRequest({ templateId: "test", key: "sku", values: { lot }, qty: 1 }, "test");
      if (!r.ok) throw new Error(r.error);
      return r.request.id;
    };
    const first = await request("A");
    const second = await request("B");
    const race = await Promise.all([approveRequest(first, {}), approveRequest(first, {})]);
    expect(race.filter((r) => r.ok)).toHaveLength(1);
    expect((await approveRequest(second, {})).ok).toBe(true);
    const a = await getRequest(first);
    const b = await getRequest(second);
    expect(a?.labelId).toBe(b?.labelId);
    expect(a?.line?.id).not.toBe(b?.line?.id);
    expect([a, b].map((r) => r?.line?.snapshot?.values.lot)).toEqual(["A", "B"]);
    expect(publicView(a!)).not.toHaveProperty("line");
    const third = await request("C");
    await pg.exec("ALTER TABLE label_print_requests ADD CONSTRAINT reject_test CHECK (status <> 'approved' OR values->>'snapshot' NOT LIKE '%\"lot\":\"C\"%')");
    await expect(approveRequest(third, {})).rejects.toThrow();
    expect((await getRequest(third))?.status).toBe("pending");
    expect((await db.select().from(schema.labels))[0].values.lot).toBe("B");
  } finally {
    await pg.close();
  }
}, 30_000);
