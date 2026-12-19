/**
 * Rows mode: simple edits on the same document the canvas edits. The label's
 * root is a column and each of its children is a row. An icon, picture or QR
 * code can sit beside some text rows: that is one child, a row frame with the
 * media and a column of texts. Anything else is left alone and only moved or
 * removed as a whole.
 */
import {
  LABEL_FONT,
  SYSTEM_FONTS,
  findPath,
  applyPatch,
  insertNode,
  is2d,
  mapNode,
  newId,
  patchNode,
  removeNodes,
  walk,
  type CodeNode,
  type FrameNode,
  type IconNode,
  type ImageNode,
  type LabelNode,
  type Template,
  type TextNode,
} from "@labebal/core";
import { makeNode } from "../editor/nodes";

export type RowKind = "text" | "icon" | "image" | "code" | "line";
export type Media = IconNode | ImageNode | CodeNode;
export type Place = "row" | "left" | "right";
export type MediaSize = "s" | "m" | "l";

export interface Beside {
  frame: FrameNode;
  media: Media;
  lines: Omit<FrameNode, "children"> & { children: TextNode[] };
  place: "left" | "right";
}

const isMedia = (n: LabelNode): n is Media => n.type === "icon" || n.type === "image" || n.type === "code";

/** Barcodes are wide: they always take a row of their own. */
export const canSitBeside = (n: LabelNode): n is Media => isMedia(n) && (n.type !== "code" || is2d(n.format));

/** The frame as "media beside texts", if that is all it is. */
export function besideOf(n: LabelNode): Beside | null {
  if (n.type !== "frame" || n.layout !== "row" || n.children.length !== 2) return null;
  const place = isMedia(n.children[0]) ? "left" : "right";
  const [media, lines] = place === "left" ? n.children : [n.children[1], n.children[0]];
  if (!isMedia(media) || media.float || lines.type !== "frame" || lines.layout !== "column" || lines.float) return null;
  if (!lines.children.length || lines.children.some((c) => c.type !== "text" || c.float)) return null;
  return { frame: n, media, lines: lines as unknown as Beside["lines"], place };
}

/* ---------------------------------------------------------------- sizes */

/** Text rows share the height by the space they ask for, so a bigger size gets a taller row. */
export const textWeight = (n: TextNode) => Math.max(1, Math.round(n.sizePt * Math.max(1, n.text.split("\n").length) * 10) / 10);
const besideWeight = (b: Beside) => Math.max(10, Math.round(b.lines.children.reduce((a, n) => a + textWeight(n), 0) * 10) / 10);

const fill = (weight?: number) => (weight === undefined ? { kind: "fill" as const } : { kind: "fill" as const, weight });

/** Share of the height (own row: next to the points of the text rows; beside text: % of it, and at most that part of the width). */
const ROW_WEIGHT: Record<MediaSize, number> = { s: 8, m: 14, l: 26 };
const BESIDE_PCT: Record<MediaSize, number> = { s: 50, m: 75, l: 100 };
const BESIDE_WIDTH: Record<MediaSize, number> = { s: 0.25, m: 0.4, l: 0.55 };

const SIZES: MediaSize[] = ["s", "m", "l"];
export function mediaSize(n: Media): MediaSize | undefined {
  const h = n.h;
  return SIZES.find((s) => (h.kind === "fill" ? h.weight === ROW_WEIGHT[s] : h.kind === "pct" && h.pct === BESIDE_PCT[s]));
}

/** Width, height and limits for media in a row of its own or beside text. */
function mediaBox(t: Template, size: MediaSize, beside: boolean): Partial<LabelNode> {
  return beside
    ? { w: { kind: "hug" }, h: { kind: "pct", pct: BESIDE_PCT[size] }, maxW: Math.round(t.design.w * BESIDE_WIDTH[size] * 10) / 10, alignSelf: "center" }
    : { w: fill(), h: fill(ROW_WEIGHT[size]), maxW: undefined, alignSelf: undefined };
}

/** Built-in label fonts print solid at 600; the computer's own fonts would already draw that bold. */
export const weightFor = (font: string, bold: boolean) => (SYSTEM_FONTS.includes(font) ? (bold ? 700 : 400) : bold ? 800 : 600);
export const isBold = (n: TextNode) => (n.weight ?? 400) >= 700;

/**
 * Run an edit and keep automatic row heights in step with the text. Heights
 * set by hand on the canvas stay as they are.
 */
