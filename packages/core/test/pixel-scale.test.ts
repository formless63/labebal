/**
 * Pixel fonts must print as pixel art at every label size: each font pixel is
 * the same whole number of printer dots (k x k), so strokes keep their weight
 * and the logo looks the same, only bigger or smaller. A fractional scale makes
 * some font pixels 1 dot and others 2 (uneven, "thin" text).
 *
 * Checked on the real templates: every ink run (horizontal and vertical) inside
 * a pixel-font text box must be a multiple of the scale the text was drawn at.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalFonts, createCanvas as napiCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerTestFonts } from "./fixtures/fonts";
import {
  BUILTIN_FONTS, CanvasMeasurer, PRINTERS, SIZES, blitPixels, drawText, labelPixels, pixelFont, preflight, rasterize, renderLabel, setCanvasFactory, wholePixelScale,
  type LabelNode, type Template, type TextFacts, type TextNode,
} from "../src";
import { muncherLabels, muncherTemplate } from "./fixtures/muncher";

const here = dirname(fileURLToPath(import.meta.url));
const fontsDir = resolve(here, "../../../packages/app/assets/fonts");

beforeAll(() => {
  setCanvasFactory((w, h) => napiCanvas(w, h) as unknown as HTMLCanvasElement);
  registerTestFonts();
});
afterAll(() => setCanvasFactory(null));

type Box = { x: number; y: number; w: number; h: number };

/** Lengths of black runs, rows and columns, inside a box (1 dot of slack around it). */
function inkRuns(c: HTMLCanvasElement, b: Box) {
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  const ink = (x: number, y: number) => x >= 0 && y >= 0 && x < c.width && y < c.height && d[(y * c.width + x) * 4] === 0;
  const runs: number[] = [];
  const scan = (n: number, m: number, at: (i: number, j: number) => boolean) => {
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let j = -1; j <= m; j++) {
        if (at(i, j)) r++;
        else if (r) runs.push(r), (r = 0);
      }
    }
  };
  scan(b.h, b.w, (i, j) => ink(b.x + j, b.y + i));
  scan(b.w, b.h, (i, j) => ink(b.x + i, b.y + j));
  return runs;
}

const printerOf = (model: string) => PRINTERS.find((p) => p.model === model)!;
const labels = ["Snacks", "Odd socks", "Tuesday"].map((n) => muncherLabels.find((l) => l.name === n)!);

