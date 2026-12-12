import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { Label, Library } from "@labebal/core";

const session = vi.hoisted(() => ({ scope: "one" }));
vi.mock("../auth/session", () => ({ getScope: () => session.scope }));
vi.mock("./history-client", () => ({ whoHeader: () => ({}) }));
vi.mock("../../components/dialogs", () => ({ confirmDialog: vi.fn() }));
vi.mock("sonner", () => ({ toast: { dismiss: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const label: Label = { id: "l", templateId: "t", name: "First", values: {} };
const server = (): Library => ({ version: 2, templates: [], labels: [label] });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  session.scope = "one";
});

it("cancels delayed saves and orders an in-flight update before deletion", async () => {
  const { scheduleDocument, deleteDocument, LIBRARY_KEY } = await import("./documents");
  const qc = new QueryClient();
  qc.setQueryData(LIBRARY_KEY, server());
  const calls: string[] = [];
  let finish!: () => void;
  vi.stubGlobal("fetch", vi.fn(async (_, init) => {
    calls.push(init.method + (init.body ? JSON.parse(init.body).name : ""));
    if (init.method === "PUT") {
      await new Promise<void>((resolve) => { finish = resolve; });
      return Response.json(JSON.parse(init.body));
    }
    return new Response(null, { status: 204 });
  }));
  scheduleDocument(qc, "labels", label, 100);
  const saving = scheduleDocument(qc, "labels", { ...label, name: "Second" }, 0);
  await vi.waitFor(() => expect(calls).toEqual(["PUTSecond"]));
  scheduleDocument(qc, "labels", { ...label, name: "Third" }, 25);
  const deleting = deleteDocument(qc, "labels", label.id);
  finish();
  await Promise.all([saving, deleting]);
  await new Promise((resolve) => setTimeout(resolve, 125));
  expect(calls).toEqual(["PUTSecond", "DELETE"]);
});

it("restores a failed draft after reload only for the same operator, until acknowledged", async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    get length() { return data.size; }, key: (i: number) => [...data.keys()][i],
    setItem: (k: string, v: string) => data.set(k, v), getItem: (k: string) => data.get(k), removeItem: (k: string) => data.delete(k),
  });
  const { scheduleDocument, LIBRARY_KEY } = await import("./documents");
  const qc = new QueryClient();
  qc.setQueryData(LIBRARY_KEY, server());
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json(label)));
  expect(await scheduleDocument(qc, "labels", { ...label, name: "Unsaved" }, 0)).toBe(false);
  vi.resetModules();
  const { restoreDrafts, flushDocument } = await import("./documents");
  session.scope = "two";
  expect(restoreDrafts(server()).labels[0].name).toBe("First");
  session.scope = "one";
  expect(restoreDrafts(server()).labels[0].name).toBe("Unsaved");
  expect(await flushDocument("labels", label.id)).toBe(true);
  expect(data.size).toBe(0);
});
