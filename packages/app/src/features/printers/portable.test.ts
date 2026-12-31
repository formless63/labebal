import { expect, it } from "vitest";
import { GENERIC_ZPL, printerFor, sizeById } from "@labebal/core";
import type { PrintContext } from "../labels/print";
import { exportProfile, readProfile } from "./portable";

it("transfers physical settings without identifiers, private labels, remote assets or operator data", () => {
  const printer = { ...GENERIC_ZPL, model: "zpl:private-device", name: "private-device" };
  const size = { ...sizeById("zpl-in-2x1")!, id: "private-size", name: "private-name", custom: true, printer: printer.model };
  const settings: PrintContext["settings"] = {
    printer: printer.model, sizeId: size.id, material: "private-stock", ribbon: "black",
    density: -2, marginMm: 0.5, invertAll: false, offsets: { [printer.model]: { x: 2, y: 3 } },
    customMaterials: [{ id: "private-stock", name: "private-material", rgb: [1, 2, 3], css: "url(private)", tags: ["private"] }],
    teamValues: { name: "private" }, learnedRolls: { private: { sizeId: size.id } },
  };
  const file = exportProfile({ printer, size, settings }, { mediaKind: "gap" });
  expect(file).not.toMatch(/private|url\(/);
  const imported = readProfile(file, printer, { ...settings, customMaterials: [], customSizes: [] });
  expect(imported.stock.css).toBe("#010203");
  expect(imported.patch.density).toBe(-2);
  expect(imported.offset).toEqual({ x: 2, y: 3 });
  expect(imported.size.widthMm).toBe(size.widthMm);
  const raw = JSON.parse(file);
  for (const patch of [{ host: "unexpected" }, { stock: { ...raw.stock, css: "url(private)" } },
    { model: "wrong" }, { printTask: "B1" }, { density: 99 }, { size: { ...raw.size, widthMm: 300 } }]) {
    expect(() => readProfile(JSON.stringify({ ...raw, ...patch }), printer, settings)).toThrow();
  }
  expect(() => readProfile(file, printerFor("N1"), settings)).toThrow();
});

it.each(["D30", "Q30"])("round trips %s settings at exactly eight dots per millimetre", (model) => {
  const printer = printerFor(model);
  const size = sizeById("n1-15x30")!;
  const settings = {
    printer: model, sizeId: size.id, material: "white-dt", ribbon: "black",
    density: 1, marginMm: 0.5, invertAll: false,
  };
  const file = exportProfile({ printer, size, settings }, {});
  expect(readProfile(file, printer, settings).size).toEqual(size);
  expect(() => readProfile(file, { ...printer, dpi: 203 }, settings)).toThrow();
});
