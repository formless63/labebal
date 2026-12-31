import type { LabelNode, Template } from "../../packages/core/src/schema";
import { preloadAssets } from "../../packages/core/src/elements";
import { setIconSource } from "../../packages/core/src/icons";
import { renderLabel } from "../../packages/core/src/render";
import { artwork } from "./symbols";

setIconSource(
  async (id) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${artwork[id as keyof typeof artwork]}"/></svg>`,
);

export interface Design {
  mode: "Text" | "QR code" | "Barcode";
  value: string;
  icon: keyof typeof artwork | "none";
  font: string;
  bold: boolean;
  align: "left" | "center" | "right";
  invert: boolean;
}

export async function draw(d: Design, pixels: { w: number; h: number; dpmm: number }) {
  const { w, h, dpmm } = pixels;
  const design = { w: w / dpmm, h: h / dpmm };
  const fill = { kind: "fill" } as const;
  const base = { w: fill, h: fill, color: "black" } as const;
  const children: LabelNode[] = [];
  if (d.mode === "Text") {
    if (d.icon !== "none")
      children.push({
        ...base,
        id: "icon",
        type: "icon",
        icon: d.icon,
        w: { kind: "fixed", mm: Math.min(design.w * 0.29, design.h * 0.72) },
      });
    children.push({
      ...base,
      id: "content",
      type: "text",
      text: "{{value}}",
      font: d.font,
      fit: "fill",
      sizePt: 12,
      align: d.align,
      valign: "middle",
      weight: d.bold ? 700 : 400,
    });
  } else {
    children.push({
      ...base,
      id: "content",
      type: "code",
      value: "{{value}}",
      format: d.mode === "Barcode" ? "code128" : "qrcode",
      showText: d.mode === "Barcode",
      quietZone: true,
    });
  }
  const template: Template = {
    id: "quick",
    schema: 2,
    name: "Quick label",
    design,
    fields: [],
    root: { id: "root", type: "frame", layout: "row", w: fill, h: fill, gap: design.w * 0.035, children },
  };
  const label = { values: { value: d.value } };
  await preloadAssets(template, [label]);
  const { canvas, facts } = renderLabel(template, label, {
    ...pixels,
    marginMm: Math.min(1.4, design.h * 0.1, design.w * 0.1),
    invert: d.invert,
  });
  const content = facts.get("content");
  const code = content?.code;
  if (d.mode !== "Text" && (!code?.module || code.pending || code.error || code.tooSmall))
    throw Error(code?.error || "Code unavailable. Try shorter text or a larger label.");
  if (content?.text?.overflow) throw Error("Text doesn’t fit. Try a larger label.");
  return canvas;
}
