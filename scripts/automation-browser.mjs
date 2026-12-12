// Called only from the isolated station harness, using its synthetic TCP target.
import assert from "node:assert/strict";
import { join } from "node:path";

export async function checkAutomation({ admin, operator, page, jobs, stationId, proof }) {
  const path = "/api/automation";
  const started = jobs.length;
  const ui = await admin.newPage();
  const state = async () => (await admin.request.get(path)).json();
  const write = async (data) => {
    const response = await admin.request.post(path, { data });
    assert.ok(response.ok(), (await response.text()).slice(0, 200));
    return response.json();
  };
  const ready = () => page.getByText("Ready", { exact: true }).waitFor();
  const button = (name) => ui.getByRole("button", { name, exact: true });
  const waitFor = async (test, title) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      if (test(await state())) return;
      await new Promise((done) => setTimeout(done, 250));
    }
    throw new Error(title);
  };
  assert.equal((await operator.request.get(path)).status(), 403);
  const spec = {
    name: "Handling review", trigger: "manual", automatic: false, datasetId: "", key: "", stock: "",
    threshold: 0, every: 60, firstAt: new Date().toISOString(), routes: [{ stationId, index: 0, conditions: [] }],
  };
  assert.equal((await operator.request.post(path, { data: { action: "create", spec } })).status(), 403);
  const { id } = await write({ action: "create", spec });
  const rule = async () => (await state()).rules.find((r) => r.id === id);
  const command = async (action) => ({ action, id, revision: (await rule()).revision });
  assert.equal((await rule()).enabled, false);
  assert.equal((await state()).jobs.length, 0);
  await ui.goto("/automation");
  await button("Preview and enable").click();
  await button("Enable with confirmation").waitFor();
  assert.equal(jobs.length, started);
  await button("Enable with confirmation").click();
  await button("Run once").waitFor();
  await ui.screenshot({ path: join(proof, "automation-admin.png"), animations: "disabled" });

  await page.bringToFront();
  await ready();
  const review = { ...await command("run"), requestId: crypto.randomUUID() };
  await write(review);
  const request = page.getByRole("button", { name: "Print request", exact: true });
  await request.waitFor();
  assert.equal(jobs.length, started);
  // The matching tile itself must approve the request, not leave a second copy waiting.
  await page.getByRole("button", { name: /Print Fragile/ }).tap();
  await waitFor((s) => s.jobs.length === 1 && s.jobs[0].status === "sent", "Review print missing");
  await request.waitFor({ state: "detached" });
  await ready();
  assert.equal(jobs.length, started + 1);
  assert.equal((await admin.request.post(path, { data: review })).status(), 409);

  await write({ ...await command("edit"), spec: { ...spec, automatic: true } });
  await ui.bringToFront();
  await ui.reload();
  await button("Preview and enable").click();
  await button("Enable unattended printing").click();
  await button("Run once").waitFor();
  await page.bringToFront();
  await ready();
  const automatic = { ...await command("run"), requestId: crypto.randomUUID() };
  await write(automatic);
  await waitFor((s) => s.jobs.length === 2 && s.jobs.every((j) => j.status === "sent"), "Automatic print missing");
  await ready();
  assert.equal(jobs.length, started + 2);
  for (const job of jobs.slice(started)) assert.match(job.body, /\^PQ1,/);
  await page.reload();
  await ready();
  assert.equal((await admin.request.post(path, { data: automatic })).status(), 409);
  assert.equal((await (await operator.request.get("/api/stations/" + stationId)).json()).offer, undefined);
  await write(await command("pause"));
  assert.equal((await admin.request.post(path, { data: { ...await command("run"), requestId: crypto.randomUUID() } })).status(), 409);
  await page.reload();
  await ready();
  assert.equal(jobs.length, started + 2);
  await ui.close();
  console.log("Automation preview, review, unattended network dispatch, pause and no replay passed.");
}
