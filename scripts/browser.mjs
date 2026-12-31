// Run after pnpm build. Start only our own disposable instance, on an OS-assigned port.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { installPhomemo } from "./phomemo-fixture.mjs";
import { chromium } from "playwright";
import design from "../packages/app/packs/examples/templates/cable-wrap-repeated-text.json" with { type: "json" };

const dir = await mkdtemp(join(tmpdir(), "labebal-browser-"));
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const cwd = join(dir, "apps/web");

async function start() {
  // Mirror the container layout without loading any checkout .env files.
  await cp(join(web, ".next/standalone"), dir, {
    recursive: true, verbatimSymlinks: true, filter: (path) => !basename(path).startsWith(".env"),
  });
  for (const path of [".next/static", "public"]) await cp(join(web, path), join(cwd, path), { recursive: true });
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await listener[Symbol.asyncDispose]();
  server = spawn(process.execPath, ["server.js"], {
    cwd,
    env: {
      PORT: String(port), HOSTNAME: "127.0.0.1", NEXT_TELEMETRY_DISABLED: "1",
      LABEBAL_FILES_DIR: join(web, "../../packages/app"),
      LABEBAL_DATA_DIR: join(dir, "db"), LABEBAL_SCHEDULER: "off", LABEBAL_BACKUP_INTERVAL_HOURS: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  exited = once(server, "exit");
  const baseURL = `http://127.0.0.1:${port}`;
  for await (const line of createInterface({ input: server.stdout })) {
    if (line.includes(baseURL)) return baseURL;
  }
  throw new Error("Next exited during startup");
}

const sku = "Browser sample";
const dataset = {
  id: "browser", name: "Browser checks",
  columns: [{ id: "sku", name: "SKU" }, { id: "lot", name: "Lot" }],
  rows: [{ id: "one", values: { sku, lot: "OLD" } }],
  link: {
    templateId: design.id, fields: { title: "lot" }, keyColumn: "sku", nameColumn: "sku",
    idPrefix: "browser-", rules: { mode: "all", rules: [] },
  },
};

async function editAndQueue(page) {
  const api = page.request;
  const library = async () => (await api.get("/api/library")).json();
  assert.equal((await api.get("/api/ready", { timeout: 45_000 })).status(), 204);
  const initial = await library();
  assert.ok(initial.labels.length && initial.templates.length);
  assert.ok((await api.put("/api/templates/" + design.id, { data: design })).ok());
  const icon = await api.get("/api/icons/mdi%3Ausb.svg");
  assert.match(icon.headers()["content-type"], /^image\/svg\+xml/);
  assert.match(await icon.text(), /<svg[^>]*>[\s\S]*<path/);
  assert.equal((await api.post("/api/datasets", { data: dataset })).status(), 201);
  await page.goto("/data?dataset=browser");
  await page.getByText(/This page · 1 new/).waitFor();
  await page.getByRole("tab", { name: "Table" }).click();
  const cell = page.getByRole("textbox", { name: "Lot", exact: true });
  assert.equal(await cell.inputValue(), "OLD");
  await cell.fill("NEW");
  await page.getByRole("button", { name: "Add all to print queue" }).click();
  await page.getByText("Added 1 label to the print queue").waitFor();
  const saved = await (await api.get("/api/datasets/browser/rows")).json();
  assert.equal(saved.rows[0].values.lot, "NEW");
  const labels = (await library()).labels.filter((l) => l.name === sku);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].values.title, "NEW");
  await page.goto("/");
  const queued = page.getByLabel(`Copies of ${sku}`);
  await queued.waitFor();
  await page.reload();
  assert.equal(await queued.inputValue(), "1");
  return labels[0];
}

async function station(page, store) {
  return page.evaluate(async (store) => {
    const db = (await indexedDB.databases()).find((d) => d.name.startsWith("labebal.print:"));
    const read = (req) => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const connection = await read(indexedDB.open(db.name));
    const result = await read(connection.transaction(store).objectStore(store).getAll());
    connection.close();
    return result;
  }, store);
}

async function jamAndResume(page, label, printer) {
  const { sent } = printer;
  const [[line]] = await station(page, "queue");
  assert.equal(line.labelId, label.id);
  await page.getByRole("button", { name: "Connect printer", exact: true }).first().click();
  await page.getByRole("menuitem", { name: /Test Zebra/ }).click();
  await page.getByRole("button", { name: "Print 1 label", exact: true }).click();
  await page.getByText(/0 confirmed · 1 uncertain · 0 unsent/).waitFor();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /\^XA[\s\S]*\^GF[\s\S]*\^XZ/);
  const [[prepared]] = await station(page, "pages");
  assert.equal(prepared.values.title, "NEW");
  await page.getByText("Printing stopped on the Test Zebra: Simulated jam", { exact: true }).waitFor();
  await page.getByLabel("Last legible copy number").fill("0");
  // The operator clears the jam before the driver refreshes status on resume.
  printer.jammed = false;
  const [posted] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/history") && r.request().method() === "POST" && r.request().postDataJSON().items[0].qty === 1),
    page.getByRole("button", { name: "Continue from 1" }).click(),
  ]);
  assert.equal(posted.status(), 201);
  const { id } = await posted.json();
  assert.equal(sent.length, 2);
  assert.equal(sent[1], sent[0]);
  const entry = await (await page.request.get("/api/history/" + id)).json();
  assert.equal(entry.items.length, 1);
  const [copy] = entry.items;
  assert.equal(copy.labelId, label.id);
  assert.equal(copy.lineId, line.id);
  assert.equal(copy.qty, 1);
  assert.match(prepared.dots, /^data:image\/png;base64,/);
  assert.equal(copy.dots, prepared.dots);
  assert.deepEqual(copy.values, prepared.values);
}

