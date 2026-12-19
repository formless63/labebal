/**
 * Printer connections (Web Bluetooth / Web Serial) and printing via niimbluelib.
 * Framework-free: UI layers subscribe to state changes.
 *
 * - `PrinterConnection`: one printer. `print()` sends every copy as its own
 *   niimbluelib print task (the N1 prints one copy of a page sent with a
 *   quantity above 1), reports progress per label, and can be paused / resumed /
 *   cancelled between labels.
 * - `PrinterRegistry`: several printers connected at once (e.g. N1 + M2).
 */
import {
  ImageEncoder,
  LabelType,
  PageColorType,
  PrintError,
  instantiateClient,
  printTaskNames,
  type CombinedRfidInfo,
  type HeartbeatData,
  type NiimbotAbstractClient,
  type PrintProgressEvent,
  type PrintTaskName,
  type PrinterInfo,
} from "@mmote/niimbluelib";
import type { RollInfo } from "./media";
import type { RunControl } from "./print-plan";
import { ChunkedPrinter, emptySnapshot, untilAborted, type DeviceInfo, type LabelPrinter, type LiveStatus, type PrintJob, type PrintRunOptions, type PrinterSnapshot, type Transport } from "./printer-base";

export * from "./printer-base";
export type { PrintTaskName };
/** niimbluelib print task versions (different firmware generations speak different print protocols). */
export const PRINT_TASK_NAMES: readonly PrintTaskName[] = printTaskNames;

export const transportsSupported = () => ({
  bluetooth: typeof navigator !== "undefined" && "bluetooth" in navigator,
  serial: typeof navigator !== "undefined" && "serial" in navigator,
});

export const disconnectedSnapshot = emptySnapshot;

type Progress = Pick<PrintProgressEvent, "page" | "pagePrintProgress" | "pageFeedProgress">;

/** Labels done according to a niimbluelib progress event (a page counts once printed and fed). */
export const pagesDone = (e: Progress) =>
  Math.max(0, e.pagePrintProgress >= 100 && e.pageFeedProgress >= 100 ? e.page : e.page - 1);

/** A label fails after this long without any progress (restarted by every step forward). */
const STALL_LIMIT_MS = 20_000;
/** Pause between status requests, and between attempts to end a task. */
const POLL_MS = 200;
/** How long the printer may take to answer one request while it prints. */
const REPLY_LIMIT_MS = 3_000;
/** How long to wait for the printer to end a printed (or canceled) task, and one that already failed. */
const CLOSE_LIMIT_MS = 10_000;
const FAILED_CLOSE_LIMIT_MS = 5_000;
/** Reading the roll after a run. */
const ROLL_LIMIT_MS = 5_000;

/** Print tasks that report completion through the print status; the others bring their own way to wait. */
const STATUS_POLLED = new Set<PrintTaskName>(["B1", "D110", "D110M_V4", "H1S"]);

/** Resolve `p`, or undefined after `ms`. */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<undefined>((r) => (timer = setTimeout(r, ms, undefined)))]).finally(() => clearTimeout(timer));
}

/** A Niimbot printer over Web Bluetooth / Web Serial (niimbluelib). */
export class PrinterConnection extends ChunkedPrinter {
  private client: NiimbotAbstractClient | null = null;
  /** Each copy is its own print task: the next image is only sent once the previous label is out. */
  protected maxChunk = 1;
  /** Label whose print task the printer did not end in this run. */
  private unclosed: string | null = null;
  /** Undoes `beginRun`. */
  private restore: (() => Promise<void>) | null = null;

  constructor(id = "p1") {
    super(id, "niimbot");
  }

  /** Use an already-connected client (tests with a mocked / virtual client, custom transports). */
  attachClient(client: NiimbotAbstractClient) {
    this.client = client;
    this.watch(client);
    const meta = client.getModelMetadata();
    this.set({ connected: true, error: null, model: meta?.model ?? null, status: meta ? `Connected: ${meta.model}` : "Connected", printTask: client.getPrintTaskType() ?? null });
  }

  private watch(client: NiimbotAbstractClient) {
    client.on("disconnect", () => {
      if (this.client === client) this.gone();
    });
    // niimbluelib re-reads the tag on connect and when the lid / roll changes; `endRun` does after printing.
    client.on("rfidinfofetched", (e) => {
      // A read that failed after printing says nothing about the roll: keep the known one.
      if (this.client === client && (e.info.labelRfidInfo || !this.run)) this.set({ roll: rollFromRfid(e.info) });
    });
  }

  private gone() {
    this.run?.resume(); // a paused run has to wake up to end
    this.set({ connected: false, model: null, status: "Disconnected", roll: null, device: null, live: null, printTask: null });
  }

