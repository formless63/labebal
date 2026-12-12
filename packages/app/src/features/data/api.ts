"use client";
/** Dataset data access (TanStack Query). Rows are paged from the server; edits patch rows / cells. */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Label, DataColumn, DataRow, Dataset, DatasetLink } from "@labebal/core";
import { LIBRARY_KEY } from "../labels/api";
import { apiRoot } from "../../lib/base";

export interface DatasetSummary {
  id: string;
  name: string;
  columns: number;
  rows: number;
  templateId?: string;
  updatedAt: string;
}

/** A dataset without its rows (what the editor holds in memory). */
export interface DatasetMeta {
  canUndo?: boolean;
  id: string;
  name: string;
  columns: DataColumn[];
  link?: DatasetLink;
  rowCount: number;
  updatedAt: string;
}

export interface ApplyResult {
  overwrite?: string;
  created: number;
  updated: number;
  labelIds: string[];
  queued?: { snapshot: Label; design: string }[];
  skipped: { rowId: string; reason: string }[];
}

export interface RowFilter {
  q?: string;
  column?: string;
  excludeIds?: string[];
}

export interface RowQuery {
  q?: string;
  column?: string;
  sort?: string;
  dir?: "asc" | "desc";
}

export interface RowPage {
  total: number;
  offset: number;
  rows: DataRow[];
}

export interface AddRowsResult {
  added: number;
  updated: number;
  rows: number;
  ids: string[];
  newColumns: DataColumn[];
}

/**
 * Which rows batch actions apply to: picked ids, or "everything matching the
 * search" minus some (so 5,000 filtered rows never need to be listed).
 */
export type Selection = { mode: "ids"; ids: Set<string> } | { mode: "filter"; filter: RowFilter; except: Set<string> };

export const emptySelection = (): Selection => ({ mode: "ids", ids: new Set() });
export const isSelected = (s: Selection, id: string) => (s.mode === "ids" ? s.ids.has(id) : !s.except.has(id));
export const selectionSize = (s: Selection, matching: number) => (s.mode === "ids" ? s.ids.size : Math.max(0, matching - s.except.size));
export const toggleSelected = (s: Selection, id: string, on: boolean): Selection => {
  const set = new Set(s.mode === "ids" ? s.ids : s.except);
  if (on === (s.mode === "ids")) set.add(id);
  else set.delete(id);
  return s.mode === "ids" ? { mode: "ids", ids: set } : { ...s, except: set };
};
/** Body for endpoints that take a selection (`undefined` = all rows). */
export const selectionBody = (s: Selection): { rowIds?: string[]; filter?: RowFilter } | undefined =>
  s.mode === "ids" ? (s.ids.size ? { rowIds: [...s.ids] } : undefined) : { filter: { ...s.filter, excludeIds: [...s.except] } };

export const DATASETS_KEY = ["datasets"] as const;
export const datasetKey = (id: string) => ["datasets", id] as const;
export const rowsKey = (id: string) => ["datasets", id, "rows"] as const;

