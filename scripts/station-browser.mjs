// Run after pnpm build. The only print target is our own TCP listener.
// Verify the station doesn't persist operator data or replay physical work.
import assert from "node:assert/strict";
import { checkAutomation } from "./automation-browser.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { lookup } from "node:dns/promises";
import { basename, join } from "node:path";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import example from "../packages/app/packs/examples/templates/demo-icons-codes-images.json" with { type: "json" };

const dir = await mkdtemp(join(tmpdir(), "station-browser-"));
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const proof = fileURLToPath(new URL("../.data/station-browser/", import.meta.url));
const { address: host } = await lookup("localhost", { family: 4 });
assert.match(host, /^127\./);
const jobs = [];
let browser, server, exited, page;
let jam = false;
const printer = createServer((socket) => {
  let body = "", firstByte;
  socket.on("data", (chunk) => {
    firstByte ??= Date.now();
    body += chunk.toString("latin1");
    if (body === "~HS") {
      const paperOut = jam && jobs.length >= 2;
      socket.end(`\x02030,${Number(paperOut)},0,1218,000,0,0,0,000,0,0,0\x03\r\n\x02000,0,0,0,0,2,6,0,00000000,1,000\x03\r\n\x02000,0\x03\r\n`);
    }
  });
  socket.on("end", () => {
    if (body && body !== "~HS") jobs.push({ firstByte, body });
  });
});

// Mirror the optimized standalone host in isolation, without checkout env files.
async function start() {
  const cwd = join(dir, "apps/web");
  await cp(join(web, ".next/standalone"), dir, {
    recursive: true, verbatimSymlinks: true, filter: (path) => !basename(path).startsWith(".env"),
  });
  for (const path of [".next/static", "public"]) await cp(join(web, path), join(cwd, path), { recursive: true });
  const listener = createServer().listen(0, host);
  await once(listener, "listening");
  const { port } = listener.address();
  await listener[Symbol.asyncDispose]();
  server = spawn(process.execPath, ["server.js"], {
    cwd,
    env: {
      PORT: String(port), HOSTNAME: host, NEXT_TELEMETRY_DISABLED: "1",
      LABEBAL_FILES_DIR: join(web, "../../packages/app"),
      LABEBAL_DATA_DIR: join(dir, "db"), LABEBAL_SCHEDULER: "off", LABEBAL_BACKUP_INTERVAL_HOURS: "0",
      LABEBAL_AUTH_HEADERS: "true", LABEBAL_ROLE_ADMIN: "user:admin", LABEBAL_ROLE_PRINTER: "user:operator",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  exited = once(server, "exit");
  const baseURL = `http://${host}:${port}`;
  for await (const line of createInterface({ input: server.stdout })) {
    if (line.includes(baseURL)) return baseURL;
  }
  throw new Error("Next exited during startup");
}

async function write(api, path, data, method = "POST") {
  const response = await api.fetch("/api/" + path, { method, data });
  assert.ok(response.ok(), `${method} ${path} (${response.status()}) ${(await response.text()).slice(0, 200)}`);
  return response.json();
}

// Only the icon and text slots are populated. An empty code would correctly block preflight.
const design = {
  ...example, id: "station-handling", name: "Handling",
  fields: example.fields.filter((f) => f.key !== "code" && f.key !== "image"),
  root: { ...example.root, children: example.root.children.filter((n) => n.type !== "code" && n.type !== "image") },
};
const labels = [
  ["Fragile", "glass", "Handle with care"],
  ["This side up", "arrows-up", "Keep upright"],
  ["Keep dry", "umbrella", "Protect from rain"],
  ["Inspect", "search", "Before packing"],
  ["Recycle", "recycle", "Paper and card"],
  ["Priority", "bolt", "Ship today"],
].map(([name, icon, detail], i) => ({
  id: "station-" + i, templateId: design.id, name, values: { title: name.toUpperCase(), icon, detail },
}));
const tiles = labels.map((label, i) => ({ labelId: label.id, qty: i === 4 ? 2 : 1, sizeId: "zpl-in-3x1" }));

async function setup(api) {
  assert.equal((await api.get("/api/ready", { timeout: 45000 })).status(), 204);
  await write(api, "templates/" + design.id, design, "PUT");
  for (const label of labels) await write(api, "labels/" + label.id, label, "PUT");
  await write(api, "boards", { id: "packing", name: "Handling", tiles });
  await write(api, "boards", { id: "inspection", name: "Inspection", tiles: [tiles[3]] });
  const np = await write(api, "netprinters", {
    name: "Shipping printer", host, port: printer.address().port, thermal: "direct", dpi: 203, headDots: 832,
  });
  return write(api, "stations", { name: "Packing bench", boardId: "packing", printerId: np.id, enabled: true, columns: 3 });
}

async function checkStorage() {
  const data = await page.evaluate(async () => ({
    local: Object.keys(localStorage), session: Object.keys(sessionStorage),
    databases: (await indexedDB.databases()).map((db) => db.name),
    caches: await caches.keys(), registrations: (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope),
  }));
  assert.deepEqual(data, { local: [], session: [], databases: [], caches: [], registrations: [] });
}

const ready = () => page.getByText("Ready", { exact: true }).waitFor();
const button = (name) => page.getByRole("button", { name: "Print " + name });
async function capture(width, height, colorScheme) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme });
  await page.waitForFunction(() => {
    const tiles = [...document.querySelectorAll('button[aria-label^="Print "]')];
    return tiles.length === 6 && tiles.every((t) => t.querySelector("canvas") && !t.disabled);
  });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: join(proof, `station-${width}-${colorScheme}.png`), animations: "disabled" });
}

