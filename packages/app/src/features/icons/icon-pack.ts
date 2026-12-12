import { parseIconSvg, sanitizeSvg } from "@labebal/core";
import { z } from "zod";

export const MAX_PACK_BYTES = 2 * 1024 * 1024;
const text = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const schema = z.object({
  format: z.literal("labebal-icons/1"),
  name: text,
  icons: z.array(z.object({ title: text, svg: z.string().min(1).max(128 * 1024) }).strict()).min(1).max(64),
}).strict();
export type IconPack = z.infer<typeof schema>;
export const titleKey = (title: string) => title.trim().normalize("NFKC").toLowerCase();

/** Both file directions pass through the same allow-list. Never mount SVG markup. */
export function parseIconPack(value: unknown): IconPack {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error("Expected labebal-icons/1 with a name, 1–64 SVG icons and titles up to 80 characters.");
  const pack = result.data;
  const names = new Set<string>();
  for (const icon of pack.icons) {
    const key = titleKey(icon.title);
    if (names.has(key)) throw new Error("Each icon needs a distinct title.");
    names.add(key);
    // Shape-only output also prevents exporting author notes inside title or desc.
    const svg = sanitizeSvg(icon.svg)?.replace(/>[^<]+</g, "><").replace(/<\/?(?:title|desc)\b[^>]*>/g, "");
    const parsed = svg && parseIconSvg(svg);
    if (!parsed || !parsed.shapes.length || !parsed.viewBox.every(Number.isFinite) || parsed.viewBox[2] <= 0 || parsed.viewBox[3] <= 0)
      throw new Error("No drawable SVG in “" + icon.title + "”.");
    if (svg.length > 128 * 1024 || parsed.shapes.some(({ tag, attrs }) =>
      (tag === "circle" && !(parseFloat(attrs.r) > 0)) ||
      (tag === "ellipse" && (!(parseFloat(attrs.rx) > 0) || !(parseFloat(attrs.ry) > 0))) ||
      (tag === "path" && !attrs.d?.trim())))
      throw new Error("Check the SVG size and shapes in “" + icon.title + "”.");
    icon.svg = svg;
  }
  if (new Blob([JSON.stringify(pack)]).size > MAX_PACK_BYTES) throw new Error("Choose fewer icons to keep the file under 2 MiB.");
  return pack;
}