export async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      msg = JSON.parse(text).error ?? text;
    } catch {}
    throw new Error(msg || `${res.status}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const send = (url: string, method: string, body?: unknown, init?: RequestInit) =>
  fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...init,
  });

const base = (id: string) => `${apiRoot()}/datasets/${encodeURIComponent(id)}`;

export function rowsUrl(id: string, q: RowQuery & { offset?: number; limit?: number | "all"; ids?: string[] }) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") sp.set(k, Array.isArray(v) ? v.join(",") : String(v));
  return `${base(id)}/rows?${sp}`;
}

export const fetchRows = (id: string, q: Parameters<typeof rowsUrl>[1]) => fetch(rowsUrl(id, q)).then((r) => json<RowPage>(r));

/** The whole dataset with rows (CSV export). */
export const fetchFullDataset = (id: string) => fetch(`${base(id)}?rows=all`).then((r) => json<Dataset>(r));

export function useDatasets() {
  return useQuery({ queryKey: DATASETS_KEY, queryFn: () => fetch(`${apiRoot()}/datasets`).then((r) => json<DatasetSummary[]>(r)) });
}

export function useDataset(id: string | null) {
  return useQuery({
    queryKey: datasetKey(id ?? ""),
    queryFn: () => fetch(base(id!)).then((r) => json<DatasetMeta>(r)),
    enabled: !!id,
  });
}

/** After row changes: refetch row pages, counts and the list. */
export function invalidateRows(qc: QueryClient, id: string) {
  void qc.invalidateQueries({ queryKey: rowsKey(id) });
  void qc.invalidateQueries({ queryKey: datasetKey(id), exact: true });
  void qc.invalidateQueries({ queryKey: DATASETS_KEY, exact: true });
}

export function useDatasetActions() {
  const qc = useQueryClient();
  const refreshList = () => qc.invalidateQueries({ queryKey: DATASETS_KEY, exact: true });

  const create = useMutation({
    mutationFn: (d: Dataset) => send(`${apiRoot()}/datasets`, "POST", d).then((r) => json<DatasetMeta>(r)),
    onSuccess: (d) => {
      qc.setQueryData(datasetKey(d.id), d);
      void refreshList();
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => send(base(id), "DELETE").then((r) => json<void>(r)),
    onSuccess: (_v, id) => {
      qc.removeQueries({ queryKey: datasetKey(id) });
      void refreshList();
    },
  });

  const addRows = useMutation({
    mutationFn: ({ id, rows, mode, key }: { id: string; rows: Record<string, unknown>[]; mode?: "append" | "upsert"; key?: string }) =>
      send(`${base(id)}/rows`, "POST", { rows, mode, key }).then((r) => json<AddRowsResult>(r)),
    onSuccess: (_r, v) => invalidateRows(qc, v.id),
  });

  const deleteRows = useMutation({
    mutationFn: ({ id, ...body }: { id: string; rowIds?: string[]; filter?: RowFilter }) =>
      send(`${base(id)}/rows`, "DELETE", body).then((r) => json<{ deleted: number }>(r)),
    onSuccess: (_r, v) => invalidateRows(qc, v.id),
  });

  const applyLabels = useMutation({
    mutationFn: ({ id, ...body }: { id: string; rowIds?: string[]; filter?: RowFilter; changedOnly?: boolean; queue?: boolean; overwrite?: string }) =>
      send(`${base(id)}/labels`, "POST", body).then((r) => json<ApplyResult>(r)),
    onSuccess: (_, v) => Promise.all([qc.invalidateQueries({ queryKey: LIBRARY_KEY }), qc.invalidateQueries({ queryKey: [...rowsKey(v.id), "status"] })]),
  });

  return { create, remove, addRows, deleteRows, applyLabels };
}

/**
 * Batches cell edits: changes collect per row and go out as one
 * `PATCH .../rows` shortly after typing stops (or on `flush`).
 */
export function createCellSaver(datasetId: string, onError: (e: Error) => void, delay = 400, onDirty?: (dirty: boolean) => void) {
  const pending = new Map<string, Record<string, string>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let flight: Promise<void> | undefined;
  const flush = (keepalive = false): Promise<void> => {
    clearTimeout(timer);
    if (flight) return flight;
    if (!pending.size) return Promise.resolve();
    // Keep each snapshot until acknowledged. Edits during the request replace
    // the row object, so the older response cannot clear newer values.
    flight = (async () => {
      while (pending.size) {
        const updates = [...pending].map(([id, values]) => ({ id, values }));
        const response = await send(`${base(datasetId)}/rows`, "PATCH", { updates }, { keepalive });
        const result = await json<{ updated: number }>(response);
        if (result.updated !== updates.length) throw new Error("Some rows no longer exist. Review the table before continuing.");
        for (const { id, values } of updates) if (pending.get(id) === values) pending.delete(id);
      }
      onDirty?.(false);
    })().catch((e: Error) => {
      clearTimeout(timer);
      onError(e);
      throw e;
    }).finally(() => { flight = undefined; });
    return flight;
  };
  return {
    set(rowId: string, column: string, value: string) {
      pending.set(rowId, { ...pending.get(rowId), [column]: value });
      onDirty?.(true);
      clearTimeout(timer);
      timer = setTimeout(() => void flush().catch(() => {}), delay);
    },
    value(rowId: string, column: string) {
      return pending.get(rowId)?.[column];
    },
    flush,
    get dirty() {
      return pending.size > 0;
    },
  };
}

type MetaPatch = { name?: string; columns?: DataColumn[]; link?: DatasetLink | null };

// One writer per dataset and signed-in query cache. Keep unacknowledged
// drafts in memory across client navigation, without storing private rows
// in browser storage or allowing a late response to discard a newer edit.
const writers = new WeakMap<QueryClient, Map<string, ReturnType<typeof createWriter>>>();
export function datasetWriter(qc: QueryClient, id: string) {
  let cache = writers.get(qc);
  if (!cache) writers.set(qc, cache = new Map());
  let writer = cache.get(id);
  if (!writer) cache.set(id, writer = createWriter(qc, id));
  return writer;
}

function createWriter(qc: QueryClient, id: string) {
  let patch: MetaPatch = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | undefined;
  let error: Error | undefined;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  const fail = (e: Error) => {
    error = e;
    clearTimeout(timer);
    notify();
  };
  const saver = createCellSaver(id, fail, 400, (pending) => {
    if (!pending) {
      if (!Object.keys(patch).length) error = undefined;
      invalidateRows(qc, id);
    }
    notify();
  });
  const dirty = () => saver.dirty || Object.keys(patch).length > 0;

  async function drain() {
    do {
      await saver.flush();
      if (!Object.keys(patch).length) continue;
      const snapshot = patch;
      const saved = await send(base(id), "PATCH", snapshot).then((r) => json<DatasetMeta>(r));
      if (snapshot === patch) patch = {};
      qc.setQueryData(datasetKey(id), saved);
      void qc.invalidateQueries({ queryKey: DATASETS_KEY, exact: true });
    } while (dirty());
    error = undefined;
  }

  function flush(): Promise<void> {
    clearTimeout(timer);
    if (saving) return saving;
    if (!dirty()) return Promise.resolve();
    saving = drain().catch((e: Error) => {
      fail(e);
      throw e;
    }).finally(() => {
      saving = undefined;
      notify();
    });
    notify();
    return saving;
  }

  return {
    saver, flush, dirty,
    get patch() { return patch; },
    get error() { return error; },
    get saving() { return !!saving; },
    change(p: MetaPatch) {
      patch = { ...patch, ...p };
      clearTimeout(timer);
      timer = setTimeout(() => void flush().catch(() => {}), 700);
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
