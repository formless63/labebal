// Run after pnpm --filter docs build. Serve only the static Pages artifact.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => {
    console.error(error);
    errors.push(error.message);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text());
  });
  const base = "https://formless63.github.io/labebal/";
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(base)) return route.abort();
    const name = url.slice(base.length).split("?")[0] || "index.html";
    const path = fileURLToPath(new URL("../.vitepress/dist/" + name, import.meta.url));
    await route.fulfill({ path: name.includes(".") ? path : path + ".html" });
  });
  // Exercise the real Web Bluetooth picker, transport and raster code against a fake GATT peripheral.
  await page.addInitScript(() => {
    window.packets = [];
    const writer = {
      async writeValueWithResponse(bytes) {
        if (window.failWrite && bytes.length > 10) throw Error("Transfer interrupted");
        window.packets.push([...bytes]);
      },
    };
    const service = { getCharacteristic: async (id) => (id === 0xff02 ? writer : null) };
    const server = { getPrimaryService: async (id) => (id === 0xff00 ? service : null) };
    Object.defineProperty(navigator, "bluetooth", {
      value: {
        async requestDevice({ filters, optionalServices }) {
          const name = window.model + "-1234";
          if (!filters.some((f) => name.startsWith(f.namePrefix)) || !optionalServices.includes(0xff00))
            throw Error("Printer excluded by picker");
          return Object.assign(new EventTarget(), {
            name,
            gatt: { connect: async () => server, disconnect() {} },
          });
        },
      },
    });
  });
  await page.goto(base);
  const preview = page.getByAltText("Label preview");
  await preview.waitFor().catch(async (e) => {
    console.log(await page.locator("body").innerText());
    throw e;
  });
  const original = await preview.getAttribute("src");
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 850 });
    if (process.env.CAPTURE) await page.screenshot({ path: `/tmp/maker-${width}.png`, fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.getByLabel("Label text").fill("Pantry");
  assert.notEqual(await preview.getAttribute("src"), original);
  await page.getByText("QR code", { exact: true }).click();
  await page.getByLabel("Text or URL").fill("https://example.com");
  await preview.waitFor();
  await page.getByText("Barcode", { exact: true }).click();
  await page.getByLabel("Barcode value").fill("ABC123");
  await preview.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByText("Save PNG").click()]);
  assert.equal(download.suggestedFilename(), "label.png");
  const png = await readFile(await download.path());
  assert.equal(png.readUInt32BE(16), 320);
  assert.equal(png.readUInt32BE(20), 112);
  await page.getByLabel("More copies").click();
  const pdf = await page.pdf({ preferCSSPageSize: true });
  assert.equal(pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length, 2);
  const box = pdf.toString("latin1").match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(box && Math.abs((+box[1] * 25.4) / 72 - 40) < 0.5 && Math.abs((+box[2] * 25.4) / 72 - 14) < 0.5);
  await page.getByLabel("Label size").selectOption("custom");
  await page.getByLabel("Width (mm)").fill("0");
  assert.ok(await page.getByText("Print 2 labels").isDisabled());
  await page.getByText("Connect printer").click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  const stock = page.getByLabel("Label size");
  await stock.selectOption("30x15");
  for (const model of ["D30", "Q30"]) {
    await page.evaluate((model) => {
      window.model = model;
      window.packets = [];
    }, model);
    await page.getByText("Connect printer").click();
    await page.getByText("Pair Phomemo via Bluetooth").click();
    await page.getByText("Phomemo " + model, { exact: true }).waitFor();
    assert.equal(await stock.inputValue(), "30x15");
    assert.equal(await stock.locator('option[value="50x25"]').count(), 0);
    await page.getByText("240 × 96 dots").waitFor();
    await page.getByText("Print 2 labels").click();
    await page.locator("section").getByText(/2 of 2 sent/).waitFor();
    const packets = await page.evaluate(() => window.packets);
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(packets.shift(), [27, 64, 29, 118, 48, 0, 12, 0, 240, 0]);
      assert.equal(packets.splice(0, 23).flat().length, 240 * 12);
      assert.deepEqual(packets.shift(), [27, 100, 0]);
    }
    assert.equal(packets.length, 0);
    if (model === "Q30") {
      await page.evaluate(() => {
        window.failWrite = true;
      });
      await page.getByText("Print 2 labels").click();
      await page.locator("section").getByText(/Check the printer before retrying/).waitFor();
    } else {
      await page.getByText("Phomemo D30", { exact: true }).click();
      await page.getByText("Disconnect", { exact: true }).click();
      await page.keyboard.press("Escape");
    }
    await page.getByText("Connect printer").waitFor();
    assert.equal(await stock.inputValue(), "30x15");
  }
  await page.getByText("Docs", { exact: true }).click();
  await page.getByText("Get started", { exact: true }).first().waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
