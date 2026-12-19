import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { DisconnectEvent, NiimbotAbstractClient, NiimbotPacket } from "@mmote/niimbluelib";
import { PrinterConnection, PrinterRegistry, type PrintJob } from "../src/printer";
import type { RunResult } from "../src/print-plan";

/** What the real N1 does with a page sent with a quantity above 1: it prints one copy. */
const COPIES_PRINTED_PER_TASK = 1;

/** Request codes (niimbluelib RequestCommandId) the simulated printer answers. */
const CMD = { start: 0x01, pageStart: 0x03, size: 0x13, quantity: 0x15, rfid: 0x1a, ribbon: 0x1c, clear: 0x20, density: 0x21, labelType: 0x23, info: 0x40, paper: 0x59, status: 0xa3, ping: 0xdc, pageEnd: 0xe3, end: 0xf3 };

interface SimOptions {
  /** Time to print one copy. */
  labelMs?: number;
  /** Print task (0-based) that answers but never advances / stops answering / reports an error. */
  stallOn?: number;
  silentOn?: number;
  errorOn?: number;
  /** How often each print task refuses PrintEnd. */
  refuseEnd?: number;
}

/** The real niimbluelib client and protocol talking to a simulated N1. */
class SimClient extends NiimbotAbstractClient {
  tasks: { labelType: number; copies: number }[] = [];
  /** What the printer saw, in order (status requests and image rows left out). */
  seen: string[] = [];
  private open = true;
  private labelType = 0;
  private startedAt: number | null = null;
  private refusals = 0;

  constructor(private sim: SimOptions = {}) {
    super();
    this.printerInfo.modelId = 3586;
    this.setPacketInterval(0);
    this.startHeartbeat();
  }
  async connect() {
    return { result: 1 } as never;
  }
  async disconnect() {
    this.drop();
  }
  drop() {
    if (!this.open) return;
    this.open = false;
    this.emit("disconnect", new DisconnectEvent());
  }
  isConnected() {
    return this.open;
  }
  getType() {
    return "virtual" as const;
  }
  async sendRaw(bytes: Uint8Array) {
    if (!this.open) throw new Error("Channel is closed");
    const reply = this.answer(bytes[2], bytes.slice(4, 4 + bytes[3]));
    if (reply) setTimeout(() => this.open && this.processRawPacket(new NiimbotPacket(reply[0], reply[1]).toBytes()), 5);
  }

  private answer(cmd: number, data: Uint8Array): [number, number[]] | null {
    const { labelMs = 1000, stallOn, silentOn, errorOn, refuseEnd = 0 } = this.sim;
    const index = this.tasks.length - 1;
    const task = this.tasks[index];
    const page = this.startedAt === null ? 0 : stallOn === index ? 0 : Math.min(task.copies, COPIES_PRINTED_PER_TASK, Math.floor((Date.now() - this.startedAt) / labelMs));
    if (silentOn === index && this.startedAt !== null) return null;
    switch (cmd) {
      case CMD.labelType:
        this.labelType = data[0];
        return [0x33, [1]];
      case CMD.density:
        return [0x31, [1]];
      case CMD.start:
        this.seen.push("start");
        this.tasks.push({ labelType: this.labelType, copies: 0 });
        this.startedAt = null;
        this.refusals = refuseEnd;
        return [0x02, [1]];
      case CMD.clear:
        return [0x30, [1]];
      case CMD.pageStart:
        return [0x04, [1]];
      case CMD.size:
        if (data.length === 6) task.copies += data[5];
        return [0x14, [1]];
      case CMD.quantity:
        task.copies += data[1];
        return [0x16, [1]];
      case CMD.pageEnd:
        this.seen.push("page");
        this.startedAt = Date.now();
        return [0xe4, [1]];
      case CMD.status:
        if (errorOn === index) return [0xdb, [3]];
        return [0xb3, page === task.copies ? [0, page, 100, 100] : [0, page, 40, 0]];
      case CMD.end: {
        const ok = (this.startedAt === null || page === task.copies) && this.refusals-- <= 0;
        this.seen.push(ok ? "end" : "end refused");
        return [0xf4, [ok ? 1 : 0]];
      }
      case CMD.ping:
        this.seen.push("ping");
        return [0xdd, [0, 0, 0, 0, 0, 0, 0, 0, 1, 80]];
      case CMD.rfid:
        this.seen.push("rfid");
        return [0x1b, [1, 2, 3, 4, 5, 6, 7, 8, 1, 65, 1, 66, 0, 200, 0, 9, 1]];
      case CMD.ribbon:
        return [0x1d, [0]];
      case CMD.paper:
        return [0x00, [1]];
      default:
        return null;
    }
  }
}

