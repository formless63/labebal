import { expect, it } from "vitest";
import { feedOf, findPrinter, labelPixels, sizeById, stockFor, usableSizes } from "../src/media";
import { phomemoRaster } from "../src/phomemo";

it("rotates a 40 mm label onto the 96-dot head and encodes the feed length little endian", () => {
  const dots = new Uint8Array(320 * 96);
  dots[0] = dots[95 * 320] = dots[87 * 320 + 319] = 1;
  const { header, data, footer } = phomemoRaster({ w: 320, h: 96, dots });
  expect([...header]).toEqual([27, 64, 29, 118, 48, 0, 12, 0, 64, 1]);
  expect(data.length).toBe(3840);
  expect(data[0]).toBe(128);
  expect(data[11]).toBe(1);
  expect(data[319 * 12 + 1]).toBe(128);
  expect(data.filter(Boolean)).toHaveLength(3);
  expect([...footer]).toEqual([27, 100, 0]);
});

it("rejects a full 14 mm image instead of silently cutting off its edges", () => {
  expect(() => phomemoRaster({ w: 320, h: 112, dots: new Uint8Array(320 * 112) })).toThrow("12 mm");
});


it.each(["D30", "Q30"])("registers %s with the shared narrow stock and a 96-dot band", (model) => {
  const printer = findPrinter(model)!;
  expect(printer.family).toBe("phomemo");
  const expected = stockFor().filter(s => [12, 14, 15].includes(s.heightMm));
  expect(stockFor(printer).map(s => [s.widthMm, s.heightMm])).toEqual(expected.map(s => [s.widthMm, s.heightMm]));
  for (const size of usableSizes(model)) {
    expect(sizeById(size.id)).toBe(size);
    expect(feedOf(size)).toBe("left");
    expect(labelPixels(size, printer)).toMatchObject({ w: size.widthMm * 8, h: 96 });
  }
});