export function editRows(t: Template, fn: (t: Template) => Template): Template {
  const heights = (x: Template) => {
    const want = new Map<string, number>();
    walk(x.root, (n) => {
      const b = besideOf(n);
      if (n.type === "text") want.set(n.id, textWeight(n));
      else if (b) want.set(n.id, besideWeight(b));
    });
    return want;
  };
  const known = new Set<string>();
  const before = heights(t);
  const own = new Set<string>();
  walk(t.root, (n) => {
    known.add(n.id);
    if (before.has(n.id) && !(n.h.kind === "fill" && n.h.weight === before.get(n.id))) own.add(n.id);
  });
  const next = fn(t);
  if (next === t) return t;
  let root = next.root;
  for (const [id, weight] of heights(next)) {
    const n = findPath(root, id)!.at(-1)!;
    if (own.has(id) || n.h.kind !== "fill" || n.h.weight === weight) continue;
    root = patchNode(root, id, { h: fill(weight) });
  }
  return root === next.root ? next : { ...next, root };
}

/* ---------------------------------------------------------------- edits */

const withRoot = (t: Template, root: FrameNode): Template => (root === t.root ? t : { ...t, root });

/** The group around a text or its media, when there is one. */
function groupOf(t: Template, id: string): Beside | null {
  const path = findPath(t.root, id);
  const top = path && path.length > 2 ? path[1] : undefined;
  return top ? besideOf(top) : null;
}

/** New text looks like the last one; the first fits the label. */
export function newRow(t: Template, kind: RowKind): LabelNode {
  const node = makeNode(kind, { free: false, font: LABEL_FONT });
  if (node.type === "text") {
    let last: TextNode | undefined;
    walk(t.root, (n) => {
      if (n.type === "text") last = n;
    });
    const look = last
      ? { font: last.font, weight: last.weight, sizePt: last.sizePt, align: last.align }
      : { weight: weightFor(LABEL_FONT, false), sizePt: Math.min(28, Math.max(8, Math.round(t.design.h * 1.2))), align: "center" as const };
    const text: TextNode = { ...node, text: "", valign: "middle", w: fill(), ...look };
    return { ...text, h: fill(textWeight(text)) };
  }
  if (node.type === "line") return { ...node, strokeMm: 0.4, w: fill(), h: { kind: "fixed", mm: 0.8 } };
  if (!isMedia(node)) return node;
  const empty = node.type === "code" ? { value: "" } : node.type === "image" ? { src: "" } : {};
  return { ...node, ...empty, ...mediaBox(t, node.type === "code" ? "l" : "m", false) } as LabelNode;
}

export const addRow = (t: Template, node: LabelNode) => withRoot(t, insertNode(t.root, t.root.id, node));

/** Remove a row. Media beside text leaves its texts as rows, and the last text leaves the media as one. */
export function removeRow(t: Template, id: string): Template {
  const g = groupOf(t, id);
  if (g?.media.id === id) return removeRow(placeMedia(t, id, "row"), id);
  if (g && g.lines.children.length === 1) return removeRow(placeMedia(t, g.media.id, "row"), id);
  return withRoot(t, removeNodes(t.root, [id]));
}

/** Texts that go beside the media: the ones right below it, or else the ones right above. */
function neighbours(t: Template, id: string): TextNode[] {
  const kids = t.root.children;
  const at = kids.findIndex((c) => c.id === id);
  const take = (list: LabelNode[]) => {
    const end = list.findIndex((c) => c.type !== "text" || c.float);
    return (end < 0 ? list : list.slice(0, end)) as TextNode[];
  };
  const below = take(kids.slice(at + 1));
  return below.length ? below : take(kids.slice(0, at).reverse()).reverse();
}

export const canPlaceBeside = (t: Template, id: string) => !!groupOf(t, id) || neighbours(t, id).length > 0;

/** Put an icon, picture or QR code in a row of its own, or to the left or right of the texts next to it. */
export function placeMedia(t: Template, id: string, place: Place): Template {
  const g = groupOf(t, id);
  const media = findPath(t.root, id)?.at(-1);
  if (!media || !isMedia(media) || (g?.place ?? "row") === place) return t;
  const size = mediaSize(media) ?? "m";
  if (g) {
    if (place !== "row") return withRoot(t, patchNode(t.root, g.frame.id, { children: [...g.frame.children].reverse() } as Partial<LabelNode>));
    // Back to rows: the media first, its texts below it.
    const at = t.root.children.indexOf(g.frame);
    let root = removeNodes(t.root, [g.frame.id]);
    [media, ...g.lines.children.map((n) => realign(n, "left", "center"))].forEach((n, i) => (root = insertNode(root, root.id, n, at + i)));
    return withRoot(t, patchNode(root, id, mediaBox(t, size, false)));
  }
  const texts = neighbours(t, id);
  if (place === "row" || !texts.length) return t;
  const ids = [id, ...texts.map((n) => n.id)];
  const at = Math.min(...ids.map((x) => t.root.children.findIndex((c) => c.id === x)));
  const lines: FrameNode = { id: newId("lines"), name: "Text", type: "frame", layout: "column", w: fill(), h: fill(), gap: t.root.gap, align: "stretch", children: texts.map((n) => realign(n, "center", "left")) };
  const kids = [media, lines];
  const frame: FrameNode = { id: newId("beside"), name: "Side by side", type: "frame", layout: "row", w: fill(), h: fill(10), gap: 1, align: "stretch", children: place === "left" ? kids : kids.reverse() };
  const b = besideOf(frame);
  if (b) frame.h = fill(besideWeight(b));
  const root = insertNode(removeNodes(t.root, ids), t.root.id, frame, at);
  return withRoot(t, patchNode(root, id, mediaBox(t, size, true)));
}