async function run(admin, operator, initial) {
  const api = admin.request;
  const path = "stations/" + initial.id;
  const url = "/api/" + path;
  assert.equal((await operator.request.get("/api/stations")).status(), 403);
  const res = await page.goto("/station/" + initial.id);
  assert.match(res.headers()["cache-control"], /no-store/);
  await ready();
  console.log("Station ready");
  await capture(1024, 600, "light");
  await capture(390, 844, "light");
  await capture(800, 480, "dark");
  await checkStorage();
  const unchanged = await page.waitForResponse((r) => r.url().endsWith(url) && r.status() === 304);
  assert.match(unchanged.headers()["cache-control"], /no-store/);

  const target = button(labels[1].name);
  // Two raw taps at the same coordinates. Locator.tap() on the second would wait for re-enable.
  const { x, y, width, height } = await target.boundingBox();
  const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  const posted = page.waitForResponse((r) => r.url().endsWith("/api/history") && r.request().method() === "POST");
  const started = Date.now();
  await tap();
  await tap();
  const history = await posted;
  assert.equal(history.status(), 201);
  await ready();
  const after = await (await api.get("/api/history/" + (await history.json()).id)).json();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].body.match(/\^XA/g)?.length, 1);
  assert.match(jobs[0].body, /\^XA[\s\S]*\^GF[\s\S]*\^XZ/);
  assert.match(jobs[0].body, /\^PQ1,/);
  assert.equal(after.who, "operator");
  assert.equal(after.source, "station:" + initial.id);
  assert.equal(after.items.length, 1);
  assert.equal(after.items[0].labelId, labels[1].id);
  assert.equal(after.items[0].qty, 1);
  assert.equal(after.items[0].values.title, labels[1].values.title);
  assert.equal((await (await api.get("/api/history?source=station:")).json()).length, 1);
  assert.match(after.items[0].dots, /^data:image\/png;base64,/);
  console.log(`Two rapid taps, one print. Tap command to first TCP bytes: ${jobs[0].firstByte - started} ms`);
  await checkStorage();

  const getView = async () => (await operator.request.get(url)).json();
  const previous = await getView();
  const update = async (patch) => {
    const [{ revision, name, boardId, printerId, enabled, columns }] = await (await api.get("/api/stations")).json();
    return write(api, path, { revision, name, boardId, printerId, enabled, columns, ...patch }, "PUT");
  };
  await update({ boardId: "inspection" });
  await target.waitFor({ state: "detached" });
  assert.equal((await operator.request.post(url + "/tap", { data: { eventId: crypto.randomUUID(), version: previous.version, index: 0 } })).status(), 409);
  await write(api, "boards/inspection", { id: "inspection", name: "Inspection", tiles: [tiles[0]] }, "PUT");
  await button("Fragile").waitFor();
  await update({ enabled: false });
  await page.getByText(/Station paused/).waitFor();
  assert.equal(await button("Fragile").count(), 0);
  await update({ enabled: true });
  await ready();
  const reload = page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame());
  await update({ refresh: true });
  await reload;
  await ready();

  await operator.setOffline(true);
  await page.getByText(/Connection lost/).waitFor();
  assert.equal(await button("Fragile").count(), 0);
  await operator.setOffline(false);
  await ready();
  await operator.setExtraHTTPHeaders({});
  await page.getByText(/Sign in with printer access/).waitFor();
  assert.equal(await button("Fragile").count(), 0);
  await operator.setExtraHTTPHeaders({ "Remote-User": "operator" });
  await page.getByRole("button", { name: "Check now" }).click();
  await ready();
  assert.equal(jobs.length, 1);
  console.log("Assignment, stale tap, board edit, pause, resume, reload, offline and role change passed");

  // Lose confirmation after the TCP write. Only an administrator may clear the hold.
  jam = true;
  await button("Fragile").tap();
  await page.getByText(/Check the last print and resolve/).waitFor();
  assert.ok(await button("Fragile").isDisabled());
  assert.equal(jobs.length, 2);
  assert.notEqual(jobs[0].body, jobs[1].body);
  jam = false;
  const consolePage = await admin.newPage();
  await consolePage.goto("/stations");
  await consolePage.getByRole("button", { name: "Resolve print" }).click();
  await consolePage.getByRole("button", { name: "I checked the output" }).click();
  await page.bringToFront();
  await ready();
  await checkStorage();
  assert.equal(jobs.length, 2);
  await consolePage.bringToFront();
  await consolePage.reload();
  await consolePage.getByRole("button", { name: "Reload screen" }).waitFor();
  await consolePage.getByText("Online", { exact: true }).waitFor();
  await consolePage.screenshot({ path: join(proof, "stations-admin.png"), animations: "disabled" });
  console.log("Uncertain output resolved without replay. No station browser storage.");
  await checkAutomation({ admin, operator, page, jobs, stationId: initial.id, proof });
  await checkStorage();
  assert.equal(jobs.length, 4);
}

const timeout = setTimeout(() => { server?.kill("SIGKILL"); process.exitCode = 1; void browser?.close(); }, 210000);
try {
  await mkdir(proof, { recursive: true });
  printer.listen(0, host);
  await once(printer, "listening");
  const baseURL = await start();
  browser = await chromium.launch();
  const admin = await browser.newContext({ baseURL, extraHTTPHeaders: { "Remote-User": "admin" }, viewport: { width: 1280, height: 720 } });
  const operator = await browser.newContext({ baseURL, extraHTTPHeaders: { "Remote-User": "operator" }, hasTouch: true });
  const errors = [];
  for (const context of [admin, operator]) {
    context.setDefaultTimeout(15000);
    context.on("weberror", (event) => { errors.push(event.error().message); console.error(event.error()); });
  }
  page = await operator.newPage();
  await run(admin, operator, await setup(admin.request));
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(await page?.locator("body").innerText({ timeout: 1000 }).catch(() => ""));
  throw error;
} finally {
  clearTimeout(timeout);
  await browser?.close();
  server?.kill();
  await exited;
  await printer[Symbol.asyncDispose]();
  await rm(dir, { recursive: true, force: true });
}
