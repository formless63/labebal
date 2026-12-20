/**
 * Packs against a real (in-memory PGlite) database: adoption of rows seeded
 * by older versions, install / disable / update rules, reset and removal.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import { itemHash, loadPack, type PackReader, type ResolvedPack } from "@labebal/core";
import * as schema from "../db/schema";
import type { DB } from "../db";

const web = path.resolve(__dirname, "../..");
const examplesDir = path.resolve(web, "packs/examples");
process.env.LABEBAL_BUILTIN_PACKS = examplesDir;

let db: DB;
vi.mock("../db", () => ({ getDb: async () => db }));

const fsReader: PackReader = { text: async (u) => readFileSync(new URL(u), "utf8"), bytes: async (u) => new Uint8Array(readFileSync(new URL(u))) };
let examples: ResolvedPack;

beforeAll(async () => {
  db = drizzle(new PGlite(), { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: path.join(web, "drizzle") });
  examples = await loadPack(pathToFileURL(path.join(examplesDir, "labebal-pack.json")).href, fsReader);
  // An older version seeded these rows (no folders), and someone edited one label.
  for (const t of examples.templates) await db.insert(schema.templates).values({ id: t.id, name: t.name, doc: t });
  for (const l of examples.labels) {
    const tags = (l.tags ?? []).filter((x) => !x.startsWith("folder:"));
    const values = l.id === "l-cable-flag-hdmi" ? { ...l.values, title: "HDMI 2" } : l.values;
    await db.insert(schema.labels).values({ id: l.id, templateId: l.templateId, name: l.name, values, overrides: l.overrides ?? null, invert: l.invert ?? null, tags });
  }
  // Someone's own label on a pack template.
  await db.insert(schema.labels).values({ id: "l-mine", templateId: "t-cable-flag", name: "Mine", values: { title: "X", detail: "Y" }, tags: [] });
}, 60_000);

const isStd = (id: string) => /^[tl]-std-/.test(id);

describe("packs on a database", () => {
  it("adopts old seeded rows as the Examples pack, installed but disabled", async () => {
    const { setupBuiltinPacks } = await import("./packs");
    const { getLibrary } = await import("./library");
    await setupBuiltinPacks(db);
    const [p] = await db.select().from(schema.packs).where(eq(schema.packs.id, "examples"));
    expect(p).toMatchObject({ enabled: false, sourceId: "builtin-examples", version: examples.manifest.version });
    const all = await db.select().from(schema.packItems);
    const items = all.filter((i) => i.packId === "examples");
    expect(items.filter((i) => i.kind === "template")).toHaveLength(examples.templates.length);
    expect(items.filter((i) => i.kind === "label")).toHaveLength(examples.labels.length);
    // Standard formats is installed (and shown) the first time it is offered.
    const [std] = await db.select().from(schema.packs).where(eq(schema.packs.id, "standards"));
    expect(std).toMatchObject({ enabled: true, sourceId: "builtin-examples" });
    const lib = await getLibrary();
    expect(lib.templates.filter((t) => !isStd(t.id))).toHaveLength(0);
    expect(lib.templates.filter((t) => isStd(t.id)).length).toBeGreaterThan(5);
    expect(lib.labels.filter((l) => !isStd(l.id))).toHaveLength(0); // incl. l-mine: its template is hidden
    // Running again (next start) adopts and installs nothing new, even after Standard formats is removed.
    const { removePack } = await import("./packs");
    await removePack("standards", false);
    await setupBuiltinPacks(db);
    expect(await db.select().from(schema.packItems)).toHaveLength(items.length);
    expect(await db.select().from(schema.packs).where(eq(schema.packs.id, "standards"))).toHaveLength(0);
  });

  it("a new library starts with the Label Muncher", async () => {
    const fresh = drizzle(new PGlite(), { schema }) as unknown as DB;
    await migrate(fresh as never, { migrationsFolder: path.join(web, "drizzle") });
    const { setupBuiltinPacks } = await import("./packs");
    await setupBuiltinPacks(fresh);
    expect((await fresh.select().from(schema.packs)).map((p) => p.id).sort()).toEqual(["standards", "welcome"]);
    expect((await fresh.select().from(schema.labels)).some((l) => l.tags.includes("welcome"))).toBe(true);
  });

  it("install shows it again and keeps the edited label", async () => {
    const { installPack, packsView } = await import("./packs");
    const { getLibrary } = await import("./library");
    const r = await installPack("builtin-examples", "examples");
    expect(r.inserted).toBe(1); // the sample dataset, which this old DB lacked
    expect(r.kept.map((k) => k.id)).toEqual(["l-cable-flag-hdmi"]);
    const lib = await getLibrary();
    expect(lib.templates).toHaveLength(examples.templates.length);
    expect(lib.labels.find((l) => l.id === "l-cable-flag-hdmi")?.values.title).toBe("HDMI 2");
    expect(lib.packs?.items["label:l-cable-flag-hdmi"]).toEqual({ pack: "examples", changed: true });
    expect(lib.packs?.items["label:l-cable-flag-psu"]).toEqual({ pack: "examples", changed: false });
    // Adopted rows had no folder; moving labels isn't a change, and the folder is kept.
    expect(lib.labels.find((l) => l.id === "l-cable-flag-psu")?.tags).toEqual(["cable"]);
    const view = await packsView();
    const ex = view.installed.find((p) => p.id === "examples")!;
    expect(ex).toMatchObject({ id: "examples", enabled: true, dependents: 1 });
    expect(ex.changed.map((c) => c.id)).toEqual(["l-cable-flag-hdmi"]);
    expect(view.sources.map((s) => s.id)).toEqual(["builtin-examples"]);
  });

  it("disable hides, reset restores the pack version", async () => {
    const { setPackEnabled, resetItems } = await import("./packs");
    const { getLibrary } = await import("./library");
    await setPackEnabled("examples", false);
    expect((await getLibrary()).labels.some((l) => l.id === "l-cable-flag-psu")).toBe(false);
    await setPackEnabled("examples", true);
    const r = await resetItems({ items: [{ kind: "label", id: "l-cable-flag-hdmi" }] });
    expect(r.reset).toBe(1);
    const lib = await getLibrary();
    expect(lib.labels.find((l) => l.id === "l-cable-flag-hdmi")?.values.title).toBe("HDMI 1");
    expect(lib.packs?.items["label:l-cable-flag-hdmi"].changed).toBe(false);
  });

  it("remove keeps what was changed or is used when asked", async () => {
    const { removePlan, removePack } = await import("./packs");
    const { getLibrary } = await import("./library");
    await db.update(schema.labels).set({ name: "Edited" }).where(eq(schema.labels.id, "l-demo-qr"));
    const plan = await removePlan("examples");
    expect(plan?.changed.map((c) => `${c.id}:${c.reason}`).sort()).toEqual(["l-demo-qr:changed", "t-cable-flag:used", "t-demo-elements:used"]);
    expect(plan?.dependents).toBe(1);
    await removePack("examples", true);
    const lib = await getLibrary();
    expect(lib.templates.map((t) => t.id).sort()).toEqual(["t-cable-flag", "t-demo-elements"]);
    expect(lib.labels.map((l) => l.id).sort()).toEqual(["l-demo-qr", "l-mine"]);
    expect(lib.packs).toBeUndefined();
    expect(await db.select().from(schema.packItems)).toHaveLength(0);
  });

  it("offers Handling for review and rejects a stale selection before changing the library", async () => {
    const { packsView, installPack } = await import("./packs");
    const view = await packsView();
    const listing = view.sources[0].index?.packs.find((p) => p.id === "handling")!;
    expect(listing.reviewId).toMatch(/^[a-f0-9]{64}$/);
    expect(view.installed.some((p) => p.id === "handling")).toBe(false);
    await expect(installPack("builtin-examples", "handling", null, "0".repeat(64))).rejects.toThrow("changed after preview");
    expect(await db.select().from(schema.packItems)).toHaveLength(0);
    const result = await installPack("builtin-examples", "handling", [listing.labels[0].id], listing.reviewId);
    expect(result.inserted).toBe(2);
    expect((await packsView()).installed.find((p) => p.id === "handling")).toMatchObject({ enabled: true, counts: { templates: 1, labels: 1 } });
  });

  it("keeps source credentials, account identifiers and private listings out of other operators’ views", async () => {
    const { OPEN_IDENTITY } = await import("../features/auth/identity");
    const { packsView } = await import("./packs");
    await db.insert(schema.packSources).values({ id: "source", kind: "url", input: "private-source", token: "sensitive-value" });
    await db.insert(schema.githubAccounts).values({ id: "own-id", scope: "other", login: "own-login", githubId: 1, kind: "app", token: "sensitive-value" });
    await db.insert(schema.packSourceGithub).values({ sourceId: "source", accountId: "own-id", owner: "repo", repo: "content", ref: "HEAD" });
    const editor = await packsView({ ...OPEN_IDENTITY, role: "editor" });
    expect(JSON.stringify(editor)).not.toMatch(/private-source|own-id|own-login|sensitive-value|file:\/\//);
    const admin = await packsView({ ...OPEN_IDENTITY, role: "admin" });
    expect(JSON.stringify(admin)).not.toMatch(/own-id|own-login|sensitive-value/);
    expect(admin.sources.find((s) => s.id === "source")?.input).toBe("private-source");
  });
});

// Sanitising rewrites these SVGs, so the library never holds the bytes the pack ships.
describe("pack icons", () => {
  const root = mkdtempSync(path.join(tmpdir(), "pack-icons-"));
  const manifest = path.join(root, "handling", "labebal-pack.json");
  const ids = ["icon-a", "icon-b", "icon-c"];
  const ship = (version: string, d: string) => {
    for (const id of ids) writeFileSync(path.join(root, "handling", `${id}.svg`), `<?xml version="1.0"?><!-- ${id} --><svg viewBox="0 0 9 9" class="x"><path d="${d}"/></svg>`);
    writeFileSync(manifest, JSON.stringify({ id: "handling", name: "Icons", version, assets: ids.map((id) => ({ path: `${id}.svg`, id, kind: "icon", keywords: ["box"] })) }));
  };
  const icon = async (id: string) => (await db.select().from(schema.assets).where(eq(schema.assets.id, id)))[0];
  const art = async (id: string) => Buffer.from((await icon(id)).data).toString("utf8");
  const changed = async () => {
    const { packsView } = await import("./packs");
    return (await packsView()).installed.find((p) => p.id === "handling")!.changed.map((c) => c.id).sort();
  };

  beforeAll(async () => {
    process.env.LABEBAL_BUILTIN_PACKS = path.join(root, "examples");
    mkdirSync(path.join(root, "handling"));
    db = drizzle(new PGlite(), { schema }) as unknown as DB;
    await migrate(db as never, { migrationsFolder: path.join(web, "drizzle") });
    ship("1.0.0", "M0 0h1");
    const { seedIfEmpty } = await import("./seed");
    await seedIfEmpty(db);
  }, 60_000);
  afterAll(() => {
    process.env.LABEBAL_BUILTIN_PACKS = examplesDir;
    rmSync(root, { recursive: true });
  });

  it("are unchanged after install, and an update brings new artwork", async () => {
    const { installPack, removePlan, updatePack } = await import("./packs");
    expect((await installPack("builtin-examples", "handling")).inserted).toBe(3);
    expect(await art("icon-a")).not.toContain("class");
    expect(await changed()).toEqual([]);
    expect(await removePlan("handling")).toMatchObject({ remove: 3, changed: [] });
    ship("1.1.0", "M0 0h2");
    expect(await updatePack("handling")).toMatchObject({ updated: 3, kept: [] });
    expect(await art("icon-a")).toContain("M0 0h2");
    expect(await changed()).toEqual([]);
  });

  it("recorded by an older version are repaired at start, except real edits", async () => {
    const { updatePack } = await import("./packs");
    const { seedIfEmpty } = await import("./seed");
    // Older versions recorded the hash of the file as shipped.
    const shipped = await loadPack(pathToFileURL(manifest).href, fsReader, { withAssets: true });
    for (const a of shipped.assets)
      await db.update(schema.packItems).set({ hash: await itemHash("asset", a) }).where(and(eq(schema.packItems.kind, "asset"), eq(schema.packItems.itemId, a.id)));
    // Renamed here; and one that did not come from the pack.
    await db.update(schema.assets).set({ meta: { ...(await icon("icon-b")).meta, title: "Mine" } }).where(eq(schema.assets.id, "icon-b"));
    await db.update(schema.assets).set({ meta: {} }).where(eq(schema.assets.id, "icon-c"));
    expect(await changed()).toEqual(ids);
    await seedIfEmpty(db);
    expect(await changed()).toEqual(["icon-b", "icon-c"]);
    // An edit made after the repair is still an edit at the next start.
    const { meta } = await icon("icon-a");
    await db.update(schema.assets).set({ meta: { ...meta, title: "Later" } }).where(eq(schema.assets.id, "icon-a"));
    await seedIfEmpty(db);
    expect(await changed()).toEqual(ids);
    await db.update(schema.assets).set({ meta }).where(eq(schema.assets.id, "icon-a"));

    ship("1.2.0", "M0 0h3");
    const r = await updatePack("handling");
    expect(r.updated).toBe(1);
    expect(r.kept.map((k) => k.id).sort()).toEqual(["icon-b", "icon-c"]);
    expect(await art("icon-a")).toContain("M0 0h3");
    expect(await art("icon-b")).toContain("M0 0h2");
  });
});
