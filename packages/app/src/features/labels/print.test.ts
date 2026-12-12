import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import {
  ChunkedPrinter, canvasBitmap, countLabels, emptySnapshot, printerFor, setCanvasFactory, sizeById,
  type Library, type PrintJob, type PrintRunOptions, type RunControl, type Template,
} from "@labebal/core";
import { preparePages } from "./print-jobs";
import { verifyProof } from "./print-proof";
import { checkpoint, finishRun } from "./print-storage";
import { prepareHistory, recordHistory } from "./history-client";
import { printLabels, recoverHistory, type PrintContext } from "./print";
import { useRunStore } from "./print-recovery";
import { reserveCounters } from "../counters/api";
import { sendHistory } from "../pwa/history-queue";
import { promptDialog } from "../../components/dialogs";
import { NetworkZplPrinter } from "../netprinters/driver";
import type { NetPrinter } from "../netprinters/api";

vi.mock("../auth/session", () => ({ canPrint: () => true, getScope: () => "test" }));
vi.mock("./store", () => ({ queueSaved: async () => {} }));
vi.mock("./print-storage", () => ({
  beginRun: vi.fn(), checkpoint: vi.fn(), finishRun: vi.fn(),
  withRunLock: (_id: string, run: () => Promise<void>) => run(),
}));
vi.mock("../netprinters/transport", () => ({
  fetchNetStatus: async () => ({ reachable: true, remaining: 5, queued: 1 }),
  netModel: () => "test",
}));
vi.mock("../counters/api", () => ({ reserveCounters: vi.fn() }));
vi.mock("../pwa/history-queue", () => ({ sendHistory: vi.fn() }));
vi.mock("../../components/dialogs", () => ({ confirmDialog: async () => true, promptDialog: vi.fn() }));

// Reuse core's headless renderer without adding another native dependency.
const canvas = createRequire(import.meta.resolve("@labebal/core"))("@napi-rs/canvas");
afterEach(() => {
  setCanvasFactory(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const t: Template = {
  schema: 2, id: "t", name: "Test", design: { w: 39, h: 11 },
  fields: [{ key: "lot", label: "Lot", type: "text" }, { key: "number", label: "Number", type: "text" }],
  rules: { mode: "first", rules: [
    { id: "number", when: { column: "number", op: "isEmpty" }, then: { values: { number: "{{counter:box}}" } } },
  ] },
  root: { id: "root", type: "frame", layout: "free", w: { kind: "fill" }, h: { kind: "fill" }, children: [
    { id: "serial", type: "text", text: "{{lot}} {{number}}", font: "sans-serif", sizePt: 14,
      color: "black", w: { kind: "fill" }, h: { kind: "fill" } },
  ] },
};
const ctx: PrintContext = {
  printer: printerFor("N1"), size: sizeById("n1-14x40")!,
  settings: { printer: "N1", sizeId: "n1-14x40", material: "white", ribbon: "black", density: 2, invertAll: false, marginMm: 0.5 },
};

class TestPrinter extends ChunkedPrinter {
  pages: Uint8Array[] = [];
  jam = true;
  constructor() {
    super("test", "niimbot");
    this.state = { ...emptySnapshot(), connected: true, model: "N1" };
  }
  async connect() {}
  async disconnect() {}
  protected async printChunk(chunk: PrintJob[], _opts: PrintRunOptions, report: (n: number) => void, control: RunControl) {
    this.pages.push(...chunk.map((p) => canvasBitmap(p.canvas).dots));
    control.sentInChunk = countLabels(chunk);
    if (this.jam && this.pages.length > 1) throw new Error("jam");
    report(countLabels(chunk));
  }
}

it("keeps the serial ledger and original dots through a proof, timeout, deleted source and replay", async () => {
  setCanvasFactory((w, h) => canvas.createCanvas(w, h));
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => Object.assign(await canvas.loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} }));
  vi.mocked(promptDialog).mockResolvedValue("");
  vi.mocked(reserveCounters).mockResolvedValue([{ counter: "box", key: "", from: 41, to: 43 }]);
  const connection = new TestPrinter();
  const label = { id: "sku", name: "SKU", templateId: "t", values: { lot: "old" } };
  const lib: Library = { version: 2, labels: [label], templates: [t] };
  await expect(printLabels(lib, [{ label, qty: 3 }], ctx, { connection, printValues: { t: { lot: "new" } } })).rejects.toMatchObject({
    outcome: { printed: 1, uncertain: 2, unsent: 0 },
  });
  const run = useRunStore.getState().stopped[0];
  expect(run.plan.pages.map((p) => p.numbers?.box.n)).toEqual([41, 42, 43]);
  expect(run.plan.pages.map((p) => p.values?.lot)).toEqual(["new", "new", "new"]);
  expect(run.plan.pages.map((p) => p.labelId)).toEqual(["sku", "sku", "sku"]);
  expect(vi.mocked(sendHistory).mock.calls[0][0].items).toMatchObject([
    { qty: 1, values: { number: "41" } },
    { qty: 0, uncertain: true, values: { number: "42" } },
    { qty: 0, uncertain: true, values: { number: "43" } },
  ]);
  const pending = vi.mocked(checkpoint).mock.calls.find(([, , o]) => o.handoff);
  expect(pending?.[2]).toMatchObject({ status: "failed", printed: 1, uncertain: 2 });
  const event = vi.mocked(sendHistory).mock.calls[0][0];
  expect(pending?.[2].handoff?.batches[0].eventId).toBe(event.eventId);
  const original = connection.pages.slice();
  lib.labels = [];
  lib.templates = [];
  connection.jam = false;
  await printLabels(lib, [], ctx, { connection, startAt: 2, plan: run.plan, previous: run.outcome });
  expect(connection.pages.slice(3)).toEqual(original.slice(1));
  const retry = vi.mocked(sendHistory).mock.calls[1][0];
  expect(retry.eventId).not.toEqual(event.eventId);
  expect(retry.outcome).not.toMatchObject({ attemptId: run.outcome.attemptId });
  await printLabels(lib, [], ctx, { connection, plan: { ...run.plan, jobId: "new" }, source: "reprint:test" });
  expect(connection.pages.slice(5)).toEqual(original);
  expect(reserveCounters).toHaveBeenCalledTimes(1);
});