describe("pixel fonts render at whole dots per font pixel", () => {
  it("wholePixelScale picks the nearest whole scale, never below 1", () => {
    expect([0.6, 1, 1.4, 1.5, 1.63, 2.49, 3.2].map(wholePixelScale)).toEqual([1, 1, 1, 2, 2, 2, 3]);
    expect(wholePixelScale(0.3)).toBeCloseTo(0.3); // nothing faithful possible: unchanged
  });

  it("the measurer reports snapped sizes when it knows the resolution", () => {
    const n: TextNode = { id: "t", type: "text", text: "PIXEL", font: "Test Pixel 8", sizePt: 5.4, color: "black", w: { kind: "hug" }, h: { kind: "hug" } };
    const dpmm = 203 / 25.4;
    const m = new CanvasMeasurer(dpmm).measure(n, "PIXEL", 5.4);
    const free = new CanvasMeasurer().measure(n, "PIXEL", 5.4);
    const k = wholePixelScale((5.4 * (25.4 / 72) * dpmm) / pixelFont("Test Pixel 8")!.pxPerEm);
    // Whole dots, exactly k dots per font pixel.
    expect(Math.abs(m.h * dpmm - Math.round(m.h * dpmm))).toBeLessThan(1e-6);
    expect(m.h / free.h).toBeCloseTo(k / ((5.4 * (25.4 / 72) * dpmm) / 8));
  });

  for (const size of SIZES.filter((s) => s.printer === "N1" || s.printer === "M2_H")) {
    const printer = printerOf(size.printer);
    it(`Label Muncher on ${size.id} (${printer.dpi} dpi)`, () => {
      const px = labelPixels(size, printer);
      for (const marginMm of [0.5, 1])
        for (const label of labels) {
          const { canvas, facts, layout } = renderLabel(muncherTemplate, label, {
            w: px.w, h: px.h, dpmm: px.dpmm, marginMm, invert: false, labelMm: { w: size.widthMm, h: size.heightMm },
          });
          for (const it of layout.items) {
            // Ink runs are measured on black text.
            if (it.node.type !== "text" || it.node.color !== "black" || !pixelFont(it.node.font)) continue;
            const f = facts.get(it.node.id);
            const k = f?.text?.pixelScale;
            if (!f || k === undefined || k < 1) continue; // box too small for even 1 dot per font pixel
            const where = `${size.id} m${marginMm} ${label.name} ${it.node.id} k=${k}`;
            expect(Number.isInteger(k), where).toBe(true);
            const off = inkRuns(canvas, f.box).filter((r) => r % k);
            expect(off, where).toEqual([]);
          }
        }
    });
  }

  it("the logo steps up through whole scales as the label grows", () => {
    // Fixed-size text: k follows the size in whole steps (1, 1, 2, 2, 3, ...), never in between.
    const scales: number[] = [];
    for (const sizePt of [3, 4, 5, 6, 7, 8, 9, 10, 12]) {
      const t = tpl([{ id: "logo", type: "text", text: "PIXEL", font: "Test Pixel 8", sizePt, fit: "fixed", color: "black", w: { kind: "fill" }, h: { kind: "fill" } }]);
      const { facts } = renderLabel(t, { values: {} }, { w: 400, h: 240, dpmm: 300 / 25.4, marginMm: 0.5, invert: false });
      scales.push(facts.get("logo")!.text!.pixelScale!);
    }
    expect(scales.every(Number.isInteger)).toBe(true);
    expect(scales).toEqual([...scales].sort((a, b) => a - b));
    expect(new Set(scales).size).toBeGreaterThan(2);
  });

  for (const [name, extra] of [
    ["shrink to fit", { fit: "shrink" }],
    ["fill the box", { fit: "fill" }],
    ["rotated + justified", { fit: "shrink", rotate: 270, align: "justify" }],
    ["letter-spaced", { fit: "shrink", letterSpacing: 0.37 }],
    ["outlined", { fit: "shrink", stroke: "black", strokeMm: 0.2, color: "white" }],
  ] as const) {
    it(`${name}: whole scale at 203 and 300 dpi, any box size`, () => {
      for (const dpi of [203, 300])
        for (const boxMm of [4.3, 5.1, 6.7, 8.9, 11.3]) {
          const dpmm = dpi / 25.4;
          const node = { id: "x", type: "text", text: "NOM\nMUNCH", font: "Test Pixel 12", sizePt: 40, color: "black", w: { kind: "fill" }, h: { kind: "fill" }, ...extra } as TextNode;
          const side = Math.round((boxMm + 1) * dpmm);
          const { canvas, facts } = renderLabel(tpl([node]), { values: {} }, { w: side * 2, h: side, dpmm, marginMm: 0.5, invert: false });
          const f = facts.get("x")!;
          const k = f.text!.pixelScale!;
          const where = `${name} ${dpi}dpi box ${boxMm} k=${k}`;
          expect(Number.isInteger(k), where).toBe(true);
          if (name !== "outlined") expect(inkRuns(canvas, f.box).filter((r) => r % k), where).toEqual([]);
        }
    });
  }

  it("rich text runs use whole scales", () => {
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    for (const dpi of [203, 300])
      for (const sizePt of [7, 9, 11, 14]) {
        const dpmm = dpi / 25.4;
        // A (no-op) span makes it rich text: laid out and drawn by richtext-canvas.
        const node: TextNode = {
          id: "r", type: "text", text: "EXTRA CRUNCH", font: "Test Pixel 12", sizePt, color: "black", w: { kind: "fill" }, h: { kind: "fill" },
          spans: [{ start: 0, end: 5, scale: 1 }],
        };
        const { canvas, facts } = renderLabel(tpl([node]), { values: {} }, { w: Math.round(60 * dpmm), h: Math.round(14 * dpmm), dpmm, marginMm: 0.5, invert: false });
        const runs = inkRuns(canvas, facts.get("r")!.box);
        const k = wholePixelScale((sizePt * (25.4 / 72) * dpmm) / pixelFont("Test Pixel 12")!.pxPerEm);
        // Every run is a whole number of font pixels at k dots each.
        expect(runs.reduce(gcd) % k, `${dpi}dpi ${sizePt}pt k=${k}`).toBe(0);
      }
  });
});

