import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  PrinterConnection, assetRequest, clearArtwork, disconnectedSnapshot, iconStatus, preloadAssets, setCanvasFactory,
  setExtraPrinters, setIconSource, setTransientAssets,
} from "@labebal/core";
import { NetworkZplPrinter } from "../netprinters/driver";
import type { StationView } from "./model";
import { applyView, planTile } from "./print-plan";
import { sendTap } from "./print-tap";

const canvas = createRequire(import.meta.resolve("@labebal/core"))("@napi-rs/canvas");
beforeEach(() => {
  setCanvasFactory((w, h) => canvas.createCanvas(w, h));
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => Object.assign(await canvas.loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} }));
});
afterEach(() => {
  setCanvasFactory(null);
  setExtraPrinters([]);
  vi.unstubAllGlobals();
});

const view: StationView = {
  version: "revision", session: "session", artwork: "art", publicUrl: null, shared: [], calibrations: [],
  station: { id: "desk", boardId: "board", name: "Desk", printerId: "device", enabled: true, revision: "1", columns: 1, refresh: 0 },
  board: { id: "board", name: "Board", notes: "", tiles: [{ labelId: "sku", sizeId: "zpl-in-2x1", qty: 7 }] },
  np: { id: "device", name: "Device", host: "", port: 9100, language: "zpl", model: "", dpi: 203, headDots: 832,
    thermal: "both", updatedAt: "", updatedBy: "" },
  library: {
    version: 2, labels: [{ id: "sku", name: "SKU", templateId: "t", values: {} }],
    templates: [{ id: "t", name: "Test", schema: 2, design: { w: 50, h: 24 }, fields: [],
      root: { id: "root", type: "frame", layout: "row", w: { kind: "fill" }, h: { kind: "fill" }, children: [
        { id: "text", type: "text", text: "SKU", font: "sans-serif", sizePt: 14, color: "black", w: { kind: "fill" }, h: { kind: "fill" } },
      ] },
    }],
  },
};

it("discards pending artwork from a previous station snapshot", async () => {
  const icon = "custom:previous";
  const t = structuredClone(view.library.templates[0]);
  t.root.children = [{ type: "icon", icon, id: "image", color: "black", w: { kind: "fill" }, h: { kind: "fill" } }];
  let resolve!: (svg: string) => void;
  const previous = new Promise<string>((done) => { resolve = done; });
  setIconSource(() => previous);
  setTransientAssets(true);
  try {
    expect(assetRequest()?.cache).toBe("no-store");
    const pending = preloadAssets(t);
    expect(iconStatus(icon)).toBe("loading");
    clearArtwork();
    resolve('<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>');
    await pending;
    expect(iconStatus(icon)).toBe("missing");
    await preloadAssets(t);
    expect(iconStatus(icon)).toBe("loaded");
    clearArtwork();
    expect(iconStatus(icon)).toBe("missing");
  } finally {
    setIconSource(null);
    setTransientAssets(false);
  }
  expect(assetRequest()).toBeUndefined();
});

it("rejects stale taps and accounts for a lost relay response once, even beyond a normal printer chunk", async () => {
  const posts: string[] = [];
  let stale = true;
  let claim = "";
  const records: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path.endsWith("/status")) return Response.json({ reachable: true, remaining: 0, queued: 0 });
    posts.push(path);
    if (path.endsWith("/send")) {
      records.push(init.headers, init.body);
      throw new Error("Lost acknowledgement");
    }
    const body = JSON.parse(String(init.body));
    if (path.endsWith("/tap")) {
      claim = body.eventId;
      return stale ? Response.json({ error: "Board changed" }, { status: 409 }) : Response.json({ ok: true, operator: null });
    }
    records.push(body);
    return Response.json({ ok: true, id: "h-event-" + body.eventId });
  });
  const config = applyView(view);
  const printer = new NetworkZplPrinter("station", view.np!);
  await printer.connect();
  const tile = planTile(config, printer.getSnapshot(), 0);
  const page = await tile.render();
  await expect(sendTap(view, 0, tile, page, printer)).rejects.toThrow("Board changed");
  expect(posts).toEqual(["/api/stations/desk/tap"]);
  stale = false;
  await expect(sendTap(view, 0, tile, page, printer)).rejects.toThrow("0 of 7 confirmed");
  expect(posts.slice(1)).toEqual(["/api/stations/desk/tap", "/api/stations/desk/send", "/api/stations/desk/finish", "/api/history"]);
  expect(records[0]).toMatchObject({ "x-station-event": claim, "x-station-version": view.version });
  expect(records[1]).toContain("^PQ7,");
  expect(records[2]).toMatchObject({ eventId: claim, status: "uncertain", printed: 0 });
  expect(records[3]).toMatchObject({ operator: null, outcome: { jobId: claim, uncertain: 7, printed: 0 },
    items: Array.from({ length: 7 }, () => ({ qty: 0, uncertain: true, dots: page.dots })) });
});

it("charges the original roll and operator only for confirmed copies on a local station", async () => {
  const station = { ...view.station, printerId: "local" };
  const board = { ...view.board, tiles: [{ labelId: "sku", sizeId: "m2-50x30", qty: 7 }] };
  const local = { ...view, station, board, np: null };
  const printer = new PrinterConnection("station");
  const roll = { barcode: "sku", serial: "test", total: 100, used: 0, type: 1 };
  const snapshot = { ...disconnectedSnapshot("station"), connected: true, model: "M2_H", roll };
  vi.spyOn(printer, "getSnapshot").mockReturnValue(snapshot);
  const print = vi.spyOn(printer, "print").mockResolvedValue({ status: "failed", total: 7, printed: 2, uncertain: 1 });
  const records = new Map<string, unknown>();
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const data = JSON.parse(String(init.body));
    records.set(path, data);
    return Response.json({ ok: true, operator: "operator", denied: [], id: "h-event-" + data.eventId });
  });
  const tile = planTile(applyView(local), snapshot, 0);
  await expect(sendTap(local, 0, tile, undefined, printer)).rejects.toThrow("2 of 7 confirmed");
  expect(print).toHaveBeenCalledTimes(1);
  expect(records.get("/api/settings")).toMatchObject({ operator: "operator", ops: [{ key: "usage:roll:test", n: 2 }] });
  expect(records.get("/api/history")).toMatchObject({ operator: "operator", outcome: { printed: 2, uncertain: 1, unsent: 4 } });
  expect(records.get("/api/stations/desk/finish")).toMatchObject({ status: "uncertain", printed: 2 });
});