it("keeps a timed-out ZPL batch uncertain and never starts the next chunk", async () => {
  vi.useFakeTimers();
  const post = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", post);
  const printer = new NetworkZplPrinter("test", { id: "test", dpi: 203 } as NetPrinter);
  await printer.connect();
  const print = printer.print([{ name: "SKU", qty: 7, canvas: canvas.createCanvas(16, 16) }], { density: 1, direction: "top" });
  await vi.advanceTimersByTimeAsync(65_000);
  expect(await print).toMatchObject({ status: "failed", printed: 0, uncertain: 5, unsent: 2 });
  expect(post).toHaveBeenCalledTimes(1);
});


it("proof checks the original QR, preserving existing lots in collated output", async () => {
  setCanvasFactory((w, h) => canvas.createCanvas(w, h));
  const qr: Template = {
    ...t, rules: undefined, root: { ...t.root, children: [
      { id: "qr", type: "code", format: "qrcode", value: "{{labelUrl}}", color: "black", w: { kind: "fill" }, h: { kind: "fill" } },
    ] },
  };
  const labels = ["A", ""].map((lot) => ({ id: "sku", name: "SKU", templateId: "t", values: { lot } }));
  const plan = await preparePages({ version: 2, templates: [qr], labels }, labels.map((label) => ({ label, qty: 2 })), ctx, {
    collation: "collated", printValues: { t: { lot: "B" } }, fillMissing: { t: ["lot"] },
  });
  expect(plan.pages.map((p) => p.values?.lot)).toEqual(["A", "B", "A", "B"]);
  expect(plan.pages[0].codes).toEqual(["/l/sku"]);
  vi.mocked(promptDialog).mockResolvedValueOnce("/l/sku%230").mockResolvedValueOnce("/l/sku");
  const mismatch = vi.fn();
  expect(await verifyProof(plan, mismatch)).toBe(true);
  expect(mismatch).toHaveBeenCalledTimes(1);
});

it("recovers after a history commit without repeating device I/O or changing the ledger event", async () => {
  setCanvasFactory((w, h) => canvas.createCanvas(w, h));
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => Object.assign(await canvas.loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} }));
  const connection = new TestPrinter();
  connection.jam = false;
  const label = { id: "sku", name: "SKU", templateId: "t", values: { lot: "lot", number: "1" } };
  const lib: Library = { version: 2, labels: [label], templates: [{ ...t, rules: undefined }] };
  vi.mocked(finishRun).mockRejectedValueOnce(new Error("tab closed after upload"));
  await expect(printLabels(lib, [{ label, qty: 1 }], ctx, { connection })).rejects.toThrow("tab closed");
  const run = structuredClone(useRunStore.getState().stopped[0]);
  expect(run.outcome).toMatchObject({ status: "done", printed: 1, uncertain: 0 });
  const save = vi.mocked(checkpoint);
  expect(save.mock.calls.at(-1)?.[2]).toEqual(run.outcome);
  expect(save.mock.invocationCallOrder.at(-1)).toBeLessThan(vi.mocked(sendHistory).mock.invocationCallOrder[0]);
  await expect(printLabels(lib, [], ctx, { connection, plan: run.plan, previous: run.outcome, startAt: 1 })).rejects.toThrow("Save the previous history");
  await recoverHistory(run);
  expect(connection.pages).toHaveLength(1);
  const calls = vi.mocked(sendHistory).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[0][0].eventId).toBeTruthy();
  expect(calls[1][0]).toEqual(calls[0][0]);
  expect(useRunStore.getState().stopped.some((r) => r.id === run.id)).toBe(false);

  const plan = { ...run.plan, pages: Array(5001).fill(run.plan.pages[0]) };
  const outcome = { ...run.outcome, total: 5001, printed: 5001 };
  outcome.handoff = prepareHistory(plan, outcome);
  const batches = outcome.handoff.batches;
  expect(batches.length).toBeGreaterThan(1);
  expect(batches[0].start).toBe(0);
  expect(batches.at(-1)?.end).toBe(5001);
  for (let i = 1; i < batches.length; i++) expect(batches[i].start).toBe(batches[i - 1].end);
  await recordHistory(plan, ctx, "label", outcome, "test");
  await recordHistory(plan, ctx, "label", structuredClone(outcome), "test");
  const ids = calls.slice(2).map(([body]) => body.eventId);
  expect(new Set(ids).size).toBe(batches.length);
  expect(ids.slice(0, batches.length)).toEqual(ids.slice(batches.length));
});