  async connect(transport: Transport = "bluetooth") {
    await this.disconnect();
    this.set({ error: null, status: "Connecting…" });
    const client = instantiateClient(transport);
    this.client = client;
    let deviceName = "";
    this.watch(client);
    client.on("heartbeat", (e) => this.set({ live: liveFromHeartbeat(e.data, client.getModelMetadata()?.model) }));
    client.on("printerinfofetched", () => {
      const meta = client.getModelMetadata();
      this.set({
        model: meta?.model ?? null,
        status: meta ? `Connected: ${meta.model}` : "Connected (unknown model)",
        device: deviceFromInfo(client.getPrinterInfo(), deviceName),
        printTask: client.getPrintTaskType() ?? null,
      });
    });
    try {
      const conn = await client.connect();
      deviceName = conn.deviceName ?? "";
      const meta = client.getModelMetadata();
      this.set({
        connected: true,
        model: meta?.model ?? null,
        status: meta ? `Connected: ${meta.model}` : "Connected",
        roll: rollFromRfid(client.getRfidInfo()),
        device: deviceFromInfo(client.getPrinterInfo(), deviceName, meta?.dpi, meta?.printheadPixels),
        printTask: client.getPrintTaskType() ?? null,
      });
      // Heartbeats keep the live status (lid, paper, battery) current.
      try {
        this.set({ live: liveFromHeartbeat(await client.fetchHeartbeatData(), client.getModelMetadata()?.model) });
      } catch {
        /* older firmware: no heartbeat data */
      }
    } catch (e) {
      this.client = null;
      this.set({ connected: false, status: "Not connected", error: String(e) });
    }
  }

  async disconnect() {
    this.run?.cancel();
    const c = this.client;
    this.client = null;
    if (c) {
      try {
        await c.disconnect();
      } catch {
        /* already gone */
      }
    }
    if (this.state.connected) this.gone();
  }

  /** Re-read everything the printer reports: device info, roll/ribbon RFID, live status. */
  async refresh() {
    const c = this.client;
    if (!c || !this.state.connected) return;
    const meta = c.getModelMetadata();
    const patch: Partial<PrinterSnapshot> = {};
    try {
      patch.device = deviceFromInfo(await c.fetchPrinterInfo(), this.state.device?.name ?? "", meta?.dpi, meta?.printheadPixels);
    } catch (e) {
      console.warn("printer info", e);
    }
    try {
      patch.roll = rollFromRfid(await c.fetchRfidInfo());
    } catch (e) {
      console.warn("rfid", e);
    }
    try {
      patch.live = liveFromHeartbeat(await c.fetchHeartbeatData(), c.getModelMetadata()?.model);
    } catch (e) {
      console.warn("heartbeat", e);
    }
    this.set(patch);
  }

  /** Re-read the loaded roll's RFID tag (no-op without a connection). */
  async refreshRoll() {
    const c = this.client;
    if (!c || !this.state.connected) return null;
    const info = await c.fetchRfidInfo();
    const roll = rollFromRfid(info);
    this.set({ roll });
    return roll;
  }

  protected checkReady() {
    if (!this.client || !this.state.connected) throw new Error("Printer not connected");
  }

  /**
   * Nothing but the print job talks to the printer during a run: no heartbeat
   * (after a few missed replies niimbluelib disconnects by itself) and no tag
   * read after each label.
   */
  protected beginRun() {
    const client = this.client;
    this.unclosed = null;
    if (!client) return;
    const maxFails = client.getHeartbeatMaxFails();
    const fetchRfid = client.isFetchRfidOnPrintEnd();
    client.stopHeartbeat();
    client.setHeartbeatMaxFails(Infinity); // a ping already under way may still fail (0 would disconnect at once)
    client.setFetchRfidOnPrintEnd(false);
    this.restore = async () => {
      client.setHeartbeatMaxFails(maxFails);
      client.setFetchRfidOnPrintEnd(fetchRfid);
      const live = () => this.client === client && this.state.connected;
      // One tag read for the whole run ("rfidinfofetched" updates the roll), unless the printer stopped answering.
      if (live() && this.unclosed === null) await within(client.fetchRfidInfo(), ROLL_LIMIT_MS);
      // isHeartbeatStarted() is inverted in niimbluelib 0.49.1; auto-start is what started it on connect.
      if (live() && client.getHeartbeatAutoStart()) client.startHeartbeat();
    };
  }

  protected async endRun() {
    const restore = this.restore;
    this.restore = null;
    await restore?.();
  }