const canvas = () => createCanvas(16, 16) as unknown as HTMLCanvasElement;
const jobs = (a = 3, b = 4): PrintJob[] => [
  { canvas: canvas(), qty: a, name: "A" },
  { canvas: canvas(), qty: b, name: "B" },
];
const options = { density: 2, direction: "left" as const };

function connected(sim?: SimOptions) {
  const client = new SimClient(sim);
  const printer = new PrinterConnection();
  printer.attachClient(client);
  return { client, printer };
}

/** Run until the print settles; returns the result and the (simulated) time it took. */
async function settle(print: Promise<RunResult>) {
  const from = Date.now();
  let took = -1;
  const done = print.finally(() => (took = Date.now() - from));
  while (took < 0 && Date.now() - from < 600_000) await vi.advanceTimersByTimeAsync(50);
  if (took < 0) throw new Error("the run never ended");
  return { result: await done, took };
}

describe("PrinterConnection.print", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sends every copy as its own task, whatever the chunk size, with the given label type and print task", async () => {
    const { client, printer } = connected();
    const { result } = await settle(printer.print(jobs(3, 7), { ...options, labelType: 5, printTask: "D110", chunkSize: 5 }));
    expect(result).toEqual({ status: "done", printed: 10, total: 10 });
    expect(client.tasks).toEqual(Array.from({ length: 10 }, () => ({ labelType: 5, copies: 1 })));
    expect(printer.getSnapshot()).toMatchObject({ busy: false, progress: { done: 10, total: 10 } });
  });

  it("ends one label's task before the next starts, with no ping or tag read in between", async () => {
    const { client, printer } = connected({ labelMs: 5000, refuseEnd: 2 });
    const chunks: number[][] = [];
    const { result } = await settle(printer.print(jobs(1, 1), { ...options, beforeChunk: async (confirmed, count) => void chunks.push([confirmed, count]) }));
    expect(result).toEqual({ status: "done", printed: 2, total: 2 });
    expect(chunks).toEqual([[0, 1], [1, 1]]);
    const label = ["start", "page", "end refused", "end refused", "end"];
    expect(client.seen).toEqual([...label, ...label, "rfid"]);
    expect(client.tasks[0].labelType).toBe(1); // default: with gaps
    expect(printer.getSnapshot()).toMatchObject({ busy: false, roll: { barcode: "A", used: 9 } });

    await vi.advanceTimersByTimeAsync(4100);
    expect(client.seen.filter((s) => s === "ping")).toHaveLength(2);
    expect(client.getHeartbeatMaxFails()).toBe(5);
    expect(client.isFetchRfidOnPrintEnd()).toBe(true);
  });

  it("prints 2 copies of one label as two tasks in a row (the N1 ignores a quantity of 2)", async () => {
    const { client, printer } = connected();
    const asked: number[][] = [];
    const { result } = await settle(printer.print([{ canvas: canvas(), qty: 2, name: "A" }], { ...options, chunkSize: 10, beforeChunk: async (confirmed, count) => void asked.push([confirmed, count]) }));
    expect(result).toEqual({ status: "done", printed: 2, total: 2 });
    expect(asked).toEqual([[0, 1], [1, 1]]);
    expect(client.tasks.map((t) => t.copies)).toEqual([1, 1]);
    const label = ["start", "page", "end"];
    expect(client.seen).toEqual([...label, ...label, "rfid"]);
  });

  it("decodes a lazily loaded image once for all its copies", async () => {
    const { client, printer } = connected();
    const load = vi.fn(async () => canvas());
    const { result } = await settle(printer.print([{ load, qty: 3, name: "A" }], options));
    expect(result).toEqual({ status: "done", printed: 3, total: 3 });
    expect(client.tasks).toHaveLength(3);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("allows a run longer than the stall limit as long as every label comes out", async () => {
    const { printer } = connected({ labelMs: 15_000 });
    const { result, took } = await settle(printer.print(jobs(4, 1), options));
    expect(result.status).toBe("done");
    expect(took).toBeGreaterThan(75_000);
  });

  it.each([["answers without advancing", { stallOn: 1 }], ["stops answering", { silentOn: 1 }]])("stops with a clear error when label 2 %s", async (_, sim) => {
    const { client, printer } = connected(sim);
    const { result, took } = await settle(printer.print([...jobs(1, 1), { canvas: canvas(), qty: 2, name: "C" }], options));
    const error = 'The printer stopped responding while printing "B". Check the label, then continue.';
    expect(result).toEqual({ status: "failed", printed: 1, uncertain: 1, unsent: 2, total: 4, error });
    expect(took).toBeLessThan(30_000);
    expect(client.tasks).toHaveLength(2);
    expect(printer.getSnapshot()).toMatchObject({ connected: true, busy: false, error });
    client.stopHeartbeat();
    await vi.advanceTimersByTimeAsync(5000); // a ping may be under way
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops at once on an error the printer reports, and resumes from there", async () => {
    const { printer } = connected({ errorOn: 3 });
    const { result, took } = await settle(printer.print(jobs(3, 1), options));
    expect(result).toMatchObject({ status: "failed", printed: 3, uncertain: 1, unsent: 0, error: expect.stringContaining("Print error 3") });
    expect(took).toBeLessThan(10_000);

    const again = connected();
    const { result: rest } = await settle(again.printer.print(jobs(3, 1), { ...options, skip: result.printed }));
    expect(rest).toEqual({ status: "done", printed: 1, total: 1 });
    expect(again.client.tasks.map((t) => t.copies)).toEqual([1]);
  });

  it("ends promptly when the link drops while printing", async () => {
    const { client, printer } = connected({ labelMs: 3000 });
    const print = printer.print(jobs(1, 1), options);
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.seen.filter((s) => s === "page")).toHaveLength(2);
    client.drop();
    const { result, took } = await settle(print);
    const error = 'The printer disconnected while printing "B". Check the label, reconnect, then continue.';
    expect(result).toEqual({ status: "failed", printed: 1, uncertain: 1, unsent: 0, total: 2, error });
    expect(took).toBeLessThan(500);
    expect(printer.getSnapshot()).toMatchObject({ connected: false, busy: false, error });
    await vi.advanceTimersByTimeAsync(5000);
    expect(vi.getTimerCount()).toBe(0); // and no heartbeat on a dead link
  });

  it("ends a paused run when the link drops, with the next label unsent", async () => {
    const { client, printer } = connected();
    const print = printer.print(jobs(1, 1), options);
    printer.pause();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.tasks).toHaveLength(1);
    client.drop();
    const { result } = await settle(print);
    expect(result).toEqual({ status: "failed", printed: 1, uncertain: 0, unsent: 1, total: 2, error: 'The printer disconnected before "B" was sent. Reconnect, then continue.' });
  });

  it("keeps a printed label printed when the printer won't end its task, but sends nothing more", async () => {
    const { client, printer } = connected({ refuseEnd: 1000 });
    expect((await settle(printer.print(jobs(1, 1), options))).result).toMatchObject({ status: "failed", printed: 1, uncertain: 0, unsent: 1, error: expect.stringContaining('"B" was not sent') });
    expect(client.tasks).toHaveLength(1);
    expect((await settle(printer.print(jobs(1, 0), options))).result).toEqual({ status: "done", printed: 1, total: 1 });
  });

  it("cancels during a label", async () => {
    const { client, printer } = connected({ labelMs: 4000 });
    const print = printer.print(jobs(1, 1), options);
    await vi.advanceTimersByTimeAsync(1000);
    printer.cancel();
    expect((await settle(print)).result).toEqual({ status: "cancelled", printed: 0, uncertain: 1, unsent: 1, total: 2 });
    expect(client.seen.at(-1)).toBe("rfid");
    expect(printer.getSnapshot().busy).toBe(false);
  });
});

describe("PrinterRegistry", () => {
  it("keeps a primary printer and adds / removes others", async () => {
    const reg = new PrinterRegistry();
    const first = reg.getSnapshot();
    expect(first).toHaveLength(1);
    const extra = reg.add();
    expect(reg.getSnapshot()).toHaveLength(2);
    expect(reg.getSnapshot()).not.toBe(first);
    expect(reg.get(extra.id)).toBe(extra);
    await reg.remove(extra.id);
    await reg.remove(reg.primary.id);
    expect(reg.list()).toHaveLength(1);
  });
});

import { liveFromHeartbeat } from "../src/printer";

describe("heartbeat lid flag", () => {
  it("is reversed on the N1 (verified on hardware) and passed through elsewhere", () => {
    expect(liveFromHeartbeat({ lidClosed: false }, "N1")?.lidClosed).toBe(true);
    expect(liveFromHeartbeat({ lidClosed: true }, "N1")?.lidClosed).toBe(false);
    expect(liveFromHeartbeat({ lidClosed: true }, "M2_H")?.lidClosed).toBe(true);
    expect(liveFromHeartbeat({ batteryPercents: 50 }, "N1")?.lidClosed).toBeUndefined();
  });
});
