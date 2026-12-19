"use client";
/**
 * Saving a one-off. It does not use the document queue (labels/documents.ts):
 * that one keeps unsaved drafts in the browser, and a one-off leaves nothing
 * behind unless it is saved.
 */
import type { Label, Template } from "@labebal/core";
import { apiRoot } from "../../lib/base";
import { matchHeaders } from "../labels/documents";
import { whoHeader } from "../labels/history-client";

/** Someone else changed or deleted the saved design. */
export class SaveConflict extends Error {}

async function send(method: "POST" | "PUT", path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(apiRoot() + path, { method, headers: { "content-type": "application/json", ...whoHeader(), ...headers }, body: JSON.stringify(body) });
  if (res.status === 409 || res.status === 404) throw new SaveConflict("The saved label changed or was deleted somewhere else.");
  if (!res.ok) throw new Error(res.status === 403 ? "Saving needs the editor role." : `The server returned ${res.status}.`);
  return res;
}

/**
 * First save: the design and its label in one request, which the server writes
 * in one transaction. If the label can't be written the design isn't either,
 * and trying again with the same ids can't make a second copy.
 */
export async function createPair(template: Template, label: Label): Promise<Template> {
  await send("POST", "/import", { templates: [template], labels: [label] });
  return template;
}

/** Later saves: only the design holds content. Refused when it isn't `base` any more. */
export async function updateTemplate(base: Template, next: Template): Promise<Template> {
  return (await send("PUT", `/templates/${encodeURIComponent(next.id)}`, next, await matchHeaders(base))).json();
}
