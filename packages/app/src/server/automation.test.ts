import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { bitsToZpl } from "@labebal/core";
import { createLabebalServer, schema, type DB, type HostUser } from "../server";
import type { Dashboard, RuleSpec } from "../features/automation/model";
import type { StationView } from "../features/kiosk/model";
import { evaluateRules } from "./automation";
import * as network from "./netprinters";

// Real transactions, no timers, real data sources or external printer traffic.
it("only dispatches an approved job once and never replays restored work", async () => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema }) as unknown as DB;
  const user: HostUser = { id: "operator", role: "admin" };
  const app = createLabebalServer({ db, user: () => user, jobs: "host" });
  const call = (url: string, init?: RequestInit) => app.handler(new Request("https://example.invalid/api/" + url, init));
  const write = (url: string, body: unknown) => call(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const command = (body: unknown) => write("automation", body);
  const dashboard = async (): Promise<Dashboard> => (await call("automation")).json();
  const send = vi.spyOn(network, "zplSend").mockResolvedValue();
  try {
    const [label] = (await (await call("library")).json()).labels;
    const np = await network.saveNetPrinter("np", { name: "Printer", host: "printer.test", port: 9100, dpi: 203, headDots: 832, thermal: "both" }, "");
    const tiles = [1, 2].map((qty) => ({ labelId: label.id, sizeId: "zpl-in-3x1", qty }));
    await write("boards", { id: "b", name: "Board", tiles });
    const station = await (await write("stations", { name: "Desk", boardId: "b", printerId: np.id, columns: 2, enabled: true })).json();
    const url = "stations/" + station.id;
    const view = async (): Promise<StationView> => (await call(url)).json();
    const baseline = await view();
    const asset = { id: "asset", name: "art", mime: "image/png", data: Buffer.from([1]), size: 1 };
    await db.insert(schema.assets).values({ ...asset, kind: "image" });
    const artwork = await view();
    expect(artwork.session).toBe(baseline.session);
    expect(artwork.artwork).not.toBe(baseline.artwork);
    await db.delete(schema.assets).where(eq(schema.assets.id, asset.id));
    expect((await view()).artwork).not.toBe(artwork.artwork);
    await db.insert(schema.assets).values({ ...asset, kind: "font", mime: "font/ttf" });
    const font = await view();
    expect(font.session).not.toBe(baseline.session);
    user.id = "second";
    expect((await view()).session).not.toBe(font.session);
    user.id = "operator";
    const route = { stationId: station.id, index: 0, conditions: [] };
    const spec: RuleSpec = {
      name: "Manual", trigger: "manual", automatic: true, routes: [route], key: "", stock: "", threshold: 0,
      every: 5, firstAt: new Date(Date.now() + 60_000).toISOString(), datasetId: "",
    };
    user.role = "editor";
    expect((await call("automation")).status).toBe(403);
    expect((await command({ action: "create", spec })).status).toBe(403);
    user.role = "admin";
    async function enable(spec: RuleSpec) {
      const { token } = await (await command({ action: "preview", spec })).json();
      const { id } = await (await command({ action: "create", spec })).json();
      const rule = async () => (await dashboard()).rules.find((r) => r.id === id)!;
      const current = await rule();
      expect(current.enabled).toBe(false);
      const cmd = { action: "enable", id, revision: current.revision, preview: token, automatic: spec.automatic };
      expect((await command({ ...cmd, automatic: !spec.automatic })).status).toBe(409);
      expect((await command(cmd)).status).toBe(200);
      return { id, revision: (await rule()).revision };
    }
    const manual = await enable(spec);
    expect((await dashboard()).jobs).toHaveLength(0);
    const run = { action: "run", ...manual, requestId: crypto.randomUUID() };
    expect((await command(run)).status).toBe(200);
    expect((await command(run)).status).toBe(409);
    expect((await dashboard()).jobs).toHaveLength(1);
    user.role = "printer";
    const offer = await view();
    expect(offer.offer?.automatic).toBe(true);
    const tap = (eventId: string, index: number) => write(url + "/tap", { eventId, version: offer.version, index, job: offer.offer });
    const eventId = crypto.randomUUID();
    expect((await tap(eventId, 1)).status).toBe(409);
    expect((await tap(eventId, 0)).status).toBe(200);
    const dispatch = () => call(url + "/send", { method: "POST", headers: { "x-station-event": eventId, "x-station-version": offer.version },
      body: bitsToZpl({ width: 8, height: 1, bytesPerRow: 1, data: new Uint8Array([255]) }, { qty: 1 }) });
    expect((await dispatch()).status).toBe(200);
    expect((await dispatch()).status).toBe(409);
    expect((await write(url + "/finish", { eventId, printed: 1, status: "sent" })).status).toBe(200);
    expect((await tap(crypto.randomUUID(), 0)).status).toBe(409);
    expect((await view()).offer).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
    user.role = "admin";
    const now = Date.now();
    const scheduled = await enable({ ...spec, name: "Timer", trigger: "interval", firstAt: new Date(now + 45_000).toISOString() });
    await Promise.all([evaluateRules(now + 60_000), evaluateRules(now + 60_000)]);
    expect((await dashboard()).jobs.filter((j) => j.name === "Timer")).toHaveLength(1);
    await command({ action: "pause", ...scheduled });
    expect((await view()).offer).toBeUndefined();
    const columns = ["key", "stock", "aisle"].map((id) => ({ id, name: id }));
    await db.insert(schema.datasets).values({ id: "items", name: "Items", columns });
    const cells = { key: "one", stock: "5", aisle: "B" };
    await db.insert(schema.datasetRows).values({ id: "one", position: 0, datasetId: "items", cells });
    const restock: RuleSpec = { ...spec, name: "Stock", trigger: "restock", datasetId: "items", key: "key", stock: "stock", threshold: 3,
      routes: [{ ...route, index: 1, conditions: [{ column: "aisle", op: "equals", value: "B", not: false }] }, route] };
    await enable(restock);
    const update = async (stock: string, aisle = cells.aisle) => {
      await db.update(schema.datasetRows).set({ cells: { ...cells, stock, aisle } }).where(eq(schema.datasetRows.datasetId, "items"));
      await db.update(schema.datasets).set({ updatedAt: new Date() }).where(eq(schema.datasets.id, "items"));
    };
    await update("3");
    await evaluateRules(now + 90_000);
    const low = await view();
    expect(low.offer?.index).toBe(1);
    const claimLow = () => write(url + "/tap", { eventId: crypto.randomUUID(), version: low.version, index: 1, job: low.offer });
    await update("2");
    await evaluateRules(now + 120_000);
    expect((await dashboard()).jobs.filter((j) => j.name === "Stock")).toHaveLength(1);
    expect((await view()).offer?.id).toBe(low.offer?.id);
    await update("2", "A");
    expect((await claimLow()).status).toBe(409);
    await update("2");
    await enable({ ...restock, name: "Changes", trigger: "change", automatic: false });
    await update("6");
    expect((await claimLow()).status).toBe(409);
    await evaluateRules(now + 150_000);
    expect((await dashboard()).jobs.find((j) => j.id === low.offer?.id)?.status).toBe("cancelled");
    expect((await view()).offer?.automatic).toBe(false);
    const backup = await (await call("backup")).arrayBuffer();
    expect((await call("backup/restore?mode=replace&confirm=replace", { method: "POST", body: backup })).status).toBe(200);
    expect((await dashboard()).rules.every((r) => !r.enabled)).toBe(true);
    expect((await view()).offer).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    send.mockRestore();
    await pg.close();
  }
}, 90_000);
