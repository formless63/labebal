import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createLabebalServer, type HostUser } from "../server";
import { getDb } from "../db";

// Serial allocation is a ledger. Exercise the standalone migrations and both
// restore modes in a private directory even when the shell has DATABASE_URL.
it("holds recovered scopes until admin reconciliation and never rewinds later reservations", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "serial-test-"));
  let role: HostUser["role"] = "admin";
  const server = createLabebalServer({
    user: () => ({ id: "user", role }),
    env: { DATABASE_URL: "", LABEBAL_DATA_DIR: path.join(dir, "db"), LABEBAL_SCHEDULER: "off" },
  });
  const call = (url: string, init?: RequestInit) => server.handler(new Request("http://host.test/api/" + url, init));
  const write = (url: string, body: unknown, method = "POST") =>
    call(url, { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const reserve = (key: string) => write("counters/reserve", { counter: "serial", key, n: 3 });
  const reconcile = (key: string, lastUsed: number) => write("counters/serial/value", { key, lastUsed }, "PUT");
  try {
    const library = await (await call("library")).json();
    expect(library.labels.length).toBeGreaterThan(0);
    expect((await reserve("A")).status).toBe(200);
    const body = await (await call("backup")).arrayBuffer();
    expect((await (await reserve("A")).json()).reservations[0].to).toBe(6);
    expect((await reserve("B")).status).toBe(200);
    const restore = (mode: string) => call("backup/restore?confirm=replace&mode=" + mode, { method: "POST", body });
    expect((await restore("replace")).status).toBe(200);
    expect(await (await call("library")).json()).toEqual(library);
    expect((await reserve("A")).status).toBe(400);
    expect((await write("counters/serial/value", {}, "PUT")).status).toBe(409);
    expect((await call("counters/serial", { method: "DELETE" })).status).toBe(409);
    role = "editor";
    expect((await reconcile("A", 3)).status).toBe(403);
    role = "admin";
    expect((await reconcile("A", 3)).status).toBe(200);
    expect((await (await reserve("A")).json()).reservations[0].from).toBe(7);
    expect((await reserve("B")).status).toBe(400);
    expect((await reconcile("B", 40)).status).toBe(200);
    expect((await (await reserve("B")).json()).reservations[0].from).toBe(41);
    expect((await restore("merge")).status).toBe(200);
    expect((await reserve("A")).status).toBe(400);
    expect((await (await reserve("B")).json()).reservations[0].from).toBe(44);
    expect((await reconcile("A", 0)).status).toBe(200);
    expect((await (await reserve("A")).json()).reservations[0].from).toBe(10);
  } finally {
    const db = await getDb() as unknown as { $client: PGlite };
    await db.$client.close();
    rmSync(dir, { recursive: true });
  }
}, 60_000);