  /**
   * One copy of a label as one niimbluelib print task (one page, quantity 1):
   * init, send the page, wait until it is printed, end. Returns once the
   * printer has closed the task, so the next label never overlaps it.
   */
  protected async printChunk([job]: PrintJob[], opts: PrintRunOptions, report: (n: number) => void, control: RunControl, setCurrent: (name: string) => void) {
    const { name } = job;
    const qty = 1; // the N1 prints a single copy of a page sent with a higher quantity
    const client = this.client;
    setCurrent(name);
    if (!client || !this.state.connected) throw new Error(`The printer disconnected before "${name}" was sent. Reconnect, then continue.`);
    if (this.unclosed !== null) throw new Error(`The printer did not finish its job for "${this.unclosed}", so "${name}" was not sent. Check the printer, then continue.`);

    const taskName = (opts.printTask as PrintTaskName | undefined) ?? client.getPrintTaskType() ?? "B1";
    const labelType = (opts.labelType ?? LabelType.WithGaps) as LabelType;
    const task = client.protocol.newPrintTask(taskName, { totalPages: qty, density: opts.density, labelType, statusPollIntervalMs: POLL_MS, statusTimeoutMs: STALL_LIMIT_MS });

    // Rejects when the link drops or nothing has moved for STALL_LIMIT_MS.
    const stalled = () => new Error(`The printer stopped responding while printing "${name}". Check the label, then continue.`);
    const lost = () => new Error(`The printer disconnected while printing "${name}". Check the label, reconnect, then continue.`);
    let fail!: (e: Error) => void;
    const broken = new Promise<never>((_, reject) => (fail = reject));
    broken.catch(() => {});
    const onDisconnect = () => fail(lost());
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const moved = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => fail(stalled()), STALL_LIMIT_MS);
    };
    let last = "";
    const onProgress = (e: Progress) => {
      if (e.page > qty) return; // not about this task
      report(pagesDone(e));
      const now = [e.page, e.pagePrintProgress, e.pageFeedProgress].join();
      if (now !== last) moved();
      last = now;
    };

    // One status request at a time: niimbluelib's own poll doesn't wait for the previous reply.
    let over = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const pollStatus = async () => {
      while (!over) {
        try {
          const status = await client.protocol.getPrintStatus();
          if (over) return;
          onProgress(status);
          if (status.page === qty) return;
        } catch (e) {
          // A missed reply is fine until the stall limit; an error the printer reports is not.
          if (over || e instanceof PrintError || !client.isConnected()) throw e;
        }
        await new Promise<void>((r) => (pollTimer = setTimeout(r, POLL_MS)));
      }
    };
    const finished = async () => {
      if (STATUS_POLLED.has(taskName)) return pollStatus();
      await task.waitForPageFinished();
      await task.waitForFinished();
    };

    let confirmed = false;
    client.on("disconnect", onDisconnect);
    client.on("printprogress", onProgress);
    client.on("printpacketprogress", moved);
    try {
      moved();
      await Promise.race([task.printInit(), broken]);
      if (control.cancelled) return;
      const page = ImageEncoder.encodeCanvas(job.canvas, PageColorType.SingleColor, opts.direction);
      moved();
      control.sentInChunk = qty;
      await Promise.race([task.printPage(page, qty), broken]);
      if (control.cancelled) return;
      moved();
      client.protocol.setPacketTimeout(REPLY_LIMIT_MS);
      await untilAborted(Promise.race([finished(), broken]), control.signal);
      report(qty);
      confirmed = true;
    } catch (e) {
      if (!this.state.connected || !client.isConnected() || /disconnected/i.test(String(e))) throw lost();
      if (/^Timeout/.test((e as Error)?.message)) throw stalled();
      throw e;
    } finally {
      over = true;
      clearTimeout(stallTimer);
      clearTimeout(pollTimer);
      client.off("disconnect", onDisconnect);
      client.off("printprogress", onProgress);
      client.off("printpacketprogress", moved);
      client.protocol.cancelStatusPoll();
      // B21_V1 is finished by a successful PrintEnd, so there is nothing left to end.
      const closed = (confirmed && taskName === "B21_V1") || (await this.closeTask(task, confirmed || control.cancelled ? CLOSE_LIMIT_MS : FAILED_CLOSE_LIMIT_MS));
      client.protocol.setDefaultPacketTimeout();
      // Never an error here: this label is already settled. Only the next one must not start.
      if (!closed) this.unclosed = name;
    }
  }

  /** End a print task. The printer refuses (false) while it is still busy with it, so ask again for up to `limit` ms. */
  private async closeTask(task: { printEnd(): Promise<boolean> }, limit: number) {
    const until = Date.now() + limit;
    while (this.state.connected && Date.now() < until) {
      if (await within(task.printEnd().catch(() => false), until - Date.now())) return true;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    return false;
  }
}

/**
 * Several printers at once. The first slot always exists (single-printer UX);
 * it is a Niimbot connection until another kind of printer takes it (`use`).
 */
export class PrinterRegistry {
  private conns: LabelPrinter[] = [];
  private unsubs = new Map<string, () => void>();
  private listeners = new Set<() => void>();
  private snap: PrinterSnapshot[] = [];
  private seq = 0;

