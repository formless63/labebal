/**
 * The module as a host app uses it: its own Drizzle database, its own
 * signed-in user, mounted at /labels.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import path from "node:path";
import { createLabebalServer, type DB, type HostUser } from "./server";
import { matchRoute } from "./api/handler";

const client = new PGlite();
const db = drizzle(client) as unknown as DB;
let who: HostUser | null = null;

const backupDir = mkdtempSync(path.join(tmpdir(), "archive-test-"));
const labebal = createLabebalServer({
  db,
  basePath: "/labels/",
  user: () => who,
  jobs: "host",
  env: { LABEBAL_BACKUP_INTERVAL_HOURS: "24", LABEBAL_BACKUP_DIR: backupDir },
  features: { apiTokens: false },
});

const call = (path: string, init?: RequestInit) => labebal.handler(new Request(`http://host.test${path}`, init));

beforeAll(() => labebal.ready(), 60_000);
afterAll(async () => {
  await client.close();
  rmSync(backupDir, { recursive: true });
});

describe("createLabebalServer", () => {
  it("migrates the host database into its own migration table", async () => {
    const r = await db.execute(sql`select count(*)::int as n from drizzle.__labebal_migrations`);
    const rows = (r as unknown as { rows: { n: number }[] }).rows;
    expect(rows[0].n).toBeGreaterThan(5);
    const t = await db.execute(sql`select to_regclass('public.label_templates') as t`);
    expect((t as unknown as { rows: { t: string | null }[] }).rows[0].t).toBe("label_templates");
  });

  it("serves the API under the base path only", async () => {
    expect(labebal.apiBase).toBe("/labels/api");
    expect((await call("/labels/api/library")).status).toBe(200);
    expect((await call("/api/library")).status).toBe(404);
    expect((await call("/labels/api/nope")).status).toBe(404);
    expect((await call("/labels/api/library", { method: "DELETE" })).status).toBe(405);
  });

  it("rejects another mount before it can change the first identity", async () => {
    who = { id: "first", role: "viewer" };
    expect(() => createLabebalServer({ user: () => ({ id: "second", role: "admin" }) })).toThrow(/one Labebal server/);
    expect(await (await call("/labels/api/me")).json()).toMatchObject({ user: "first", role: "viewer" });
    expect((await call("/labels/api/ready")).status).toBe(204);
  });

  it("runs due backups once through the host job runner", async () => {
    who = { id: "admin", role: "admin" };
    labebal.start();
    await Promise.all([labebal.runJobs(), labebal.runJobs()]);
    await labebal.runJobs();
    const status = await (await call("/labels/api/backup?status=1")).json();
    expect(status.last.ok).toBe(true);
    expect(status.files).toHaveLength(1);
  }, 30_000);

  it("takes the signed-in user and role from the host", async () => {
    who = null;
    expect(await (await call("/labels/api/me")).json()).toMatchObject({ signedIn: false, role: "viewer" });
    // A viewer can't save a template.
    const t = { ...JSON.parse(readFileSync(path.resolve(__dirname, "../packs/examples/templates/cable-flag.json"), "utf8")), id: "t-host" };
    const put = (u: HostUser | null) => {
      who = u;
      return call("/labels/api/templates/t-host", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(t) });
    };
    expect((await put(null)).status).toBe(403);
    expect((await put({ id: "u1", name: "Pat", role: "printer" })).status).toBe(403);
    const ok = await put({ id: "u1", name: "Pat", role: "editor" });
    expect(ok.status).toBeLessThan(300);
    who = { id: "u1", name: "Pat", email: "pat@example.com", role: "admin" };
    expect(await (await call("/labels/api/me")).json()).toMatchObject({ signedIn: true, user: "u1", display: "Pat", role: "admin" });
  });

  it("hides parts the host turned off", async () => {
    who = { id: "a", role: "admin" };
    expect((await call("/labels/api/tokens")).status).toBe(404);
  });

  it("checks admin access before reading, creating or parsing any archive", async () => {
    const root = "/labels/api/backup";
    for (const role of [null, "viewer", "printer", "editor"] as const) {
      who = role && { id: "user", role };
      for (const suffix of ["", "?status=1", "/files/labebal-backup-missing.zip"]) {
        expect((await call(root + suffix)).status).toBe(403);
      }
      for (const suffix of ["", "/restore?dryRun=1", "/restore?mode=replace&confirm=replace"]) {
        expect((await call(root + suffix, { method: "POST" })).status).toBe(403);
      }
    }
    who = { id: "admin", role: "admin" };
    expect((await call(root + "?status=1")).status).toBe(200);
    expect((await call(root + "/files/labebal-backup-missing.zip")).status).toBe(404);
    expect((await call(root + "/restore", { method: "POST" })).status).toBe(400);
  });

  it("protects host tables and reads the module migration ledger", async () => {
    who = { id: "admin", role: "admin" };
    await db.execute(sql`create table label_host (id text references label_templates(id))`);
    await db.execute(sql`insert into label_host select id from label_templates limit 1`);
    const root = "/labels/api/backup";
    const archive = await call(root);
    expect(archive.status).toBe(200);
    const body = await archive.arrayBuffer();
    const restore = (query: string) => call(root + "/restore?" + query, { method: "POST", body });
    const preview = await (await restore("dryRun=1")).json();
    expect(preview.manifest.schema.migrations).toBeGreaterThan(5);
    expect(preview.plan.tables).not.toContain("label_host");
    expect(preview.replaceBlocked).toEqual(["label_host"]);
    expect((await restore("mode=replace&confirm=replace")).status).toBe(400);
    expect((await restore("mode=merge")).status).toBe(200);
    expect((await client.query("select * from label_host")).rows).toHaveLength(1);
    await db.execute(sql`alter table label_host drop constraint label_host_id_fkey`);
    const result = await restore("mode=replace&confirm=replace");
    expect(result.status, await result.text()).toBe(200);
    expect((await client.query("select * from label_host")).rows).toHaveLength(1);
    expect((await call(root, { method: "POST" })).status).toBe(201);
    const status = await (await call(root + "?status=1")).json();
    expect((await call(root + "/files/" + status.files[0].name)).status).toBe(200);
  }, 30_000);

  it("serves its own static files", async () => {
    const r = await call("/labels/api/static/fonts/JetBrainsMono.ttf");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("font/ttf");
    expect((await call("/labels/api/static/../package.json")).status).toBe(404);
    expect((await call("/labels/api/static/%2e%2e/package.json")).status).toBe(404);
  });

  it("matches static segments before parameters", () => {
    expect(matchRoute(["counters", "reserve"])?.params).toEqual({});
    expect(matchRoute(["counters", "c1"])?.params).toEqual({ id: "c1" });
  });
});
