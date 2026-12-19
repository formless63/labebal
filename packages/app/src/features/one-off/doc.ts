/** The one-off document: a template that lives in the editor store until it is saved, or forgotten. */
import { boundText, contentSize, labelPixels, stableJson, walk, type Label, type LabelSize, type Library, type PrinterProfile, type Template } from "@labebal/core";

export const ONE_OFF_TAG = "one-off";

/** Printable area (mm) of the label in use: new one-offs are designed at exactly this size. */
export function areaOf(ctx: { size: LabelSize; printer: PrinterProfile; settings: { marginMm: number } }): Template["design"] {
  const a = contentSize({ ...labelPixels(ctx.size, ctx.printer), marginMm: ctx.settings.marginMm });
  return { w: Math.round(a.width * 100) / 100, h: Math.round(a.height * 100) / 100 };
}

export const emptyOneOff = (id: string, design: Template["design"]): Template => ({
  id,
  name: "",
  schema: 2,
  design,
  scaleText: true,
  fields: [],
  root: { id: "root", name: "Label", type: "frame", layout: "column", w: { kind: "fill" }, h: { kind: "fill" }, gap: 0.3, align: "stretch", padding: [0.5, 0.5, 0.5, 0.5], children: [] },
});

/** What the label looks like, as a string to compare: the id and name don't print. */
export const contentKey = ({ id: _id, name: _name, tags: _tags, ...content }: Template) => stableJson(content);

/** Nothing that would print, so nothing to lose. Only text, code and picture rows still waiting for their content count as empty. */
export function isBlank(t: Template) {
  let blank = !t.root.fill && !t.root.stroke;
  walk(t.root, (n) => {
    if (n.type === "frame") blank &&= !n.fill && !n.stroke;
    else if (n.type === "text" || n.type === "code" || n.type === "image") blank &&= !boundText(n)?.trim();
    else blank = false;
  });
  return blank;
}

/** A name from the first text (or code) on the label, without tokens like {{date}}. */
export function suggestedName(t: Template) {
  const found: Record<string, string> = {};
  walk(t.root, (n) => {
    if (n.type !== "text" && n.type !== "code") return;
    const name = (boundText(n) ?? "").replace(/\{\{[^}]*\}\}/g, " ").replace(/\s+/g, " ").trim();
    if (name) found[n.type] ??= name.length > 60 ? name.slice(0, 59).trimEnd() + "…" : name;
  });
  return found.text ?? found.code ?? "One-off label";
}

/** Its QR code or text links to the label's own page, which only a saved label has. */
export function linksToItself(t: Template) {
  let hit = false;
  walk(t.root, (n) => {
    hit ||= /\{\{\s*labelUrl\b/.test(boundText(n) ?? "");
  });
  return hit;
}

/**
 * Ask before leaving? Only when there is something on the label that was
 * neither printed nor saved as it is now. Undoing back to a printed or saved
 * state counts as printed or saved.
 */
export const shouldAsk = (s: { blank: boolean; key: string; printed: ReadonlySet<string>; saved?: string }) => !s.blank && !s.printed.has(s.key) && s.saved !== s.key;

/** The library as printing sees it: with this one-off in it, in memory only. */
export const withOneOff = (lib: Library, template: Template, label: Label): Library => ({
  ...lib,
  templates: [...lib.templates.filter((t) => t.id !== template.id), template],
  labels: [...lib.labels.filter((l) => l.id !== label.id), label],
});
