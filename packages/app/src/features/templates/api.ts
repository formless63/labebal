"use client";
import type { Label, Template } from "@labebal/core";
import { useQueryClient } from "@tanstack/react-query";
import { deleteDocument, flushDependents } from "../labels/documents";

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return async (template: Template, labels: Label[]) => {
    const id = template.id;
    if (!await flushDependents(id, true)) throw new Error("Resolve failed label edits before deleting this template.");
    await deleteDocument(qc, "templates", id, { template, labels });
  };
}
