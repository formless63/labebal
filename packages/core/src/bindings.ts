import { BOUND_PROPS, type Label, type LabelNode, type Template } from "./schema";

/** A read-only visitor unless a replacement is returned. Only rewrite on a private copy. */
type Visitor = (text: string, nodeId?: string, row?: number, col?: number) => string | void;

export function visitNodeBindings(node: Partial<LabelNode>, visit: Visitor, id = node.id) {
  const record = node as Record<string, unknown>;
  for (const key of Object.values(BOUND_PROPS)) {
    const raw = record[key];
    if (typeof raw !== "string") continue;
    const next = visit(raw, id);
    if (next !== undefined) record[key] = next;
  }
  if ("cells" in node) node.cells?.forEach((row, r) => row?.forEach((raw, c) => {
    const next = visit(raw, id, r, c);
    if (next !== undefined) row[c] = next;
  }));
}

export function visitOverrides(patches: Label["overrides"], visit: Visitor) {
  for (const [id, patch] of Object.entries(patches ?? {})) visitTree(patch, visit, id);
}

function visitTree(node: Partial<LabelNode>, visit: Visitor, id = node.id) {
  visitNodeBindings(node, visit, id);
  if ("children" in node) node.children?.forEach((child) => visitTree(child, visit));
  if ("overrides" in node) visitOverrides(node.overrides, visit);
}

export function visitBindings(t: Template, visit: Visitor, includeDisabled = false) {
  visitTree(t.root, visit);
  for (const variant of t.variants ?? []) visitOverrides(variant.patches, visit);
  if (t.recordUrl) {
    const next = visit(t.recordUrl);
    if (next !== undefined) t.recordUrl = next;
  }
  for (const rule of t.rules?.rules ?? []) {
    if (rule.disabled && !includeDisabled) continue;
    visitOverrides(rule.then.overrides, visit);
    for (const [key, value] of Object.entries(rule.then.values ?? {})) {
      const next = visit(value);
      if (next !== undefined) rule.then.values![key] = next;
    }
  }
}
