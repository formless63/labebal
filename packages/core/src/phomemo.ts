/**
 * Phomemo D30 / Q30 Web Bluetooth. Protocol references and hardware caveats
 * are in docs/printers/PHOMEMO.md. A completed transfer confirms receipt of
 * the bytes only. The printer does not report paper movement to this driver.
 */
import type { PrinterProfile } from "./media";
import { canvasBitmap, type Bitmap } from "./png";
import { ChunkedPrinter, type PrintJob, type PrintRunOptions, type Transport } from "./printer-base";
import type { RunControl } from "./print-plan";

// Opt in where the driver is available. Do not advertise these to other hosts.
export const phomemoProfiles: PrinterProfile[] = ["D30", "Q30"].map((model) => ({
  model,
  name: "Phomemo " + model,
  family: "phomemo",
  direction: "left",
  dpi: 203.2,
  headDots: 96,
  maxTapeMm: 15,
  minTapeMm: 12,
  thermal: "direct",
  densityDefault: 1,
  densityMin: 1,
  densityMax: 1,
  unverified: true,
}));

/** Clockwise, MSB first. The feed length is in dots, the head width in bytes. */
export function phomemoRaster({ w, h, dots }: Bitmap) {
  if (!Number.isInteger(w) || w < 1 || w > 1600 || h !== 96 || dots.length !== w * h)
    throw new Error("Expected a 12 mm printable band and up to 200 mm of label length.");
  const header = Uint8Array.of(0x1b, 0x40, 0x1d, 0x76, 0x30, 0, 12, 0, w & 255, w >> 8);
  const data = new Uint8Array(w * 12);
  for (let x = 0; x < w; x++) {
    for (let pin = 0; pin < h; pin++) {
      if (dots[(h - 1 - pin) * w + x]) data[x * 12 + (pin >> 3)] |= 0x80 >> (pin & 7);
    }
  }
  return { header, data, footer: Uint8Array.of(0x1b, 0x64, 0) };
}

interface Writer {
  writeValueWithResponse(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
}
interface Device extends EventTarget {
  name?: string;
  gatt?: {
    connect(): Promise<{
      getPrimaryService(id: number): Promise<{ getCharacteristic(id: number): Promise<Writer> }>;
    }>;
    disconnect(): void;
  };
}
interface Bluetooth {
  requestDevice(options: { filters: { namePrefix: string }[]; optionalServices: number[] }): Promise<Device>;
}

export class PhomemoPrinter extends ChunkedPrinter {
  protected maxChunk = 1;
  private device?: Device;
  private writer?: Writer;

  constructor(id = "phomemo") {
    super(id, "phomemo");
  }

  private gone = () => {
    this.device?.removeEventListener("gattserverdisconnected", this.gone);
    this.device = undefined;
    this.writer = undefined;
    this.set({ connected: false, model: null, status: "Disconnected" });
  };

  async disconnect() {
    this.run?.cancel();
    const device = this.device;
    this.gone();
    device?.gatt?.disconnect();
  }

  async connect(transport: Transport = "bluetooth") {
    const bluetooth = (navigator as unknown as { bluetooth?: Bluetooth }).bluetooth;
    if (transport !== "bluetooth" || !bluetooth) throw new Error("Phomemo requires Web Bluetooth.");
    if (this.device) await this.disconnect();
    const device = await bluetooth.requestDevice({
      filters: ["D30", "Q30", "Phomemo", "PHOMEMO"].map((namePrefix) => ({ namePrefix })),
      optionalServices: [0xff00],
    });
    const model = device.name?.match(/^(?:phomemo[ _-]*)?([DQ]30)(?![a-z0-9])/i)?.[1].toUpperCase();
    if (!device.gatt || !model) throw new Error("Select a Bluetooth LE D30 or Q30.");
    this.device = device;
    device.addEventListener("gattserverdisconnected", this.gone);
    try {
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(0xff00);
      const writer = await service.getCharacteristic(0xff02);
      if (this.device !== device) throw new Error("Printer disconnected.");
      this.writer = writer;
      this.set({ connected: true, model, status: "Connected: " + model, error: null });
    } catch (error) {
      if (this.device === device) await this.disconnect();
      throw error;
    }
  }

  protected async printChunk(
    [job]: PrintJob[],
    _opts: PrintRunOptions,
    report: (n: number) => void,
    control: RunControl,
    setCurrent: (name: string) => void,
  ) {
    const writer = this.writer;
    if (!writer) throw new Error("Phomemo disconnected.");
    setCurrent(job.name);
    const { header, data, footer } = phomemoRaster(canvasBitmap(job.canvas));
    control.sentInChunk = 1;
    try {
      await writer.writeValueWithResponse(header);
      for (let at = 0; at < data.length; at += 128) {
        await writer.writeValueWithResponse(data.slice(at, at + 128));
      }
      await writer.writeValueWithResponse(footer);
      report(1);
    } catch (error) {
      // A partial raster leaves the parser waiting for more dots. Never retry it.
      if (this.writer === writer) {
        const device = this.device;
        this.gone();
        device?.gatt?.disconnect();
      }
      throw error;
    }
  }
}