/** Centred text leaves a hole next to an icon, so it goes left there and back to the centre in rows of its own. */
const realign = (n: TextNode, from: TextNode["align"], to: TextNode["align"]): TextNode => ((n.align ?? "left") === from ? { ...n, align: to } : n);

export function resizeMedia(t: Template, id: string, size: MediaSize): Template {
  return withRoot(t, patchNode(t.root, id, mediaBox(t, size, !!groupOf(t, id))));
}

/** Switching to a barcode takes the code out from beside its text: barcodes need the width. */
export function setCodeFormat(t: Template, id: string, format: CodeNode["format"]): Template {
  const next = withRoot(t, patchNode(t.root, id, { format } as Partial<LabelNode>));
  return is2d(format) ? next : placeMedia(next, id, "row");
}

/** Move a row one place. A text stepping onto a group goes in beside its media, and steps out at the other end. */
export function moveRow(t: Template, id: string, by: -1 | 1): Template {
  const g = groupOf(t, id);
  if (g && g.media.id !== id) {
    const at = g.lines.children.findIndex((c) => c.id === id);
    const to = at + by;
    if (to >= 0 && to < g.lines.children.length) return withRoot(t, shift(t.root, g.lines.id, at, to));
    const text = g.lines.children[at];
    const group = t.root.children.indexOf(g.frame);
    // The last text takes the media back to a row of its own.
    const rest = g.lines.children.length === 1 ? placeMedia(t, g.media.id, "row") : t;
    const root = removeNodes(rest.root, [id]);
    return withRoot(t, insertNode(root, root.id, text, by < 0 ? group : group + 1));
  }
  const row = g ? g.frame : findPath(t.root, id)?.at(-1);
  const at = row ? t.root.children.findIndex((c) => c.id === row.id) : -1;
  const to = at + by;
  if (!row || at < 0 || to < 0 || to >= t.root.children.length) return t;
  const next = besideOf(t.root.children[to]);
  if (row.type === "text" && !row.float && next) return withRoot(t, insertNode(removeNodes(t.root, [id]), next.lines.id, row, by > 0 ? 0 : -1));
  return withRoot(t, shift(t.root, t.root.id, at, to));
}

const shift = (root: FrameNode, parentId: string, at: number, to: number) =>
  mapNode(root, parentId, (p) => {
    const children = [...(p as FrameNode).children];
    children.splice(to, 0, ...children.splice(at, 1));
    return { ...p, children } as FrameNode;
  });

export const canMove = (t: Template, id: string, by: -1 | 1) => {
  const g = groupOf(t, id);
  if (g && g.media.id !== id) return true;
  const at = t.root.children.findIndex((c) => c.id === (g ? g.frame.id : id));
  return at >= 0 && at + by >= 0 && at + by < t.root.children.length;
};

/** Put a floating element back in line with the other rows. */
export const unfloat = (t: Template, id: string) => withRoot(t, patchNode(t.root, id, { float: undefined, x: undefined, y: undefined, ax: undefined, ay: undefined } as Partial<LabelNode>));

/** A freely placed (or side by side) label as rows: top to bottom, then left to right. Nothing is removed. */
export function stackAsRows(t: Template): Template {
  if (t.root.layout === "column") return t;
  const free = t.root.layout === "free";
  const kids = free ? [...t.root.children].sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0)) : t.root.children;
  const children = kids.map((c) => {
    const n = { ...c } as LabelNode;
    for (const k of ["x", "y", "ax", "ay", "float"] as const) delete n[k];
    if (n.type === "text") return { ...n, w: fill(), h: fill(textWeight(n)) };
    if (isMedia(n)) return applyPatch<LabelNode>(n, mediaBox(t, n.type === "code" ? "l" : "m", false));
    if (n.type === "line" && n.direction === "horizontal") return { ...n, w: fill(), h: { kind: "fixed" as const, mm: Math.max(0.8, n.strokeMm) } };
    const b = besideOf(n);
    if (b) return { ...n, w: fill(), h: fill(besideWeight(b)) } as FrameNode;
    return { ...n, alignSelf: n.alignSelf ?? "center" } as LabelNode;
  });
  return { ...t, root: { ...t.root, layout: "column", gap: t.root.gap ?? 0.3, align: "stretch", justify: undefined, padding: t.root.padding ?? [0.5, 0.5, 0.5, 0.5], children } };
}