  constructor() {
    this.add();
  }

  /** The first printer (what single-printer screens use). */
  get primary() {
    return this.conns[0];
  }
  list() {
    return this.conns;
  }
  get(id: string | undefined) {
    return this.conns.find((c) => c.id === id);
  }

  /** A fresh id for a printer created outside the registry (pass it to the driver's constructor). */
  nextId() {
    return `p${++this.seq}`;
  }

  /** Add an (unconnected) Niimbot slot; call `connect()` on it. */
  add() {
    const c = new PrinterConnection(this.nextId());
    this.attach(c);
    return c;
  }

  /**
   * Use another printer (Brother, network...): it takes the first slot when
   * that is free (not connected), else it is added.
   */
  use(p: LabelPrinter) {
    const first = this.conns[0];
    if (first && !first.getSnapshot().connected && !first.getSnapshot().busy) this.replace(first, p);
    else this.attach(p);
    return p;
  }

  private attach(c: LabelPrinter) {
    this.conns = [...this.conns, c];
    this.unsubs.set(c.id, c.subscribe(() => this.changed()));
    this.changed();
  }

  private replace(old: LabelPrinter, c: LabelPrinter) {
    this.unsubs.get(old.id)?.();
    this.unsubs.delete(old.id);
    this.conns = this.conns.map((x) => (x === old ? c : x));
    this.unsubs.set(c.id, c.subscribe(() => this.changed()));
    this.changed();
  }

  /**
   * Disconnect and forget a printer. The first slot stays: a Niimbot one is
   * only disconnected, another kind is replaced by a fresh Niimbot slot.
   */
  async remove(id: string) {
    const c = this.get(id);
    if (!c) return;
    await c.disconnect();
    if (c === this.primary) {
      if (c.family !== "niimbot") this.replace(c, new PrinterConnection(this.nextId()));
      return;
    }
    this.unsubs.get(id)?.();
    this.unsubs.delete(id);
    this.conns = this.conns.filter((x) => x !== c);
    this.changed();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** Snapshots of all printers (stable array until something changes). */
  getSnapshot = () => this.snap;

  private changed() {
    this.snap = this.conns.map((c) => c.getSnapshot());
    this.listeners.forEach((l) => l());
  }
}

/** niimbluelib PrinterInfo -> DeviceInfo. */
export function deviceFromInfo(info: PrinterInfo | undefined, name: string, dpi?: number, printheadPixels?: number): DeviceInfo | null {
  if (!info) return null;
  return {
    name,
    modelId: info.modelId,
    serial: info.serial,
    mac: info.mac,
    firmware: info.softwareVersion,
    hardware: info.hardwareVersion,
    protocol: info.protocolVersion,
    batteryPercents: info.batteryPercents,
    printheadPixels: info.printheadWidth ?? printheadPixels,
    dpi,
    autoShutdown: info.settings?.autoShutdownTime !== undefined ? String(info.settings.autoShutdownTime) : undefined,
    sounds: info.settings ? { power: info.settings.powerSound, connection: info.settings.connectionSound } : undefined,
  };
}

/**
 * Models whose heartbeat reports the lid flag reversed. Verified on a real N1
 * (firmware 4.08): lid shut -> lidClosed false, lid open -> true.
 */
export const LID_FLAG_INVERTED = new Set(["N1"]);

/** niimbluelib HeartbeatData -> LiveStatus (null when nothing was reported). */
export function liveFromHeartbeat(h: HeartbeatData | undefined | null, model?: string | null): LiveStatus | null {
  if (!h) return null;
  const lidClosed = h.lidClosed === undefined ? undefined : model && LID_FLAG_INVERTED.has(model) ? !h.lidClosed : h.lidClosed;
  return { lidClosed, paperInserted: h.paperInserted, ribbonInserted: h.ribbonInserted, batteryPercents: h.batteryPercents, temp: h.temp, at: Date.now() };
}

/** niimbluelib RFID info -> RollInfo (null when no tag was read). */
export function rollFromRfid(info: CombinedRfidInfo | undefined | null): RollInfo | null {
  const tag = info?.labelRfidInfo;
  if (!tag || !tag.tagPresent) return null;
  const rib = info?.ribbonRfidInfo;
  const paper = info?.paperInfo;
  return {
    barcode: tag.barCode,
    serial: tag.serialNumber,
    total: tag.allPaper,
    used: tag.usedPaper,
    type: tag.consumablesType,
    totalDots: paper?.valid ? paper.totalHeightPixel : undefined,
    widthMm: paper?.valid ? paper.paperWidth : undefined,
    gapDots: paper?.valid ? paper.gapHeightPixel : undefined,
    ribbon: rib?.tagPresent ? { barcode: rib.barCode, serial: rib.serialNumber || undefined, total: rib.allPaper, used: rib.usedPaper } : null,
  };
}
