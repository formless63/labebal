import type { QueryClient } from "@tanstack/react-query";
import type { Library, Template } from "@labebal/core";
import { toast } from "sonner";
import { apiRoot } from "../../lib/base";
import { confirmDialog } from "../../components/dialogs";
import { flushDependents, LIBRARY_KEY, matchHeaders } from "../labels/documents";
import { whoHeader } from "../labels/history-client";
import { getScope } from "../auth/session";
import { useEditor } from "./store";

type Impact = {
  token: string;
  nodes: number;
  labels: number;
  rules: number;
  links: string[];
  recordUrl: boolean;
  conflicts: string[];
};

export async function renameWithPreview(qc: QueryClient, from: string, to: string) {
  const { template, renaming } = useEditor.getState();
  if (!template || renaming) return;
  const scope = getScope();
  const id = template.id;
  useEditor.setState({ renaming: true });
  try {
    if (!await flushDependents(id)) throw new Error("Save pending edits before renaming.");
    const headers = { "content-type": "application/json", ...whoHeader(), ...await matchHeaders(template) };
    const request = async <T>(confirm?: string): Promise<T> => {
      if (useEditor.getState().template !== template || getScope() !== scope) throw new Error("Editor changed. Review the rename again.");
      const res = await fetch(`${apiRoot()}/templates/${encodeURIComponent(id)}`, {
        method: "PATCH", headers, body: JSON.stringify({ from, to, confirm }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Rename failed.");
      return result;
    };
    const impact = await request<Impact>();
    const summary = [
      `${impact.nodes} elements, ${impact.rules} rules, ${impact.labels} labels, ${impact.links.length} dataset links.`,
      impact.recordUrl && "Updates the record URL.",
      impact.links.slice(0, 5).join(", "),
    ].filter(Boolean).join(" ");
    if (impact.conflicts.length) throw new Error(summary + " " + impact.conflicts.slice(0, 3).join(" "));
    if (!await confirmDialog({ title: `Rename “${from}” to “${to}”?`, description: summary, confirmLabel: "Rename" })) return;
    const { template: next } = await request<{ template: Template }>(impact.token);
    await qc.cancelQueries({ queryKey: LIBRARY_KEY });
    qc.setQueryData<Library>(LIBRARY_KEY, (lib) => lib && ({ ...lib, templates: lib.templates.map((t) => t.id === id ? next : t) }));
    await qc.invalidateQueries({ queryKey: LIBRARY_KEY });
    void qc.invalidateQueries({ queryKey: ["datasets"] });
    return useEditor.getState().template === template ? next : undefined;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Rename failed.");
  } finally {
    useEditor.setState({ renaming: false });
  }
}
