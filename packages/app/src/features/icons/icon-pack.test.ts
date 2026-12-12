import { expect, it } from "vitest";
import handling from "../../../packs/handling/handling.icons.json";
import { parseIconPack } from "./icon-pack";

it("accepts a portable pack and removes scripts, private descriptions, links and remote images before preview or export", () => {
  const { icons } = parseIconPack(handling);
  expect(icons).toHaveLength(3);
  const svg = '<svg onload="run()"><title>private</title><desc>private</desc><script>run()</script><image href="remote"/><path fill="url(remote)" d="M0 0h2v2Z"/></svg>';
  const pack = parseIconPack({ ...handling, icons: [{ title: "Tile", svg }] });
  expect(pack.icons[0].svg).toContain("<path");
  expect(pack.icons[0].svg).not.toMatch(/private|onload|run|script|image|href|remote/);
  expect(parseIconPack(JSON.parse(JSON.stringify(pack)))).toEqual(pack);
});

it("rejects hidden metadata, duplicate titles and mixed valid and invalid artwork as one unit", () => {
  const mark = handling.icons[0];
  expect(() => parseIconPack({ ...handling, icons: [{ title: "Bad", svg: '<svg><circle r="-1"/></svg>' }] })).toThrow();
  expect(() => parseIconPack({ ...handling, operator: "extra" })).toThrow();
  expect(() => parseIconPack({ ...handling, icons: [mark, { ...mark, title: mark.title.toUpperCase() }] })).toThrow();
  expect(() => parseIconPack({ ...handling, icons: [mark, { title: "Empty", svg: "<svg><script/></svg>" }] })).toThrow();
});