describe("in-between pixel sizes (pixelScaling: any)", () => {
  // The reported case: a title 71 font pixels wide in a 105 x 37 dot box at 8 dots/mm.
  // 1x leaves the box mostly empty, 2x (142 dots) is too wide.
  const title = (extra: Partial<TextNode> = {}) =>
    ({ id: "t", type: "text", text: "DREAMCAST GD", font: "Test Pixel 12", sizePt: 20, fit: "shrink", color: "black", w: { kind: "fill" }, h: { kind: "fill" }, ...extra }) as TextNode;
  const draw = (n: TextNode, w = 105, h = 37) => {
    const c = napiCanvas(w, h) as unknown as HTMLCanvasElement;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#000000";
    const facts = {} as TextFacts;
    drawText(ctx, n, n.text, n.sizePt, { x: 0, y: 0, w, h, dpmm: 8 }, facts);
    return { c, facts };
  };
  /** Ink bounds of a canvas (dots). */
  const inkBox = (c: HTMLCanvasElement) => {
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let l = Infinity, r = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] >= 128) (l = Math.min(l, x)), (r = Math.max(r, x));
    return { l, r: r + 1 };
  };

  it("whole scales (default) drop to 1x; in-between sizes fill the box", () => {
    const off = draw(title());
    expect(off.facts.pixelScale).toBe(1);
    const on = draw(title({ pixelScaling: "any" }));
    const k = on.facts.pixelScale!;
    expect(k).toBeGreaterThan(1.4);
    expect(k).toBeLessThan(2);
    expect(on.facts.overflow).toBe(false);
    const ink = inkBox(on.c);
    expect(ink.l).toBeGreaterThanOrEqual(0);
    expect(ink.r).toBeLessThanOrEqual(105);
    expect(ink.r - ink.l).toBeGreaterThan(100);
  });

  it("the measurer reports what is drawn (hug boxes fit)", () => {
    const n = title({ pixelScaling: "any" });
    const used = draw(n).facts;
    const m = new CanvasMeasurer(8).measure(n, n.text, used.usedPt);
    expect(m.w * 8).toBeLessThanOrEqual(105 + 1e-6);
    expect(m.w * 8).toBeGreaterThan(104);
    expect(new CanvasMeasurer(8).pixelStepPt(n)).toBeUndefined();
  });

  it("the minimum size still wins", () => {
    const f = draw(title({ pixelScaling: "any", minSizePt: 12 })).facts;
    expect(f.usedPt).toBeCloseTo(12, 5);
    expect(f.overflow).toBe(true);
  });

  it("every font pixel maps to whole dots from one origin: no gaps, no overlaps", () => {
    const r = rasterize("DREAMCAST", "Test Pixel 12", pixelFont("Test Pixel 12")!);
    const s = 1.55, x0 = 0.3, y0 = -20.6;
    const c = napiCanvas(140, 40) as unknown as HTMLCanvasElement;
    const ctx = c.getContext("2d")!;
    blitPixels(ctx, r, x0, y0, s, "#000000", r.left, r.right);
    const out = ctx.getImageData(0, 0, 140, 40).data;
    const src = r.canvas.getContext("2d")!.getImageData(0, 0, r.canvas.width, r.canvas.height).data;
    const X = (j: number) => Math.round(x0 + (j - r.left) * s), Y = (i: number) => Math.round(y0 + i * s);
    let checked = 0;
    for (let i = 0; i < r.canvas.height; i++)
      for (let j = r.left; j < r.right; j++) {
        const ink = src[(i * r.canvas.width + j) * 4 + 3] >= 128;
        for (let y = Math.max(0, Y(i)); y < Math.min(40, Y(i + 1)); y++)
          for (let x = X(j); x < X(j + 1); x++) {
            expect(out[(y * 140 + x) * 4 + 3] >= 128, `font px ${j},${i} dot ${x},${y}`).toBe(ink);
            checked++;
          }
      }
    expect(checked).toBeGreaterThan(500);
  });

  it("letter-spaced and justified text fit what is drawn", () => {
    for (const extra of [{ letterSpacing: 0.25 }, { align: "justify" as const }]) {
      for (const pixelScaling of [undefined, "any" as const]) {
        const n = title({ ...extra, pixelScaling });
        const { c, facts } = draw(n, 160, 37);
        const ink = inkBox(c);
        expect(facts.overflow, JSON.stringify(extra)).toBe(false);
        expect(ink.l).toBeGreaterThanOrEqual(0);
        expect(ink.r).toBeLessThanOrEqual(160);
      }
    }
    // Letter spacing: fit measures letters as drawn (ink widths + spacing), not the whole line's raster.
    const spaced = draw(title({ letterSpacing: 0.25, pixelScaling: "any" }), 160, 37);
    expect(inkBox(spaced.c).r - inkBox(spaced.c).l).toBeGreaterThan(155);
  });

  it("preflight explains a whole-step drop for pixel fonts", () => {
    const t: Template = {
      id: "p", name: "p", schema: 2, design: { w: 30, h: 14 }, fields: [],
      root: { id: "root", type: "frame", layout: "free", w: { kind: "fill" }, h: { kind: "fill" }, children: [
        { ...title(), x: 0, y: 0, w: { kind: "fixed", mm: 105 / 8 }, h: { kind: "fixed", mm: 37 / 8 } } as LabelNode,
      ] },
    };
    const o = { w: 240, h: 112, dpmm: 8, marginMm: 0, invert: false };
    const shrunk = preflight(t, { values: {} }, o).find((i) => i.rule === "text-shrunk");
    expect(shrunk?.message).toMatch(/next pixel size \([\d.]+ pt\) needs \d+ dots across, the box is 105/);
    (t.root.children[0] as TextNode).pixelScaling = "any";
    expect(preflight(t, { values: {} }, o).find((i) => i.rule === "text-shrunk")?.message ?? "").not.toMatch(/next pixel size/);
  });
});

function tpl(children: LabelNode[]): Template {
  return {
    id: "t", name: "t", schema: 2, design: { w: 30, h: 12 }, fields: [],
    root: { id: "root", type: "frame", layout: "row", w: { kind: "fill" }, h: { kind: "fill" }, children },
  };
}