async function handheld(page) {
  await page.addInitScript(installPhomemo);
  await page.goto("/one-off");
  const text = page.getByPlaceholder("Text").first();
  await page.getByRole("button", { name: "Add Text", exact: true }).waitFor();
  if (!(await text.count())) await page.getByRole("button", { name: "Add Text", exact: true }).click();
  await text.fill("Oats");
  await page.getByRole("button", { name: "System print / PNG" }).click();
  await page.getByLabel("Paper size").selectOption("40x12");
  await page.waitForFunction(() => document.querySelector('iframe[title="Label print sheet"]')?.contentDocument.images[0]?.naturalWidth === 320);
  const preview = page.getByAltText("System print preview");
  assert.equal(await preview.evaluate(img => img.naturalHeight), 96);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByText("Save PNG", { exact: true }).click()]);
  assert.match(download.suggestedFilename(), /[.]png$/);
  await page.keyboard.press("Escape");
  await page.evaluate(() => { window.model = "D30"; });
  await page.getByRole("button", { name: "Connect printer", exact: true }).first().click();
  await page.getByRole("menuitem", { name: /Phomemo D30/ }).click();
  await page.getByText(/12 mm printable band/).waitFor();
  await page.getByRole("button", { name: "Print 1", exact: true }).click();
  await page.waitForFunction(() => window.packets.at(-1)?.[1] === 100);
  const packets = await page.evaluate(() => window.packets);
  assert.deepEqual(packets[0].slice(0, 8), [27, 64, 29, 118, 48, 0, 12, 0]);
  assert.deepEqual(packets.at(-1), [27, 100, 0]);
  await page.getByText(/Sent 1 label/).first().waitFor();
}

async function offline(page) {
  await page.goto("/print");
  const row = page.getByRole("complementary").getByText(sku, { exact: true });
  await row.waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.reload();
  await row.waitFor();
  await page.context().setOffline(true);
  const response = await page.reload();
  assert.ok(response.fromServiceWorker() && response.ok());
  await page.getByLabel("Search labels").fill("NEW");
  await row.click();
  // Shown only once the label's own artwork and fonts have been found in the cache.
  await page.getByText("Network printing requires a connection.").waitFor();
}

let browser, page, server, exited;
const timer = setTimeout(() => { server?.kill("SIGKILL"); process.exitCode = 1; browser?.close(); }, 100_000);
try {
  const baseURL = await start();
  browser = await chromium.launch();
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 950 } });
  context.setDefaultTimeout(15_000);
  const printer = { sent: [], jammed: false };
  const errors = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith("/api/netprinters")) return route.continue();
    if (url.pathname === "/api/netprinters") return route.fulfill({ json: [{
      id: "fake", name: "Test Zebra", dpi: 203, headDots: 832, language: "zpl", thermal: "direct",
    }] });
    if (url.pathname.endsWith("/print")) {
      printer.sent.push(route.request().postData());
      if (printer.sent.length === 1) printer.jammed = true;
      return route.fulfill({ json: {} });
    }
    const jam = printer.jammed;
    return route.fulfill({ json: { reachable: true, paperOut: jam, problem: jam ? "Simulated jam" : undefined, remaining: jam ? 1 : 0, queued: 0 } });
  });
  page = await context.newPage();
  page.on("pageerror", (e) => { errors.push(e.message); console.error(e); });
  const isolated = await browser.newPage({ baseURL });
  isolated.setDefaultTimeout(12000);
  try { await handheld(isolated); }
  catch (error) { console.error(await isolated.locator("body").innerText()); throw error; }
  finally { await isolated.close(); }
  console.log("Handheld printing passed");
  const label = await editAndQueue(page);
  console.log("Dataset and queue passed");
  await jamAndResume(page, label, printer);
  console.log("Jam and resume passed");
  await offline(page);
  assert.deepEqual(errors, []);
  console.log("Browser checks passed");
} catch (error) {
  console.error(await page?.locator("body").innerText({ timeout: 1000 }).catch(() => ""));
  throw error;
} finally {
  clearTimeout(timer);
  await browser?.close();
  server?.kill();
  await exited;
  await rm(dir, { recursive: true, force: true });
}
